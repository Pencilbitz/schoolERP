-- =============================================================================
-- 0197 — a membership may be a parent's, not only a staff member's.
--
-- ── Reversing a decision 0195 made deliberately ────────────────────────────
-- 0195 wrote: "parent/student logins are scoped by their own tables, not by
-- membership", and excluded them. That was right for the case it had — a parent
-- belongs to a school through `guardians`, which already carries `school_id`.
--
-- It is wrong for the case that turned up next: one person who is STAFF at one
-- school and a PARENT at two others. `guardians` can already hold three rows for
-- one `profile_id`, so the parent side was never the blocker. `profiles` was:
-- it carries one `role`, and `landingFor()` reads that role to choose between
-- `/dashboard` and `/parent`. With a single role the same account cannot be a
-- teacher on Monday and a parent on Tuesday.
--
-- ── Why this is three lines and not a new table ────────────────────────────
-- 0195 already stores the coarse role PER MEMBERSHIP, and `activate_membership`
-- already copies it onto `profiles.role` when a school is entered. The only
-- thing standing in the way was a CHECK constraint that admitted 'admin' and
-- 'staff' and nothing else. Widen it and the mechanism that routes a staff
-- member to `/dashboard` routes a parent to `/parent` on the same code path,
-- because it is the same code path.
--
-- Students are deliberately still excluded. A student login is minted against a
-- `students` row and belongs to exactly one school by construction; nobody has
-- yet asked to be a pupil at two schools at once, and inventing the case would
-- mean guessing what it should mean for attendance and results.
-- =============================================================================

alter table public.school_members
  drop constraint if exists school_members_coarse_role_check;

alter table public.school_members
  add constraint school_members_coarse_role_check
  check (coarse_role in ('admin', 'staff', 'parent'));

comment on column public.school_members.coarse_role is
  'Copied onto profiles.role when this membership is activated, so landingFor() '
  'routes the session — admin/staff to the dashboard, parent to the portal.';

/* -------------------------------------------------------------------------- */
/* The sync trigger has to admit parents too                                  */
/*                                                                            */
/* 0196 skipped any profile whose role was not admin or staff, so the parent   */
/* accounts `features/parents/actions.ts` creates never grew a membership.     */
/* Same rule, one more role.                                                   */
/* -------------------------------------------------------------------------- */

create or replace function public.profile_membership_sync()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member uuid;
begin
  -- Students remain out: their school is fixed by the `students` row itself.
  if new.school_id is null or coalesce(new.role, '') not in ('admin', 'staff', 'parent') then
    return new;
  end if;

  insert into public.school_members (user_id, school_id, coarse_role)
  values (new.id, new.school_id, new.role)
  on conflict (user_id, school_id)
    do update set coarse_role = excluded.coarse_role
  returning id into v_member;

  -- Only a role OF THIS SCHOOL, for the reason 0196 sets out at length: a
  -- cross-school pointer would abort the write that carried it, sign-in included.
  if new.role_id is not null
     and exists (select 1 from public.roles r
                  where r.id = new.role_id and r.school_id = new.school_id) then
    insert into public.school_member_roles (member_id, role_id)
    values (v_member, new.role_id)
    on conflict do nothing;
  end if;

  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* Backfill the parent accounts that predate this                             */
/* -------------------------------------------------------------------------- */

insert into public.school_members (user_id, school_id, coarse_role)
select p.id, p.school_id, 'parent'
from public.profiles p
where p.role = 'parent' and p.school_id is not null
on conflict (user_id, school_id) do nothing;

insert into public.school_member_roles (member_id, role_id)
select m.id, p.role_id
from public.school_members m
join public.profiles p on p.id = m.user_id and p.school_id = m.school_id
join public.roles r on r.id = p.role_id and r.school_id = m.school_id
where p.role = 'parent' and p.role_id is not null
on conflict do nothing;

/* -------------------------------------------------------------------------- */
/* What a person may enter, and as what — for the school switcher             */
/*                                                                            */
/* 0195's `memberships_for` answered "which schools?"; the switcher also needs */
/* "as what, and under which name", so it can say "Greenwood — Parent" next to */
/* "Oakridge — Teacher, Accountant" rather than three identical rows.          */
/* -------------------------------------------------------------------------- */

-- Return type gains two columns, and Postgres will not replace a set-returning
-- function whose OUT parameters changed. Dropping is safe: 0195 revoked it from
-- anon and authenticated, so nothing outside this file has ever held a grant.
drop function if exists public.memberships_for(uuid);

create function public.memberships_for(p_user uuid)
returns table (
  school_id   uuid,
  school_code text,
  school_name text,
  coarse_role text,
  role_ids    uuid[],
  role_names  text[]
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select m.school_id,
         s.code,
         s.name,
         m.coarse_role,
         coalesce(array_agg(r.id)   filter (where r.id   is not null), '{}'),
         coalesce(array_agg(r.name) filter (where r.name is not null), '{}')
  from public.school_members m
  join public.schools s on s.id = m.school_id
  left join public.school_member_roles mr on mr.member_id = m.id
  left join public.roles r on r.id = mr.role_id
  where m.user_id = p_user and m.is_active
  group by m.school_id, s.code, s.name, m.coarse_role
$$;

revoke all on function public.memberships_for(uuid) from anon, authenticated;
