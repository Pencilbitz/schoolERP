-- =============================================================================
-- 0150 — COMMUNICATION: a campaign may carry a file.
--
-- ── Why a private bucket ──────────────────────────────────────────────────
-- The obvious shortcut is a public bucket and a `getPublicUrl` in the body:
-- one line, works immediately. It also means a fee-defaulter list attached to a
-- notice is readable by anybody who ever sees the URL, forever, with no login —
-- and URLs travel, because the whole point of putting one in an SMS is that it
-- gets forwarded. 0113 made exactly this argument for chat and called the
-- public `staff-docs`/`admission-docs` buckets a known gap "not a pattern to
-- repeat". This follows chat, not them.
--
-- ── The `objects.name` lesson from 0124 ───────────────────────────────────
-- The chat policies originally said `storage.foldername(name)` unqualified.
-- Once `conversations` gained its own `name` column, Postgres bound it to THAT
-- — the conversation's title — and the policy silently started matching against
-- the wrong string. Every reference below is written `objects.name`, which is
-- immune to being shadowed by a column some inner table gains later.
--
-- ── Path convention: '{school_id}/{uuid}.{ext}' ───────────────────────────
-- Two segments, not three. Chat can nest under a conversation id because the
-- conversation exists before the file does; a campaign's attachment is chosen
-- in the composer BEFORE the campaign row is written, so there is no id to nest
-- under yet. The school segment is what the policy enforces, and it is
-- re-derived from the session rather than trusted from the path.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'communication-attachments',
  'communication-attachments',
  false,
  10485760, -- 10 MB. Email providers reject well below this; see the composer.
  array[
    'image/png', 'image/jpeg', 'image/webp',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain', 'text/csv'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

/* -------------------------------------------------------------------------- */
/* Policies — one tenant's files, readable by that tenant                     */
/* -------------------------------------------------------------------------- */

drop policy if exists communication_attachments_select on storage.objects;
create policy communication_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'communication-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );

drop policy if exists communication_attachments_insert on storage.objects;
create policy communication_attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'communication-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );

-- Deletion is how a composer takes a file back off a draft. Same scope.
drop policy if exists communication_attachments_delete on storage.objects;
create policy communication_attachments_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'communication-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );

/* -------------------------------------------------------------------------- */
/* What the campaign remembers about them                                     */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists attachments jsonb not null default '[]'::jsonb;

comment on column public.communications.attachments is
  'The files this campaign carries: [{"path":"<school>/<uuid>.pdf","name":'
  '"Fee circular.pdf","size":12345,"type":"application/pdf"}]. The PATH is '
  'stored, never a URL — a signed URL expires, and a stored one would rot into '
  'a broken link on exactly the archived campaign somebody is trying to check.';

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_public  boolean;
  v_school  uuid;
  v_comm    uuid;
  v_files   jsonb;
  v_policy  text;
begin
  ---------------------------------------------------------------------------
  -- The bucket must be PRIVATE. This is the whole point of the migration, and
  -- `on conflict do update` means a previously-public bucket of the same name
  -- would otherwise be silently reused.
  ---------------------------------------------------------------------------
  select public into v_public from storage.buckets where id = 'communication-attachments';
  if v_public is null then
    raise exception '0150: the attachments bucket was not created';
  end if;
  if v_public then
    raise exception '0150: the attachments bucket is PUBLIC — anybody with the URL could read it';
  end if;

  ---------------------------------------------------------------------------
  -- The policy must actually SCOPE BY SCHOOL.
  --
  -- The DDL above writes `objects.name` on purpose — 0124's lesson — but the
  -- catalog is not asserted to contain that string, because Postgres normalises
  -- the qualification away when there is nothing to disambiguate from. The chat
  -- policy keeps it only because it has an inner `conversations c` that could
  -- shadow it; this one has no inner query at all. Asserting the RENDERING
  -- would therefore fail for a policy that is perfectly correct, and would go on
  -- failing until somebody deleted the check — which is how a guard teaches
  -- people to ignore guards.
  --
  -- What is asserted instead is the property that matters: the expression reads
  -- the path's first folder AND compares it to this session's school. A policy
  -- missing either half is one that leaks across tenants.
  ---------------------------------------------------------------------------
  select qual into v_policy
    from pg_policies
   where tablename = 'objects' and policyname = 'communication_attachments_select';

  if v_policy is null then
    raise exception '0150: the select policy was not created';
  end if;

  if v_policy not like '%foldername%' then
    raise exception '0150: the select policy does not read the path''s school folder';
  end if;

  if v_policy not like '%current_school_id%' then
    raise exception '0150: the select policy does not scope to the caller''s school';
  end if;

  ---------------------------------------------------------------------------
  -- A campaign round-trips its file list, and an untouched one reads back as
  -- an empty array rather than null.
  ---------------------------------------------------------------------------
  select s.id into v_school from public.schools s limit 1;
  if v_school is null then
    raise notice '0150: no school to verify against; structure only';
    return;
  end if;

  insert into public.communications (school_id, title, body, channel, audience)
  values (v_school, '0150 verification', 'body', 'notice', 'all')
  returning id into v_comm;

  select attachments into v_files from public.communications where id = v_comm;
  if v_files is null or jsonb_typeof(v_files) <> 'array' or jsonb_array_length(v_files) <> 0 then
    raise exception '0150: a campaign with no files did not read back as an empty array';
  end if;

  update public.communications
     set attachments = '[{"path":"a/b.pdf","name":"Circular.pdf","size":12,"type":"application/pdf"}]'::jsonb
   where id = v_comm;

  select attachments into v_files from public.communications where id = v_comm;
  if jsonb_array_length(v_files) <> 1 or v_files -> 0 ->> 'name' <> 'Circular.pdf' then
    raise exception '0150: an attachment did not survive the round trip';
  end if;

  delete from public.communications where id = v_comm;

  raise notice '0150: verified — private bucket, qualified policy, attachments round-trip';
end $$;

notify pgrst, 'reload schema';
