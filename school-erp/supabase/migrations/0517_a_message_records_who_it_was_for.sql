-- =============================================================================
-- 0517 — a message records WHO it was for, not just what was dialled
--
-- ── The report ──────────────────────────────────────────────────────────────
-- "the same email will be created in different users parent and student and
-- staff number also — based on that show in the inbox correctly, don't get
-- confused."
--
-- Correct, and measured on this database:
--
--   eduorbiqtech@gmail.com   staff + student
--   admin@gmail.com          guardian + staff
--   deepakvj1810@gmail.com   guardian + staff + student
--   …and a long tail of guardian+student pairs
--
--   44 message_log rows are addressed to an address that more than one KIND of
--   record in the same school carries.
--
-- ── Why the Inbox could not get this right ─────────────────────────────────
-- Because nothing anywhere recorded who a message was for. `message_log` stores
-- `recipient` — the string handed to the gateway — and that is genuinely all
-- the gateway was given. So the Inbox matched on the address, which is the only
-- thing it had, and an address is not a person: one mailbox can belong to a
-- teacher who is also a parent whose child is also on the roll.
--
-- ── What this is NOT ───────────────────────────────────────────────────────
-- Not a privacy hole, and it matters to say so plainly: if a message went to an
-- address somebody controls, they received it — the Inbox showing it tells them
-- nothing the mail did not. What was wrong is ATTRIBUTION. A note to a parent
-- about their child appeared under a teacher's own name, indistinguishable from
-- a staff circular, and one person holding three records saw one message three
-- times with nothing to say which hat it was addressed to.
--
-- ── The column, and why it is nullable ─────────────────────────────────────
-- `recipient_profile_id` is who the sender MEANT, where the sender knew. It is
-- null for every row written before today (nothing can recover the intent) and
-- for messages to people with no login at all — most guardians, every student
-- here, an applicant who is not yet anybody. So the Inbox prefers it and falls
-- back to the address, which is exactly as good as what it does today and no
-- worse for the rows that will never have it.
--
-- `recipient_kind` is the hat. Not derivable from the profile: the same profile
-- IS a staff member and a guardian, which is the whole problem. Recorded by the
-- sender, which is the only place it is known.
--
-- ── Why the outbox carries them too ────────────────────────────────────────
-- The queue is where the person is still in scope. `deliverSegmented` resolves
-- a `SegmentRecipient` that knows its `profileId` and its `kind`, then queues a
-- row addressed to a phone number and forgets both — and the drain, which is
-- what finally calls `record()`, has only the row. Carrying them across the
-- queue is what lets the log record intent rather than re-guess it from an
-- address, which is where this went wrong to begin with.
-- =============================================================================

-- ── The log ────────────────────────────────────────────────────────────────

alter table public.message_log
  add column if not exists recipient_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists recipient_kind text;

alter table public.message_log
  drop constraint if exists message_log_recipient_kind_check;
alter table public.message_log
  add constraint message_log_recipient_kind_check
  check (recipient_kind is null or recipient_kind in ('staff', 'guardian', 'student', 'applicant', 'other'));

comment on column public.message_log.recipient_profile_id is
  'Who the sender meant, where it knew (0517). Null on every row written before '
  'it existed and on messages to people with no login. The Inbox prefers this '
  'and falls back to matching the address.';

comment on column public.message_log.recipient_kind is
  'Which hat this was addressed to (0517) — staff, guardian, student. NOT '
  'derivable from the profile: one person is routinely several of these, which '
  'is the confusion this column exists to remove.';

-- The Inbox's question, for one person, newest first.
create index if not exists idx_message_log_recipient_profile
  on public.message_log (recipient_profile_id, created_at desc)
  where recipient_profile_id is not null;

-- ── The queue ──────────────────────────────────────────────────────────────

alter table public.message_outbox
  add column if not exists recipient_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists recipient_kind text;

alter table public.message_outbox
  drop constraint if exists message_outbox_recipient_kind_check;
alter table public.message_outbox
  add constraint message_outbox_recipient_kind_check
  check (recipient_kind is null or recipient_kind in ('staff', 'guardian', 'student', 'applicant', 'other'));

comment on column public.message_outbox.recipient_profile_id is
  'Carried across the queue so the drain can record WHO a message was for '
  '(0517) — by the time it sends, the person who was resolved is long out of '
  'scope and only the dialled address remains.';

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='message_log'
       and column_name='recipient_profile_id'
  ) then
    raise exception '0517: message_log.recipient_profile_id is missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='message_outbox'
       and column_name='recipient_profile_id'
  ) then
    raise exception '0517: message_outbox.recipient_profile_id is missing';
  end if;

  if not exists (select 1 from pg_class where relname='idx_message_log_recipient_profile') then
    raise exception '0517: the index the Inbox reads is missing';
  end if;

  -- Both columns must accept null: every historical row has one, and refusing
  -- them would make this migration unapplyable against real data.
  if exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name in ('message_log','message_outbox')
       and column_name in ('recipient_profile_id','recipient_kind')
       and is_nullable = 'NO'
  ) then
    raise exception '0517: a recipient column was made NOT NULL';
  end if;

  raise notice '0517 ok — a message can say who it was for, and which hat it was addressed to';
end $$;
