-- =============================================================================
-- 0099 — reapply 0097
--
-- 0097's own verification block passed at push time, but the live
-- `iam.scope_map.self_select_expr` for `holidays` was subsequently found
-- blank and the compiled `holidays_select` policy carried no self-read arm —
-- the calendar page returned zero rows for a real parent/student login
-- despite 0097 reporting success. Root cause: the same pre-existing `0090`
-- ledger drift (repaired via `supabase migration repair --status reverted
-- 0090` in this session) appears to have caused that push to be silently
-- dropped despite `supabase migration list` reporting it as applied — the
-- same failure mode later caught red-handed on 0098, which reported success
-- in the CLI's text but registered nothing server-side until the ledger was
-- repaired.
--
-- No content change from 0097 — same update, same reapply — run again now
-- that pushes are landing cleanly, and verified immediately after via
-- `public.__debug_holidays_policy()` (0098) rather than trusting the push
-- output alone.
-- =============================================================================

update iam.scope_map
   set self_select_expr = '(select public.current_role()) in (''parent'', ''student'')'
 where table_name = 'holidays';

select public.apply_tenant_rls('holidays', 'timetable');

do $$
declare v_qual text; v_expr text;
begin
  select self_select_expr into v_expr from iam.scope_map where table_name = 'holidays';
  if coalesce(v_expr, '') = '' then
    raise exception 'public.holidays: self_select_expr update did not persist.';
  end if;

  select p.qual into v_qual from pg_policies p
   where p.schemaname = 'public' and p.tablename = 'holidays' and p.policyname = 'holidays_select';

  if coalesce(v_qual, '') not like '%current_role%' then
    raise exception
      'public.holidays: the parent/student self-read exception did not take '
      'effect. The portal calendar would show nothing to every family.';
  end if;
end $$;

notify pgrst, 'reload schema';
