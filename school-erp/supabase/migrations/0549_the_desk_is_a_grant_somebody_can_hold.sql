-- =============================================================================
-- 0549 — the desk is a grant somebody can hold
--
-- 0547 built the help desk and 0548 gave it a bucket. Neither made it
-- GRANTABLE, and a module nobody can be granted is a module that only an
-- administrator can use — which is the exact failure the Examinations module
-- shipped with for months and which `ci:catalogue` now exists to catch.
--
-- Three registrations, one per authority that has to know about a page:
--
--   1. `iam.resources` — the node the legacy `helpdesk` page key maps to. The
--      permission contract test (`ci:contract`) compares `RESOURCE_FOR_PAGE` in
--      TypeScript against this table in both directions, so a key in one and not
--      the other is a failing build rather than a silent mis-grant.
--   2. `iam.role_grants` — the school-admin wildcard, so an administrator holds
--      the new node the same way they hold every other one.
--   3. `ensure_parent_role_unchecked` — the portal page, ON by default.
--
-- ── Why the family's grant is on by default and the staff one is not ───────
-- A queue that accepts families is seeded `open_to_parents` by 0547, and a door
-- that is open in the configuration and shut in the permission matrix is a
-- module that looks broken: the school switched nothing off, and the portal shows
-- no help desk. So `parent_helpdesk` is granted view + edit to the Parent role,
-- which is what 0547's seed already assumes.
--
-- The staff side is the opposite case and is left alone deliberately. `helpdesk`
-- carries `approve` — oversight of every ticket in the school, including the ones
-- a teacher raised about their own payslip — and handing that to whatever roles
-- happen to exist would be this migration deciding something the school has to
-- decide. Administrators hold it through the wildcard; everybody else is ticked
-- on `/settings/roles`.
-- =============================================================================

insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('helpdesk', 'Help Desk',
   'Tickets raised by staff and families: queues, assignment, replies and the desk''s own dashboard',
   'page',
   'helpdesk',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   61, true)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      label           = excluded.label,
      description     = excluded.description,
      allowed_actions = excluded.allowed_actions,
      is_active       = true;

-- The school-admin wildcard, exactly as 0176 grants it for Discipline. Replaces
-- the `profiles.role = 'admin'` short-circuit for this node.
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, 'helpdesk', a.action, 'allow', 'school', 'system',
  'School Admin wildcard for the help desk (0549)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join iam.actions a
on conflict (role_id, resource_path, action) do nothing;

select iam.compile_all();


-- -----------------------------------------------------------------------------
-- The portal page, on by default for every Parent role
--
-- The function is replaced rather than amended in place: it is the one a trigger
-- on `schools` calls, so a school created tomorrow has to get the new row too.
-- `create or replace` preserves the revoke 0316 put on it — a signature change
-- would reset the ACL to Supabase's defaults and hand `anon` execute on a definer
-- writer, which is the trap recorded against `drop function` in 0545.
-- -----------------------------------------------------------------------------
create or replace function public.ensure_parent_role_unchecked(p_school_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_library',    't', 'f', 'f'],
    array['parent_forms',      't', 't', 'f'],
    -- 0549. `edit` is what lets a family RAISE a request; without it the page
    -- renders the list and no form, which is a reasonable thing for a school to
    -- choose and an unreasonable thing to default to.
    array['parent_helpdesk',   't', 't', 'f'],
    array['parent_profile',    't', 'f', 'f']
  ];
  i int;
begin
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, code, description, is_system, scope)
    values (p_school_id, 'Parent', 'parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values (p_school_id, v_role_id, v_page,
            v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $$;

-- And the Parent roles that already exist. `on conflict do nothing` rather than
-- an update: a school that has already UNTICKED the page has said something, and
-- a backfill that overrode it would be this migration arguing with the school.
insert into public.role_permissions
  (school_id, role_id, page_key, can_view, can_edit, can_print)
select r.school_id, r.id, 'parent_helpdesk', true, true, false
from public.roles r
where r.scope = 'parent'
on conflict (role_id, page_key) do nothing;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_admins    int;
  v_ungranted int;
  v_parents   int;
  v_missing   int;
  v_oid       oid;
begin
  if not exists (
    select 1 from iam.resources
     where path = 'helpdesk' and legacy_page_key = 'helpdesk' and is_active
  ) then
    raise exception '0549: the helpdesk resource was not created';
  end if;

  select count(*) into v_admins
    from public.roles ro
    join public.profiles p on p.role_id = ro.id and p.role = 'admin';

  if v_admins > 0 then
    select count(*) into v_ungranted
      from public.roles ro
     where exists (select 1 from public.profiles p where p.role_id = ro.id and p.role = 'admin')
       and not exists (
             select 1 from iam.role_grants g
              where g.role_id = ro.id and g.resource_path = 'helpdesk');
    if v_ungranted > 0 then
      raise exception '0549: % admin roles hold no helpdesk grant', v_ungranted;
    end if;
  end if;

  select count(*) into v_parents from public.roles where scope = 'parent';
  select count(*) into v_missing
    from public.roles r
   where r.scope = 'parent'
     and not exists (
           select 1 from public.role_permissions rp
            where rp.role_id = r.id and rp.page_key = 'parent_helpdesk');
  if v_missing > 0 then
    raise exception '0549: % of % Parent roles cannot open the help desk',
      v_missing, v_parents;
  end if;

  -- The replaced function must not have lost its revoke. `create or replace`
  -- preserves an ACL and `drop`+`create` resets it; assert rather than trust.
  v_oid := to_regprocedure('public.ensure_parent_role_unchecked(uuid)');
  if v_oid is null then
    raise exception '0549: ensure_parent_role_unchecked(uuid) is missing';
  end if;
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0549: replacing ensure_parent_role_unchecked restored anon execute';
  end if;

  raise notice '0549: the help desk is grantable — % admin roles, % parent roles.',
    v_admins, v_parents;
end $$;
