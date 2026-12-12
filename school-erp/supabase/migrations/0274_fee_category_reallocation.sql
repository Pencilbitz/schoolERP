-- =============================================================================
-- 0274 — MOVING A CHILD TO ANOTHER FEE CATEGORY, AFTER MONEY HAS COME IN.
--
-- ── What the product does today, and why it is wrong the moment cash lands ──
-- A student's fee category is a plain column on `students`, and nothing is
-- snapshotted: `loadStudentFeeCard` reads `fee_category_id`, finds the
-- structure priced for that class and that category, and computes the bill from
-- it live. So changing the category re-prices the whole year in one UPDATE.
--
-- Before anybody has paid, that is exactly right and this migration must not
-- get in its way. A school allocating in April moves forty children between
-- General and Staff Ward as many times as it likes; nothing has been collected,
-- nothing settles anything, and the bill simply changes.
--
-- After a receipt exists it is a different act. Payments are attached to LINES
-- — `fee_receipt_allocations` names a head and an instalment (0053) — and those
-- lines belong to the OLD price list. Re-price the year and the allocations
-- keep pointing at instalments the new structure does not raise, so:
--
--   the fee card looks up each new line's paid figure, finds nothing, and shows
--   the family owing the full year again
--
--   `received` still counts the money, and `unattributed` does not, because the
--   allocation rows do still exist — the payment is not shown as unattributed,
--   it is not shown at all
--
-- The money is in the day book, reconciled and banked, and the one screen a
-- parent is shown says they have paid nothing. That is the bug this migration
-- closes, and it closes it by making the move an explicit, recorded act rather
-- than a column write.
--
-- ── The three tables ────────────────────────────────────────────────────────
--   student_fee_category_changes       one move: from, to, and the money
--   student_fee_category_change_lines  the preview exactly as it was confirmed
--   apply_fee_category_reallocation()  the only writer, in one transaction
--
-- ── Why the line snapshot is stored and not recomputed ──────────────────────
-- Same reasoning as 0273's `collected_amount`. The interesting figure is the
-- one AT THE MOMENT OF THE MOVE: what each line was charged and had settled
-- before, what it became, and what the collected money was re-attached to. Six
-- months and two schedule edits later, recomputing would answer a different
-- question and answer it confidently.
--
-- ── Why the excess becomes a refund and not a credit ────────────────────────
-- A family pays ₹10,000 under General; the child is moved to Staff Ward, whose
-- whole year is ₹5,000. ₹5,000 of what was received now has no line to sit on.
-- Carrying it as an invisible credit would leave the school's books saying it
-- holds money it cannot name, and the family with nothing to show. So the same
-- transaction raises a refund against the receipts that hold it — a numbered
-- voucher, through 0067's own tables, under the school's own approval rule.
--
-- ── One transaction, because half of this is worse than none of it ──────────
-- The category flip, the re-attachment of every payment and the refund are one
-- act. A category updated whose allocations did not follow shows a family
-- owing a year they have paid; allocations rewritten under a category that did
-- not change shows the opposite. Both are money errors on a parent-facing
-- screen, so this is an RPC rather than a sequence of PostgREST calls.
-- =============================================================================

/* ---- The move ------------------------------------------------------------- */

create table if not exists public.student_fee_category_changes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  student_id          uuid not null references public.students(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  class_id            uuid references public.classes(id) on delete set null,

  /**
   * Where the child was and where they went.
   *
   * `on delete set null` with the names denormalised beside them, for the same
   * reason 0273 keeps the instalment's name: a category can be retired, and the
   * history of a move out of it is not less interesting once it is gone. Null
   * on either side is a real state — a child who had no category, or was taken
   * out of every one.
   */
  from_category_id    uuid references public.student_fee_categories(id) on delete set null,
  from_category_name  text,
  to_category_id      uuid references public.student_fee_categories(id) on delete set null,
  to_category_name    text,

  /** What the old price list charged for the year, and the new one charges. */
  previous_payable    numeric(12, 2) not null default 0 check (previous_payable >= 0),
  new_payable         numeric(12, 2) not null default 0 check (new_payable >= 0),

  /**
   * The money, as at the move.
   *
   *   collected     receipts less refunds already approved — what was in hand
   *   reallocated   how much of it the new price list had room for
   *   refunded      the rest, which left as a voucher
   *
   * `collected = reallocated + refunded` by construction, and the check below
   * holds the arithmetic rather than trusting the caller that computed it.
   */
  collected           numeric(12, 2) not null default 0 check (collected >= 0),
  reallocated         numeric(12, 2) not null default 0 check (reallocated >= 0),
  refunded            numeric(12, 2) not null default 0 check (refunded >= 0),

  /** What is still open on the new price list once the move is done. */
  pending             numeric(12, 2) not null default 0 check (pending >= 0),

  reason              text,

  /** Denormalised so the trail still names somebody after they leave. */
  changed_by          uuid references public.profiles(id) on delete set null,
  changed_by_name     text,
  changed_by_role     text,
  changed_at          timestamptz not null default now(),

  constraint student_fee_category_changes_balances
    check (round(reallocated + refunded, 2) = round(collected, 2)),

  -- A move to the category the child is already in is not a move.
  constraint student_fee_category_changes_moved
    check (from_category_id is distinct from to_category_id)
);

