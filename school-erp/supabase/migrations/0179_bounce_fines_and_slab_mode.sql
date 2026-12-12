-- =============================================================================
-- 0179 — TWO THINGS 0178 GOT WRONG ABOUT SLABS, AND ONE IT LEFT OUT.
--
-- ── 1. A slab table has two readings, and 0178 hard-coded one ──────────────
-- "₹300 for days 1–30, ₹600 for days 31–60." Ask a school what a payment 31
-- days late costs and you get one of two answers, and BOTH are in use:
--
--   applicable   ₹600. The overdue days fall in the second band, so the second
--                band's figure is the fine. One band, one charge.
--   cumulative   ₹900. The payment passed through the first band and then into
--                the second, so it owes both.
--
-- 0178 implemented cumulative and called it the only correct reading, in a
-- comment, at length. That is right for a table of DAILY rates — ₹10 a day for
-- a week then ₹20 a day, where charging the whole fortnight at ₹20 overcharges
-- the latest families — and simply wrong for a table of FLAT amounts, which is
-- the commoner shape and the one every reference product defaults to.
--
-- So it becomes a choice, stated on the rule and shown in the worked example.
-- `applicable` is the default because it is what a flat table means and what a
-- school reading "₹600 for 31–60 days" expects to be charged.
--
-- ── 2. Not every fine is about being late ──────────────────────────────────
-- A cheque bounce fine is charged because the bank returned a cheque. It has no
-- due date, no grace period and no days: the event is the charge. `fee_fines`
-- could only express "late", so a school with a ₹500 bounce charge — which is
-- most of them, because their own bank charges them for it — had nowhere to
-- record it and took it in cash off the books.
--
-- ── Why the event is built here and not "later" ────────────────────────────
-- `fee-policy.ts` states the rule this module is written under: a setting that
-- binds to nothing is worse than no setting, because it tells a school it has a
-- control it does not have. A `cheque_bounce` fine kind with nothing in the
-- product able to bounce a cheque would be exactly that. So this migration also
-- gives a receipt a way to be returned by the bank, and gives the charge
-- somewhere to sit.
--
-- ── Why the bounce charge is STORED when every other fine is computed ──────
-- The difference is that a late fee is a function of today. Ask it again
-- tomorrow and it is a different, correct number. A bounce happened once, on a
-- date, for an amount fixed by whatever the rule said THEN — recomputing it
-- next term against a rule the school has since changed would silently restate
-- a charge a family has already been told about, and possibly already paid.
--
-- An event is recorded. A calculation is computed. This is an event.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. What kind of fine this is, and how its slabs are read.
-- -----------------------------------------------------------------------------
alter table public.fee_fines
  add column if not exists fine_kind text not null default 'late';

alter table public.fee_fines drop constraint if exists fee_fines_fine_kind_check;
alter table public.fee_fines
  add constraint fee_fines_fine_kind_check
  check (fine_kind in ('late', 'cheque_bounce'));

comment on column public.fee_fines.fine_kind is
  'What triggers the charge: paying after the due date, or a cheque returned by '
  'the bank. A cheque_bounce rule has no due date, no grace and no days — the '
  'event is the charge, and it is stamped on fee_bounce_charges rather than '
  'recomputed.';

alter table public.fee_fines
  add column if not exists slab_mode text not null default 'applicable';

alter table public.fee_fines drop constraint if exists fee_fines_slab_mode_check;
alter table public.fee_fines
  add constraint fee_fines_slab_mode_check
  check (slab_mode in ('applicable', 'cumulative'));

comment on column public.fee_fines.slab_mode is
  'How a slab table is read. `applicable`: only the band the overdue days fall '
  'into is charged — what a flat table means. `cumulative`: every band the '
  'delay passed through charges its own portion — what a table of daily rates '
  'means. Ignored by every fine_type but slab.';

