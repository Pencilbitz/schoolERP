-- =============================================================================
-- 0301 — AUTOMATIC ALERTS: what actually went out.
--
-- ── Why a second log when `message_log` exists ────────────────────────────
-- `message_log` (0051) is the transport's record: one row per SMS, per email,
-- per WhatsApp message, with the gateway's answer. It is the right place to ask
-- "did this number receive anything", and the wrong place to ask the two
-- questions a school asks about an automatic alert:
--
--   1. "Is this alert working?" — did the absence alert fire at all this week,
--      or has it been switched on and silent since March?
--   2. "Did THIS event send?" — a receipt was issued at 11:04; was the parent
--      told, and if not, why not?
--
-- Neither is answerable from `message_log`, because the thing that fires is not
-- a message: one firing of one alert produces zero messages (nobody reachable),
-- or four (two guardians × two channels), or none at all because the rule is
-- off — and "off" leaves no transport row to find. An alert that correctly
-- sends nothing and an alert that is broken look identical in a message log.
--
-- So this records the FIRING: one row every time the application asks an alert
-- to fire, including the times it declined, and why.
--
-- ── Why the declines are stored and not just the sends ────────────────────
-- Because they are the answer to the support call. `off`, `no-channel`,
-- `no-text`, `no-recipients` and `not-wired` are five different reasons a
-- parent was not told, they are indistinguishable from the outside, and four of
-- them are a setting somebody can fix in thirty seconds once they can see it.
-- =============================================================================

create table if not exists public.communication_alert_log (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  /** Matches a key in `features/communication/alert-catalogue.ts`. */
  event_key   text not null check (length(btrim(event_key)) > 0),

  fired_at    timestamptz not null default now(),

  /**
   * What happened, in one word.
   *
   * `sent`          — at least one message left the building.
   * `nothing_sent`  — recipients were found, and every channel skipped or
   *                   failed for them. The commonest real cause is a school
   *                   with no SMS gateway configured, which is a setting.
   * `off`           — the rule exists and is switched off, or has no rule.
   * `no_channel`    — on, with no channel ticked.
   * `no_recipients` — on, ticked, and the audience resolved to nobody. A class
   *                   narrowing that excludes this child lands here, which is
   *                   the alert working correctly.
   * `error`         — the dispatcher itself failed. Never the caller's problem:
   *                   an alert may not take a receipt down with it.
   */
  status      text not null check (status in (
    'sent', 'nothing_sent', 'off', 'no_channel', 'no_recipients', 'error'
  )),

  /** Which ways it went out — the rule's channels, narrowed to what carried. */
  channels    text[] not null default '{}'::text[],

  recipients  int not null default 0,
  sent        int not null default 0,
  failed      int not null default 0,
  skipped     int not null default 0,

  /** A sentence for a person. The gateway's refusal, or which setting is off. */
  detail      text,

  /** What it was about — a receipt, a student, a visitor. */
  entity_type text,
  entity_id   uuid,

  actor_id    uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);

/**
 * The screen's query is "the last firing of each alert, for this school", and
 * the support question is "everything this alert did this week". Both are this
 * index.
 */
create index if not exists idx_communication_alert_log_event
  on public.communication_alert_log (school_id, event_key, fired_at desc);

create index if not exists idx_communication_alert_log_recent
  on public.communication_alert_log (school_id, fired_at desc);

comment on table public.communication_alert_log is
  'One row per firing of an automatic alert, including the firings that sent '
  'nothing and why. `message_log` records messages; this records decisions.';

/* -------------------------------------------------------------------------- */
/* Row-level security                                                         */
/*                                                                            */
/* Same shape as the rules table it belongs to: this school, plus the          */
/* `communication` page grant. There is nothing to narrow a firing BY.         */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('communication_alert_log', 'communication');

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_id     uuid;
  v_caught boolean;
begin
  select s.id into v_school from public.schools s limit 1;

  if v_school is null then
    raise notice '0301: no school to verify against; structure only';
    return;
  end if;

  insert into public.communication_alert_log
    (school_id, event_key, status, channels, recipients, sent, detail)
  values (v_school, '0301.probe', 'sent', array['sms'], 3, 2, 'probe')
  returning id into v_id;

  -- A decline is a row like any other: that is the whole point of the table.
  insert into public.communication_alert_log (school_id, event_key, status, detail)
  values (v_school, '0301.probe', 'off', 'The rule is switched off.');

  v_caught := false;
  begin
    insert into public.communication_alert_log (school_id, event_key, status)
    values (v_school, '0301.probe', 'delivered');
  exception when check_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0301: an unknown firing status was accepted';
  end if;

  if (select count(*) from public.communication_alert_log
       where school_id = v_school and event_key = '0301.probe') <> 2 then
    raise exception '0301: the log did not keep both firings';
  end if;

  delete from public.communication_alert_log
   where school_id = v_school and event_key = '0301.probe';

  raise notice '0301: verified — firings are recorded, declines included';
end $$;

notify pgrst, 'reload schema';