comment on table public.student_fee_category_changes is
  'Every move of a student between fee categories after collection had started: '
  'what the year cost before and after, what was in hand, how much of it the new '
  'price list absorbed and how much went back. Append-only, written only by '
  'apply_fee_category_reallocation(). See 0274.';

comment on column public.student_fee_category_changes.collected is
  'Receipts less approved refunds AS AT the move — what the school was holding '
  'when somebody pressed Confirm, not what it holds now.';

-- The register on the student's fee card: one child, newest first.
create index if not exists idx_fee_category_changes_student
  on public.student_fee_category_changes (student_id, changed_at desc);

create index if not exists idx_fee_category_changes_school
  on public.student_fee_category_changes (school_id, changed_at desc);


/* ---- Which vouchers it raised --------------------------------------------- */

/**
 * A move can need more than one refund row.
 *
 * A refund names one receipt (0067) and cannot exceed it, so ₹5,000 of excess
 * sitting across three part-payments is three vouchers. Kept as its own table
 * rather than a single `refund_id` column for that reason alone.
 */
create table if not exists public.student_fee_category_change_refunds (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  change_id   uuid not null references public.student_fee_category_changes(id) on delete cascade,
  refund_id   uuid not null references public.fee_refunds(id) on delete restrict,
  created_at  timestamptz not null default now(),
  unique (change_id, refund_id)
);

create index if not exists idx_fee_category_change_refunds_change
  on public.student_fee_category_change_refunds (change_id);


/* ---- The preview, as it was confirmed -------------------------------------- */

create table if not exists public.student_fee_category_change_lines (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  change_id       uuid not null references public.student_fee_category_changes(id) on delete cascade,

  /**
   * The line this row is about, by head and instalment.
   *
   * `on delete set null` on both, names denormalised: this is a photograph of a
   * screen somebody agreed to, and it has to stay readable after the schedule
   * it described has been edited or the head retired.
   */
  fee_type_id     uuid references public.fee_types(id) on delete set null,
  fee_type_name   text not null,
  installment_id  uuid references public.fee_schedule_installments(id) on delete set null,
  installment_name text,

  /**
   * Which side of the move this line was on.
   *
   *   carried  — priced by both price lists
   *   dropped  — the old list charged it, the new one does not
   *   added    — the new list charges it, the old one did not
   */
  disposition     text not null check (disposition in ('carried', 'dropped', 'added')),

  previous_payable numeric(12, 2) not null default 0 check (previous_payable >= 0),
  previous_paid    numeric(12, 2) not null default 0 check (previous_paid >= 0),
  new_payable      numeric(12, 2) not null default 0 check (new_payable >= 0),
  /** What the collected money was re-attached to on this line. */
  new_paid         numeric(12, 2) not null default 0 check (new_paid >= 0),
  new_pending      numeric(12, 2) not null default 0 check (new_pending >= 0),

  sort_order      int not null default 0,
  created_at      timestamptz not null default now()
);

create index if not exists idx_fee_category_change_lines_change
  on public.student_fee_category_change_lines (change_id, sort_order);

comment on table public.student_fee_category_change_lines is
  'The reallocation table exactly as it was shown before Confirm — one row per '
  'line, both price lists side by side. Stored, not recomputed: the figure that '
  'matters is the one at the moment of the move.';


/* ---- What each RECEIPT settled, before and after ---------------------------- */

/**
 * The line snapshot above is the STUDENT's story: this head cost that much, and
 * now it costs this much. This table is the RECEIPT's story, and an auditor
 * asks for it in exactly those words:
 *
 *   "RCP0003 says it settled Tuition Quarter 1 for ₹1,500. Today the same
 *    receipt says ₹250. When did that change, who changed it, and where did
 *    the other ₹1,250 go?"
 *
 * Nothing else in the database can answer it. `fee_receipt_allocations` holds
 * only the CURRENT attribution — the whole point of a reallocation is that it
 * rewrites those rows — and the student-level snapshot totals the lines without
 * saying which payment each figure came out of. So the before and after are
 * recorded per receipt, per line, at the moment they are swapped.
 *
 * Both sides are nullable-by-value rather than by row: a line that gained an
 * attribution has `previous_amount` 0, one that lost it has `new_amount` 0, and
 * a row exists for every pairing either side had. Reading the table with no
 * filter reconstructs both attributions exactly.
 */
