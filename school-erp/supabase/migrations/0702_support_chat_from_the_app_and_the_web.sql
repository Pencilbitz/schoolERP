-- 0702 — SchoolRadar support chat from the app and the web.
--
-- Until now a school or a parent reached EduOrbiq's support team only on
-- WhatsApp (0666). This lets anybody signed in — school staff on the web,
-- parents on the web portal or the app — chat with the same team from inside
-- SchoolRadar. Every chat is a ticket on the platform support desk (0622),
-- which the team works from the EduOrbiq CRM, beside the WhatsApp ones.
--
--   platform_support_tickets
--     source                'web' and 'app' join 'console' and 'whatsapp'
--     requester_profile_id  who is asking, so the panel can say who they are
--     requester_role        their role at the school (admin, teacher, parent…)
--     context               where they are: the page or screen, its title,
--                           the browser or phone, the app version. Kept up to
--                           date with every message.
--     rating, feedback      1–5 and a sentence, given once the chat is closed
--     rated_at, rating_asked_at
--   platform_support_messages.context  the page each message was sent from
--
-- Signed-in users never touch the tables: four functions do it, each asking
-- who the caller is, and none returns an internal note.
--   support_chat_mine()                 my chat (open, or the last one) and its messages
--   support_chat_send(body, context, source)  write; opens a chat if none is open
--   support_chat_end(ticket)            I am done — the team sees it resolved
--   support_chat_rate(ticket, rating, feedback)  once, after it is closed

begin;

alter table public.platform_support_tickets
  add column if not exists requester_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists requester_role       text,
  add column if not exists context              jsonb not null default '{}'::jsonb,
  add column if not exists rating               smallint,
  add column if not exists feedback             text,
  add column if not exists rated_at             timestamptz,
  add column if not exists rating_asked_at      timestamptz;

alter table public.platform_support_tickets drop constraint if exists platform_support_tickets_source_check;
alter table public.platform_support_tickets add constraint platform_support_tickets_source_check
  check (source in ('console', 'whatsapp', 'web', 'app'));

alter table public.platform_support_tickets drop constraint if exists platform_support_tickets_rating_check;
alter table public.platform_support_tickets add constraint platform_support_tickets_rating_check
  check ((rating is null or rating between 1 and 5) and (feedback is null or char_length(feedback) <= 2000));

create index if not exists idx_platform_tickets_requester
  on public.platform_support_tickets (requester_profile_id, created_at desc)
  where requester_profile_id is not null;

alter table public.platform_support_messages
  add column if not exists context jsonb;

-- -----------------------------------------------------------------------------
-- Where somebody is, as they told us. Only the keys the panel shows, each cut
-- to a sensible length: this is a browser's word, not ours.
-- -----------------------------------------------------------------------------
create or replace function public.support_chat_clean_context(p jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_object_agg(key, left(value #>> '{}', 400)), '{}'::jsonb)
    from jsonb_each(coalesce(p, '{}'::jsonb))
   where key in ('path', 'title', 'screen', 'url', 'userAgent', 'platform', 'appVersion', 'device', 'viewport', 'language')
     and jsonb_typeof(value) in ('string', 'number');
$$;

-- -----------------------------------------------------------------------------
-- My chat: the open one, or else the latest. Never an internal note.
-- -----------------------------------------------------------------------------
create or replace function public.support_chat_mine()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_ticket public.platform_support_tickets;
begin
  if v_uid is null then
    return null;
  end if;

  select * into v_ticket
    from public.platform_support_tickets
   where requester_profile_id = v_uid
     and source in ('web', 'app')
   order by (status in ('open', 'pending')) desc, created_at desc
   limit 1;
  if not found then
    return jsonb_build_object('ticket', null, 'messages', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'ticket', jsonb_build_object(
      'id', v_ticket.id,
      'reference', v_ticket.reference,
      'status', v_ticket.status,
      'rating', v_ticket.rating,
      'feedback', v_ticket.feedback,
      'ratedAt', v_ticket.rated_at,
      'createdAt', v_ticket.created_at,
      'closedAt', coalesce(v_ticket.closed_at, v_ticket.resolved_at)
    ),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id,
               'body', m.body,
               'mine', m.from_school,
               'author', m.author_name,
               'at', m.created_at
             ) order by m.created_at)
        from public.platform_support_messages m
       where m.ticket_id = v_ticket.id
         and not m.is_internal
    ), '[]'::jsonb)
  );
end $$;

-- -----------------------------------------------------------------------------
-- Write to support. Carries on the open chat, or opens one.
-- -----------------------------------------------------------------------------
create or replace function public.support_chat_send(p_body text, p_context jsonb default '{}'::jsonb, p_source text default 'web')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid       uuid := auth.uid();
  v_profile   public.profiles;
  v_guardian  public.guardians;
  v_body      text := btrim(coalesce(p_body, ''));
  v_context   jsonb := public.support_chat_clean_context(p_context);
  v_source    text := case when p_source = 'app' then 'app' else 'web' end;
  v_ticket    uuid;
  v_reference text;
  v_name      text;
  v_children  jsonb;
  v_recent    integer;
