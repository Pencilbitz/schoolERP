-- =============================================================================
-- 0060 — EVERY ROLE GETS ITS STABLE CODE, INCLUDING THE ONES CREATED FROM NOW ON.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- 0018 added `roles.code`, backfilled it by slugifying `name`, and made it
-- `not null`. It backfilled the rows that existed. Nothing was taught to fill
-- it for rows created afterwards, and the column has no default — so every
-- insert into `roles` that does not name `code` has failed since that migration
-- ran, with:
--
--     null value in column "code" of relation "roles" violates not-null
--
-- Two paths do exactly that, and both are broken today:
--
--   * `seed_school_defaults()` (0009) creates Administrator, Teacher, Front
--     Desk and Accountant for a new tenant. It runs from an AFTER INSERT
--     trigger on `schools`, so the failure propagates: **creating a school
--     fails outright.** The platform cannot onboard anybody.
--
--   * `createRole` in src/features/access/actions.ts inserts whatever the
--     roles dialog collected, which is name and description. **Adding a role
--     from Settings → Roles fails**, showing the raw Postgres sentence above.
--
-- Neither was noticed because the seeded demo school and its four roles predate
-- 0018: every existing tenant already had its codes, and nothing in the normal
-- run of using the app creates a school or a role.
--
-- ── Why a trigger and not a fix to the two callers ─────────────────────────
-- Because there are two callers TODAY. `code` exists so that seeds, templates
-- and grants can reference a role across tenants — it is an invariant of the
-- table, not a field a form should have to remember, and the next caller would
-- forget it too. 0018 asserted the invariant with `not null` and left nothing
-- to maintain it; this is the missing half.
--
-- A caller that DOES supply a code still wins: the trigger only fills a blank.
-- =============================================================================

create or replace function public.roles_default_code()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_base text;
  v_code text;
  v_n    int := 1;
begin
  if new.code is not null and btrim(new.code) <> '' then
    return new;
  end if;

  -- The same slug 0018 backfilled with, so a role created today and the same
  -- role created before that migration end up with the same code.
  v_base := btrim(regexp_replace(lower(btrim(new.name)), '[^a-z0-9]+', '_', 'g'), '_');
  if v_base = '' then
    v_base := 'role';
  end if;

  -- Names are unique per tenant, but slugs are not: "Front Desk" and
  -- "Front-Desk" collapse to the same thing. 0018 disambiguated its backfill
  -- the same way rather than failing, and so does this.
  v_code := v_base;
  while exists (
    select 1 from public.roles r
     where r.school_id = new.school_id and r.code = v_code
  ) loop
    v_n := v_n + 1;
    v_code := v_base || '_' || v_n;
  end loop;

  new.code := v_code;
  return new;
end $$;

drop trigger if exists trg_roles_default_code on public.roles;
create trigger trg_roles_default_code before insert on public.roles
  for each row execute function public.roles_default_code();

-- -----------------------------------------------------------------------------
-- Self-verification.
--
-- Behavioural, and safe to be: this asserts the exact thing that is broken, and
-- it does it by creating a school — which is the path that fails. If the fix
-- does not work, the migration does not apply.
--
-- Kept short on purpose. `supabase db push` swallows the message a failing
-- do-block raises and reports only a statement number, so a long block here is
-- an afternoon of guessing which assertion broke.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_roles  int;
  v_codes  text;
begin
  insert into public.schools (name, code) values ('ZZ 0060 probe', 'zz-0060-probe')
    returning id into v_school;

  select count(*), string_agg(code, ',' order by code)
    into v_roles, v_codes
    from public.roles where school_id = v_school;

  delete from public.schools where id = v_school;

  if v_roles <> 4 then
    raise exception '0060: a new school got % roles, expected 4', v_roles;
  end if;
  if v_codes <> 'accountant,administrator,front_desk,teacher' then
    raise exception '0060: unexpected role codes: %', v_codes;
  end if;
end $$;

notify pgrst, 'reload schema';
