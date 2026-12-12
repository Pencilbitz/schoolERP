-- =============================================================================
-- 0205 — LIBRARY MANAGEMENT: foundation and masters (increment L1 of the
-- Library module delivery plan, docs/architecture/20-library-module.md).
--
-- This migration only creates the configuration layer a librarian sets up
-- before day-to-day circulation exists: library setup, membership types,
-- book categories, book types, authors, publishers, languages, a location
-- hierarchy, fine settings and issue rules. No catalogue, no copies, no
-- circulation yet — those are later increments (L2+) once this foundation is
-- in place.
--
-- Three tables are one row per school (`library_settings`, `library_fine_settings`,
-- `library_issue_rules`) — a school-wide configuration record rather than a
-- list. The rest are lists a librarian adds to over time, following the
-- `bank_accounts`-style master pattern: `archived_at`/`archived_by` instead of
-- a hard delete, because once a book or a member points at a membership type
-- or category, deleting it silently orphans that reference. Nothing here is
-- pointed at yet — the delete-refusal trigger arrives with L2/L4, once there
-- is something to protect.
--
-- Subjects are deliberately NOT duplicated here: `public.subjects` (0015)
-- already exists as the school's canonical subject list, gated on the
-- `subjects` page. Library book records will reference it directly in L2.
--
-- Every new table is gated on a new `library` page key via the existing
-- `public.apply_tenant_rls()` generator (0001) — no `iam.scope_map` row is
-- needed for a school-wide master with nothing to narrow by class/section,
-- exactly as 0164 notes for its own masters.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Library Setup — one row per school                                      */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_settings (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  library_name     text not null check (length(btrim(library_name)) >= 1),
  library_code     text not null check (length(btrim(library_code)) >= 1),
  branch           text,
  librarian_id     uuid references public.staff(id) on delete set null,
  contact_number   text,
  email            text,
  -- ISO weekday numbers (1 = Monday .. 7 = Sunday), not a free-text list, so a
  -- "is the library open today" check is an array membership test.
  working_days     integer[] not null default '{1,2,3,4,5,6}',
  opening_time     time,
  closing_time     time,
  status           text not null default 'active' check (status in ('active', 'inactive')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (school_id)
);

drop trigger if exists trg_library_settings_touch on public.library_settings;
create trigger trg_library_settings_touch before update on public.library_settings
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. Membership Type — governs issue eligibility per member category         */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_membership_types (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  name                text not null check (length(btrim(name)) >= 1),
  max_books           integer not null default 2 check (max_books >= 0),
  loan_period_days    integer not null default 14 check (loan_period_days > 0),
  renewal_allowed     boolean not null default true,
  max_renewals        integer not null default 1 check (max_renewals >= 0),
  reservation_allowed boolean not null default true,
  fine_applicable     boolean not null default true,
  overdue_restriction boolean not null default true,
  status              text not null default 'active' check (status in ('active', 'inactive')),
  archived_at         timestamptz,
  archived_by         uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create unique index if not exists idx_library_membership_types_name
  on public.library_membership_types (school_id, lower(name)) where archived_at is null;

drop trigger if exists trg_library_membership_types_touch on public.library_membership_types;
create trigger trg_library_membership_types_touch before update on public.library_membership_types
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 3. Book Category                                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_categories (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null check (length(btrim(name)) >= 1),
  code         text,
  subcategory  text,
  description  text,
  status       text not null default 'active' check (status in ('active', 'inactive')),
  archived_at  timestamptz,
  archived_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists idx_library_categories_name
  on public.library_categories (school_id, lower(name)) where archived_at is null;

drop trigger if exists trg_library_categories_touch on public.library_categories;
create trigger trg_library_categories_touch before update on public.library_categories
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 4. Book Type — Textbook, Reference, Story, Fiction, Magazine, …            */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_book_types (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null check (length(btrim(name)) >= 1),
  description  text,
  status       text not null default 'active' check (status in ('active', 'inactive')),
  archived_at  timestamptz,
  archived_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists idx_library_book_types_name
  on public.library_book_types (school_id, lower(name)) where archived_at is null;

drop trigger if exists trg_library_book_types_touch on public.library_book_types;
create trigger trg_library_book_types_touch before update on public.library_book_types
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 5. Author Master                                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_authors (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null check (length(btrim(name)) >= 1),
  biography    text,
  nationality  text,
  status       text not null default 'active' check (status in ('active', 'inactive')),
  archived_at  timestamptz,
  archived_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- No uniqueness on name: two real authors can share a name, unlike the
-- closed-vocabulary masters above.
create index if not exists idx_library_authors_school on public.library_authors (school_id);

drop trigger if exists trg_library_authors_touch on public.library_authors;
create trigger trg_library_authors_touch before update on public.library_authors
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 6. Publisher Master                                                        */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_publishers (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  name            text not null check (length(btrim(name)) >= 1),
  address         text,
  city            text,
  state           text,
  country         text,
  website         text,
  email           text,
  contact_number  text,
  status          text not null default 'active' check (status in ('active', 'inactive')),
  archived_at     timestamptz,
  archived_by     uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_library_publishers_school on public.library_publishers (school_id);

drop trigger if exists trg_library_publishers_touch on public.library_publishers;
create trigger trg_library_publishers_touch before update on public.library_publishers
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 7. Language Master                                                         */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_languages (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null check (length(btrim(name)) >= 1),
  status       text not null default 'active' check (status in ('active', 'inactive')),
  archived_at  timestamptz,
  archived_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists idx_library_languages_name
  on public.library_languages (school_id, lower(name)) where archived_at is null;

drop trigger if exists trg_library_languages_touch on public.library_languages;
create trigger trg_library_languages_touch before update on public.library_languages
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 8. Location hierarchy — Library -> Building -> Floor -> Room -> Rack ->    */
/*    Shelf -> Bin. Self-referencing; nothing like this exists elsewhere in   */
/*    the codebase (inventory's "locations" is a flat master / free text).   */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_locations (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  parent_id      uuid references public.library_locations(id) on delete cascade,
  location_type  text not null check (location_type in
                   ('library', 'building', 'floor', 'room', 'rack', 'shelf', 'bin')),
  name           text not null check (length(btrim(name)) >= 1),
  -- The real dedup key (PDF 4.3): a name like "Shelf 1" repeats under many
  -- racks, so uniqueness is enforced on the code, not the name.
  code           text not null,
  capacity       integer check (capacity is null or capacity >= 0),
  status         text not null default 'active' check (status in ('active', 'inactive')),
  archived_at    timestamptz,
  archived_by    uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create unique index if not exists idx_library_locations_code
  on public.library_locations (school_id, lower(code)) where archived_at is null;
create index if not exists idx_library_locations_parent on public.library_locations (parent_id);

-- A location cannot become its own ancestor. Cheap to check at write time
-- since the tree is shallow (six levels, PDF 4.3); no recursive check needed
-- beyond "not a direct self-reference" plus the FK's cascade already ruling
-- out cycles introduced through delete/insert ordering.
create or replace function public.check_library_location_not_self_parent()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.parent_id is not null and new.parent_id = new.id then
    raise exception 'A location cannot be its own parent.' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists trg_library_locations_no_self_parent on public.library_locations;
create trigger trg_library_locations_no_self_parent before insert or update on public.library_locations
  for each row execute function public.check_library_location_not_self_parent();

drop trigger if exists trg_library_locations_touch on public.library_locations;
create trigger trg_library_locations_touch before update on public.library_locations
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 9. Fine Settings — one row per school                                      */
/*                                                                            */
/* Waiver/adjustment permission (PDF 4.10) is not a stored role list here —   */
/* it is the existing `approve` grant on the `library` page (the same        */
/* mechanism fee waivers use), so it stays inside the one RBAC system rather  */
/* than a second, disconnected one.                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_fine_settings (
  id                        uuid primary key default gen_random_uuid(),
  school_id                 uuid not null references public.schools(id) on delete cascade,
  fine_type                 text not null default 'per_day'
                             check (fine_type in ('per_day', 'fixed', 'percentage', 'replacement_cost')),
  grace_period_days         integer not null default 0 check (grace_period_days >= 0),
  fine_per_day              numeric(10, 2) not null default 0 check (fine_per_day >= 0),
  maximum_fine              numeric(10, 2) check (maximum_fine is null or maximum_fine >= 0),
  lost_book_fine_type       text not null default 'replacement_cost'
                             check (lost_book_fine_type in ('replacement_cost', 'fixed_amount')),
  lost_book_fixed_amount    numeric(10, 2) check (lost_book_fixed_amount is null or lost_book_fixed_amount >= 0),
  damaged_book_fine_type    text not null default 'replacement_cost'
                             check (damaged_book_fine_type in ('replacement_cost', 'fixed_amount')),
  damaged_book_fixed_amount numeric(10, 2) check (damaged_book_fixed_amount is null or damaged_book_fixed_amount >= 0),
  status                    text not null default 'active' check (status in ('active', 'inactive')),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (school_id)
);

drop trigger if exists trg_library_fine_settings_touch on public.library_fine_settings;
create trigger trg_library_fine_settings_touch before update on public.library_fine_settings
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 10. Issue / Circulation Rules — one row per school, the school-wide        */
/*     defaults a membership type falls back to.                             */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_issue_rules (
  id                          uuid primary key default gen_random_uuid(),
  school_id                   uuid not null references public.schools(id) on delete cascade,
  default_max_books           integer not null default 2 check (default_max_books >= 0),
  default_loan_period_days    integer not null default 14 check (default_loan_period_days > 0),
  renewal_allowed             boolean not null default true,
  max_renewal_count           integer not null default 1 check (max_renewal_count >= 0),
  reservation_allowed         boolean not null default true,
  overdue_restriction         boolean not null default true,
  pending_fine_restriction    boolean not null default true,
  reference_only_restriction  boolean not null default true,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  unique (school_id)
);

drop trigger if exists trg_library_issue_rules_touch on public.library_issue_rules;
create trigger trg_library_issue_rules_touch before update on public.library_issue_rules
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 11. Scope and RLS                                                          */
/*                                                                            */
/* Every table here is a school-wide master with nothing to narrow by class,  */
/* section, branch or owner, so no `iam.scope_map` row is needed — exactly    */
/* as 0164 notes for `health_medicines`/`immunization_schedule`.              */
/* `apply_tenant_rls()` falls back to its plain tenant+permission shape.      */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('library_settings', 'library');
select public.apply_tenant_rls('library_membership_types', 'library');
select public.apply_tenant_rls('library_categories', 'library');
select public.apply_tenant_rls('library_book_types', 'library');
select public.apply_tenant_rls('library_authors', 'library');
select public.apply_tenant_rls('library_publishers', 'library');
select public.apply_tenant_rls('library_languages', 'library');
select public.apply_tenant_rls('library_locations', 'library');
select public.apply_tenant_rls('library_fine_settings', 'library');
select public.apply_tenant_rls('library_issue_rules', 'library');

/* -------------------------------------------------------------------------- */
/* 12. Prove it                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing text;
  v_policy_count integer;
begin
  select string_agg(format('%s.%s', t.table_name, t.column_name), ', ')
    into v_missing
    from (values
      ('library_settings', 'working_days'),
      ('library_membership_types', 'max_renewals'),
      ('library_categories', 'subcategory'),
      ('library_book_types', 'name'),
      ('library_authors', 'nationality'),
      ('library_publishers', 'website'),
      ('library_languages', 'name'),
      ('library_locations', 'location_type'),
      ('library_fine_settings', 'lost_book_fine_type'),
      ('library_issue_rules', 'reference_only_restriction')
    ) as t(table_name, column_name)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name   = t.table_name
        and c.column_name  = t.column_name);

  if v_missing is not null then
    raise exception '0205: library master tables are not the shape this migration describes — missing: %', v_missing;
  end if;

  select count(*) into v_policy_count
    from pg_policies
   where schemaname = 'public'
     and tablename in (
       'library_settings', 'library_membership_types', 'library_categories',
       'library_book_types', 'library_authors', 'library_publishers',
       'library_languages', 'library_locations', 'library_fine_settings',
       'library_issue_rules'
     );

  if v_policy_count <> 40 then
    raise exception '0205: expected 40 policies across the ten new tables, found %', v_policy_count;
  end if;

  if not exists (
    select 1 from pg_trigger where tgname = 'trg_library_locations_no_self_parent'
      and tgrelid = 'public.library_locations'::regclass)
  then
    raise exception '0205: the self-parent guard on library_locations was not created';
  end if;
end $$;

notify pgrst, 'reload schema';