begin
  if v_uid is null then
    raise exception 'EO_SUPPORT_SIGN_IN: sign in to chat with support';
  end if;
  if v_body = '' then
    raise exception 'EO_SUPPORT_EMPTY: write a message first';
  end if;
  if char_length(v_body) > 4000 then
    raise exception 'EO_SUPPORT_TOO_LONG: keep a message under 4,000 characters';
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found or not v_profile.is_active then
    raise exception 'EO_SUPPORT_SIGN_IN: your login is not active';
  end if;

  -- A little patience: thirty messages a minute is a person typing fast; more
  -- is a script.
  select count(*) into v_recent
    from public.platform_support_messages m
    join public.platform_support_tickets t on t.id = m.ticket_id
   where t.requester_profile_id = v_uid and m.from_school and m.created_at > now() - interval '1 minute';
  if v_recent >= 30 then
    raise exception 'EO_SUPPORT_SLOW_DOWN: please wait a moment before sending more';
  end if;

  select * into v_guardian
    from public.guardians
   where profile_id = v_uid and is_active
     and (v_profile.school_id is null or school_id = v_profile.school_id)
   limit 1;
  v_name := coalesce(nullif(btrim(v_profile.full_name), ''), v_guardian.full_name, v_profile.email, 'SchoolRadar user');

  select id into v_ticket
    from public.platform_support_tickets
   where requester_profile_id = v_uid
     and source in ('web', 'app')
     and status in ('open', 'pending')
   order by created_at desc
   limit 1;

  if v_ticket is null then
    v_reference := public.billing_next_number('ticket', null);
    if v_guardian.id is not null then
      select jsonb_agg(jsonb_build_object(
               'name', btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')),
               'class', btrim(coalesce(c.class_name, '') || ' ' || coalesce(c.section, '')),
               'admissionNo', c.admission_no))
        into v_children
        from public.my_children() c
       where c.is_current_session;
    end if;

    insert into public.platform_support_tickets (
      reference, school_id, subject, category, priority, status,
      requester_name, requester_email, requester_phone,
      requester_profile_id, requester_role, source, context, created_by)
    values (
      v_reference, v_profile.school_id,
      'Chat: ' || left(regexp_replace(v_body, '\s+', ' ', 'g'), 80),
      'technical', 'normal', 'open',
      v_name, coalesce(v_profile.email, v_guardian.email), coalesce(v_profile.phone, v_guardian.phone),
      v_uid, v_profile.role::text, v_source,
      v_context || case when v_children is not null then jsonb_build_object('children', v_children) else '{}'::jsonb end,
      v_uid)
    returning id into v_ticket;
  else
    update public.platform_support_tickets
       set context = (context - array['path', 'title', 'screen', 'url', 'userAgent', 'platform', 'appVersion', 'device', 'viewport', 'language'])
                     || v_context,
           source = v_source
     where id = v_ticket;
  end if;

  insert into public.platform_support_messages (ticket_id, body, is_internal, from_school, author_id, author_name, context)
  values (v_ticket, v_body, false, true, v_uid, v_name, nullif(v_context, '{}'::jsonb));

  return v_ticket;
end $$;

-- -----------------------------------------------------------------------------
-- "That's all, thanks": the asker closes their own chat, and is asked to rate.
-- -----------------------------------------------------------------------------
create or replace function public.support_chat_end(p_ticket uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.platform_support_tickets
     set status = 'resolved',
         resolved_at = coalesce(resolved_at, now()),
         rating_asked_at = coalesce(rating_asked_at, now())
   where id = p_ticket
     and requester_profile_id = auth.uid()
     and status in ('open', 'pending');
  if not found then
    raise exception 'EO_SUPPORT_NOT_OPEN: that chat is not open';
  end if;

  insert into public.platform_support_messages (ticket_id, body, is_internal, from_school, author_name, crm_notified_at)
  values (p_ticket, 'The user ended the chat.', true, false, 'SchoolRadar chat', now());
end $$;

-- -----------------------------------------------------------------------------
-- A rating, once, after the chat is closed.
-- -----------------------------------------------------------------------------
create or replace function public.support_chat_rate(p_ticket uuid, p_rating integer, p_feedback text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_feedback text := nullif(btrim(coalesce(p_feedback, '')), '');
begin
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'EO_SUPPORT_RATING: choose between 1 and 5 stars';
  end if;

  update public.platform_support_tickets
     set rating = p_rating,
         feedback = left(v_feedback, 2000),
         rated_at = now()
   where id = p_ticket
     and requester_profile_id = auth.uid()
     and status in ('resolved', 'closed')
     and rated_at is null;
  if not found then
    raise exception 'EO_SUPPORT_NOT_RATEABLE: this chat cannot be rated now';
  end if;

  insert into public.platform_support_messages (ticket_id, body, is_internal, from_school, author_name, crm_notified_at)
  values (p_ticket,
          'Rated ' || repeat('★', p_rating) || repeat('☆', 5 - p_rating) || ' (' || p_rating || '/5)'
            || coalesce(E'\n“' || left(v_feedback, 2000) || '”', ''),
          true, false, 'SchoolRadar chat', now());
end $$;

revoke all on function public.support_chat_mine() from public, anon;
revoke all on function public.support_chat_send(text, jsonb, text) from public, anon;
revoke all on function public.support_chat_end(uuid) from public, anon;
revoke all on function public.support_chat_rate(uuid, integer, text) from public, anon;
grant execute on function public.support_chat_mine() to authenticated, service_role;
grant execute on function public.support_chat_send(text, jsonb, text) to authenticated, service_role;
grant execute on function public.support_chat_end(uuid) to authenticated, service_role;
grant execute on function public.support_chat_rate(uuid, integer, text) to authenticated, service_role;

commit;
