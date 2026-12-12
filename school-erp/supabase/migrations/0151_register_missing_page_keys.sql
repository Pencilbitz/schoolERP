-- =============================================================================
-- 0151 — THREE PAGE KEYS NOBODY HAD HEARD OF.
--
-- G5 compares the page keys TypeScript knows about with the ones registered in
-- `iam.resources`, and has been failing on three: `student_leave`,
-- `leave_management` and `communication_chat`. All three gate real screens; none
-- of them exists as a resource.
--
-- ── Why that matters, in the words 0120 used for transport ────────────────
-- `iam.can()` resolves a grant against `iam.resources`. A key nobody has heard
-- of answers FALSE for every role — so the moment a school turns the new engine
-- on, these three pages belong to school administrators (who short-circuit) and
-- to nobody else, and they never appear in the role editor for anyone to grant.
-- The screens do not break; they simply become ungrantable, which is the kind of
-- thing discovered by a head of department asking why they cannot approve leave.
--
-- ── Why a loop and not three copies ──────────────────────────────────────
-- 0132 says it best: twelve near-identical statements is how 0058's version
-- drifted from 0061's. The registration, the legacy expansion and the
-- administrators' wildcard are the same three steps for each key, so they are
-- written once.
--
-- ── What this does NOT do ────────────────────────────────────────────────
-- It grants nobody anything new. The expansion below copies what roles already
-- hold in `role_permissions`; a role with no tick gets no grant, and today the
-- legacy engine is the one answering everywhere (`iam.rls_enabled()` is false
-- for every school). This is preparation, not a change of who can do what.
-- =============================================================================

do $$
declare
  r record;
begin
  for r in
    select * from (values
      -- path, label, description, legacy page key, sort
      ('students.leave', 'Student Leave',
       'Leave requests a class teacher decides, and the HR oversight of them',
       'student_leave', 33),
      ('iam.employees.leave', 'Leave Management',
       'Staff leave balances, approvals and policy tracking',
       'leave_management', 926),
      ('communication.chat', 'Chat',
       'Direct messages between staff, and between staff and guardians or students',
       'communication_chat', 62)
    ) as t(path, label, description, page_key, sort_order)
  loop
    ------------------------------------------------------------------------
    -- 1. The resource itself.
    ------------------------------------------------------------------------
    insert into iam.resources
      (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
    values
      (r.path, r.label, r.description, 'page', r.page_key,
       array['view','create','edit','delete','approve','reject','export','import',
             'print','share','configure','invoke']::text[],
       r.sort_order, true)
    on conflict (path) do update
      set legacy_page_key = excluded.legacy_page_key,
          allowed_actions = excluded.allowed_actions,
          is_active       = true;

    ------------------------------------------------------------------------
    -- 2. Whatever roles already hold, said in the new vocabulary.
    --
    -- `origin = 'legacy_sync'` because that is what these rows ARE: a mirror of
    -- `role_permissions` that the sync owns and re-derives whenever a role is
    -- edited. 0120 wrote `'legacy_expand'` here, which the check constraint on
    -- `iam.role_grants` does not allow — it never failed only because no role
    -- held `transport` at the time, so the statement matched zero rows. Copying
    -- that literal forward is how it would finally fire.
    ------------------------------------------------------------------------
    insert into iam.role_grants
      (school_id, role_id, resource_path, action, effect, scope, origin, reason)
    select distinct
      rp.school_id, rp.role_id, r.path, x.action, 'allow', 'school', 'legacy_sync',
      'Expanded from role_permissions when ' || r.page_key || ' was registered'
    from public.role_permissions rp
    cross join lateral (values
        ('view',    rp.can_view),
        ('create',  rp.can_edit),
        ('edit',    rp.can_edit),
        ('delete',  rp.can_edit),
        ('approve', rp.can_approve),
        ('reject',  rp.can_approve),
        ('export',  rp.can_export),
        ('print',   rp.can_print)
    ) as x(action, granted)
    where rp.page_key = r.page_key
      and rp.can_view
      and x.granted
    on conflict (role_id, resource_path, action) do nothing;

    ------------------------------------------------------------------------
    -- 3. And what the administrators' bypass is giving them.
    --
    -- Without it an administrator holds nothing here the moment the
    -- `profiles.role = 'admin'` short-circuit goes — the precise shape of the
    -- G5 failure 0091 exists to clear. `origin = 'system'` so the legacy sync,
    -- which only deletes rows it owns, cannot revoke it when somebody edits a
    -- role.
    ------------------------------------------------------------------------
    insert into iam.role_grants
      (school_id, role_id, resource_path, action, effect, scope, origin, reason)
    select distinct
      ro.school_id, ro.id, r.path, a.action, 'allow', 'school', 'system',
      'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
    from public.roles ro
    join public.profiles p on p.role_id = ro.id and p.role = 'admin'
    cross join iam.actions a
    on conflict (role_id, resource_path, action) do nothing;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing text;
  v_key     text;
begin
  ---------------------------------------------------------------------------
  -- Registered, active, and reachable by the legacy key — which is the join
  -- G5 actually makes.
  ---------------------------------------------------------------------------
  foreach v_key in array array['student_leave', 'leave_management', 'communication_chat'] loop
    if not exists (
      select 1 from iam.resources where legacy_page_key = v_key and is_active
    ) then
      raise exception
        '0151: page key % is still unregistered, so it answers false for every role', v_key;
    end if;
  end loop;

  ---------------------------------------------------------------------------
  -- No two resources may claim the same legacy key: `iam.can()` would then
  -- have two answers for one page and the tie would be decided by whichever
  -- row a planner happened to read first.
  ---------------------------------------------------------------------------
  select string_agg(legacy_page_key, ', ') into v_missing
    from (select legacy_page_key from iam.resources
           where legacy_page_key is not null and is_active
           group by legacy_page_key having count(*) > 1) d;
  if v_missing is not null then
    raise exception '0151: more than one resource claims the page key(s): %', v_missing;
  end if;

  ---------------------------------------------------------------------------
  -- An administrator holds the new resources, or the short-circuit is still
  -- the only thing letting them in.
  ---------------------------------------------------------------------------
  if exists (
    select 1
      from public.roles ro
      join public.profiles p on p.role_id = ro.id and p.role = 'admin'
     where not exists (
       select 1 from iam.role_grants g
        where g.role_id = ro.id and g.resource_path = 'students.leave' and g.action = 'view')
  ) then
    raise exception '0151: an administrator role holds nothing on the new resources';
  end if;

  raise notice '0151: verified - three page keys registered, no duplicate keys, admins hold them';
end $$;

notify pgrst, 'reload schema';
