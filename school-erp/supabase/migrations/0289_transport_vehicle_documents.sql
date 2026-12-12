-- =============================================================================
-- 0289 — TRANSPORT VEHICLE DOCUMENTS: the file, and the warning before the date
--
-- 0182 gave a compliance document a number and two dates. It did not give it
-- the thing the RTO asks to see — the scan — and it did not give the office a
-- way to be told before a certificate lapses rather than after.
--
-- Both gaps are the same gap. A bus with lapsed insurance must not leave the
-- gate; "expired" is therefore not a state a school should ever discover, it
-- is a state a school should have been warned about weeks earlier. So the row
-- now carries:
--
--   * the file itself, in a private bucket, addressed by path;
--   * `reminder_days`, how much notice THIS document wants — an insurance
--     renewal is a morning's work and 15 days is plenty, a fitness certificate
--     means booking an inspection slot and wants 60;
--   * `remind_from`, generated, so "which documents are due a nudge today" is
--     an indexed date comparison and not a per-row calculation.
--
-- `reminder_days` is per-document rather than a school-wide setting because
-- the lead time is a property of the renewal, not of the school.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The columns                                                             */
/* -------------------------------------------------------------------------- */

alter table public.transport_compliance_documents
  -- The storage PATH inside `transport-docs`, not a URL: the bucket is private
  -- and every view mints its own signed link, so a URL stored here would be a
  -- link that rots.
  add column if not exists file_path     text,
  add column if not exists file_name     text,
  add column if not exists file_size     integer check (file_size is null or file_size >= 0),
  add column if not exists file_mime     text,
  add column if not exists reminder_days integer not null default 30,
  add column if not exists notes         text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.transport_compliance_documents'::regclass
      and conname  = 'transport_compliance_reminder_days'
  ) then
    alter table public.transport_compliance_documents
      add constraint transport_compliance_reminder_days
      check (reminder_days between 0 and 365);
  end if;
end $$;

-- The date the office should start being told. Generated, because a stored
-- copy that something has to remember to update is the same bug as the stored
-- `status` column the dashboard already refuses to trust.
alter table public.transport_compliance_documents
  add column if not exists remind_from date
  generated always as (expiry_date - reminder_days) stored;

comment on column public.transport_compliance_documents.reminder_days is
  'Days of notice this renewal wants. 30 unless the school says otherwise.';
comment on column public.transport_compliance_documents.remind_from is
  'expiry_date - reminder_days. The first day this document is worth a nudge.';
comment on column public.transport_compliance_documents.file_path is
  'Path inside the private transport-docs bucket. Signed per view, never stored as a URL.';

/* -------------------------------------------------------------------------- */
/* 2. The two questions asked of this table, indexed                          */
/* -------------------------------------------------------------------------- */

-- "What expires soon?" — the vehicle and driver detail screens.
create index if not exists idx_transport_compliance_expiry
  on public.transport_compliance_documents (school_id, expiry_date);

-- "What needs a nudge today?" — the reminder sweep, which reads
-- `remind_from <= current_date`, so the index has to be on the generated column.
create index if not exists idx_transport_compliance_remind_from
  on public.transport_compliance_documents (school_id, remind_from);

-- "Which of this bus's papers are in order?" — the vehicle list's health chip.
create index if not exists idx_transport_compliance_owner
  on public.transport_compliance_documents (school_id, owner_type, owner_id);

/* -------------------------------------------------------------------------- */
/* 3. Status, computed rather than remembered                                 */
/* -------------------------------------------------------------------------- */

-- The band a document is in TODAY. Not a generated column and not a trigger:
-- both would need something to write to the row on the morning a certificate
-- lapses, and nothing does. Callers that want the band ask for it.
create or replace function public.transport_document_band(
  p_expiry_date   date,
  p_reminder_days integer default 30
)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select case
    when p_expiry_date < current_date then 'expired'
    when p_expiry_date <= current_date + coalesce(p_reminder_days, 30) then 'expiring_soon'
    else 'valid'
  end;
$$;

comment on function public.transport_document_band(date, integer) is
  'valid | expiring_soon | expired, against today. The stored status column is a cache; this is the truth.';

grant execute on function public.transport_document_band(date, integer) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. The bucket                                                              */
/* -------------------------------------------------------------------------- */

-- Private. A vehicle's RC and insurance cover carry the school's registration
-- details and the insurer's policy number; they are not public documents just
-- because they are not a child's.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'transport-docs',
  'transport-docs',
  false,
  10485760, -- 10 MB
  array[
    'application/pdf',
    'image/png', 'image/jpeg', 'image/jpg', 'image/webp'
  ]
)
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Every object is addressed `{school_id}/…`, so the tenant guard is the first
-- folder segment re-derived from the session rather than trusted from the path
-- the browser sent.
drop policy if exists transport_docs_select on storage.objects;
create policy transport_docs_select on storage.objects for select to authenticated
  using (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', false))
  );

drop policy if exists transport_docs_insert on storage.objects;
create policy transport_docs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', true))
  );

drop policy if exists transport_docs_update on storage.objects;
create policy transport_docs_update on storage.objects for update to authenticated
  using (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', true))
  );

drop policy if exists transport_docs_delete on storage.objects;
create policy transport_docs_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', true))
  );

/* -------------------------------------------------------------------------- */
/* 5. Verification                                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_public boolean;
  v_band   text;
begin
  select public into v_public from storage.buckets where id = 'transport-docs';
  if v_public is null then
    raise exception '0289: the transport-docs bucket was not created';
  end if;
  if v_public then
    raise exception '0289: transport-docs must be private — signed links only';
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name   = 'transport_compliance_documents'
      and column_name  = 'remind_from'
  ) then
    raise exception '0289: remind_from was not added';
  end if;

  -- A document expiring in 10 days with 30 days of notice is already loud.
  select public.transport_document_band(current_date + 10, 30) into v_band;
  if v_band <> 'expiring_soon' then
    raise exception '0289: band for a document 10 days out read %, expected expiring_soon', v_band;
  end if;

  -- The same document, if the school only wants a week's notice, is still quiet.
  select public.transport_document_band(current_date + 10, 7) into v_band;
  if v_band <> 'valid' then
    raise exception '0289: band with a 7-day lead read %, expected valid', v_band;
  end if;

  select public.transport_document_band(current_date - 1, 30) into v_band;
  if v_band <> 'expired' then
    raise exception '0289: band for yesterday read %, expected expired', v_band;
  end if;
end $$;

notify pgrst, 'reload schema';
