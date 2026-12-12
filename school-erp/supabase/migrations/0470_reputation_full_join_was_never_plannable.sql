-- =============================================================================
-- 0470 — the reputation query that has never once run.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- `ops_mail_reputation` (0427) joins its three CTEs with
--
--     full join events on events.sid is not distinct from sends.sid
--
-- and Postgres refuses to plan that:
--
--     FULL JOIN is only supported with merge-joinable or hash-joinable
--     join conditions
--
-- `IS NOT DISTINCT FROM` is neither. It is not a runtime failure on odd data —
-- the planner rejects the statement, so EVERY call has raised, from the day
-- 0427 shipped. The function has never returned a row.
--
-- ── Why nobody noticed ─────────────────────────────────────────────────────
-- `readReputation` in `features/observability/health.ts` destructured
-- `{ data: rows }` and never looked at `error`, so the exception arrived as
-- `rows = null`, which the screen renders as its empty state:
--
--     "No delivery events recorded. Either nothing has been sent through SES
--      yet, or the SNS topic is not yet pointed at /api/messaging/ses-events —
--      and those two look identical from here."
--
-- Both of which were TRUE for the whole time the feature sat unused, so the
-- screen looked exactly as expected. It only became visible on 2026-09-17, the
-- first day `mail_events` had rows in it and the panel still said there were
-- none. That copy now has a third cause, and it was the one in effect.
--
-- The application side of that — reporting a failed read as a failure instead
-- of as "nothing to show" — is fixed in the same commit.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- A sentinel key instead of NULL-safe equality. `school_id` is genuinely
-- nullable in two of the three inputs — an event SES could not attribute, and
-- a platform-wide suppression — and those rows must survive, so the join
-- cannot simply drop NULLs.
--
-- Folding NULL to a fixed UUID before the join makes the condition plain `=`,
-- which is hash-joinable, and `nullif` restores the NULL on the way out so the
-- caller still sees `school_id: null` and prints "Unattributed". Behaviour is
-- unchanged; only the planner's opinion of it is.
--
-- The all-zero UUID is safe as a sentinel: `schools.id` is `gen_random_uuid()`,
-- which never produces it.
-- =============================================================================

create or replace function public.ops_mail_reputation(p_hours integer default 168)
returns table (
  school_id   uuid,
  sent        bigint,
  delivered   bigint,
  hard_bounce bigint,
  soft_bounce bigint,
  complaint   bigint,
  suppressed  bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_since timestamptz;
  -- Stands in for "no school". See the header.
  v_nil   constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read mail reputation.';
  end if;

  v_since := now() - make_interval(hours => greatest(coalesce(p_hours, 168), 1));

  return query
    with sends as (
      select coalesce(m.school_id, v_nil) as sid, count(*)::bigint as n
        from public.message_log m
       where m.channel = 'email'
         and m.status = 'sent'
         and m.created_at >= v_since
       group by coalesce(m.school_id, v_nil)
    ),
    events as (
      select coalesce(e.school_id, v_nil) as sid,
             count(*) filter (where e.event_type = 'delivery')::bigint  as delivered,
             count(*) filter (where e.event_type = 'bounce'
                                and e.bounce_type = 'Permanent')::bigint as hard,
             count(*) filter (where e.event_type = 'bounce'
                                and e.bounce_type is distinct from 'Permanent')::bigint as soft,
             count(*) filter (where e.event_type = 'complaint')::bigint as complained
        from public.mail_events e
       where e.occurred_at >= v_since
       group by coalesce(e.school_id, v_nil)
    ),
    supp as (
      select coalesce(s.school_id, v_nil) as sid, count(*)::bigint as n
        from public.mail_suppressions s
       group by coalesce(s.school_id, v_nil)
    )
    -- Full outer joins throughout, for the same reasons as 0427: a school can
    -- have sends and no events (no destination configured yet), or events and
    -- no sends (the window moved past the send but not past the bounce).
    -- Dropping either understates exactly the case somebody is on this screen
    -- to understand. The conditions are plain equality now, so they plan.
    select nullif(coalesce(sends.sid, events.sid, supp.sid), v_nil),
           coalesce(sends.n, 0),
           coalesce(events.delivered, 0),
           coalesce(events.hard, 0),
           coalesce(events.soft, 0),
           coalesce(events.complained, 0),
           coalesce(supp.n, 0)
      from sends
      full join events on events.sid = sends.sid
      full join supp   on supp.sid   = coalesce(sends.sid, events.sid);
end;
$$;

revoke all on function public.ops_mail_reputation(integer) from public, anon;
grant execute on function public.ops_mail_reputation(integer) to authenticated, service_role;

comment on function public.ops_mail_reputation(integer) is
  'Bounce and complaint rates per school. 0470: the 0427 body used IS NOT DISTINCT FROM in a FULL JOIN, which Postgres cannot plan, so it raised on every call.';