-- A rule cannot be a bounce fine AND carry the machinery of a late one. Grace
-- days and an effective date are answers to "how late", which a bounce does not
-- ask; a map of instalments is "which line was late", which it does not have.
-- Refused rather than ignored: a screen showing 5 days' grace on a bounce fine
-- is a screen making a promise the engine will not keep.
alter table public.fee_fines drop constraint if exists fee_fines_bounce_is_simple;
alter table public.fee_fines
  add constraint fee_fines_bounce_is_simple
  check (
    fine_kind <> 'cheque_bounce'
    or (grace_days = 0 and mapping_mode = 'fee_type' and fine_type in ('fixed', 'percent'))
  );


-- -----------------------------------------------------------------------------
-- 2. A receipt can be returned by the bank.
--
-- A bounce IS a cancellation — the money was not received — so it travels the
-- path 0126 and `cancelFeeReceipt` already built: `deleted_at` is set, the
-- number stays consumed, the allocations travel with the dead receipt and stop
-- settling anything. `bounced_at` is what tells the register the difference
-- between a clerk voiding a mistake and a bank returning a cheque, which are
-- the same effect on the books and very different facts about the family.
-- -----------------------------------------------------------------------------
alter table public.fee_receipts
  add column if not exists bounced_at timestamptz;

comment on column public.fee_receipts.bounced_at is
  'The cheque was returned by the bank. Set alongside deleted_at — a bounce is '
  'a cancellation with a reason nobody at the school chose.';

create index if not exists idx_fee_receipts_bounced
  on public.fee_receipts (school_id, bounced_at desc)
  where bounced_at is not null;


