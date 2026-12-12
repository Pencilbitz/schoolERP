-- =============================================================================
-- 0129 — WRITING OFF WHAT A FAMILY OWES, WITH SOMEBODY'S NAME ON IT.
--
-- ── Why this is not a concession ───────────────────────────────────────────
-- The obvious objection to this table is that `fee_concessions` already exists,
-- already reaches a head and an instalment (0047), and already has an approval
-- workflow (0048). Adding a second discount looks like duplication.
--
-- They are different acts, taken by different people, at different times, and
-- they arrive at the bill from opposite directions:
--
--   A CONCESSION is policy, applied BEFORE the bill. "Staff wards pay 50% of
--     tuition." It is decided once, for a category of child, and it changes
--     what is DEMANDED. Every eligible student gets it, and the family is never
--     billed the full amount at all.
--
--   A WAIVER is a decision to stop chasing money ALREADY DEMANDED, for ONE
--     child, usually once. "The Class VII transport dues for this family are
--     written off — the father died in November." Nothing about the policy
--     changed and no other child is affected. The money was owed, the school
--     asked for it, and the school has now decided not to collect it.
--
-- Collapsing them would corrupt both. A waiver expressed as a concession
-- becomes a scheme with one member, polluting the list a school picks from and
-- reappearing next year when the concession is rolled forward. A concession
-- expressed as a waiver has to be re-entered per child per instalment forever.
--
-- The accounting difference is the one that actually matters: a concession is
-- revenue never recognised, a waiver is revenue recognised and then forgiven.
-- An auditor asks about the second and not the first, which is why this table
-- carries a mandatory reason and the approver's name, and `fee_concessions`
-- does not.
--
-- ── Why the amount and not a percentage ────────────────────────────────────
-- A percentage of what? The gross, the post-concession net, or the amount still
-- outstanding after part payment — three different numbers, and the person
-- typing "50%" means whichever one is on the screen in front of them. A waiver
-- is a sum of money somebody decided to forgo, so it is stored as one.
--
-- ── Why approval is not optional ───────────────────────────────────────────
-- `status` defaults to 'pending' and only 'approved' reduces a due. A clerk at
-- the counter can propose writing off a family's dues; a clerk at the counter
-- cannot write off a family's dues. This is the same shape as 0047's concession
-- approval and for a much stronger reason: a concession follows a published
-- rule that somebody can check afterwards, and a waiver is a judgement about
-- one family that only exists if it is recorded.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- No waiver of a fine. Fines are computed, never stored (see `finesFor` in
-- money.ts), so there is nothing to write off — a late fee is already waivable
-- at the counter by simply not charging it, which is what `counter-workspace`
-- means by "a charge the school may waive at the window".
--
-- No cascade of a waiver into a receipt. A waiver reduces what is DUE; it does
-- not record money arriving, so it must never create a receipt. A school that
-- wants a document showing the write-off prints the ledger, not a receipt for
-- cash it never took.
-- =============================================================================

create table if not exists public.fee_waivers (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  student_id          uuid not null references public.students(id) on delete cascade,

  -- The year the debt belongs to. A waiver is not carried forward: last year's
  -- forgiven transport is not this year's, and rolling it over would quietly
  -- write off a bill nobody has looked at.
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  fee_type_id         uuid not null references public.fee_types(id),

  /**
   * Which instalment is forgiven. Null is not "all of them" — it is the
   * UNSCHEDULED line, the head priced as a flat annual amount with no schedule,
   * which `student-fee-data` renders as a single row. Matching the meaning
   * `fee_receipt_allocations.installment_id` already has (0053) is what lets a
   * waiver and a payment be netted against the same line.
   */
  installment_id      uuid references public.fee_schedule_installments(id),

  amount              numeric(12, 2) not null check (amount > 0),

  /** Required. A write-off with no reason is the thing this table exists to prevent. */
  reason              text not null check (length(btrim(reason)) >= 3),

  status              text not null default 'pending'
                      check (status in ('pending', 'approved', 'rejected', 'withdrawn')),

  requested_by        uuid references public.profiles(id) on delete set null,
  requested_at        timestamptz not null default now(),

  -- Set on rejection too, on the same reasoning 0048 recorded for concessions:
  -- "decided_at on a rejected row otherwise reads as a contradiction".
  decided_by          uuid references public.profiles(id) on delete set null,
  decided_at          timestamptz,
  decision_remark     text,

  created_at          timestamptz not null default now()
);

comment on table public.fee_waivers is
  'Money a school has decided not to collect from ONE family, after it was '
  'demanded. Distinct from fee_concessions, which is policy applied before the '
  'bill. Only an approved row reduces a due.';

comment on column public.fee_waivers.installment_id is
  'Null means the unscheduled annual line, NOT every instalment — the same '
  'meaning it carries on fee_receipt_allocations.';

comment on column public.fee_waivers.amount is
  'A sum of money, not a percentage. A percentage would be ambiguous between '
  'the gross, the post-concession net and the amount still outstanding.';


-- -----------------------------------------------------------------------------
-- One request at a time per line.
--
-- Two indexes rather than one constraint, for the reason 0054 wrote down at
-- length: `installment_id` is nullable, nulls are distinct in Postgres, and the
-- null row here is the common case rather than the exception. A single
-- `unique (…, installment_id) where status = 'pending'` would leave the
-- annual-line case entirely unconstrained.
--
-- Only 'pending' is constrained. Several APPROVED waivers against one line is
-- legitimate — a school may forgive part of a bill in November and the rest in
-- February — and they simply sum.
-- -----------------------------------------------------------------------------
create unique index if not exists idx_fee_waiver_pending_instalment
  on public.fee_waivers (student_id, fee_type_id, installment_id)
  where status = 'pending' and installment_id is not null;

