-- =============================================================================
-- 0275 — LAST YEAR'S DUES DO NOT DISAPPEAR AT A SESSION BOUNDARY.
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- `promote_students` copies a child into the new session as a NEW row with a
-- new id, linked home by `promoted_from_id` (0103). Every fee screen reads by
-- `students.id`, so on the morning a school promotes, a family owing ₹4,300 of
-- 2026-27 opens 2027-28 owing nothing. The debt is not gone — it is sitting on
-- a row nobody's counter is pointed at any more — but a clerk cannot see it, a
-- dues register does not report it and no receipt can settle it. The school
-- finds out at audit, or when the child leaves.
--
-- ── What this migration is FOR ─────────────────────────────────────────────
-- One column: which academic session each allocation line belongs to.
--
-- The arrear itself needs no new table. A previous year's dues are already
-- fully described by that year's own rows — the price list, the schedule, the
-- concessions, the receipts against it — and copying a balance forward into an
-- "opening balance" row would create a second answer to "what does this family
-- owe for 2026-27", which is the drift the fee module refuses everywhere else.
-- The arrear is DERIVED, by walking `promoted_from_id` back and re-reading the
-- year that raised it. Nothing to reconcile, because nothing is duplicated.
--
-- What genuinely could not be expressed before is the payment. One receipt
-- taken today may settle a 2026-27 instalment AND a 2027-28 one — that is the
-- whole point of collecting arrears at the counter — and the allocation row had
-- no way to say which year its line belonged to:
--
--   * `fee_types` are school-level (`unique (school_id, name)`, 0006). "Tuition"
--     is the same row in both years.
--   * `installment_id` is session-scoped and therefore distinguishing — but it
--     is NULL for a head charged for the year with no schedule, which is not a
--     rare shape.
--
-- So two lines for one head, one per year, both with a null instalment, were
-- indistinguishable. The card keys paid amounts as `feeType:installment`; both
-- landed in the same bucket and one payment showed both years settled.
--
-- ── Why the unique constraint is left alone ────────────────────────────────
-- 0053's `unique (receipt_id, fee_type_id, installment_id)` already permits the
-- two rows above, because Postgres treats NULLs as distinct in a unique key. It
-- was never the thing stopping this; the ambiguity was in the reader. Widening
-- it would change nothing and would rewrite an index on every school's
-- allocation history for that nothing.
--
-- ── Nullable, and backfilled ───────────────────────────────────────────────
-- Nullable because `fee_receipts.academic_session_id` is itself nullable, so a
-- NOT NULL here would refuse a legitimate receipt against a student enrolled in
-- no session. The backfill copies the receipt's own session onto its lines,
-- which is exactly what every existing row means: before this, an allocation
-- could only ever settle the year its receipt was raised in.
-- =============================================================================

alter table public.fee_receipt_allocations
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete restrict;

alter table public.fee_refund_allocations
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete restrict;

comment on column public.fee_receipt_allocations.academic_session_id is
  'The academic year this line settles. Usually the receipt''s own, and different '
  'from it only when the receipt cleared an arrear carried forward from a year '
  'the student has been promoted out of. Null only where the receipt itself has '
  'no session.';

comment on column public.fee_refund_allocations.academic_session_id is
  'The academic year this line reopens. Mirrors '
  'fee_receipt_allocations.academic_session_id — a refund of an arrear must '
  'reopen the year that raised it, not the year the money was returned in.';

-- -----------------------------------------------------------------------------
-- The indexes come BEFORE the backfill, and that ordering is load-bearing.
--
-- `fee_receipt_allocations` carries a DEFERRED constraint trigger
-- (`check_receipt_allocation`, 0053). An UPDATE across the table leaves its
-- events pending until the transaction commits, and Postgres refuses to build
-- an index on a table with pending trigger events — "55006: cannot CREATE INDEX
-- because it has pending trigger events". Written the natural way round, this
-- migration fails on any school that has ever taken a receipt.
-- -----------------------------------------------------------------------------
-- The lookup the arrears loader makes: what has been settled against this
-- year's lines, across every receipt in a student's promotion lineage.
create index if not exists idx_receipt_alloc_session
  on public.fee_receipt_allocations (school_id, academic_session_id);

