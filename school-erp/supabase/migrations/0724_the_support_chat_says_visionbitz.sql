-- 0724 — the support chat says VisionBitz.
--
-- The product is now called VisionBitz (2026-12-16); it was SchoolDemo. The
-- four functions 0722 rewrote still put the old name into text people read:
-- the error a parent sees when they open the support chat, the requester's
-- fallback name on a ticket, and the sender of the "ended" and "rated" notes.
-- Their bodies are 0722's, unchanged apart from that name. `create or replace`
-- keeps the grants.
--
-- Notes already written as "SchoolDemo chat" keep that sender: they are a
-- record of what was said at the time.
--
-- The SMS wording registered on the DLT portal (0652) is left alone: a carrier
-- refuses a body that does not match it.

begin;

create or replace function public.support_chat_require_staff()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.support_chat_allowed() then
    raise exception 'EO_SUPPORT_STAFF_ONLY: VisionBitz Support is for school staff — please contact your school through Help Desk';
  end if;
end $$;
revoke all on function public.support_chat_require_staff() from public, anon, authenticated;

create or replace function public.support_chat_send(
  p_body text,
  p_context jsonb default '{}'::jsonb,
  p_source text default 'web',
  p_attachments jsonb default '[]'::jsonb
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid         uuid := auth.uid();
  v_profile     public.profiles;
  v_guardian    public.guardians;
  v_body        text := btrim(coalesce(p_body, ''));
  v_context     jsonb := public.support_chat_clean_context(p_context);
  v_source      text := case when p_source = 'app' then 'app' else 'web' end;
  v_attachments jsonb;
  v_ticket      uuid;
  v_reference   text;
  v_name        text;
  v_children    jsonb;
  v_recent      integer;
begin
  if v_uid is null then
    raise exception 'EO_SUPPORT_SIGN_IN: sign in to chat with support';
  end if;
  perform public.support_chat_require_staff();

  v_attachments := public.support_chat_clean_attachments(p_attachments, v_uid);
  if jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) > 0 and jsonb_array_length(v_attachments) = 0 then
    raise exception 'EO_SUPPORT_ATTACHMENT: the attachment did not upload — try again';
  end if;
  if v_body = '' and jsonb_array_length(v_attachments) = 0 then
    raise exception 'EO_SUPPORT_EMPTY: write a message first';
  end if;
  if char_length(v_body) > 4000 then
    raise exception 'EO_SUPPORT_TOO_LONG: keep a message under 4,000 characters';
  end if;
  if v_body = '' then
    v_body := public.support_chat_caption(jsonb_array_length(v_attachments));
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found or not v_profile.is_active then
    raise exception 'EO_SUPPORT_SIGN_IN: your login is not active';
  end if;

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
  v_name := coalesce(nullif(btrim(v_profile.full_name), ''), v_guardian.full_name, v_profile.email, 'VisionBitz user');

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

  insert into public.platform_support_messages (ticket_id, body, is_internal, from_school, author_id, author_name, context, attachments)
  values (v_ticket, v_body, false, true, v_uid, v_name, nullif(v_context, '{}'::jsonb), v_attachments);

  return v_ticket;
end $$;

create or replace function public.support_chat_end(p_ticket uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.support_chat_require_staff();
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
  values (p_ticket, 'The user ended the chat.', true, false, 'VisionBitz chat', now());
end $$;

create or replace function public.support_chat_rate(p_ticket uuid, p_rating integer, p_feedback text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_feedback text := nullif(btrim(coalesce(p_feedback, '')), '');
begin
  perform public.support_chat_require_staff();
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
          true, false, 'VisionBitz chat', now());
end $$;

commit;
