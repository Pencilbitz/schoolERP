-- 0435 — a delivery record can say which queued message it came from.
--
-- ── The window this closes ─────────────────────────────────────────────────
-- 0430's outbox is durable: a worker killed mid-run loses nothing, because the
-- claim is committed before anything is sent and the lease brings the row back.
-- What it could not do is tell, on recovery, whether a reclaimed message had
-- ALREADY been handed to a gateway before the worker died. So it sent it again.
--
-- Measured, not guessed: the acceptance test for that session queued 600
-- messages and killed the worker mid-batch. Nothing was lost — and 28 of the
-- 200 rows stranded on a lease had already been delivered. A parent would have
-- received the same message twice.
--
-- ── Why a column and not a unique index ────────────────────────────────────
-- A queued message can legitimately have several rows in `message_log`: attempt
-- one timed out, attempt two was refused, attempt three went. That history is
-- the point of the table and a unique constraint would destroy it.
--
-- What the worker actually needs is a question, asked once per batch of
-- reclaimed rows: "which of these already has a SUCCESSFUL delivery?" Those it
-- closes as sent without sending. That is one indexed read on the rare path,
-- and it is what turns at-least-once into exactly-once for every failure the
-- system can see.
--
-- ── The window that remains ────────────────────────────────────────────────
-- A worker killed between the gateway accepting a message and this row being
-- committed. One round trip wide, and unclosable without the provider's help —
-- no SES or Kaleyra send takes an idempotency key. It is now the ONLY way this
-- system can send the same message twice, which is a thing worth being able to
-- say.

begin;

alter table public.message_log
  add column if not exists outbox_id uuid;

comment on column public.message_log.outbox_id is
  'The message_outbox row this delivery was made for (0435). Null for the '
  'senders that still send inline — see scripts/ci/outbox-only.mjs.';

-- Partial, because the column is null on every row written by an inline sender
-- and on every row written before this migration. The index holds only what
-- the worker asks about.
create index if not exists idx_message_log_outbox
  on public.message_log (outbox_id)
  where outbox_id is not null;

commit;
