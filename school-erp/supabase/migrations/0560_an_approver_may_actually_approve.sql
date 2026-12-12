-- =============================================================================
-- 0560 — AN APPROVER MAY ACTUALLY APPROVE.
--
-- `exam_mark_batches` is the submit → approve → lock unit of §4.3, and it was
-- registered with `apply_tenant_rls('exam_mark_batches', 'exams')`. That helper
-- writes exactly four policies, and every WRITE one of them asks for the EDIT
-- grant:
--
--     using (school_id = current_school_id() and can_access('exams', true))
--
-- The whole point of the step is that the person who keys the marks is not the
-- person who signs them off, so the app gates approving, sending back and
-- unlocking on `approve` — `requirePage('exams', 'approve')` — and a school
-- that configured its Examination Officer role the way the product describes
-- gives that role `view + approve` and withholds `edit`.
--
-- Those two rules do not meet. Such a reviewer passes the app's gate, reaches
-- `moveBatch`, and PostgREST matches ZERO rows because the policy wants
-- `can_edit`. An UPDATE that matches no row is not an error — so the action
-- returned ok, the toast said "Marks approved", `router.refresh()` ran, and the
-- batch was still sitting in `submitted`. Same for "Send back" and, worst of
-- all, for Unlock: a school was told the marks had been unlocked and then found
-- them still refusing every keystroke, because 0105's trigger was reading the
-- `approved` row that had never moved.
--
-- ── Why a second policy rather than editing the generated four ────────────
-- PERMISSIVE policies are OR-ed. Rewriting `exam_mark_batches_update` would put
-- this table out of step with `apply_tenant_rls`, and the next migration that
-- calls the helper on it — as several have across the exam module — would drop
-- the amendment on the floor without a word. A separately named policy survives
-- that, because the helper only ever drops `<table>_select/_insert/_update/
-- _delete`.
--
-- ── Why the scope predicate is repeated rather than skipped ───────────────
-- `iam.scope_predicate` is what narrows a class teacher to their own classes.
-- An approver policy that omitted it would let a head of department scoped to
-- Grade 6 approve Grade 9's marks — a widening, not a fix. The predicate is
-- built for the `approve` action, which is the one 0018 maps onto
-- `role_permissions.can_approve`.
--
-- ── What is deliberately NOT changed ──────────────────────────────────────
-- `exam_activity_marks` keeps the edit gate. An approver who may sign marks off
-- is not thereby entitled to key them, and nothing in §4.3 asks for that.
-- =============================================================================

begin;

do $$
declare
  v_resource text;
  v_pred_ins text;
  v_pred_upd text;
begin
  select m.resource_path into v_resource
    from iam.scope_map m
   where m.table_name = 'exam_mark_batches';

  if v_resource is null then
    raise exception '0560: exam_mark_batches is not in iam.scope_map — 0105 did not run';
  end if;

  v_pred_ins := iam.scope_predicate('exam_mark_batches', v_resource, 'approve');
  v_pred_upd := iam.scope_predicate('exam_mark_batches', v_resource, 'approve');

  -- An approver may CREATE the batch row. Sending a never-submitted subject
  -- back, or unlocking one whose row 0105 never had to write, both land here.
  execute format(
    'drop policy if exists exam_mark_batches_approver_insert on public.exam_mark_batches');
  execute format(
    'create policy exam_mark_batches_approver_insert on public.exam_mark_batches
       for insert to authenticated
       with check (school_id = (select public.current_school_id())
                   and (
                     (not (select iam.rls_enabled())
                      and (select public.can_do(''exams'', ''approve'')))
                     or ((select iam.rls_enabled())
                         and (select iam.can(%L, ''approve''))
                         and %s)))',
    v_resource, v_pred_ins);

  execute format(
    'drop policy if exists exam_mark_batches_approver_update on public.exam_mark_batches');
  execute format(
    'create policy exam_mark_batches_approver_update on public.exam_mark_batches
       for update to authenticated
       using (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_do(''exams'', ''approve'')))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''approve''))
                    and %s)))
       with check (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_do(''exams'', ''approve'')))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''approve''))
                    and %s)))',
    v_resource, v_pred_upd, v_resource, v_pred_upd);
end $$;

-- ── Prove it, rather than assume it ─────────────────────────────────────────
-- Six policies now: the generated four, plus the two above. Each of the two
-- must name `approve` — a copy that still asked for the edit grant would look
-- identical in `\d` and would fix nothing.
do $$
declare
  v_total int;
  v_appr  int;
begin
  select count(*),
         count(*) filter (
           where p.polname like '%_approver_%'
             and coalesce(pg_get_expr(p.polqual, p.polrelid),
                          pg_get_expr(p.polwithcheck, p.polrelid), '') like '%approve%')
    into v_total, v_appr
    from pg_policy p
   where p.polrelid = 'public.exam_mark_batches'::regclass;

  if v_total <> 6 then
    raise exception '0560: exam_mark_batches has % policies, expected 6', v_total;
  end if;

  if v_appr <> 2 then
    raise exception
      '0560: % of the 2 approver policies ask for the approve grant', v_appr;
  end if;

  raise notice
    '0560: an exams approver can now move a mark batch without holding edit.';
end $$;

commit;