create table if not exists public.fee_bounce_charges (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  student_id          uuid not null references public.students(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  -- One charge per bounce. A cheque returned twice is two receipts.
  receipt_id          uuid not null unique references public.fee_receipts(id) on delete cascade,

  -- Which rule produced the figure, kept for the reader who asks why it was
  -- ₹500. Retiring that rule does not disturb this row: the family was charged
  -- under what the rule said on the day, and that stays true afterwards.
  fine_id             uuid references public.fee_fines(id) on delete set null,

  /**
   * The line it lands on — taken from the largest allocation of the bounced
   * receipt, or the student's oldest open line when the receipt named none.
   *
   * A charge with no line could be seen and never settled: the counter takes
   * money against lines, and a write-off forgives one. Landing it on the line
   * the cheque was paying is both true and collectable.
   */
  fee_type_id         uuid not null references public.fee_types(id),
  installment_id      uuid references public.fee_schedule_installments(id),

  amount              numeric(12, 2) not null check (amount > 0),

  /** What the bank said. Required — "bounced" on its own is not a record. */
  reason              text not null check (length(btrim(reason)) >= 3),

  recorded_by         uuid references public.profiles(id),
  created_at          timestamptz not null default now()
);

comment on table public.fee_bounce_charges is
  'What a school charged one family because their cheque was returned. Stamped '
  'at the moment of the bounce, never recomputed: the rule may change, but what '
  'the family was told they owed on that day does not.';

create index if not exists idx_fee_bounce_student
  on public.fee_bounce_charges (student_id, academic_session_id);

-- A bounce charge is a money record: it is never deleted. Same trigger, same
-- `app.purge_tenant` hatch as every other row in this module.
drop trigger if exists trg_bounce_charge_no_delete on public.fee_bounce_charges;
create trigger trg_bounce_charge_no_delete before delete on public.fee_bounce_charges
  for each row execute function public.refuse_fee_delete(
    'A bounce charge is never deleted. Write it off instead — the record that a cheque was returned, and what the family was charged for it, is the whole point of it.');


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other fee table.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_bounce_charges', 'fees',
   'What a family was charged for a returned cheque. Stamped, not computed.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_bounce_charges', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_type    uuid;
  v_receipt uuid;
  v_fine    uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0179 probe', 'ZZ0179') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0179', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0179 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0179', 'active') returning id into v_student;

  insert into public.fee_types (school_id, name)
  values (v_school, '0179 tuition') returning id into v_type;

  /* -- The slab mode is a real column with a real check ------------------- */
  insert into public.fee_fines (school_id, name, fine_type, value, slab_mode)
  values (v_school, '0179 applicable', 'slab', 0, 'applicable');

  begin
    insert into public.fee_fines (school_id, name, fine_type, value, slab_mode)
    values (v_school, '0179 nonsense', 'slab', 0, 'whichever');
    raise exception '0179: an unknown slab mode was accepted';
  exception when check_violation then null;
  end;

  if (select slab_mode from public.fee_fines where name = '0179 applicable') <> 'applicable' then
    raise exception '0179: the slab mode did not stick';
  end if;

  -- Every rule written before this one reads the same way it always did? No —
  -- and that is deliberate. 0178 shipped cumulative; nothing in any school has
  -- a slab rule yet, so the default moves to the reading a flat table means.
  insert into public.fee_fines (school_id, name, fine_type, value)
  values (v_school, '0179 default', 'slab', 0) returning id into v_fine;

  if (select slab_mode from public.fee_fines where id = v_fine) <> 'applicable' then
    raise exception '0179: a new slab rule did not default to the applicable band';
  end if;

  /* -- A bounce fine may not carry late-fine machinery -------------------- */
  begin
    insert into public.fee_fines (school_id, name, fine_kind, fine_type, value, grace_days)
    values (v_school, '0179 bounce with grace', 'cheque_bounce', 'fixed', 500, 5);
    raise exception '0179: a bounce fine was allowed grace days';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_fines (school_id, name, fine_kind, fine_type, value, mapping_mode)
    values (v_school, '0179 bounce mapped', 'cheque_bounce', 'fixed', 500, 'installment');
    raise exception '0179: a bounce fine was allowed an instalment map';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_fines (school_id, name, fine_kind, fine_type, value)
    values (v_school, '0179 bounce per day', 'cheque_bounce', 'daily', 50);
    raise exception '0179: a bounce fine was allowed to charge per day';
  exception when check_violation then null;
  end;

  insert into public.fee_fines (school_id, name, fine_kind, fine_type, value)
  values (v_school, '0179 bounce', 'cheque_bounce', 'fixed', 500) returning id into v_fine;

  /* -- The charge, and what it refuses ------------------------------------ */
  insert into public.fee_receipts (school_id, student_id, academic_session_id, fee_for, amount, payment_mode)
  values (v_school, v_student, v_session, '0179 cheque', 5000, 'cheque')
  returning id into v_receipt;

  begin
    insert into public.fee_bounce_charges
      (school_id, student_id, academic_session_id, receipt_id, fine_id, fee_type_id, amount, reason)
    values (v_school, v_student, v_session, v_receipt, v_fine, v_type, 500, ' ');
    raise exception '0179: a bounce charge was accepted with no reason';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_bounce_charges
      (school_id, student_id, academic_session_id, receipt_id, fine_id, fee_type_id, amount, reason)
    values (v_school, v_student, v_session, v_receipt, v_fine, v_type, 0, 'funds insufficient');
    raise exception '0179: a bounce charge of nothing was accepted';
  exception when check_violation then null;
  end;

  insert into public.fee_bounce_charges
    (school_id, student_id, academic_session_id, receipt_id, fine_id, fee_type_id, amount, reason)
  values (v_school, v_student, v_session, v_receipt, v_fine, v_type, 500,
          'returned by the bank — funds insufficient');

  -- One charge per bounce.
  begin
    insert into public.fee_bounce_charges
      (school_id, student_id, academic_session_id, receipt_id, fine_id, fee_type_id, amount, reason)
    values (v_school, v_student, v_session, v_receipt, v_fine, v_type, 500, 'charged twice');
    raise exception '0179: one receipt was charged for bouncing twice';
  exception when unique_violation then null;
  end;

  -- Retiring the rule leaves the charge standing AND still attributed. The
  -- family was charged ₹500 under a rule that said ₹500, and that stays true
  -- after the school stops charging it — which is the whole reason the figure
  -- is stamped rather than recomputed.
  update public.fee_fines set archived_at = now() where id = v_fine;
  if not exists (
    select 1 from public.fee_bounce_charges
     where receipt_id = v_receipt and fine_id = v_fine and amount = 500
  ) then
    raise exception '0179: retiring the rule disturbed a charge already made under it';
  end if;

  -- And the charge itself is never deleted.
  begin
    delete from public.fee_bounce_charges where receipt_id = v_receipt;
    raise exception '0179: a bounce charge was deleted';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
