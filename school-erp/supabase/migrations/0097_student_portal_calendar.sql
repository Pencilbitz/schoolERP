-- =============================================================================
-- 0097 — parent/student self-read on the holiday calendar
--
-- Same shape as 0095 for `students`: `holidays`' RLS is applied via
-- `apply_tenant_rls('holidays', 'timetable')` (0015), which gates SELECT on
-- `can_access('timetable', ...)` / the iam engine's `academics.timetable`
-- grant. A parent/student's `profiles.role_id` is null, so both can only ever
-- answer false — the portal's new calendar page would show nothing to every
-- family, exactly like `/my` showed no student before 0095.
--
-- Unlike `students`, a holiday is not owned by any one caller, so the
-- exception here is role-based rather than row-based: anyone signed in as a
-- parent or student may read their own school's calendar. Staff without the
-- `timetable` grant are unaffected — the existing bar still applies to them.
-- =============================================================================

update iam.scope_map
   set self_select_expr = '(select public.current_role()) in (''parent'', ''student'')'
 where table_name = 'holidays';

select public.apply_tenant_rls('holidays', 'timetable');

-- The invariant this migration exists to restore, asserted structurally.
do $$
declare v_qual text;
begin
  select p.qual into v_qual from pg_policies p
   where p.schemaname = 'public' and p.tablename = 'holidays' and p.policyname = 'holidays_select';

  if coalesce(v_qual, '') not like '%current_role%' then
    raise exception
      'public.holidays: the parent/student self-read exception did not take '
      'effect. The portal calendar would show nothing to every family.';
  end if;
end $$;

notify pgrst, 'reload schema';