create table if not exists public.student_fee_category_change_moves (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  change_id        uuid not null references public.student_fee_category_changes(id) on delete cascade,

  /**
   * The receipt whose attribution moved.
   *
   * `on delete restrict` — unlike everything else here, which sets null. A
   * receipt cannot be deleted at all (0126), so the restriction can never fire;
   * it is written this way to say that this row is meaningless without the
   * receipt it is about, where the head and the instalment beside it are merely
   * nicer to read than a uuid.
   */
  receipt_id       uuid not null references public.fee_receipts(id) on delete restrict,
  receipt_no       text,

  fee_type_id      uuid references public.fee_types(id) on delete set null,
  fee_type_name    text not null,
  installment_id   uuid references public.fee_schedule_installments(id) on delete set null,
  installment_name text,
  /** The one-off charge this line is, when it is one (0271). */
  adhoc_charge_id  uuid references public.fee_adhoc_charges(id) on delete set null,

  previous_amount  numeric(12, 2) not null default 0 check (previous_amount >= 0),
  new_amount       numeric(12, 2) not null default 0 check (new_amount >= 0),

  created_at       timestamptz not null default now(),

  -- A pairing that was zero on both sides is not a move and is not recorded.
  constraint student_fee_category_change_moves_moved
    check (previous_amount > 0 or new_amount > 0)
);

comment on table public.student_fee_category_change_moves is
  'What each receipt settled before a category move and what it settles after — '
  'one row per receipt per line. The only record of an attribution that has been '
  'rewritten; fee_receipt_allocations holds the current one alone. See 0274.';

create index if not exists idx_fee_category_change_moves_change
  on public.student_fee_category_change_moves (change_id);

-- "What has happened to this receipt", which is the question an auditor asks
-- with the paper in their hand.
create index if not exists idx_fee_category_change_moves_receipt
  on public.student_fee_category_change_moves (receipt_id, created_at desc);


/* ---- Append-only ----------------------------------------------------------- */

create or replace function public.refuse_fee_category_history_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE'
     and coalesce(current_setting('app.purge_tenant', true), '') = 'on' then
    return old;
  end if;

  raise exception
    'A fee category move is a record of money that was moved and cannot be %.',
    case tg_op when 'DELETE' then 'deleted' else 'edited' end
    using errcode = 'check_violation';
end $$;

comment on function public.refuse_fee_category_history_edit() is
  'Holds the 0274 trail append-only. Bypassed by app.purge_tenant on DELETE '
  'alone, for removing a whole school.';

drop trigger if exists trg_fee_category_changes_no_delete on public.student_fee_category_changes;
create trigger trg_fee_category_changes_no_delete
  before delete on public.student_fee_category_changes
  for each row execute function public.refuse_fee_category_history_edit();

/*
 * Column scoped, and deliberately omitting `from_category_id` /
 * `to_category_id`: those are written by the foreign keys' own `set null` when
 * a category is retired, which is the database tidying up after itself and not
 * somebody rewriting history. The names beside them are what the trail reads
 * from, and those are guarded.
 */
drop trigger if exists trg_fee_category_changes_no_edit on public.student_fee_category_changes;
create trigger trg_fee_category_changes_no_edit
  before update of
    school_id, student_id, academic_session_id, class_id,
    from_category_name, to_category_name,
    previous_payable, new_payable,
    collected, reallocated, refunded, pending,
    reason, changed_by, changed_by_name, changed_by_role, changed_at
  on public.student_fee_category_changes
  for each row execute function public.refuse_fee_category_history_edit();

drop trigger if exists trg_fee_category_change_lines_no_delete on public.student_fee_category_change_lines;
create trigger trg_fee_category_change_lines_no_delete
  before delete on public.student_fee_category_change_lines
  for each row execute function public.refuse_fee_category_history_edit();

drop trigger if exists trg_fee_category_change_moves_no_delete on public.student_fee_category_change_moves;
create trigger trg_fee_category_change_moves_no_delete
  before delete on public.student_fee_category_change_moves
  for each row execute function public.refuse_fee_category_history_edit();


/* ---- Reading it ------------------------------------------------------------ */

/**
 * Read with the fees page, written by nobody but the RPC below.
 *
 * Same bargain as 0273: no insert, update or delete policy exists, so a client
 * holding the fees grant can see every move and cannot forge one.
 */
