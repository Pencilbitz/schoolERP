-- =============================================================================
-- 0196 — a profile that belongs to a school implies a membership.
--
-- 0195 gave the database a membership table and backfilled it, but five places
-- in the application still create a school-bound profile directly:
--
--   features/platform/tenants/actions.ts   a new tenant's first administrator
--   features/staff/actions.ts              staff accounts
--   features/parents/actions.ts            parent logins        (no membership)
--   features/students/portal-actions.ts    student logins       (no membership)
--   features/super-admin/actions.ts        operators            (no membership)
--
-- Patching the two that matter would work until the sixth is written. Since the
-- rule is a property of the data — a profile with a school_id IS a membership of
-- that school — it belongs next to the data, where no future call site can
-- forget it.
--
-- ── Why this is safe against `activate_membership` ─────────────────────────
-- Switching schools UPDATEs the profile, so this fires on every switch. Both
-- writes are idempotent upserts of rows that already exist by then, and the
-- role attach is skipped unless the role really belongs to the school being
-- entered — the same rule `school_member_roles`' own trigger enforces, checked
-- here first so the switch cannot fail on a stale pointer.
-- =============================================================================

create or replace function public.profile_membership_sync()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member uuid;
begin
  -- Only staff-shaped accounts belong to a school. Operators have no school,
  -- and parent/student logins are scoped by their own tables, not by membership.
  if new.school_id is null or coalesce(new.role, '') not in ('admin', 'staff') then
    return new;
  end if;

  insert into public.school_members (user_id, school_id, coarse_role)
  values (new.id, new.school_id, new.role)
  on conflict (user_id, school_id)
    do update set coarse_role = excluded.coarse_role
  returning id into v_member;

  /*
   * Attach the profile's role, but only if it is a role OF THIS SCHOOL.
   *
   * `profiles.role_id` is a single FK with no school in it, so nothing stops it
   * pointing at another school's role. `school_member_roles` refuses such a row
   * — correctly — and an exception there would abort whatever wrote the profile,
   * including a sign-in. Checking first turns a failed switch into a skipped
   * attach, which is the weaker and safer failure.
   */
  if new.role_id is not null
     and exists (select 1 from public.roles r
                  where r.id = new.role_id and r.school_id = new.school_id) then
    insert into public.school_member_roles (member_id, role_id)
    values (v_member, new.role_id)
    on conflict do nothing;
  end if;

  return new;
end $$;

drop trigger if exists trg_profile_membership_sync on public.profiles;
create trigger trg_profile_membership_sync
  after insert or update of school_id, role, role_id on public.profiles
  for each row execute function public.profile_membership_sync();
