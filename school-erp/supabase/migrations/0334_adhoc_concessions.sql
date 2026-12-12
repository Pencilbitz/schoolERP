-- 0334_adhoc_concessions.sql
--
-- A discount raised at the counter, for one child, that is not on the price
-- list.
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- `fee_concessions` is a CATALOGUE: "Staff ward 50%", "Sibling ₹1,000" — a
-- scheme a school writes once and assigns many times. That is the right shape
-- for a policy, and the wrong shape for the thing that actually happens at a
-- window: a parent explains the situation, somebody with authority says "take
-- ₹2,000 off the transport this year", and there is no scheme for it and never
-- will be. Until now a clerk's only options were to invent a permanent scheme
-- nobody would ever use again — which is how a catalogue of nine becomes a
-- catalogue of four hundred — or to write it in a notebook.
--
-- ── Why it is still a scheme row ───────────────────────────────────────────
-- Because everything downstream already reads one. The fee card computes a
-- discount by joining `student_fee_concessions` to `fee_concessions` and its
-- targets; the approval queue, the concession reports, the receipt narration
-- and the student's own fee card all follow that join. A one-off discount that
-- lived anywhere else would need every one of them taught a second shape, and
-- would be the one kind of discount the reports could not see.
--
-- So it IS a scheme — of exactly one assignment, marked as such.
--
-- ── What the two columns do ────────────────────────────────────────────────
-- `is_adhoc` keeps it out of the catalogue. Four screens list schemes to pick
-- from (the concession roll, the assign screen, the counter's picker and the
-- concession tabs) and all four filter it out; everything that reports on
-- grants already held — the approval queue, the fee card, the reports — reads
-- the assignment and is untouched.
--
-- `adhoc_student_id` says whose it is. The assignment row already says that,
-- but it is what makes the scheme self-describing rather than an orphan named
-- after a reason, and `on delete cascade` means a child who is deleted does not
-- leave a scheme behind that no assignment points at.
--
-- Nothing existing changes: both columns default to the behaviour every row
-- written before today already had.

alter table public.fee_concessions
  add column if not exists is_adhoc boolean not null default false;

alter table public.fee_concessions
  add column if not exists adhoc_student_id uuid
    references public.students(id) on delete cascade;

comment on column public.fee_concessions.is_adhoc is
  'A one-off discount raised for a single student, not a scheme on the price list. Excluded from every catalogue picker; visible everywhere a grant already held is reported.';

comment on column public.fee_concessions.adhoc_student_id is
  'The student a one-off discount was raised for. Null on every catalogue scheme.';

-- The catalogue listings all filter `is_adhoc = false` and order by name, and
-- they are the hot path — a school with four hundred one-off discounts must not
-- pay for them on every visit to the concession roll.
create index if not exists fee_concessions_catalogue_idx
  on public.fee_concessions (school_id, name)
  where is_adhoc = false;

-- The counter reads a child's own one-offs when it explains their bill.
create index if not exists fee_concessions_adhoc_student_idx
  on public.fee_concessions (adhoc_student_id)
  where adhoc_student_id is not null;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  cols int;
  idx  int;
begin
  select count(*) into cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name   = 'fee_concessions'
    and column_name in ('is_adhoc', 'adhoc_student_id');

  if cols <> 2 then
    raise exception '0334: expected both columns on fee_concessions, found %', cols;
  end if;

  select count(*) into idx
  from pg_indexes
  where schemaname = 'public'
    and indexname in ('fee_concessions_catalogue_idx', 'fee_concessions_adhoc_student_idx');

  if idx <> 2 then
    raise exception '0334: expected both partial indexes, found %', idx;
  end if;

  -- Every row that existed before today is a catalogue scheme, and must still
  -- read as one. A default that failed to apply would hide the whole catalogue
  -- from every picker the moment the filter ships.
  if exists (select 1 from public.fee_concessions where is_adhoc is distinct from false) then
    raise exception '0334: an existing concession is marked adhoc';
  end if;
end $$;
