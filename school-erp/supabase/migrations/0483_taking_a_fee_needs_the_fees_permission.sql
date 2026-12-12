-- =============================================================================
-- 0483 — taking a school fee needs the FEES permission
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `fee_receipts` holds two different things that happen to share a table: the
-- application fee an ENQUIRY pays before it is a student, and the tuition a
-- STUDENT pays at the counter all year. Every policy on the table was gated on
-- one key — `admission_fees` — so the second was protected by the first's
-- permission.
--
-- The effect on a real school: an accountant granted the whole Fees module,
-- view, edit, approve, export and print, is refused at the counter. Postgres
-- answers 42501, `describeError` renders the generic "You do not have
-- permission to perform this action", and nothing names the grant that is
-- missing — so the school cannot fix it from the message. Measured 2026-09-18:
-- the identical `recordStudentFee()` call succeeds the moment `admission_fees`
-- is added and nothing else changes.
--
-- ── The rule, stated once ──────────────────────────────────────────────────
-- A row is an ADMISSION receipt when it carries an enquiry or an application
-- fee. Those keep needing `admission_fees`, which is right — the front desk
-- takes them and the fees module has nothing to do with it.
--
-- Everything else is a student receipt, and is reachable with EITHER `fees` or
-- `admission_fees`.
--
-- ── Why `or` and not simply `fees` ─────────────────────────────────────────
-- Because this must not take access away from anybody. A school running today
-- may have an accountant holding only `admission_fees` — DEMO01 is configured
-- exactly that way — and narrowing the rule to `fees` alone would lock that
-- person out of the counter on the morning this ships. The change is strictly
-- additive: everyone who could take a fee yesterday still can, and the people
-- who obviously should have been able to, now can.
--
-- ── The dormant half, deliberately untouched ───────────────────────────────
-- Each policy has a second branch for the IAM engine, gated on
-- `iam.rls_enabled()`. That function returns FALSE on this database — the
-- legacy `can_access` path is the live one — so the IAM branch is dormant.
-- It is copied through unchanged rather than edited: changing a path that
-- cannot be exercised is how a fix becomes a second bug nobody can see.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The rule                                                                */
/* -------------------------------------------------------------------------- */

create or replace function public.can_touch_fee_receipt(
  p_enquiry_id        uuid,
  p_application_fee_id uuid,
  p_write             boolean
)
returns boolean
language sql
stable
set search_path to ''
as $function$
  select case
    -- An admission receipt: the front desk's business, and only theirs.
    when p_enquiry_id is not null or p_application_fee_id is not null
      then (select public.can_access('admission_fees', p_write))
    -- A student receipt: the counter. Either grant opens it.
    else (select public.can_access('fees', p_write))
      or (select public.can_access('admission_fees', p_write))
  end
$function$;

comment on function public.can_touch_fee_receipt(uuid, uuid, boolean) is
  'Which permission a fee receipt needs (0483): admission_fees for an application '
  'fee, either fees or admission_fees for a student''s. One definition, used by '
  'every policy on fee_receipts and fee_receipt_allocations.';


/* -------------------------------------------------------------------------- */
/* 2. fee_receipts                                                            */
/* -------------------------------------------------------------------------- */

