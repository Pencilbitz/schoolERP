drop function if exists public.enter_parent_door(uuid);

-- =============================================================================
-- 0224 — entering a school through the parent door, at a school you also work at.
--
-- ── What could not be expressed ────────────────────────────────────────────
-- `school_members` is unique on (user_id, school_id) and carries ONE
-- `coarse_role`. That was the right shape for "which school am I in?" and the
-- wrong one for the teacher whose own child attends the school she teaches at.
-- She holds one membership, `coarse_role = 'staff'`, and there is nowhere in it
-- to say that she is also a parent here.
--
-- The fact was never missing, only unreachable: it is the `guardians` row with
-- her `profile_id` on it, which is what actually attaches her to a child. So
-- rather than widen the membership — a second row per school would re-point
-- `activate_membership` at an ambiguous target and put a second answer inside
-- the one place 933 RLS policies read — the parent door is opened from the
-- guardian row directly.
--
-- ── What it does, and why in one statement ─────────────────────────────────
-- `profiles.school_id`, `role` and `role_id` decide, between them, which
-- tenant's rows are visible, which shell renders and which grants apply. Any
-- pair of them applied without the third leaves a session that RLS and the
-- middleware disagree about — one school's role standing against another
-- school's rows. So they move together or not at all.
--
-- ── Why it takes a user id, and is revoked ─────────────────────────────────
-- Exactly as `activate_membership` does, and for the same reason: sign-in calls
-- it with the service role at a moment when `auth.uid()` is still whoever was
-- signed in a second ago, or nobody. So the caller names the user, and the
-- function is revoked from `anon` and `authenticated` so that naming somebody
-- is a privilege the browser never holds. The identity is proved by the caller
-- — `signIn` has just checked a password, `enterDoorAs` reads the verified
-- cookie — and the guardian row is checked here regardless: no attachment, no
-- door, `false`.
--
-- The role it grants is the school's own `Parent` role — the portal grants and
-- nothing else. A staff member entering here therefore loses the dashboard for
-- the duration, which is the point: they are looking at their child's record,
-- not their employer's.
-- =============================================================================

create or replace function public.enter_parent_door(p_user uuid, p_school uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user    uuid := p_user;
  v_guard   uuid;
  v_role_id uuid;
begin
  if v_user is null then
    return false;
  end if;

  -- The attachment itself. Not a membership: a school may give somebody a
  -- guardian row without ever making them staff, and that is the ordinary
  -- parent.
  select g.id into v_guard
    from public.guardians g
   where g.profile_id = v_user
     and g.school_id  = p_school
     and g.is_active;

  if v_guard is null then
    return false;
  end if;

  -- Idempotent, and the reason this is not a plain select: a school that has
  -- never had a parent login has no Parent role yet, and a portal session with
  -- a null role_id opens every page refused.
  v_role_id := public.ensure_parent_role(p_school);

  update public.profiles
     set school_id          = p_school,
         role               = 'parent',
         role_id            = v_role_id,
         permission_version = coalesce(permission_version, 0) + 1
   where id = v_user;

  /*
   * And a membership, so the person is a member of every school they can
   * enter and `memberships_for` stays a complete answer. `on conflict do
   * nothing` deliberately leaves an existing STAFF membership alone — she is
   * still staff here, she is just not looking at that side right now.
   */
  insert into public.school_members (user_id, school_id, coarse_role)
  values (v_user, p_school, 'parent')
  on conflict (user_id, school_id) do nothing;

  return true;
end $$;

revoke all on function public.enter_parent_door(uuid, uuid) from anon, authenticated;

comment on function public.enter_parent_door(uuid, uuid) is
  'Enter a school as a parent, on the evidence of an active guardians row (0224). '
  'The staff door is activate_membership; this is the other one.';
