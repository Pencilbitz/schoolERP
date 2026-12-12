-- =============================================================================
-- 0218 — LIBRARY MANAGEMENT: Digital Library (increment L12b of the Library
-- delivery plan, docs/architecture/20-library-module.md).
--
-- The brief's §27 (E-books, PDFs, Study Material, Videos, External Resources;
-- upload / preview / download; class- and member-based access). §5.14's
-- "Digital Available / E-book File / E-book URL" fields on the book were
-- deferred here by L2 (0207's own note). This does NOT add them back onto
-- `library_books` — a digital resource is its own thing with its own access
-- rules and its own lifecycle, and is *optionally* linked to a catalogued
-- title (`book_id`), the same way an attachment links to a campaign in 0150
-- rather than becoming a column on it.
--
-- ── File storage: a private bucket, path stored not URL ───────────────────
-- Straight from 0150's playbook (communication attachments) and 0113's (chat):
-- a private `library-digital` bucket, objects keyed `{school_id}/{uuid}.{ext}`,
-- the school segment re-derived from the session in the policy rather than
-- trusted from the path, and the RESOURCE ROW stores the path — a signed URL
-- is minted per request and expires, a stored one rots into a broken link on
-- the archived resource somebody is trying to open. Every reference is written
-- `objects.name` (0124's lesson — an unqualified `name` binds to a column an
-- inner table gains later).
--
-- ── Access: staff via the `library` grant, families via one extra policy ──
-- The table takes `apply_tenant_rls`'s legacy shape for staff CRUD, exactly
-- like every other library master. A SECOND, additive permissive SELECT
-- policy lets a `parent_library`-granted portal login read a *published*
-- resource whose class list includes one of the login's children (or that is
-- shared with everyone). Postgres OR's permissive policies, so this widens
-- read for families without touching the staff path — the same technique
-- 0213 used to let `library`-only staff read supplier names.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The resource
-- -----------------------------------------------------------------------------
create table if not exists public.library_digital_resources (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,

  title          text not null check (length(btrim(title)) >= 1),
  description    text,
  resource_type  text not null check (resource_type in
                   ('ebook', 'pdf', 'study_material', 'reference', 'video', 'external_link')),

  -- Optional link to a catalogued title. `set null` — un-cataloguing a book
  -- must not delete the study material attached to it.
  book_id        uuid references public.library_books(id) on delete set null,

  -- A resource is EITHER an uploaded file in the bucket OR an external link.
  -- The check enforces "at least one"; the app enforces "exactly one" in the
  -- form, which is a friendlier place to say so.
  file_path      text,
  file_name      text,
  file_size      bigint,
  mime_type      text,
  external_url   text,

  -- Who may see it. `access_scope = 'all'` ignores `class_ids`; `'class'`
  -- limits it to students whose `students.class_id` is in the list.
  access_scope   text not null default 'all' check (access_scope in ('all', 'class')),
  class_ids      uuid[] not null default '{}',
  -- Which member kind the portal shows it to. The portal is students/guardians,
  -- so 'staff' effectively means "staff app only" until a staff portal exists.
  audience       text not null default 'all' check (audience in ('all', 'students', 'staff')),

  published      boolean not null default true,

  archived_at    timestamptz,
  archived_by    uuid references public.profiles(id) on delete set null,
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint library_digital_resources_has_source
    check (file_path is not null or external_url is not null)
);

create index if not exists idx_library_digital_resources_school
  on public.library_digital_resources (school_id) where archived_at is null;
create index if not exists idx_library_digital_resources_book
  on public.library_digital_resources (book_id) where book_id is not null;
create index if not exists idx_library_digital_resources_class
  on public.library_digital_resources using gin (class_ids);

drop trigger if exists trg_library_digital_resources_touch on public.library_digital_resources;
create trigger trg_library_digital_resources_touch
  before update on public.library_digital_resources
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 2. RLS — staff CRUD (legacy shape) + one additive family read
-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('library_digital_resources', 'library');

drop policy if exists library_digital_resources_portal_select
  on public.library_digital_resources;
create policy library_digital_resources_portal_select
  on public.library_digital_resources for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('parent_library', false))
    and published
    and archived_at is null
    and audience in ('all', 'students')
    and (
      access_scope = 'all'
      or exists (
        select 1 from public.students st
        where st.id = any((select iam.guardian_student_ids())::uuid[])
          and st.class_id = any(library_digital_resources.class_ids)
      )
    )
  );


-- -----------------------------------------------------------------------------
-- 3. The bucket
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'library-digital',
  'library-digital',
  false,
  52428800, -- 50 MB
  array[
    'application/pdf',
    'application/epub+zip',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/png', 'image/jpeg', 'image/webp',
    'video/mp4', 'video/webm',
    'audio/mpeg',
    'text/plain'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Read: anyone in the school. A portal login mints a signed URL through its
-- own client, so this policy is what that mint checks — and access to the
-- RESOURCE ROW (which is what actually gates a family) is decided by the table
-- policy above before the app ever asks for a URL. Same design as 0150.
drop policy if exists library_digital_select on storage.objects;
create policy library_digital_select on storage.objects for select to authenticated
  using (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );

-- Write: staff with the `library` edit grant only.
drop policy if exists library_digital_insert on storage.objects;
create policy library_digital_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );

drop policy if exists library_digital_update on storage.objects;
create policy library_digital_update on storage.objects for update to authenticated
  using (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );

drop policy if exists library_digital_delete on storage.objects;
create policy library_digital_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );


-- -----------------------------------------------------------------------------
-- 4. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_public  boolean;
  v_policy  text;
  v_school  uuid;
  v_id      uuid;
begin
  select public into v_public from storage.buckets where id = 'library-digital';
  if v_public is null then
    raise exception '0218: the library-digital bucket was not created';
  end if;
  if v_public then
    raise exception '0218: the library-digital bucket is PUBLIC — a study PDF would be world-readable';
  end if;

  select qual into v_policy from pg_policies
   where tablename = 'objects' and policyname = 'library_digital_select';
  if v_policy is null then
    raise exception '0218: the object select policy was not created';
  end if;
  if v_policy not like '%foldername%' or v_policy not like '%current_school_id%' then
    raise exception '0218: the object select policy does not scope by school folder';
  end if;

  select qual into v_policy from pg_policies
   where tablename = 'library_digital_resources'
     and policyname = 'library_digital_resources_portal_select';
  if v_policy is null then
    raise exception '0218: the family read policy was not created';
  end if;
  if v_policy not like '%parent_library%' then
    raise exception '0218: the family read policy is not gated on parent_library';
  end if;

  select id into v_school from public.schools limit 1;
  if v_school is null then
    raise notice '0218: no school to round-trip against; structure verified';
    return;
  end if;

  insert into public.library_digital_resources
    (school_id, title, resource_type, external_url)
  values (v_school, '0218 verification', 'external_link', 'https://example.org/x')
  returning id into v_id;

  delete from public.library_digital_resources where id = v_id;

  raise notice '0218: verified — private bucket, school-scoped object policy, family read policy, row round-trips';
end $$;

notify pgrst, 'reload schema';