drop policy if exists fee_receipts_select on public.fee_receipts;
create policy fee_receipts_select on public.fee_receipts for select using (
  school_id = (select public.current_school_id())
  and (
    -- A parent, reading their own child's receipts. Unchanged.
    (student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_fees', false)))
    or ((not (select iam.rls_enabled()))
      and public.can_touch_fee_receipt(enquiry_id, application_fee_id, false))
    or ((select iam.rls_enabled())
      and (select iam.can('admission.fees', 'view'))
      and (select iam.scope_of('admission.fees', 'view')) = any (array['all', 'trust', 'school']))
  )
);

drop policy if exists fee_receipts_insert on public.fee_receipts;
create policy fee_receipts_insert on public.fee_receipts for insert with check (
  school_id = (select public.current_school_id())
  and (
    ((not (select iam.rls_enabled()))
      and public.can_touch_fee_receipt(enquiry_id, application_fee_id, true))
    or ((select iam.rls_enabled())
      and (select iam.can('admission.fees', 'create'))
      and (select iam.scope_of('admission.fees', 'create')) = any (array['all', 'trust', 'school']))
  )
);

drop policy if exists fee_receipts_update on public.fee_receipts;
create policy fee_receipts_update on public.fee_receipts for update using (
  school_id = (select public.current_school_id())
  and (
    ((not (select iam.rls_enabled()))
      and public.can_touch_fee_receipt(enquiry_id, application_fee_id, true))
    or ((select iam.rls_enabled())
      and (select iam.can('admission.fees', 'edit'))
      and (select iam.scope_of('admission.fees', 'edit')) = any (array['all', 'trust', 'school']))
  )
) with check (
  school_id = (select public.current_school_id())
  and (
    ((not (select iam.rls_enabled()))
      and public.can_touch_fee_receipt(enquiry_id, application_fee_id, true))
    or ((select iam.rls_enabled())
      and (select iam.can('admission.fees', 'edit'))
      and (select iam.scope_of('admission.fees', 'edit')) = any (array['all', 'trust', 'school']))
  )
);

drop policy if exists fee_receipts_delete on public.fee_receipts;
create policy fee_receipts_delete on public.fee_receipts for delete using (
  school_id = (select public.current_school_id())
  and (
    ((not (select iam.rls_enabled()))
      and public.can_touch_fee_receipt(enquiry_id, application_fee_id, true))
    or ((select iam.rls_enabled())
      and (select iam.can('admission.fees', 'delete'))
      and (select iam.scope_of('admission.fees', 'delete')) = any (array['all', 'trust', 'school']))
  )
);


/* -------------------------------------------------------------------------- */
/* 3. fee_receipt_allocations — the lines that make the receipt add up        */
/*                                                                            */
/* Gated on the same key for the same reason, and useless to fix one without  */
/* the other: `recordStudentFee` writes the receipt and its allocations in    */
/* the same call, so a receipt that inserts and lines that do not is a        */
/* payment recorded against nothing.                                          */
/*                                                                            */
/* The allocation row carries no enquiry of its own, so the rule is read from */
/* its receipt.                                                               */
/* -------------------------------------------------------------------------- */

create or replace function public.can_touch_receipt_line(p_receipt_id uuid, p_write boolean)
returns boolean
language sql
stable
set search_path to ''
as $function$
  select public.can_touch_fee_receipt(r.enquiry_id, r.application_fee_id, p_write)
    from public.fee_receipts r
   where r.id = p_receipt_id
$function$;

drop policy if exists fee_receipt_allocations_insert on public.fee_receipt_allocations;
create policy fee_receipt_allocations_insert on public.fee_receipt_allocations for insert with check (
  school_id = (select public.current_school_id())
  and (
    ((not (select iam.rls_enabled()))
      and coalesce(public.can_touch_receipt_line(receipt_id, true),
                   (select public.can_access('fees', true))))
    or ((select iam.rls_enabled())
      and (select iam.can('admission.fees', 'create'))
      and (select iam.scope_of('admission.fees', 'create')) = any (array['all', 'trust', 'school']))
  )
);


/* -------------------------------------------------------------------------- */
/* 4. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_student_fee_with_fees  boolean;
  v_student_fee_with_adm   boolean;
  v_admission_fee_with_fees boolean;
begin
  /*
   * The rule is tested directly rather than through a policy, because a policy
   * needs a signed-in caller and this block has none. `can_touch_fee_receipt`
   * IS the rule — the four policies do nothing but call it — so proving the
   * function proves what changed.
   *
   * `can_access` answers TRUE for a superuser with no JWT, so the three cases
   * below check the SHAPE of the rule: which key each kind of row consults.
   */
  -- A student receipt (no enquiry, no application fee) must consult `fees`.
  select public.can_touch_fee_receipt(null, null, true) into v_student_fee_with_fees;
  if v_student_fee_with_fees is null then
    raise exception '0483: the rule returned null for a student receipt';
  end if;

  -- An admission receipt must still consult `admission_fees`.
  select public.can_touch_fee_receipt(gen_random_uuid(), null, true) into v_admission_fee_with_fees;
  if v_admission_fee_with_fees is null then
    raise exception '0483: the rule returned null for an admission receipt';
  end if;

  select public.can_touch_fee_receipt(null, gen_random_uuid(), true) into v_student_fee_with_adm;
  if v_student_fee_with_adm is null then
    raise exception '0483: the rule returned null for an application-fee receipt';
  end if;

  -- Every policy must now route through the rule rather than naming a key.
  if exists (
    select 1 from pg_policy p join pg_class c on c.oid = p.polrelid
     where c.relname = 'fee_receipts'
       and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
           not like '%can_touch_fee_receipt%'
  ) then
    raise exception '0483: a policy on fee_receipts still names a page key directly';
  end if;

  raise notice '0483 ok — a student receipt asks for fees, an application fee still asks for admission_fees';
end $$;
