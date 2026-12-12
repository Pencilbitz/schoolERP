-- 0710 — SchoolRadar Support chat is for school staff only.
--
-- 0702 opened the chat to every login, parent or staff. Families now raise
-- things with their own school through Help Desk; the web parent portal and
-- the app's parent home no longer show the support button, and this closes the
-- same door underneath them.
--
--   support_chat_allowed()        true for a signed-in login whose role is
--                                 not 'parent' or 'student'.
--   support_chat_require_staff()  raises EO_SUPPORT_STAFF_ONLY otherwise.
--   support_chat_mine()           a parent/student gets an empty chat.
--   support_chat_send / _end / _rate  refuse a parent/student.
--   support-attachments uploads   staff only.
--
-- Bodies are 0708's (mine, send) and 0702's (end, rate) unchanged apart from
-- the check. Tickets parents already opened stay in the CRM for the team.

begin;

create or replace function public.support_chat_allowed()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select p.role not in ('parent', 'student') from public.profiles p where p.id = auth.uid()),
    false)
$$;
revoke all on function public.support_chat_allowed() from public, anon;
grant execute on function public.support_chat_allowed() to authenticated, service_role;

create or replace function public.support_chat_require_staff()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.support_chat_allowed() then
    raise exception 'EO_SUPPORT_STAFF_ONLY: SchoolRadar Support is for school staff — please contact your school through Help Desk';
  end if;
end $$;
revoke all on function public.support_chat_require_staff() from public, anon, authenticated;

create or replace function public.support_chat_mine()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_ticket public.platform_support_tickets;
begin
  if v_uid is null then
    return null;
  end if;
  -- Parents and students have no support chat (0710): an empty one, not an
  -- error, so an older app build simply shows nothing.
  if not public.support_chat_allowed() then
    return jsonb_build_object('ticket', null, 'messages', '[]'::jsonb);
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
               'at', m.created_at,
               'attachments', m.attachments
             ) order by m.created_at)
        from public.platform_support_messages m
       where m.ticket_id = v_ticket.id
         and not m.is_internal
    ), '[]'::jsonb)
  );
end $$;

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
  values (p_ticket, 'The user ended the chat.', true, false, 'SchoolRadar chat', now());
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
          true, false, 'SchoolRadar chat', now());
end $$;

revoke all on function public.support_chat_mine() from public, anon;
revoke all on function public.support_chat_send(text, jsonb, text, jsonb) from public, anon;
revoke all on function public.support_chat_end(uuid) from public, anon;
revoke all on function public.support_chat_rate(uuid, integer, text) from public, anon;
grant execute on function public.support_chat_mine() to authenticated, service_role;
grant execute on function public.support_chat_send(text, jsonb, text, jsonb) to authenticated, service_role;
grant execute on function public.support_chat_end(uuid) to authenticated, service_role;
grant execute on function public.support_chat_rate(uuid, integer, text) to authenticated, service_role;

-- Uploads: own folder, as 0708, and staff only.
drop policy if exists support_attachments_insert on storage.objects;
create policy support_attachments_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'support-attachments'
              and split_part(name, '/', 1) = (select auth.uid())::text
              and (select public.support_chat_allowed()));

commit;