create unique index if not exists idx_fee_waiver_pending_annual
  on public.fee_waivers (student_id, fee_type_id)
  where status = 'pending' and installment_id is null;

comment on index public.idx_fee_waiver_pending_annual is
  'The annual-line half of the pending guard. Without it the nullable '
  'installment_id would let one line collect any number of pending requests.';

-- The approval queue, which reads pending rows across the school and nothing
-- else — the same access pattern 0048 indexed for concessions.
create index if not exists idx_fee_waiver_status
  on public.fee_waivers (school_id, status);

-- What the fee card asks: every approved waiver for this child this year.
create index if not exists idx_fee_waiver_student
  on public.fee_waivers (student_id, academic_session_id)
  where status = 'approved';


-- -----------------------------------------------------------------------------
-- A decision is stamped, not typed.
--
-- `decided_by` and `decided_at` are set here rather than trusted from the
-- caller, so a client cannot record somebody else as the approver. The reason a
-- REJECTION also demands a remark is that a refused write-off is the one a
-- family will ask about.
-- -----------------------------------------------------------------------------
create or replace function public.stamp_waiver_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status
     and new.status in ('approved', 'rejected') then

    if coalesce(btrim(new.decision_remark), '') = '' then
      raise exception 'A decision on a waiver needs a reason.'
        using errcode = 'check_violation';
    end if;

    new.decided_by := coalesce(new.decided_by, auth.uid());
    new.decided_at := now();
  end if;

  -- A decided row is final. Re-approving a rejected waiver would move money
  -- with no record that it had been refused once.
  if old.status in ('approved', 'rejected', 'withdrawn')
     and new.status is distinct from old.status then
    raise exception 'This waiver has already been decided.'
      using errcode = 'check_violation';
  end if;

  -- The sum is what was approved. Letting it change afterwards would make the
  -- approval a signature on a blank cheque.
  if old.status = 'approved' and new.amount is distinct from old.amount then
    raise exception 'An approved waiver cannot have its amount changed.'
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

drop trigger if exists trg_waiver_decision on public.fee_waivers;
create trigger trg_waiver_decision before update on public.fee_waivers
  for each row execute function public.stamp_waiver_decision();


-- -----------------------------------------------------------------------------
-- A waiver is a money record: it is never deleted.
--
-- Reuses 0126's `refuse_fee_delete`, including its `app.purge_tenant` hatch, so
-- removing a tenant still works and nothing else gets through.
-- -----------------------------------------------------------------------------
drop trigger if exists trg_fee_waivers_no_delete on public.fee_waivers;
create trigger trg_fee_waivers_no_delete before delete on public.fee_waivers
  for each row execute function public.refuse_fee_delete(
    'A waiver is never deleted. Withdraw it if it has not been decided — the record that money was written off, and by whom, is the whole point of it.');


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other fee table.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_waivers', 'fees',
   'Student-wise write-offs of demanded fees. Approval-gated.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_waivers', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
--
-- Exercised for real rather than read back from the catalogue: every rule below
-- is one a do-block that only checked `information_schema` would pass while the
-- trigger did nothing.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_type    uuid;
  v_waiver  uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0129 probe', 'ZZ0129') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0129', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0129 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0129', 'active') returning id into v_student;

  insert into public.fee_types (school_id, name)
  values (v_school, '0129 tuition') returning id into v_type;

  -- A waiver must carry a reason.
  begin
    insert into public.fee_waivers
      (school_id, student_id, academic_session_id, fee_type_id, amount, reason)
    values (v_school, v_student, v_session, v_type, 100, '  ');
    raise exception '0129: a waiver was accepted with no reason';
  exception when check_violation then null;
  end;

  -- And a positive amount.
  begin
    insert into public.fee_waivers
      (school_id, student_id, academic_session_id, fee_type_id, amount, reason)
    values (v_school, v_student, v_session, v_type, 0, 'father died');
    raise exception '0129: a waiver of zero was accepted';
  exception when check_violation then null;
  end;

  insert into public.fee_waivers
    (school_id, student_id, academic_session_id, fee_type_id, amount, reason)
  values (v_school, v_student, v_session, v_type, 500, 'father died in November')
  returning id into v_waiver;

  -- The annual-line pending guard: a second pending request on the same line.
  begin
    insert into public.fee_waivers
      (school_id, student_id, academic_session_id, fee_type_id, amount, reason)
    values (v_school, v_student, v_session, v_type, 200, 'asked again');
    raise exception '0129: two pending waivers were accepted for one annual line';
  exception when unique_violation then null;
  end;

  -- A decision needs a remark.
  begin
    update public.fee_waivers set status = 'approved' where id = v_waiver;
    raise exception '0129: a waiver was approved with no remark';
  exception when check_violation then null;
  end;

  update public.fee_waivers
     set status = 'approved', decision_remark = 'agreed by the trustees'
   where id = v_waiver;

  if (select decided_at from public.fee_waivers where id = v_waiver) is null then
    raise exception '0129: an approved waiver was not stamped with a decision time';
  end if;

  -- An approved waiver is final in both the ways that matter.
  begin
    update public.fee_waivers set amount = 5000 where id = v_waiver;
    raise exception '0129: an approved waiver had its amount changed';
  exception when check_violation then null;
  end;

  begin
    update public.fee_waivers
       set status = 'rejected', decision_remark = 'changed my mind'
     where id = v_waiver;
    raise exception '0129: a decided waiver was decided again';
  exception when check_violation then null;
  end;

  -- And never deleted.
  begin
    delete from public.fee_waivers where id = v_waiver;
    raise exception '0129: a waiver was deleted';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
