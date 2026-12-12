-- =============================================================================
-- 0055 — A late fee that knows what it is late for
--
-- `fee_fines` has existed since 0006: a name, fixed/daily/percent, a value and
-- grace days. Nothing has ever applied one, and the reason is visible in the
-- table — there is nowhere to say WHICH overdue thing it attaches to, or when
-- a school stopped charging it.
--
-- Three columns, and each answers a question a school asks out loud.
--
--   WHICH HEAD   Null means every head. A school that fines late tuition but
--                not late transport says so by naming the head; one with a
--                single blanket rule leaves it null and nothing changes for
--                them. Null-means-all rather than a mapping table, because a
--                mapping table would demand a row per head from every school
--                that only wants one rule.
--
--   HOW MUCH     `max_amount` caps a daily fine. Ten rupees a day is
--                reasonable in September and is nine hundred rupees by March,
--                which no school intends and every parent disputes. Null means
--                uncapped, which stays the honest default for fixed and
--                percent fines.
--
--   FROM WHEN    `effective_from`. A fine introduced in November must not
--                appear against an instalment that fell due in July, which is
--                exactly what a computed-on-read late fee would do the moment
--                somebody saved the rule. Null means it has always applied.
--
-- ── Computed, not stored ────────────────────────────────────────────────────
-- Same reasoning as the fee card: a stored fine is a copy of a calculation
-- that goes stale when the rule is corrected, and a school would hold two
-- answers to "what does this family owe". It is derived from the instalment's
-- due date and today, and it stops growing the moment the instalment is
-- settled — the allocation rows from 0053 are what make that knowable.
--
-- What is NOT built here: collecting a fine as a distinct thing.
-- `fee_receipt_allocations.fee_type_id` points at `fee_types`, and a fine is
-- not one, so money taken for a late fee is on the receipt and is not
-- allocated to a line. Making fines allocatable is a schema decision of its
-- own and is not smuggled in behind this one.
-- =============================================================================

alter table public.fee_fines
  add column if not exists fee_type_id uuid references public.fee_types(id) on delete cascade,
  add column if not exists max_amount numeric(12, 2) check (max_amount is null or max_amount >= 0),
  add column if not exists effective_from date;

comment on column public.fee_fines.fee_type_id is
  'Which head this fine attaches to. Null means every head — a school with one '
  'blanket late fee should not have to enumerate its heads to get it.';

comment on column public.fee_fines.max_amount is
  'Ceiling for a daily fine. Ten rupees a day is reasonable in September and '
  'nine hundred by March. Null means uncapped.';

comment on column public.fee_fines.effective_from is
  'The fine does not apply to instalments that fell due before this date. '
  'Without it, saving a new rule in November would invent arrears going back '
  'to July. Null means it has always applied.';

-- The lookup every dues screen makes: the active fines for this school, and
-- which head each one attaches to.
create index if not exists idx_fee_fines_active
  on public.fee_fines (school_id, is_active);
