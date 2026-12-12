-- 0432 — an alert firing can now end in `queued`, and that is a success.
--
-- Before the outbox, `fireAlert` knew what happened to every message: it called
-- the gateway itself and counted the answers. `sent` on this row meant a
-- provider had accepted that many messages.
--
-- It cannot know that any more, and pretending otherwise would be the worse of
-- the two available lies. The alert now writes rows into `message_outbox` and
-- returns; what a provider says happens minutes later, in a different process,
-- and is recorded where it has always been recorded — `message_log`, one row
-- per message, per attempt.
--
-- So `sent` keeps its old meaning strictly: a provider accepted it. For an
-- alert that now means the in-app bell only, which really is delivered inline
-- and really is a delivery. Everything handed to the queue is counted in the
-- new `queued` column, and the firing's status says `queued`.
--
-- ── Why this is not just "call queued sent and move on" ────────────────────
-- Because the alerts screen prints that number to a clerk as "Last sent 4
-- minutes ago — 412 messages", and at the moment that row is written, nought
-- of them have been sent. A school reading it would have no way to tell a
-- working queue from a dead one, which is precisely the failure this whole
-- session exists to make visible.

begin;

alter table public.communication_alert_log
  add column if not exists queued integer not null default 0;

comment on column public.communication_alert_log.queued is
  'Messages written to message_outbox by this firing. Their fate is in message_log.';

alter table public.communication_alert_log
  drop constraint if exists communication_alert_log_status_check;

alter table public.communication_alert_log
  add constraint communication_alert_log_status_check
  check (status in ('sent', 'queued', 'nothing_sent', 'off', 'no_channel',
                    'no_recipients', 'error'));

-- ---------------------------------------------------------------------------
-- The monitoring tab has to learn the new word
-- ---------------------------------------------------------------------------
--
-- `ops_job_runs` (0413) sorts every firing into succeeded / errored /
-- unsendable. A status it has never heard of falls into none of them, so the
-- Background jobs tab would have shown every school's success rate collapsing
-- to zero on the day this shipped — with nothing wrong.
create or replace function public.ops_job_runs(p_hours integer default 24)
returns table (
  school_id  uuid,
  runs       bigint,
  succeeded  bigint,
  errored    bigint,
  unsendable bigint,
  recipients bigint,
  sent       bigint,
  failed     bigint,
  last_run   timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read job runs across schools.';
  end if;

  return query
    select a.school_id,
           count(*)::bigint,
           -- `queued` joins `sent`, `nothing_sent` and `off` as a success: the
           -- sweep ran and did what it was supposed to do. Whether the gateway
           -- then accepted the message is the Delivery tab's question, and it
           -- reads message_log, which is where that answer lives.
           count(*) filter (where a.status in ('sent', 'queued', 'nothing_sent', 'off'))::bigint,
           count(*) filter (where a.status = 'error')::bigint,
           count(*) filter (where a.status in ('no_channel', 'no_recipients'))::bigint,
           coalesce(sum(a.recipients), 0)::bigint,
           -- Handed on counts as handed on. A row with 412 queued and 0 sent is
           -- an alert that worked; showing 0 here would read as one that did not.
           coalesce(sum(a.sent + a.queued), 0)::bigint,
           coalesce(sum(a.failed), 0)::bigint,
           max(a.fired_at)
      from public.communication_alert_log a
     where a.fired_at >= now() - make_interval(hours => greatest(coalesce(p_hours, 24), 1))
     group by a.school_id;
end;
$$;

revoke all on function public.ops_job_runs(integer) from public, anon;
grant execute on function public.ops_job_runs(integer) to authenticated, service_role;

commit;
