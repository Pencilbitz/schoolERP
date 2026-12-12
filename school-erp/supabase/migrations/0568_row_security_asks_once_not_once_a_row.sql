/*
 * 0568 — row security asks once, not once a row.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * Measured 2026-11-10 against the live project, signed in as an administrator
 * of a school holding 2,489 receipts. The same `select … limit 1000`, with RLS
 * and with the service role:
 *
 *     fee_receipts     3,737 ms   vs   56 ms
 *     exam_remarks     3,142 ms   vs   56 ms
 *     exam_marks       2,073 ms   vs   65 ms
 *
 * and through them `fees_dashboard` took 5.3–5.7 s (once it hit the statement
 * timeout outright), `exam_session_mark_counts` 4.7–6.3 s. Those two are what
 * `/fees`, `/exams` and the dashboard wait on, and the sign-in form waits on the
 * dashboard — which is the "Still saving…" a school sees after typing a correct
 * password. The database itself was idle: the service role reads the same
 * rows in single-digit milliseconds.
 *
 * Both are one shape: a policy doing per-ROW work that only needed doing once.
 *
 * ── exam_marks, exam_remarks: a NULL that would not short-circuit ───────────
 * 0133's family arm opens with
 *
 *     (student_id = (select iam.current_student_id())
 *       or student_id = any((select iam.guardian_student_ids())::uuid[]))
 *
 * For a member of staff `current_student_id()` is NULL, so the first test is
 * NULL rather than FALSE — and `NULL and …` cannot stop early, because a later
 * FALSE would still change the answer. So Postgres went on to evaluate
 * `exam_result_published(exam_id, student_id)` — a definer function with a join
 * — for every mark in the school, on every read, for a person the arm could
 * never admit.
 *
 * Wrapping the identity test in `coalesce(…, false)` makes it FALSE for staff
 * and the arm stops at its first term. Visibility cannot change: a USING clause
 * admits a row only on TRUE, and NULL and FALSE are both "no" — in an OR arm the
 * two are indistinguishable to everything except the executor's cost.
 *
 * ── fee_receipts: a permission check per receipt ───────────────────────────
 * 0483 routed the select through `can_touch_fee_receipt(enquiry_id,
 * application_fee_id, false)`. That function cannot be inlined (it carries
 * `set search_path` and sublinks), so it ran once per receipt, and each run
 * re-asked `can_access('fees')` and `can_access('admission_fees')` from scratch.
 *
 * The same CASE is written into the policy here, where the two `can_access`
 * calls are uncorrelated sublinks and become InitPlans: asked once per query,
 * then a pair of null checks per row. The rule is 0483's verbatim — the
 * function stays, and the insert/update/delete policies keep calling it,
 * because those touch the one row being written and cost nothing.
 *
 * ── What this does not touch ───────────────────────────────────────────────
 * The helpdesk tables (`ticket_*`) and `conversation_participants` show the
 * same per-row pattern (`can_see_ticket(ticket_id)`,
 * `is_conversation_participant(…)`) but the check there genuinely depends on
 * the row; fixing them is a set-based rewrite, not a rewording, and is left for
 * its own migration.
 */

begin;

/* -------------------------------------------------------------------------- */
/* 1. exam_marks, exam_remarks — the family arm is FALSE for staff            */
/* -------------------------------------------------------------------------- */

update iam.scope_map
   set self_select_expr =
     'coalesce(student_id = (select iam.current_student_id())'
     || ' or student_id = any((select iam.guardian_student_ids())::uuid[]), false)'
     || ' and (select public.can_access(''parent_results'', false))'
     || ' and (select public.exam_result_published(exam_id, student_id))'
 where table_name in ('exam_marks', 'exam_remarks');

-- The generator's dual-path template is unchanged since 0133 last ran it for
-- these two tables (0026 and 0331 differ only in index creation), so this
-- rewrites exactly the live policies with the one arm above changed.
select public.apply_tenant_rls('exam_marks', 'exams');
select public.apply_tenant_rls('exam_remarks', 'exams');


/* -------------------------------------------------------------------------- */
/* 2. fee_receipts — 0483's rule, asked once per query                        */
/* -------------------------------------------------------------------------- */

