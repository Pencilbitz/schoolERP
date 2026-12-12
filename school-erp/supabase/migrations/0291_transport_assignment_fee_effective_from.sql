-- =============================================================================
-- 0291 — A transport assignment records which instalment its fare starts at.
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- A bus fare is not stored. It is derived on every read from the child's
-- assignment and the stop's price list, and until now that derivation asked
-- one question — "which stop is this child on today" — and priced the whole
-- year from the answer.
--
-- So a stop change in Quarter 3 re-priced Quarters 1 and 2 as well: quarters
-- the school had already invoiced, and in many cases collected. The office had
-- no way to say otherwise. The assign screen has had a "Fee effective from"
-- dropdown since it was built, and its answer was written into `notes` as
-- English prose — "Charge from: Installment 2" — which nothing could read back.
--
-- ── What this adds ─────────────────────────────────────────────────────────
--   fee_schedule_id             the schedule the fare is charged against
--   fee_effective_installment_id the instalment the NEW fare starts at
--   change_reason               why the stop changed, in the office's words
--
-- Both ids are nullable and both are `on delete set null`. A school that
-- re-cuts its schedules must not thereby lose the record of who rode where;
-- the fare falls back to the date-based reading (the first instalment still
-- open on the day the child boarded), which is what every row written before
-- today already relies on.
--
-- Deliberately NOT a foreign key with `on delete cascade`. Deleting a schedule
-- would take the ride with it, and a ride is evidence — see the comment on
-- `endRide`: a child who rode from July to December rode, and the record of it
-- is what settles a fee dispute in March.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

alter table public.transport_assignments
  add column if not exists fee_schedule_id uuid
    references public.fee_schedules (id) on delete set null;

alter table public.transport_assignments
  add column if not exists fee_effective_installment_id uuid
    references public.fee_schedule_installments (id) on delete set null;

alter table public.transport_assignments
  add column if not exists change_reason text;

comment on column public.transport_assignments.fee_effective_installment_id is
  'The instalment the fare on this assignment starts at. Null falls back to the '
  'first instalment still open on starts_on. See 0291 and '
  'features/transport/fee-reallocation.ts.';

-- The fee card resolves a child''s whole transport history on every read, so
-- the lookup is by student and always ordered by start date.
create index if not exists transport_assignments_student_starts_idx
  on public.transport_assignments (student_id, starts_on);
