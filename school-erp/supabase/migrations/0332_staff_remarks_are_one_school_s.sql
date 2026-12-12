-- 0332_staff_remarks_are_one_school_s.sql
--
-- Three tables that any signed-in user of any school could read and write.
--
-- 0203 and 0204 shipped the staff remarks module with RLS enabled and this as
-- the policy on all three of its tables:
--
--     CREATE POLICY staff_remarks_all ON public.staff_remarks FOR ALL USING (true);
--
-- `USING (true)` on a `FOR ALL` policy is RLS switched on and then waved
-- through: it admits every row to every authenticated caller, for select,
-- update and delete alike, and with no `WITH CHECK` it accepts an insert
-- naming any `school_id` at all. Verified against the live database on
-- 2026-09-07 — all three policies are still exactly `qual = true`.
--
-- What that reaches is not a list of category names. `staff_remarks` holds
-- dated conduct notes about named employees — a subject line, a description, a
-- score out of five and an image — and `staff_remark_tags` names who else each
-- one is about. One school's principal could read another school's file on
-- their own teachers, and delete it.
--
-- ── Why nothing caught it ──────────────────────────────────────────────────
-- Every other table in this schema is fenced by `apply_tenant_rls`, which is
-- also what puts a table on the scope map that `scripts/ci/scope-rls.mjs`
-- walks. These three never called it, so they were never on the map, and a
-- guard that checks the tables it knows about could not miss what it had never
-- been told existed. The application side is the same story: every query
-- against `staff_remark_categories` went through `(supabase as any)`, so the
-- typed schema had no entry for it either. Both are fixed — the table is
-- declared in `src/types/database.ts` as of this change.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- The house pattern, with `staff` as the page key: the same grant that opens
-- the Staff Room, which is where remarks are read and written. Four policies
-- per table, each requiring `school_id = current_school_id()` AND the grant —
-- read for select, edit for the other three.
--
-- `apply_tenant_rls` drops any policy of its own name before creating it, but
-- it knows nothing of these three hand-written ones, so they are dropped here
-- by name. Dropping them is the point of the migration; leaving one behind
-- would leave the hole open, because policies are OR'd.

drop policy if exists staff_remarks_all            on public.staff_remarks;
drop policy if exists staff_remark_tags_all        on public.staff_remark_tags;
drop policy if exists staff_remark_categories_all  on public.staff_remark_categories;

select public.apply_tenant_rls('staff_remarks', 'staff');
select public.apply_tenant_rls('staff_remark_tags', 'staff');
select public.apply_tenant_rls('staff_remark_categories', 'staff');

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
--
-- No probe school here, and deliberately: what went wrong was the SHAPE of the
-- policies, and that is readable from the catalogue directly. A probe would
-- need two schools and two real profiles to prove the same thing, and this
-- migration would then own the teardown of both (see the note on
-- `purge_school`). The catalogue is the honest test for a catalogue mistake.
do $$
declare
  v_permissive int;
  v_policies   int;
begin
  select count(*) into v_permissive
    from pg_policies
   where schemaname = 'public'
     and tablename in ('staff_remarks', 'staff_remark_tags', 'staff_remark_categories')
     and coalesce(qual, 'true') = 'true'
     and coalesce(with_check, '') = '';

  if v_permissive > 0 then
    raise exception
      '0332: % policy(ies) on the staff remark tables still admit every row to every caller',
      v_permissive;
  end if;

  select count(*) into v_policies
    from pg_policies
   where schemaname = 'public'
     and tablename in ('staff_remarks', 'staff_remark_tags', 'staff_remark_categories');

  -- Four per table: select, insert, update, delete.
  if v_policies <> 12 then
    raise exception '0332: expected 12 tenant policies across the three tables, found %', v_policies;
  end if;

  raise notice '0332: staff remarks, tags and categories are now one school''s.';
end $$;
