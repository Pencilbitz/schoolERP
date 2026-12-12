-- 0430 — the outbox. A message this system has decided to send, written down
-- before anybody tries to send it.
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `message_log` (0051) is a LOG. It records what already happened: the provider
-- accepted it, the provider refused it, there was nobody to send it to. It has
-- no `attempts` and no `retry_at`, because there is nothing in it to retry —
-- the row is written after the attempt, by the process that made it.
--
-- So the decision to send lived nowhere but in the memory of one Vercel
-- invocation. `notifyAlert` resolved four hundred parents and called the SMS
-- gateway four hundred times from inside a server action's `after()`. If that
-- invocation was torn down at parent 180 — a deploy, a timeout, an OOM, the
-- platform reclaiming a function that had already answered its request — the
-- remaining 220 messages did not fail. They ceased to exist. Nothing recorded
-- that they had been meant, so nothing could ever send them, and the screen had
-- already told the clerk the alert went out.
--
-- This table is the missing durable step. `fireAlert` now decides WHO and WHAT
-- and writes one row per message, in one statement, and returns. A separate
-- worker claims rows and sends them. A machine dying between the two loses
-- nothing: the rows are still there, still pending.
--
-- ── Why it is partitioned from day one ──────────────────────────────────────
-- Rule 7 of the scale plan, and this table earns it more than most: 500k–1M
-- messages a day is the target, every row is write-once and terminal within
-- minutes, and a retired month should leave by DROP rather than by a DELETE
-- that rewrites the claim index under a live sender. Month boundaries are at
-- IST midnight, like every other partitioned table here (0420).
--
-- ── The priority ladder ─────────────────────────────────────────────────────
-- 1  OTP, emergency, school closed        seconds
-- 3  absent today, fee due today          minutes
-- 5  birthday, reminders, reports         same day
--
-- The ladder is the claim order, not a queue per level: one index, `order by
-- priority`, so a school that queues 40,000 birthday greetings at 06:00 cannot
-- put an emergency behind them. Which event sits on which rung is decided in
-- `features/communication/priority.ts`, where the catalogue is — a number in a
-- column here would be a second place for it to be wrong.

begin;

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------

create table public.message_outbox (
  id            uuid not null default gen_random_uuid(),

  school_id     uuid not null,

  channel       text not null
                check (channel in ('sms', 'email', 'push', 'whatsapp')),
  recipient     text not null,

  -- The message itself, rendered. Personalisation happens where the audience is
  -- resolved, not here: a worker that had to re-render would need the student,
  -- the guardian, the template and the school, which is four reads per message
  -- at a million a day, and it would re-render against a record that has since
  -- changed. What is queued is the exact sentence that was decided.
  subject       text,
  body          text not null,
  -- Email only, and only when the message has any markup worth keeping. Null
  -- means send `body` as plain text.
  html          text,

  -- The registration this exact body was cleared under. Two columns and not
  -- one, because they are two different things handed to two different
  -- gateways: a numeric DLT id for Indian SMS, an approved template NAME for
  -- WhatsApp. A single column would be handed to the wrong one eventually.
  template_id   text,
  dlt_id        text,

  priority      smallint not null default 5 check (priority between 1 and 9),

  -- pending  waiting to be claimed
  -- sending  claimed by a worker; see `claimed_at` for the lease
  -- sent     a provider accepted it
  -- failed   terminal: attempts exhausted, or refused in a way retrying cannot fix
  -- skipped  terminal: there was no way to send it — no gateway, no address
  status        text not null default 'pending'
                check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),

  attempts      smallint not null default 0,
  -- Null on a row that has never been tried. Otherwise the earliest moment a
  -- worker may claim it again.
  retry_at      timestamptz,

  provider      text,
  provider_ref  text,
  error         text,

  -- The lease. A worker that dies mid-batch leaves rows in `sending` for ever;
  -- `requeue_stale_outbox_claims` is what brings them back, and it needs to
  -- know when they were taken and by whom.
  claimed_at    timestamptz,
  claimed_by    text,

  -- What it was for, carried into `message_log` so the delivery record reads
  -- exactly as it does today ('alert.fee.due_reminder').
  purpose       text not null,
  entity_type   text,
  entity_id     uuid,
  created_by    uuid,

  created_at    timestamptz not null default now(),
  sent_at       timestamptz,

  -- The partition key has to be in every unique index on a partitioned table,
  -- so the key is the pair. Every function below takes both.
  primary key (id, created_at)
) partition by range (created_at);

comment on table public.message_outbox is
  'Messages decided but not yet sent. Written by the thing that decided, drained '
  'by /api/communication/outbox-drain. Nothing in this application may call an '
  'SMS, email or WhatsApp provider without a row here first.';

comment on column public.message_outbox.priority is
  '1 = OTP, emergency, school closed. 3 = today. 5 = same day. The claim order.';

comment on column public.message_outbox.attempts is
  'Incremented at CLAIM time, not at failure time — a worker killed mid-send '
  'must still have spent an attempt, or a message that reliably kills its '
  'worker is retried for ever.';

alter table public.message_outbox
  add constraint message_outbox_school_id_fkey
  foreign key (school_id) references public.schools(id) on delete cascade;

alter table public.message_outbox
  add constraint message_outbox_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Partitions
-- ---------------------------------------------------------------------------

insert into part.partitioned_tables (table_name, key_column, key_type)
values ('message_outbox', 'created_at', 'timestamptz');

select part.ensure_month_partitions(
  'message_outbox',
  now()::date,
  (now()::date + interval '6 months')::date
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

-- The claim. Partial, so it holds only the rows a worker is looking for — a
-- month of sent messages is 30 million rows this index never contains, and it
-- shrinks back to nothing every time the queue drains.
--
-- The column order is the ORDER the claim reads in: priority first so an
-- emergency overtakes a birthday, then `retry_at` (nulls first, so a message
-- that has never been tried goes before one waiting out a backoff), then
-- `created_at` for FIFO inside a rung.
create index idx_message_outbox_claim
  on public.message_outbox (priority, retry_at, created_at)
  where status = 'pending';

-- Fairness: which schools have anything waiting, without reading the queue.
create index idx_message_outbox_pending_school
  on public.message_outbox (school_id, priority, created_at)
  where status = 'pending';

-- Stale-lease recovery. Also partial, and also empty when nothing is in flight.
create index idx_message_outbox_claimed
  on public.message_outbox (claimed_at)
  where status = 'sending';

-- Every school_id gets an index (rule 5), and this is the shape every screen
-- asks in: this school, lately.
create index idx_message_outbox_school
  on public.message_outbox (school_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row security
-- ---------------------------------------------------------------------------

-- Same resource as `message_log`, for the same reason: a message a school sent
-- and a message it is about to send are the same fact to the person reading
-- them, and splitting the permission would mean a school that can see its
-- delivery history cannot see why nothing has arrived yet.
insert into iam.scope_map (table_name, resource_path, school_col, note, generated)
values (
  'message_outbox',
  'communication.notices',
  'school_id',
  'The send queue. Written server-side by the service role; readable by the school it belongs to.',
  true
)
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      note          = excluded.note,
      generated     = excluded.generated;

select public.apply_tenant_rls('message_outbox', 'communication');

grant all on table public.message_outbox to postgres, anon, authenticated, service_role;

commit;
