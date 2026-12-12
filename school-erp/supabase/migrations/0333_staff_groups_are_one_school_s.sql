-- 0333_staff_groups_are_one_school_s.sql
--
-- The other half of what 0332 found.
--
-- Sweeping `pg_policies` for `qual = true` with no `WITH CHECK` — the shape
-- 0332 fixed on the staff remark tables — turned up five more policies. Three
-- are correct and stay:
--
--   * `link_previews` and `subscription_plans` have no `school_id` at all. One
--     is a cache of what a URL looks like, the other the platform's own list of
--     plans. Neither is one school's, and both are read-only.
--   * `student_report_categories` likewise carries no `school_id`: it is the
--     shipped catalogue every school picks from, readable and not writable.
--
-- These two are not. `staff_groups` and `staff_group_members` both carry a
-- `school_id`, both are `FOR ALL USING (true)`, and a staff group is a named
-- list of employees — who is on the exam duty roster, who gets the message.
-- Any signed-in user of any school could read another school's groups, add
-- somebody to one, or delete them.
--
-- ── Why this is the second migration and not part of 0332 ──────────────────
-- 0332 was written from the staff remarks module and applied. This came out of
-- the sweep that followed it, and the two are separate acts against separate
-- modules: a school reading its own migration history should see "the remarks
-- tables were opened by 0203/0204 and closed here" without having to untangle
-- the groups from it.
--
-- The page key is `staff`, which is the grant that opens the screen these are
-- maintained on (Settings → Staff → Staff groups) and the one the staff tables
-- beside them already answer to.

drop policy if exists staff_groups_all         on public.staff_groups;
drop policy if exists staff_group_members_all  on public.staff_group_members;

select public.apply_tenant_rls('staff_groups', 'staff');
select public.apply_tenant_rls('staff_group_members', 'staff');

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_permissive int;
  v_policies   int;
begin
  select count(*) into v_permissive
    from pg_policies
   where schemaname = 'public'
     and tablename in ('staff_groups', 'staff_group_members')
     and coalesce(qual, 'true') = 'true'
     and coalesce(with_check, '') = '';

  if v_permissive > 0 then
    raise exception
      '0333: % policy(ies) on the staff group tables still admit every row to every caller',
      v_permissive;
  end if;

  select count(*) into v_policies
    from pg_policies
   where schemaname = 'public'
     and tablename in ('staff_groups', 'staff_group_members');

  if v_policies <> 8 then
    raise exception '0333: expected 8 tenant policies across the two tables, found %', v_policies;
  end if;

  raise notice '0333: staff groups and their members are now one school''s.';
end $$;