alter table public.student_fee_category_changes        enable row level security;
alter table public.student_fee_category_change_lines   enable row level security;
alter table public.student_fee_category_change_refunds enable row level security;
alter table public.student_fee_category_change_moves   enable row level security;

drop policy if exists student_fee_category_changes_select on public.student_fee_category_changes;
create policy student_fee_category_changes_select on public.student_fee_category_changes
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('fees', false)));

drop policy if exists student_fee_category_change_lines_select on public.student_fee_category_change_lines;
create policy student_fee_category_change_lines_select on public.student_fee_category_change_lines
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('fees', false)));

drop policy if exists student_fee_category_change_refunds_select on public.student_fee_category_change_refunds;
create policy student_fee_category_change_refunds_select on public.student_fee_category_change_refunds
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('fees', false)));

drop policy if exists student_fee_category_change_moves_select on public.student_fee_category_change_moves;
create policy student_fee_category_change_moves_select on public.student_fee_category_change_moves
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('fees', false)));


-- =============================================================================
-- 0126'S GUARD, AND THE ONE ACT THAT HAS TO GET PAST IT.
--
-- `fee_receipt_allocations` refuses DELETE — "A receipt line is never deleted.
-- Cancel the receipt it belongs to." That rule is right and this migration does
-- not weaken it: the application offers no button for it, and everything that
-- is not the application is answered by the trigger.
--
-- ── Why a reallocation is not the thing that rule forbids ──────────────────
-- What 0126 protects is the RECORD of money: the receipt, its number, its
-- amount, its date, the day it was banked on. A reallocation touches none of
-- them. The receipt stays exactly as written and exactly as reconciled; what
-- changes is which instalment it settles, because the instalment it used to
-- settle is no longer charged.
--
-- And the thing the guard exists to prevent — a line disappearing with nothing
-- to say it was ever there — is what the 0274 snapshot answers: every line, the
-- figure before, the figure after, who moved it and when, written in the same
-- transaction and itself undeletable.
--
-- ── Why the hatch is this narrow ──────────────────────────────────────────
-- Only the two ALLOCATION tables, and only inside a transaction that has
-- deliberately turned it on. `fee_receipts`, `fee_refunds`, `fee_challans` and
-- the masters stay absolutely undeletable, which is where the rule's real force
-- was always aimed. `set_config(..., true)` is transaction-local by
-- construction, so it cannot be left switched on by a connection that goes back
-- into the pool — the same property `app.purge_tenant` relies on.
-- =============================================================================
create or replace function public.refuse_fee_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- The tenant purge, and nothing else. Transaction-local by construction: a
  -- `set_config(..., true)` cannot outlive the statement that set it, so this
  -- cannot be left switched on by a connection that goes back into the pool.
  if coalesce(current_setting('app.purge_tenant', true), '') = 'on' then
    return old;
  end if;

  -- A fee category move re-attaching what a receipt settled (0274). The receipt
  -- itself is untouched and the move is recorded line by line; only the two
  -- allocation tables are reachable this way.
  if coalesce(current_setting('app.fee_reallocation', true), '') = 'on'
     and tg_table_name in ('fee_receipt_allocations', 'fee_refund_allocations') then
    return old;
  end if;

  raise exception '%', coalesce(
    tg_argv[0],
    format('A %s record cannot be deleted.', tg_table_name))
    using errcode = 'check_violation';
end $$;

comment on function public.refuse_fee_delete() is
  'Refuses DELETE on the fee ledger and its masters. The application no longer '
  'offers the button; this is what answers everything that is not the '
  'application. Bypassed by app.purge_tenant, for removing a whole school, and '
  'by app.fee_reallocation for the allocation tables alone — see 0274.';