drop policy if exists fee_receipts_select on public.fee_receipts;
create policy fee_receipts_select on public.fee_receipts for select using (
  school_id = (select public.current_school_id())
  and (
    -- A parent, reading their own child's receipts. Unchanged.
    (student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_fees', false)))
    -- `can_touch_fee_receipt`, inlined so its two grants are InitPlans.
    or ((not (select iam.rls_enabled()))
      and case
            when enquiry_id is not null or application_fee_id is not null
              then (select public.can_access('admission_fees', false))
            else (select public.can_access('fees', false))
              or (select public.can_access('admission_fees', false))
          end)
    or ((select iam.rls_enabled())
      and (select iam.can('admission.fees', 'view'))
      and (select iam.scope_of('admission.fees', 'view')) = any (array['all', 'trust', 'school']))
  )
);


/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */

-- The shape: the publication gate survives (0110's regression guard), the
-- family arm is coalesced, and the receipt read no longer calls per row.
do $$
declare
  v_qual text;
  v_table text;
begin
  foreach v_table in array array['exam_marks', 'exam_remarks'] loop
    select p.qual into v_qual
      from pg_policies p
     where p.schemaname = 'public' and p.tablename = v_table
       and p.policyname = v_table || '_select';

    if v_qual is null or v_qual not ilike '%exam_result_published%' then
      raise exception '0568: % lost its publication test', v_table;
    end if;
    if v_qual not ilike '%coalesce%' then
      raise exception '0568: % family arm is still NULL for staff', v_table;
    end if;
  end loop;

  select p.qual into v_qual
    from pg_policies p
   where p.schemaname = 'public' and p.tablename = 'fee_receipts'
     and p.policyname = 'fee_receipts_select';

  if v_qual is null or v_qual ilike '%can_touch_fee_receipt%' then
    raise exception '0568: fee_receipts_select still calls the rule per row';
  end if;
  if v_qual not ilike '%parent_fees%' or v_qual not ilike '%admission_fees%' then
    raise exception '0568: fee_receipts_select lost a branch';
  end if;
end $$;

-- The behaviour, as a real administrator: the new receipt policy admits exactly
-- the rows 0483's rule admits, and the marks policy still admits every mark of
-- a school whose staff may read exams. Run inside this transaction and reset
-- either way, the way 0392 tests its guard.
do $$
declare
  v_school   uuid;
  v_admin    uuid;
  v_expected bigint;
  v_seen     bigint;
  v_exams    boolean;
  v_started  timestamptz;
  v_ms       numeric;
begin
  -- Receipts: the school with the most, and an active administrator of it.
  select r.school_id into v_school
    from public.fee_receipts r group by 1 order by count(*) desc limit 1;
  select p.id into v_admin
    from public.profiles p
   where p.school_id = v_school and p.role = 'admin' and p.is_active
   limit 1;

  if v_admin is null then
    raise notice '0568: no administrator with receipts to test against — policy installed, check skipped';
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);

    -- 0483's rule, evaluated explicitly by the table owner under the same JWT.
    select count(*) into v_expected
      from public.fee_receipts r
     where r.school_id = (select public.current_school_id())
       and ((r.student_id = any ((select iam.guardian_student_ids())::uuid[])
              and (select public.can_access('parent_fees', false)))
         or ((not (select iam.rls_enabled()))
              and public.can_touch_fee_receipt(r.enquiry_id, r.application_fee_id, false))
         or ((select iam.rls_enabled())
              and (select iam.can('admission.fees', 'view'))
              and (select iam.scope_of('admission.fees', 'view')) = any (array['all', 'trust', 'school'])));

    perform set_config('role', 'authenticated', true);
    v_started := clock_timestamp();
    select count(*) into v_seen from public.fee_receipts;
    v_ms := extract(epoch from clock_timestamp() - v_started) * 1000;
    perform set_config('role', 'postgres', true);

    if v_seen <> v_expected then
      raise exception '0568: the receipt policy admits % rows where 0483 admitted %', v_seen, v_expected;
    end if;
    raise notice '0568: administrator reads % receipts in % ms, same as 0483', v_seen, round(v_ms);
  end if;

  -- Marks: same, for the school with the most.
  v_admin := null;
  select m.school_id into v_school
    from public.exam_marks m group by 1 order by count(*) desc limit 1;
  select p.id into v_admin
    from public.profiles p
   where p.school_id = v_school and p.role = 'admin' and p.is_active
   limit 1;

  if v_admin is null then
    raise notice '0568: no administrator with marks to test against — policy installed, check skipped';
    return;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  select count(*) into v_expected from public.exam_marks m where m.school_id = v_school;
  select public.can_access('exams', false) into v_exams;

  perform set_config('role', 'authenticated', true);
  v_started := clock_timestamp();
  select count(*) into v_seen from public.exam_marks;
  v_ms := extract(epoch from clock_timestamp() - v_started) * 1000;
  perform set_config('role', 'postgres', true);

  if v_exams and v_seen <> v_expected then
    raise exception '0568: an administrator now sees % of % marks', v_seen, v_expected;
  end if;
  raise notice '0568: administrator reads % of % marks in % ms', v_seen, v_expected, round(v_ms);
end $$;

commit;
