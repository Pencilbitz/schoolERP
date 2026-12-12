-- =============================================================================
-- 0051 — Every message this system sends, and what became of it
--
-- `school_integrations` has held SMS and email credentials since 0010 and
-- nothing has ever dispatched a message. Wiring a provider in without also
-- writing down what was sent would replace one problem with a worse one: the
-- office would believe a parent had been told, and would have no way to find
-- out otherwise. "We sent it" is not a claim an application should make from
-- memory.
--
-- So this lands with the transport, not after it.
--
-- ── What it deliberately does not hold ──────────────────────────────────────
-- Not the message body. A login passcode goes out by SMS, and a log row is a
-- place a secret would live forever — exactly the reason `portal_issue_
-- credential` refuses to audit the passcode it returns. `purpose` says what
-- kind of message it was and `preview` holds a redacted first line, which is
-- enough to answer "was it sent" without answering "what was in it".
--
-- ── Why it is not `communications` ──────────────────────────────────────────
-- That table is a school composing an announcement to an audience: one row,
-- many recipients, a delivered count. This is one message to one person, sent
-- by the system as a consequence of something else. Folding them together
-- would give every approval a fake "campaign" and make both queries harder.
-- =============================================================================

create table if not exists public.message_log (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,

  channel       text not null check (channel in ('sms', 'email')),
  -- What the message was for, not what it said: 'admission.login', and later
  -- 'fee.receipt', 'attendance.absent'. Queried far more often than the text.
  purpose       text not null,
  recipient     text not null,

  -- 'sent' means the provider accepted it, which is NOT the same as delivered.
  -- 'skipped' is the honest answer when a school has no transport configured
  -- or the parent has no number on file — distinguishing it from 'failed'
  -- matters, because one is a setup gap and the other is a provider problem.
  status        text not null check (status in ('sent', 'failed', 'skipped')),
  provider      text,
  provider_ref  text,
  error         text,
  -- A redacted first line. Never the passcode, never the full body.
  preview       text,

  -- What the message was about, so an enquiry can show its own message history
  -- without a table per entity type.
  entity_type   text,
  entity_id     uuid,

  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);

comment on table public.message_log is
  'One row per message this system tried to send. Holds no message body: a '
  'passcode goes out by SMS and a log row is a place a secret would live '
  'forever.';

comment on column public.message_log.status is
  'sent = the provider accepted it, not that it arrived. skipped = nothing was '
  'configured, or there was no address to send to — a setup gap, not a failure.';

create index if not exists idx_message_log_school
  on public.message_log (school_id, created_at desc);

create index if not exists idx_message_log_entity
  on public.message_log (entity_type, entity_id);


-- -----------------------------------------------------------------------------
-- RLS. Read under the communication page; nobody writes it by hand.
--
-- Rows are written by the server with the service role, which bypasses RLS —
-- and that is the point. A front-desk clerk who may approve an admission must
-- be able to cause a message to be sent without being able to read the
-- school's provider credentials, which `school_integrations` keeps admin-only.
-- The write happens in the Node process, the secret never reaches the browser,
-- and this table is what the clerk gets to see instead.
-- -----------------------------------------------------------------------------
-- Filed under the existing notices resource rather than a new one. A resource
-- is a thing permissions are granted ON, and nobody grants "may read the
-- delivery log" separately from "may see what this school sends" — inventing a
-- path here would add a row to every permission screen for no decision.
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('message_log', 'communication.notices',
   'Read-only delivery record. Written server-side by the service role.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('message_log', 'communication');