-- =============================================================================
-- THE WRITER.
--
-- Everything a move touches, in one statement of work:
--
--   1. every payment the student has made is detached from the old price
--      list's lines and re-attached to the new one's
--   2. approved refunds stop naming lines that no longer exist
--   3. the category itself changes
--   4. anything the new price list has no room for leaves as a voucher
--   5. the trail records all four, with the table the clerk agreed to
--
-- Handed the plan rather than computing it, because the plan is what a human
-- was shown and approved. The arithmetic lives in `src/features/fees/
-- reallocation.ts` where `scripts/ci/money-rules.ts` can check it line by line;
-- what this function will not do is take the caller's word for the invariants —
-- the receipts must be the student's, the lines must fit the receipts, and the
-- totals must balance, all re-checked here.
-- =============================================================================
create or replace function public.apply_fee_category_reallocation(
  p_student        uuid,
  p_to_category    uuid,
  p_allocations    jsonb default '[]'::jsonb,
  p_refunds        jsonb default '[]'::jsonb,
  p_lines          jsonb default '[]'::jsonb,
  p_totals         jsonb default '{}'::jsonb,
  p_reason         text default null,
  p_refund_status  text default 'approved',
  p_refund_mode    text default 'cash',
  p_refund_reason  text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_school     uuid := public.current_school_id();
  v_student    public.students%rowtype;
  v_actor      public.profiles%rowtype;
  v_from_name  text;
  v_to_name    text;
  v_change     uuid;
  v_refund     uuid;
  v_row        jsonb;
  v_pending    int;
  v_over       record;
  v_refunded   numeric(12, 2);
  v_vouchers   jsonb := '[]'::jsonb;
  /*
   * The attribution as it stands, read into memory before it is overwritten.
   *
   * Held as jsonb rather than a temp table: a SECURITY DEFINER function behind
   * a connection pooler should not be creating session objects, and this is one
   * student's receipts — tens of rows, not thousands.
   */
  v_before     jsonb := '[]'::jsonb;
begin
  if v_school is null then
    raise exception 'No school in context.' using errcode = 'check_violation';
  end if;

  -- The same grant the move itself needs. A definer function is outside RLS, so
  -- this is the only thing standing between the plan and the money.
  if not public.can_access('fees', true) then
    raise exception 'You do not have permission to change fees.'
      using errcode = 'insufficient_privilege';
  end if;

  select * into v_student from public.students where id = p_student;

  if v_student.id is null or v_student.school_id is distinct from v_school then
    raise exception 'That student could not be found.' using errcode = 'no_data_found';
  end if;

  if v_student.fee_category_id is not distinct from p_to_category then
    raise exception 'That student is already in this fee category.'
      using errcode = 'check_violation';
  end if;

  if p_to_category is not null then
    select name into v_to_name
      from public.student_fee_categories
     where id = p_to_category and school_id = v_school;

    if v_to_name is null then
      raise exception 'That fee category could not be found.' using errcode = 'no_data_found';
    end if;
  end if;

  select name into v_from_name
    from public.student_fee_categories
   where id = v_student.fee_category_id;

  /**
   * A refund still waiting for a decision blocks the move.
   *
   * Not a technicality. A pending refund holds a claim on its receipt that
   * `check_refund_total` counts (0067), so the excess this move wants to return
   * may or may not fit depending on a decision nobody has taken yet — and the
   * approver would afterwards be deciding about a settlement that has since
   * been rearranged underneath them. Settle it first, then move the child.
   */
  select count(*) into v_pending
    from public.fee_refunds
   where student_id = p_student and status = 'pending';

  if v_pending > 0 then
    raise exception
      'This student has % refund(s) awaiting a decision. Settle those before moving them to another fee category.',
      v_pending using errcode = 'check_violation';
  end if;

  /* -- The plan must be about this student's own live receipts -------------- */

  if exists (
    select 1
      from jsonb_to_recordset(p_allocations) as a(receipt_id uuid, amount numeric)
     where a.receipt_id is null
        or not exists (
             select 1 from public.fee_receipts r
              where r.id = a.receipt_id
                and r.student_id = p_student
                and r.school_id = v_school
                and r.deleted_at is null)
  ) then
    raise exception 'The plan names a receipt that does not belong to this student.'
      using errcode = 'check_violation';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(p_refunds) as f(receipt_id uuid, amount numeric)
     where f.receipt_id is null
        or not exists (
             select 1 from public.fee_receipts r
              where r.id = f.receipt_id
                and r.student_id = p_student
                and r.school_id = v_school
                and r.deleted_at is null)
  ) then
    raise exception 'The refund names a receipt that does not belong to this student.'
      using errcode = 'check_violation';
  end if;

  -- Checked here for a sentence somebody can act on; 0053's constraint trigger
  -- checks it again at commit, which is what actually makes it true.
  for v_over in
    select a.receipt_id, sum(a.amount) as planned, r.amount as collected
      from jsonb_to_recordset(p_allocations) as a(receipt_id uuid, amount numeric)
      join public.fee_receipts r on r.id = a.receipt_id
     group by a.receipt_id, r.amount
    having sum(a.amount) > r.amount
  loop
    raise exception
      'The plan attaches % to a receipt that only collected %.',
      v_over.planned, v_over.collected using errcode = 'check_violation';
  end loop;

  /* -- 1. Detach every payment from the old price list ---------------------- */

  /*
   * The hatch, open for two statements and no longer.
   *
   * Turned off again by hand below rather than left to the transaction's end:
   * everything after this point INSERTS, and a guard that stays open for the
   * rest of a long function is a guard somebody will eventually write a delete
   * under by accident.
   */
  select coalesce(jsonb_agg(jsonb_build_object(
           'receipt_id',      a.receipt_id,
           'fee_type_id',     a.fee_type_id,
           'installment_id',  a.installment_id,
           'adhoc_charge_id', a.adhoc_charge_id,
           'amount',          a.amount)), '[]'::jsonb)
    into v_before
    from public.fee_receipt_allocations a
    join public.fee_receipts r on r.id = a.receipt_id
   where r.student_id = p_student
     and r.deleted_at is null;

  perform set_config('app.fee_reallocation', 'on', true);

  delete from public.fee_receipt_allocations a
   using public.fee_receipts r
   where a.receipt_id = r.id
     and r.student_id = p_student
     and r.deleted_at is null;

  /**
   * 2. And stop the refunds naming lines that are about to stop existing.
   *
   * A refund's allocation rows say which instalments it reopened (0067). After
   * a re-pricing those instalments may not be charged at all, and the fee card
   * would subtract them from lines the money was never on. The refund itself is
   * untouched — the voucher, its number, its amount and its reason all stand,
   * and `received` is still net of it. What goes is only the line-level detail,
   * which the plan below has already accounted for: the collected figure it was
   * built from was net of every approved refund.
   */
  delete from public.fee_refund_allocations a
   using public.fee_refunds f
   where a.refund_id = f.id
     and f.student_id = p_student
     and f.status = 'approved';

  perform set_config('app.fee_reallocation', 'off', true);

  /* -- 3. Re-attach it to the new one --------------------------------------- */

  insert into public.fee_receipt_allocations
    (school_id, receipt_id, fee_type_id, installment_id, adhoc_charge_id, amount)
  select v_school, a.receipt_id, a.fee_type_id, a.installment_id, a.adhoc_charge_id, a.amount
    from jsonb_to_recordset(p_allocations)
      as a(receipt_id uuid, fee_type_id uuid, installment_id uuid,
           adhoc_charge_id uuid, amount numeric)
   where a.amount > 0;

  /* -- 4. The category itself ----------------------------------------------- */

  update public.students set fee_category_id = p_to_category where id = p_student;

  /* -- 5. The trail --------------------------------------------------------- */

  select * into v_actor from public.profiles where id = auth.uid();

  insert into public.student_fee_category_changes (
    school_id, student_id, academic_session_id, class_id,
    from_category_id, from_category_name, to_category_id, to_category_name,
    previous_payable, new_payable,
    collected, reallocated, refunded, pending,
    reason, changed_by, changed_by_name, changed_by_role
  )
  values (
    v_school, p_student, v_student.academic_session_id, v_student.class_id,
    v_student.fee_category_id, v_from_name, p_to_category, v_to_name,
    coalesce((p_totals ->> 'previousPayable')::numeric, 0),
    coalesce((p_totals ->> 'newPayable')::numeric, 0),
    coalesce((p_totals ->> 'collected')::numeric, 0),
    coalesce((p_totals ->> 'reallocated')::numeric, 0),
    coalesce((p_totals ->> 'refunded')::numeric, 0),
    coalesce((p_totals ->> 'pending')::numeric, 0),
    nullif(btrim(p_reason), ''),
    v_actor.id, v_actor.full_name, v_actor.role
  )
  returning id into v_change;

  insert into public.student_fee_category_change_lines (
    school_id, change_id, fee_type_id, fee_type_name, installment_id, installment_name,
    disposition, previous_payable, previous_paid, new_payable, new_paid, new_pending, sort_order
  )
  select
    v_school, v_change, l.fee_type_id, l.fee_type_name, l.installment_id, l.installment_name,
    l.disposition,
    coalesce(l.previous_payable, 0), coalesce(l.previous_paid, 0),
    coalesce(l.new_payable, 0), coalesce(l.new_paid, 0), coalesce(l.new_pending, 0),
    coalesce(l.sort_order, 0)
    from jsonb_to_recordset(p_lines)
      as l(fee_type_id uuid, fee_type_name text, installment_id uuid, installment_name text,
           disposition text, previous_payable numeric, previous_paid numeric,
           new_payable numeric, new_paid numeric, new_pending numeric, sort_order int);

  /**
   * And the same act seen from the receipts.
   *
   * A FULL OUTER JOIN, so a pairing that only one side has still gets a row: a
   * line that lost its attribution appears with `new_amount` 0, one that gained
   * it with `previous_amount` 0.
   *
   * The two nullable keys are coalesced to the nil uuid rather than compared
   * with `is not distinct from`. Both express the same thing and only one of
   * them runs: Postgres refuses a FULL JOIN whose condition is not
   * merge- or hash-joinable, and `is not distinct from` is neither —
   *
   *   FULL JOIN is only supported with merge-joinable or hash-joinable
   *   join conditions
   *
   * — while `=` over a coalesce is a plain hashable equality. The nil uuid is
   * safe as the stand-in because `gen_random_uuid()` cannot produce it: it is
   * the one value in the space that means "no row here".
   *
   * `receipt_id` and `fee_type_id` are joined bare — an allocation cannot exist
   * without either, on both sides, by the table's own NOT NULLs.
   */
  insert into public.student_fee_category_change_moves (
    school_id, change_id, receipt_id, receipt_no,
    fee_type_id, fee_type_name, installment_id, installment_name, adhoc_charge_id,
    previous_amount, new_amount
  )
  select
    v_school,
    v_change,
    coalesce(b.receipt_id, a.receipt_id),
    r.receipt_no,
    coalesce(b.fee_type_id, a.fee_type_id),
    coalesce(t.name, 'Unknown head'),
    coalesce(b.installment_id, a.installment_id),
    i.name,
    coalesce(b.adhoc_charge_id, a.adhoc_charge_id),
    coalesce(b.amount, 0),
    coalesce(a.amount, 0)
    from jsonb_to_recordset(v_before)
      as b(receipt_id uuid, fee_type_id uuid, installment_id uuid,
           adhoc_charge_id uuid, amount numeric)
    full outer join jsonb_to_recordset(p_allocations)
      as a(receipt_id uuid, fee_type_id uuid, installment_id uuid,
           adhoc_charge_id uuid, amount numeric)
      on  a.receipt_id  = b.receipt_id
      and a.fee_type_id = b.fee_type_id
      and coalesce(a.installment_id,  '00000000-0000-0000-0000-000000000000'::uuid)
        = coalesce(b.installment_id,  '00000000-0000-0000-0000-000000000000'::uuid)
      and coalesce(a.adhoc_charge_id, '00000000-0000-0000-0000-000000000000'::uuid)
        = coalesce(b.adhoc_charge_id, '00000000-0000-0000-0000-000000000000'::uuid)
    left join public.fee_receipts r
      on r.id = coalesce(b.receipt_id, a.receipt_id)
    left join public.fee_types t
      on t.id = coalesce(b.fee_type_id, a.fee_type_id)
    left join public.fee_schedule_installments i
      on i.id = coalesce(b.installment_id, a.installment_id)
   where coalesce(b.amount, 0) > 0 or coalesce(a.amount, 0) > 0;

  /* -- 6. And the money the new price list had no room for ------------------ */

  for v_row in select value from jsonb_array_elements(p_refunds)
  loop
    v_refunded := (v_row ->> 'amount')::numeric;
    if coalesce(v_refunded, 0) <= 0 then
      continue;
    end if;

    insert into public.fee_refunds (
      school_id, academic_session_id, student_id, class_id, receipt_id,
      amount, reason, mode, status, requested_by, decided_by, decided_at
    )
    values (
      v_school, v_student.academic_session_id, p_student, v_student.class_id,
      (v_row ->> 'receipt_id')::uuid,
      v_refunded,
      coalesce(nullif(btrim(p_refund_reason), ''),
               'Fee category changed from ' || coalesce(v_from_name, 'no category') ||
               ' to ' || coalesce(v_to_name, 'no category') ||
               ' — collected more than the new category charges.'),
      coalesce(p_refund_mode, 'cash'),
      coalesce(p_refund_status, 'approved'),
      v_actor.id,
      case when p_refund_status = 'approved' then v_actor.id end,
      case when p_refund_status = 'approved' then now() end
    )
    returning id into v_refund;

    insert into public.student_fee_category_change_refunds (school_id, change_id, refund_id)
    values (v_school, v_change, v_refund);

    v_vouchers := v_vouchers || jsonb_build_object(
      'id', v_refund,
      'refund_no', (select refund_no from public.fee_refunds where id = v_refund),
      'amount', v_refunded);
  end loop;

  return jsonb_build_object('change_id', v_change, 'refunds', v_vouchers);
