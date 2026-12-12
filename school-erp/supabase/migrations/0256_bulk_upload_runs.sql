-- =============================================================================
-- 0256 — Who loaded that file, and what was in it.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- The bulk upload could write three thousand student records in one press and
-- leave behind no record that it had happened. The screen said "2,860 created"
-- to the person who pressed it, and to nobody else, ever. A week later the
-- questions a school actually asks — who loaded Grade 6, why do forty children
-- have the same guardian phone, what did the file we imported on Tuesday
-- actually say — had no answer anywhere in the product.
--
-- Not an audit table for its own sake. The specific, repeated, expensive case
-- is a clerk who imported the wrong version of a file and wants to see it
-- again: the sheet as uploaded, byte for byte, not a reconstruction from the
-- rows that survived. So the file itself is kept, not just a summary of it.
--
-- ── Why the workbook is kept and not the parsed rows ───────────────────────
-- Storing the parsed payload would store what the importer understood, which
-- is exactly the thing in doubt when somebody is investigating an import. The
-- original workbook is the school's own evidence: their column headings, their
-- spelling, the row that turned out to be blank. It is also what they need to
-- correct and re-upload, which a parsed payload could never give back.
--
-- ── One table for both forms ───────────────────────────────────────────────
-- `form` says students or staff, and the RLS gates on it per row: a clerk who
-- holds `students` and not `staff` sees the student imports and not the staff
-- ones. That is why this is not `apply_tenant_rls`, which takes one module for
-- the whole table.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create table if not exists public.bulk_upload_runs (
  id                   uuid primary key default gen_random_uuid(),
  school_id            uuid not null references public.schools(id) on delete cascade,
  -- Students are filed under a year and staff are not, so this is nullable and
  -- is what the history list filters on when the sidebar year changes.
  academic_session_id  uuid references public.academic_sessions(id) on delete set null,

  form                 text not null check (form in ('student', 'staff')),
  mode                 text not null check (mode in ('add', 'update')),

  -- The file as it was uploaded. `file_path` is the object key in the
  -- `bulk-uploads` bucket; a signed URL is minted per download, never stored.
  file_name            text not null,
  file_path            text,
  file_size            integer,

  total_rows           integer not null default 0,
  created_count        integer not null default 0,
  updated_count        integer not null default 0,
  -- Rows the database refused after validation had passed them.
  failed_count         integer not null default 0,
  -- Rows validation rejected, which were never attempted.
  skipped_count        integer not null default 0,
  -- Rows written carrying a warning — a repeated mobile number, most often.
  flagged_count        integer not null default 0,

  -- `set null` rather than cascade: a member of staff leaving does not unmake
  -- the import they ran, and a history that deletes itself when somebody
  -- resigns is not a history.
  uploaded_by          uuid references public.profiles(id) on delete set null,
  -- Denormalised on purpose. The name is read on a list that must still say
  -- who ran the import after the profile is gone, which is the case the row
  -- above cannot answer.
  uploaded_by_name     text,

  created_at           timestamptz not null default now()
);

create index if not exists idx_bulk_runs_school
  on public.bulk_upload_runs (school_id, form, created_at desc);

comment on table public.bulk_upload_runs is
  'One row per bulk import that wrote something, with the uploaded workbook '
  'kept in the bulk-uploads bucket — see 0256.';

/* -------------------------------------------------------------------------- */
/* Who may read it                                                            */
/*                                                                            */
/* Per row, on the module the row belongs to. A clerk holding `students` sees  */
/* the student imports; the same clerk sees no staff import, because a staff   */
/* file's row counts are staff data.                                          */
/*                                                                            */
/* No update and no delete policy at all: a history that can be edited is not  */
/* one. Rows go when the school does, by the cascade above.                    */
/* -------------------------------------------------------------------------- */

alter table public.bulk_upload_runs enable row level security;

drop policy if exists bulk_upload_runs_select on public.bulk_upload_runs;
create policy bulk_upload_runs_select on public.bulk_upload_runs for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access(case when form = 'student' then 'students' else 'staff' end, false))
  );

drop policy if exists bulk_upload_runs_insert on public.bulk_upload_runs;
create policy bulk_upload_runs_insert on public.bulk_upload_runs for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_access(case when form = 'student' then 'students' else 'staff' end, true))
  );

/* -------------------------------------------------------------------------- */
/* The bucket                                                                 */
/*                                                                            */
/* Same playbook as 0150, 0218 and 0220: private, objects keyed               */
/* `{school_id}/{uuid}.xlsx`, the school segment re-derived from the session   */
/* in the policy rather than trusted from the path, and every reference        */
/* written `objects.name` (0124's shadowing lesson).                          */
/*                                                                            */
/* The size limit is deliberately generous: MAX_ROWS is 5,000 and a 5,000-row  */
/* workbook with data validation on forty columns is a few megabytes.          */
/* -------------------------------------------------------------------------- */

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'bulk-uploads',
  'bulk-uploads',
  false,
  26214400, -- 25 MB
  array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.macroEnabled.12',
    'application/vnd.ms-excel',
    'application/octet-stream'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Read: anyone in the school who may see either module's imports. The row's
-- own policy has already decided whether the run is visible; this is the
-- coarser gate that stops an object being fetched by path alone.
drop policy if exists bulk_uploads_select on storage.objects;
create policy bulk_uploads_select on storage.objects for select to authenticated
  using (
    bucket_id = 'bulk-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('students', false))
      or (select public.can_access('staff', false))
    )
  );

drop policy if exists bulk_uploads_insert on storage.objects;
create policy bulk_uploads_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'bulk-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('students', true))
      or (select public.can_access('staff', true))
    )
  );

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'bulk_upload_runs'
       and column_name = 'flagged_count')
  then
    raise exception '0256: bulk_upload_runs is missing flagged_count';
  end if;

  if not exists (select 1 from storage.buckets where id = 'bulk-uploads') then
    raise exception '0256: the bulk-uploads bucket was not created';
  end if;
end $$;
