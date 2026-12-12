-- =============================================================================
-- 0048 — One assignment per student per concession
--
-- 0047 gave assignments an approval workflow. This closes the hole underneath
-- it: `student_fee_concessions` is unique on
-- (student_id, concession_id, fee_type_id), and `fee_type_id` is nullable, so
-- Postgres — where nulls are distinct — happily accepts the same concession
-- granted to the same student twice with no head named. Two rows, both
-- approved, and the discount comes off the bill twice.
--
-- The application never writes `fee_type_id`: a concession already says where
-- it applies, through `fee_concession_targets`. So the whole-concession case is
-- the only one that occurs, and it is exactly the one the table's own unique
-- constraint cannot see.
-- =============================================================================

create unique index if not exists idx_student_concession_whole
  on public.student_fee_concessions (student_id, concession_id)
  where fee_type_id is null;

comment on index public.idx_student_concession_whole is
  'The table''s unique constraint includes the nullable fee_type_id, and nulls '
  'are distinct — without this, granting the same concession to the same '
  'student twice is accepted and discounts the bill twice.';

-- The approval queue reads pending rows across the school and nothing else.
create index if not exists idx_student_concession_status
  on public.student_fee_concessions (school_id, status);

-- The decision columns are named for the happy path but are written on both
-- outcomes: they record WHO decided and WHEN, whichever way it went. Said here
-- because "approved_at" on a rejected row otherwise reads as a contradiction.
comment on column public.student_fee_concessions.approved_at is
  'When the request was decided — set on rejection too. Read with status.';
comment on column public.student_fee_concessions.approved_by is
  'Who decided it — set on rejection too. Read with status.';
comment on column public.student_fee_concessions.decided_note is
  'The approver''s reason. Required, and mirrored into the audit trail, so the '
  'office can answer "why does this family pay less" without opening the log.';
