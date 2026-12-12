-- =============================================================================
-- 0488 — the reputation panel counted the test traffic AWS does not count.
--
-- ── What it looked like ────────────────────────────────────────────────────
-- /master/integrations → Email, on 2026-09-18:
--
--     Bounce rate     150.00%   AWS reviews above 5%
--     Complaint rate  100.000%  AWS reviews above 0.1%
--     ⚠ This account is in AWS's review territory. Stop bulk sending and clean
--       the address lists. Every further send makes the rolling rate worse, and
--       a suspension takes every school down together.
--
-- AWS, asked the same morning through GetAccount, said `HEALTHY`.
--
-- ── Why the two disagreed ──────────────────────────────────────────────────
-- Every one of those events came from Amazon's own mailbox simulator. The
-- acceptance harness (`scripts/load/ses-acceptance.mjs`) proves the bounce and
-- complaint path by writing to `bounce@simulator.amazonses.com` and
-- `complaint@simulator.amazonses.com`, which is the correct way to test it:
-- AWS documents those addresses as excluded from the account's reputation,
-- which is the entire reason they exist.
--
-- `ops_mail_reputation` did not exclude them. So a run that PROVED the
-- suppression path works left the operator console permanently claiming the
-- account was about to be suspended.
--
-- The rates were also arithmetically impossible — 150% of sends bounced —
-- because the harness deletes its own `message_log` rows afterwards and leaves
-- `mail_events` alone. The denominator was cleaned up and the numerator was
-- not. Excluding the simulator from BOTH sides is what makes that consistent
-- again, whether or not a future harness tidies up after itself.
--
-- ── Why it is not fixed by deleting the rows ───────────────────────────────
-- Because they are the evidence. `mail_events` holding a real delivery, a real
-- hard bounce and a real complaint — each with the SES message id that caused
-- it — is how anybody checks the webhook is still wired up at all. That is
-- worth keeping and is not worth reporting as reputation. Two different
-- questions, and only the second one has a threshold attached.
--
-- ── What this changes ──────────────────────────────────────────────────────
-- Three CTEs gain the same predicate, so a simulator address is excluded from
-- the sends, from the events and from the suppression count alike. Nothing else
-- moves: the sentinel-uuid join from 0470 is untouched, and a deployment with
-- no simulator traffic reads exactly as it did before.
--
-- `simulator.amazonses.com` is matched on the domain rather than on the four
-- documented local parts (bounce, complaint, success, suppressionlist), and
-- case-insensitively. A new simulator mailbox must not be able to reappear in
-- these numbers just because this file was written before AWS added it.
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
  -- Stands in for "no school". See 0470.
  v_nil   constant uuid := '00000000-0000-0000-0000-000000000000';
  -- Amazon's mailbox simulator. Excluded from reputation by AWS, and therefore
  -- excluded here. Matched on the domain so every mailbox on it is covered.
  v_sim   constant text := '%@simulator.amazonses.com';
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
         and lower(coalesce(m.recipient, '')) not like v_sim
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
         -- `address` is nullable on this table: SES does not always name the
         -- recipient on an event. A null is NOT simulator traffic, and coalescing
         -- to the empty string keeps it counted rather than silently dropped by
         -- a NULL comparison.
         and lower(coalesce(e.address, '')) not like v_sim
       group by coalesce(e.school_id, v_nil)
    ),
    supp as (
      select coalesce(s.school_id, v_nil) as sid, count(*)::bigint as n
        from public.mail_suppressions s
       where lower(s.address) not like v_sim
       group by coalesce(s.school_id, v_nil)
    )
    -- Full outer joins throughout, for the same reasons as 0427 and 0470: a
    -- school can have sends and no events, or events and no sends. The
    -- conditions are plain equality, so they plan.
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
  'Bounce and complaint rates per school. 0488: excludes @simulator.amazonses.com, which AWS excludes from reputation — acceptance runs were reporting a 150% bounce rate while AWS reported HEALTHY.';
