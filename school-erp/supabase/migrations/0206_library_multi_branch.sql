-- =============================================================================
-- 0206 — LIBRARY MANAGEMENT: a school may run more than one library.
--
-- 0205 modelled "Library Setup" as one row per school — the PDF's own
-- §4.1 screen, read literally. A school that runs a separate junior-section
-- and senior-section library (or multiple campuses) needs more than one, so
-- `library_settings` becomes `libraries`: a proper archivable master, like
-- every other list in this module, instead of a singleton.
--
-- Membership Types, Fine Settings and Issue Rules stay school-wide, by
-- explicit decision: one policy applies across every library a school runs,
-- rather than each library configuring its own. Only two things become
-- per-library:
--   * `libraries` itself (was `library_settings`) — now a list.
--   * `library_locations` — the Building/Floor/Rack tree is rooted under a
--     specific physical library, so `location_type = 'library'` (a location
--     standing in for the library itself) is removed and replaced by a real
--     `library_id` column every location belongs to. Two libraries may now
--     each have their own "Rack 1" with the same code, so the code-uniqueness
--     index is scoped to `(school_id, library_id)`, not `school_id` alone.
--
-- The one existing row every live school already has (this module shipped
-- days ago) survives the rename untouched — `alter table rename` preserves
-- data; nothing here drops or recreates a row.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. library_settings -> libraries: a list, not a singleton                 */
/* -------------------------------------------------------------------------- */

alter table public.library_settings rename to libraries;

alter table public.libraries
  drop constraint if exists library_settings_school_id_key;

alter table public.libraries
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references public.profiles(id) on delete set null;

-- The real dedup key, matching every other master in this module: a code can
-- be reused once retired, so uniqueness excludes archived rows.
create unique index if not exists idx_libraries_code
  on public.libraries (school_id, lower(library_code)) where archived_at is null;

alter trigger trg_library_settings_touch on public.libraries rename to trg_libraries_touch;

-- Policy names carry the old table name and would otherwise sit alongside a
-- freshly generated set with new names, doubling the grant. Drop by the name
-- `apply_tenant_rls` originally gave them, then regenerate under the new one.
drop policy if exists library_settings_select on public.libraries;
drop policy if exists library_settings_insert on public.libraries;
drop policy if exists library_settings_update on public.libraries;
drop policy if exists library_settings_delete on public.libraries;

select public.apply_tenant_rls('libraries', 'library');

/* -------------------------------------------------------------------------- */
/* 2. library_locations: rooted under a specific library                     */
/* -------------------------------------------------------------------------- */

-- Safe as NOT NULL with no backfill: this module shipped days ago and no
-- school has created a location yet (verified against the live database
-- before writing this migration, not assumed).
alter table public.library_locations
  add column if not exists library_id uuid references public.libraries(id) on delete cascade;

alter table public.library_locations
  alter column library_id set not null;

create index if not exists idx_library_locations_library on public.library_locations (library_id);

-- 'library' is retired as a location type: the library itself is now
-- `libraries`, not a node at the top of its own tree.
alter table public.library_locations
  drop constraint if exists library_locations_location_type_check;
alter table public.library_locations
  add constraint library_locations_location_type_check
  check (location_type in ('building', 'floor', 'room', 'rack', 'shelf', 'bin'));

-- A code is unique within a library, not across the whole school — two
-- libraries may each number their own "R01-S02".
drop index if exists idx_library_locations_code;
create unique index if not exists idx_library_locations_code
  on public.library_locations (school_id, library_id, lower(code)) where archived_at is null;

/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_policy_count integer;
begin
  if not exists (
    select 1 from information_schema.tables
     where table_schema = 'public' and table_name = 'libraries')
  then
    raise exception '0206: libraries table does not exist after rename';
  end if;

  if exists (
    select 1 from information_schema.tables
     where table_schema = 'public' and table_name = 'library_settings')
  then
    raise exception '0206: library_settings still exists — rename did not take';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'libraries' and column_name = 'archived_at')
  then
    raise exception '0206: libraries.archived_at is missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'library_locations' and column_name = 'library_id')
  then
    raise exception '0206: library_locations.library_id is missing';
  end if;

  if exists (
    select 1 from pg_constraint
     where conname = 'library_locations_location_type_check'
       and pg_get_constraintdef(oid) like '%''library''%')
  then
    raise exception '0206: library_locations.location_type still allows the retired ''library'' value';
  end if;

  select count(*) into v_policy_count
    from pg_policies
   where schemaname = 'public' and tablename = 'libraries';

  if v_policy_count <> 4 then
    raise exception '0206: expected 4 policies on libraries, found %', v_policy_count;
  end if;
end $$;

notify pgrst, 'reload schema';