end $$;

comment on function public.apply_fee_category_reallocation(uuid, uuid, jsonb, jsonb, jsonb, jsonb, text, text, text, text) is
  'Moves a student to another fee category and re-attaches every payment they '
  'have made to the new price list, refunding whatever it has no room for — all '
  'in one transaction. The only writer of the 0274 trail. See the module '
  'header for why this is not a column write.';

revoke all on function public.apply_fee_category_reallocation(uuid, uuid, jsonb, jsonb, jsonb, jsonb, text, text, text, text)
  from public, anon;
grant execute on function public.apply_fee_category_reallocation(uuid, uuid, jsonb, jsonb, jsonb, jsonb, text, text, text, text)
  to authenticated;


-- =============================================================================
-- Verification.
--
-- What is checked here: that the trail balances, that it refuses a move to the
-- category the child is already in, that it can be neither edited nor deleted,
-- that the line snapshot survives the head it describes being retired, and that
-- a school carrying the trail can still be purged.
--
-- What is NOT checked here, and cannot be: `apply_fee_category_reallocation()`
-- reads `auth.uid()` and `current_school_id()`, and a migration has no signed-in
-- user. Its arithmetic is checked as a pure function by G7
-- (`scripts/ci/money-rules.ts`); the constraints below are what protect the row
-- whichever way it arrives.
-- =============================================================================
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_general  uuid;
  v_staff    uuid;
  v_student  uuid;
  v_head     uuid;
  v_change   uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0274 category move probe', 'ZZ0274')
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0274', '2026-04-01', '2027-03-31')
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'I') returning id into v_class;

  -- Named oddly on purpose: a new school is seeded with the ordinary ones
  -- (General, Tuition), and a probe that reused those names collides with the
  -- seed rather than testing anything.
  insert into public.student_fee_categories (school_id, name)
  values (v_school, 'ZZ0274 From') returning id into v_general;

  insert into public.student_fee_categories (school_id, name)
  values (v_school, 'ZZ0274 To') returning id into v_staff;

  insert into public.fee_types (school_id, name)
  values (v_school, 'ZZ0274 Head') returning id into v_head;

  insert into public.students
    (school_id, academic_session_id, class_id, first_name, fee_category_id)
  values (v_school, v_session, v_class, 'Probe', v_general)
  returning id into v_student;

  -- Money that does not add up.
  begin
    insert into public.student_fee_category_changes
      (school_id, student_id, from_category_id, to_category_id,
       collected, reallocated, refunded)
    values (v_school, v_student, v_general, v_staff, 10000, 5000, 4000);
    raise exception '0274: a move was recorded where the money did not balance';
  exception when check_violation then null;
  end;

  -- A move to where the child already is.
  begin
    insert into public.student_fee_category_changes
      (school_id, student_id, from_category_id, to_category_id)
    values (v_school, v_student, v_general, v_general);
    raise exception '0274: a move to the same category was recorded as a move';
  exception when check_violation then null;
  end;

  -- The real thing: ten thousand in, five thousand of it re-attached, five back.
  insert into public.student_fee_category_changes
    (school_id, student_id, academic_session_id, class_id,
     from_category_id, from_category_name, to_category_id, to_category_name,
     previous_payable, new_payable, collected, reallocated, refunded, pending, reason)
  values (v_school, v_student, v_session, v_class,
          v_general, 'ZZ0274 From', v_staff, 'ZZ0274 To',
          12000, 5000, 10000, 5000, 5000, 0, 'Parent joined the staff')
  returning id into v_change;

  insert into public.student_fee_category_change_lines
    (school_id, change_id, fee_type_id, fee_type_name, disposition,
     previous_payable, previous_paid, new_payable, new_paid, new_pending)
  values (v_school, v_change, v_head, 'ZZ0274 Head', 'carried', 12000, 10000, 5000, 5000, 0);

  -- Neither edited…
  begin
    update public.student_fee_category_changes set refunded = 0 where id = v_change;
    raise exception '0274: recorded history was rewritten';
  exception when check_violation then null;
  end;

  -- …nor deleted.
  begin
    delete from public.student_fee_category_changes where id = v_change;
    raise exception '0274: recorded history was deleted';
  exception when check_violation then null;
  end;

  /*
   * The snapshot reads back under its own names.
   *
   * The FK's `on delete set null` is what keeps a line readable after its head
   * goes, and it cannot be exercised from here: 0126 refuses to delete a
   * `fee_types` row at all, which is a stronger guarantee than the one being
   * tested. What is checked is the half that does the work — that the names are
   * on the row and not looked up through the ids.
   */
  if not exists (
    select 1 from public.student_fee_category_change_lines
     where change_id = v_change
       and fee_type_name = 'ZZ0274 Head'
       and disposition = 'carried'
       and new_paid = 5000
  ) then
    raise exception '0274: the line snapshot did not read back as it was written';
  end if;

  if to_regclass('public.student_fee_category_change_moves') is null then
    raise exception '0274: the receipt-level record of what moved was not created';
  end if;

  if to_regprocedure(
       'public.apply_fee_category_reallocation(uuid, uuid, jsonb, jsonb, jsonb, jsonb, text, text, text, text)'
     ) is null then
    raise exception '0274: the writer was not created';
  end if;

  perform public.purge_school(v_school);

  if exists (select 1 from public.student_fee_category_changes where school_id = v_school) then
    raise exception '0274: the trail outlived the school it belonged to';
  end if;
end $$;

notify pgrst, 'reload schema';