create index if not exists idx_refund_alloc_session
  on public.fee_refund_allocations (school_id, academic_session_id);

-- -----------------------------------------------------------------------------
-- Backfill: every existing line settles the year its receipt was raised in.
--
-- Not a guess. Before this column there was no way for a receipt to reach
-- another year's instalment: the card only ever offered lines from the
-- student's own session, and `student_id` on the receipt is that row.
-- -----------------------------------------------------------------------------
update public.fee_receipt_allocations a
   set academic_session_id = r.academic_session_id
  from public.fee_receipts r
 where r.id = a.receipt_id
   and a.academic_session_id is null
   and r.academic_session_id is not null;

update public.fee_refund_allocations a
   set academic_session_id = f.academic_session_id
  from public.fee_refunds f
 where f.id = a.refund_id
   and a.academic_session_id is null
   and f.academic_session_id is not null;

-- -----------------------------------------------------------------------------
-- The lineage of one student, as a set of student ids.
--
-- ── Why this is a function and not a join ──────────────────────────────────
-- `promoted_from_id` is a chain of arbitrary length: a child in Class VIII has
-- seven rows behind them, and the arrear may be sitting on any of them. Walking
-- it in TypeScript would be one round trip per year, taken at a counter with a
-- parent standing there. Walking it in SQL is one.
--
-- Both directions, deliberately. Backwards answers "what does this child still
-- owe from before" — the counter's question. Forwards answers "who has since
-- paid against this year" — the question the 2026-27 fee card has to ask once
-- an arrear can be settled from a 2027-28 counter, because the receipt that
-- cleared it belongs to a row that year has never heard of.
--
-- `security definer` for the same reason the promotion RPCs are: the walk has
-- to see rows the caller may reach, and RLS on `students` is scoped by school,
-- so the explicit `school_id` test below is what keeps it honest rather than
-- what RLS would have done anyway. A cross-tenant id finds nothing.
--
-- Depth-capped at 20. A cycle in `promoted_from_id` should be impossible — a
-- promotion always moves forward a session — but a recursive query that meets
-- one does not return, and a counter that hangs is worse than one that reports
-- a short lineage.
-- -----------------------------------------------------------------------------
create or replace function public.student_lineage(p_student_id uuid)
returns table (id uuid, academic_session_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  with recursive back as (
    select s.id, s.promoted_from_id, s.academic_session_id, 0 as depth
      from public.students s
     where s.id = p_student_id
       and s.school_id = public.current_school_id()
    union all
    select s.id, s.promoted_from_id, s.academic_session_id, b.depth + 1
      from public.students s
      join back b on s.id = b.promoted_from_id
     where s.school_id = public.current_school_id()
       and b.depth < 20
  ),
  forward as (
    select s.id, s.promoted_from_id, s.academic_session_id, 0 as depth
      from public.students s
     where s.id = p_student_id
       and s.school_id = public.current_school_id()
    union all
    select s.id, s.promoted_from_id, s.academic_session_id, f.depth + 1
      from public.students s
      join forward f on s.promoted_from_id = f.id
     where s.school_id = public.current_school_id()
       and f.depth < 20
  )
  select distinct l.id, l.academic_session_id
    from (select id, academic_session_id from back
          union
          select id, academic_session_id from forward) l;
$$;

comment on function public.student_lineage(uuid) is
  'Every students row that is the same child: the promotion chain walked both '
  'ways from the given id. One round trip instead of one per year, and the set '
  'a fee card must read receipts across once an arrear can be settled from a '
  'later year''s counter.';

revoke all on function public.student_lineage(uuid) from public;
grant execute on function public.student_lineage(uuid) to authenticated;
