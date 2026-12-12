-- 0708 — Support chat carries attachments, both ways.
--
-- A screenshot of the error is worth ten sentences describing it, and the team
-- answering a fee question wants to send back the receipt. Until now a support
-- chat (0622, 0666, 0702) carried text only.
--
--   platform_support_messages.attachments
--     jsonb array of { path, name, type, size }. `path` is a key in the
--     private `support-attachments` bucket. Never a URL: a signed URL is minted
--     at the point of display, by whoever is allowed to read it.
--
--   storage bucket `support-attachments` (private, 15 MB a file)
--     <profile id>/<uuid>-<name>   uploaded by the person chatting, before they
--                                  send it. They may write only under their own id.
--     team/<ticket id>/<uuid>-<name> uploaded by the team from the CRM, with the
--                                  service role (no policy needed).
--     A signed-in user may read an object that is theirs, or that is attached to
--     a NON-INTERNAL message on a chat they asked — so an internal note's
--     attachment is never readable from the school's side.
--
--   support_chat_mine()   each message now carries its `attachments`.
--   support_chat_send(body, context, source, attachments)
--     A fourth, optional argument; the three-argument calls already in the web
--     and the app keep working. A message may be attachments alone; its body is
--     then a short caption ('📎 Attachment', '📎 3 attachments'), because the
--     column is not null and the WhatsApp side and the CRM's bell want text.

begin;

alter table public.platform_support_messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;

alter table public.platform_support_messages drop constraint if exists platform_support_messages_attachments_check;
alter table public.platform_support_messages add constraint platform_support_messages_attachments_check
  check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 10);

-- -----------------------------------------------------------------------------
-- The bucket.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'support-attachments', 'support-attachments', false,
  15728640,  -- 15 MB: a screenshot, a PDF, a short screen recording
  array[
    'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv', 'text/plain',
    'video/mp4', 'video/quicktime', 'video/webm',
    'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/aac'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

/*
  Readable by the signed-in caller? Security definer because the policy on
  storage.objects runs as the user, and the user cannot read the support tables
  directly (0702 routes them through functions).
*/
create or replace function public.support_attachment_readable(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    split_part(p_name, '/', 1) = auth.uid()::text
    or exists (
      select 1
        from public.platform_support_messages m
        join public.platform_support_tickets t on t.id = m.ticket_id
       where t.requester_profile_id = auth.uid()
         and not m.is_internal
         and m.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
    )
    or public.is_super_admin()
  );
$$;
revoke all on function public.support_attachment_readable(text) from public, anon;
grant execute on function public.support_attachment_readable(text) to authenticated, service_role;

do $$
declare op text;
begin
  foreach op in array array['select','insert','update','delete'] loop
    execute format('drop policy if exists %I on storage.objects', 'support_attachments_' || op);
  end loop;

  execute $p$create policy support_attachments_select on storage.objects for select to authenticated
             using (bucket_id = 'support-attachments' and (select public.support_attachment_readable(name)))$p$;
  -- Upload only into your own folder. No update or delete: a file somebody has
  -- sent stays what it was.
  execute $p$create policy support_attachments_insert on storage.objects for insert to authenticated
             with check (bucket_id = 'support-attachments'
                         and split_part(name, '/', 1) = (select auth.uid())::text)$p$;
end $$;

-- -----------------------------------------------------------------------------
-- Attachments the caller may put on a message: their own uploads that exist,
-- at most five, each cut to the four keys.
-- -----------------------------------------------------------------------------
create or replace function public.support_chat_clean_attachments(p jsonb, p_owner uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'path', a ->> 'path',
           'name', left(coalesce(nullif(btrim(a ->> 'name'), ''), split_part(a ->> 'path', '/', 2)), 200),
           'type', left(coalesce(o.metadata ->> 'mimetype', a ->> 'type', 'application/octet-stream'), 120),
           'size', coalesce((o.metadata ->> 'size')::bigint, nullif(a ->> 'size', '')::bigint, 0)
         )), '[]'::jsonb)
    from (
      select a
        from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) a
       where jsonb_typeof(a) = 'object'
         and split_part(a ->> 'path', '/', 1) = p_owner::text
       limit 5
    ) s
    join storage.objects o on o.bucket_id = 'support-attachments' and o.name = s.a ->> 'path';
$$;
revoke all on function public.support_chat_clean_attachments(jsonb, uuid) from public, anon, authenticated;

create or replace function public.support_chat_caption(p_count integer)
returns text language sql immutable as $$
  select case when p_count = 1 then '📎 Attachment' else '📎 ' || p_count || ' attachments' end;
$$;

-- -----------------------------------------------------------------------------
-- My chat — as 0702, with each message's attachments.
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
               'at', m.created_at,
               'attachments', m.attachments
             ) order by m.created_at)
        from public.platform_support_messages m
       where m.ticket_id = v_ticket.id
         and not m.is_internal
    ), '[]'::jsonb)
  );
end $$;

-- -----------------------------------------------------------------------------
-- Write to support — as 0702, with attachments.
-- -----------------------------------------------------------------------------
drop function if exists public.support_chat_send(text, jsonb, text);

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

revoke all on function public.support_chat_send(text, jsonb, text, jsonb) from public, anon;
grant execute on function public.support_chat_send(text, jsonb, text, jsonb) to authenticated, service_role;

commit;
