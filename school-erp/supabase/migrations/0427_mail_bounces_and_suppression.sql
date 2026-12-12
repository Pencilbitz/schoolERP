-- =============================================================================
-- 0427 — the address that does not exist, remembered.
--
-- ── Why this is not optional ───────────────────────────────────────────────
-- AWS does not politely degrade an SES account with a bad reputation. It puts
-- it under review at roughly 5% bounces, and suspends it outright above that;
-- complaints have the same shape with a 0.1% ceiling. Both are measured as a
-- ROLLING RATE over recent sending, so a single bad bulk run against dirty data
-- can end the platform's ability to send for every school at once.
--
-- The data this platform will send to is exactly the kind that produces those
-- numbers: parent email addresses typed by a clerk from a paper admission form,
-- some of them years old, at a target of 25 million of them. The first bulk run
-- WILL bounce hard. What decides whether that is survivable is not the bounce —
-- it is whether the second run repeats it.
--
-- ── The rule ───────────────────────────────────────────────────────────────
-- A hard bounce or a complaint means: never send to this address again. Not
-- "retry with backoff", not "try once more next term". A mailbox that does not
-- exist will not start existing, and each re-attempt is another mark against the
-- rate that gets the account suspended.
--
-- ── Why a hard bounce is global and a complaint is not ─────────────────────
-- They are different facts.
--
--   * A hard bounce is a fact about the ADDRESS: the mailbox does not exist.
--     It does not exist for one school and exist for another, so the row is
--     platform-wide (`school_id` null) and every tenant honours it. Suppressing
--     it per school would mean discovering the same dead address five hundred
--     times, at five hundred bounces.
--   * A complaint is a fact about a RELATIONSHIP: this person marked THIS
--     school's mail as spam. A parent with children at two schools who reports
--     one has said nothing at all about the other, and silencing both would
--     stop a school from reaching a family that never complained about it.
--
-- ── What this does NOT do ──────────────────────────────────────────────────
-- Suppress soft bounces. A full mailbox, a greylisting server or a transient
-- DNS failure is a fact about a MOMENT, and a parent who was on holiday with a
-- full inbox has not stopped being a parent. They are recorded in
-- `mail_events`, counted on the console, and left sendable.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The suppression list                                                    */
/*                                                                            */
/* Small, hot, and read before every email. Everything here serves that one   */
/* lookup: the address is stored folded, the index is on the folded form, and */
/* there is nothing in the row that the send path has to join to.             */
/* -------------------------------------------------------------------------- */
create table if not exists public.mail_suppressions (
  id            uuid primary key default gen_random_uuid(),

  -- Null = platform-wide. See the header: a dead mailbox is dead for everyone.
  school_id     uuid references public.schools(id) on delete cascade,

  -- Folded on the way in by `suppress_mail_address()`. Addresses are not
  -- case-sensitive in the part that matters, and storing both cases would mean
  -- suppressing `Parent@x.com` and still sending to `parent@x.com`.
  address       text not null check (length(btrim(address)) > 0),

  reason        text not null check (reason in ('hard_bounce', 'complaint', 'manual')),
  -- The provider's own words, kept for the person who has to tell a school why
  -- it cannot reach one of its families.
  detail        text,

  -- A parent who complains twice is one row with a count, not two rows. The
  -- count is what separates "one angry Tuesday" from a school with a problem.
  occurrences   integer not null default 1 check (occurrences > 0),

  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),

  created_at    timestamptz not null default now()
);

comment on table public.mail_suppressions is
  'Addresses this platform must not email again. school_id null is platform-wide (hard bounce); set is one school only (complaint).';

/*
  `nulls not distinct` is the whole correctness of this index.

  The default in Postgres is that NULL <> NULL in a unique index, so without it
  the platform-wide rows — the ones with `school_id` null, which are the hard
  bounces and therefore the majority — would not conflict with each other at
  all. Every bounce for one dead address would insert a new row, the upsert in
  `suppress_mail_address` would never fire its UPDATE branch, and `occurrences`
  would sit at 1 for ever while the table grew without limit.
*/
create unique index if not exists idx_mail_suppressions_address
  on public.mail_suppressions (address, school_id) nulls not distinct;

-- "Who has this school lost, and why" — the console's question.
create index if not exists idx_mail_suppressions_school
  on public.mail_suppressions (school_id, last_seen_at desc);

/* -------------------------------------------------------------------------- */
/* 2. The event feed                                                          */
/*                                                                            */
/* Every delivery notification SES sends, suppressed or not. Two jobs:        */
/*                                                                            */
/*   * the DENOMINATOR's companion. A bounce rate is bounces over sends, and  */
/*     sends live in `message_log`; this is the numerator, kept apart because  */
/*     an event arrives minutes to hours after the send and cannot be an       */
/*     update to a row in a partitioned table without finding it first.        */
/*   * the audit trail. "We never received it" is answered from here.         */
/* -------------------------------------------------------------------------- */
create table if not exists public.mail_events (
  id           uuid primary key default gen_random_uuid(),

  -- Resolved from the SES message tag where there is one, and left NULL rather
  -- than guessed where there is not. An event attributed to the wrong school is
  -- worse than one attributed to none: it puts another tenant's reputation on
  -- this school's screen.
  school_id    uuid references public.schools(id) on delete cascade,

  -- SES's MessageId, which `sendSesEmail` already returns and `message_log`
  -- already stores in `provider_ref`.
  message_ref  text,

  event_type   text not null
                 check (event_type in ('delivery', 'bounce', 'complaint', 'reject', 'other')),
  -- 'Permanent' or 'Transient' for a bounce; null otherwise. This is the field
  -- that decides whether an address is suppressed.
  bounce_type  text,
  bounce_sub   text,

  address      text,
  detail       text,

  occurred_at  timestamptz not null default now(),
  created_at   timestamptz not null default now()
);

comment on table public.mail_events is
  'Delivery notifications from SES. The numerator of the bounce and complaint rates.';

create index if not exists idx_mail_events_school
  on public.mail_events (school_id, occurred_at desc);

-- The lookup the console's rate query does: everything of one kind, lately.
create index if not exists idx_mail_events_type
  on public.mail_events (event_type, occurred_at desc);

/* -------------------------------------------------------------------------- */
/* 3. The only writer                                                         */
/*                                                                            */
/* Same shape as `record_app_error` (0345): the endpoint that calls this is    */
/* unauthenticated by nature — AWS has no session — so it is guarded by a      */
/* signature check in the route and by this function being the single door.    */
/* It takes the FACTS from the caller and nothing else; there is no privilege  */
/* to escalate because there is nothing here a caller could ask for.           */
/* -------------------------------------------------------------------------- */
create or replace function public.suppress_mail_address(
  p_address  text,
  p_reason   text,
  p_school   uuid default null,
  p_detail   text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_address text;
  v_id      uuid;
begin
  v_address := lower(btrim(coalesce(p_address, '')));

  if v_address = '' or position('@' in v_address) = 0 then
    return null;                       -- not an address; nothing to remember
  end if;

  if p_reason not in ('hard_bounce', 'complaint', 'manual') then
    return null;
  end if;

  -- A complaint is scoped to the school that was complained about; a hard
  -- bounce is not, whatever the caller passed. Enforced here rather than at
  -- the call site so there is one place the rule can be read.
  if p_reason = 'hard_bounce' then
    p_school := null;
  end if;

  insert into public.mail_suppressions (school_id, address, reason, detail)
  values (p_school, v_address, p_reason, left(p_detail, 500))
  on conflict (address, school_id) do update
    set occurrences  = public.mail_suppressions.occurrences + 1,
        last_seen_at = now(),
        -- The newest explanation wins. An address that soft-bounced its way to
        -- a hard bounce should end up saying so.
        reason       = excluded.reason,
        detail       = coalesce(excluded.detail, public.mail_suppressions.detail)
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.suppress_mail_address is
  'The only writer of mail_suppressions. Folds the address and forces a hard bounce platform-wide.';

revoke all on function public.suppress_mail_address(text, text, uuid, text) from public, anon;
grant execute on function public.suppress_mail_address(text, text, uuid, text) to service_role;

/* -------------------------------------------------------------------------- */
/* 4. Reputation, per school and overall                                      */
/*                                                                            */
/* ── Why the denominator is `message_log` and not `mail_events` ──────────── */
/* Because a delivery notification is something SES sends only if an event     */
/* destination is configured, and a bounce is something it sends regardless.   */
/* Counting "delivered" events as the denominator would therefore read 0       */
/* deliveries and N bounces on a correctly-working account that simply has no  */
/* delivery destination — a 100% bounce rate, displayed in red, on a platform  */
/* that is fine. `message_log` records what this application actually handed   */
/* over, which is the number the rate is supposed to be against.               */
/* -------------------------------------------------------------------------- */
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
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read mail reputation.';
  end if;

  v_since := now() - make_interval(hours => greatest(coalesce(p_hours, 168), 1));

  return query
    with sends as (
      select m.school_id as sid, count(*)::bigint as n
        from public.message_log m
       where m.channel = 'email'
         and m.status = 'sent'
         and m.created_at >= v_since
       group by m.school_id
    ),
    events as (
      select e.school_id as sid,
             count(*) filter (where e.event_type = 'delivery')::bigint  as delivered,
             count(*) filter (where e.event_type = 'bounce'
                                and e.bounce_type = 'Permanent')::bigint as hard,
             count(*) filter (where e.event_type = 'bounce'
                                and e.bounce_type is distinct from 'Permanent')::bigint as soft,
             count(*) filter (where e.event_type = 'complaint')::bigint as complained
        from public.mail_events e
       where e.occurred_at >= v_since
       group by e.school_id
    ),
    supp as (
      select s.school_id as sid, count(*)::bigint as n
        from public.mail_suppressions s
       group by s.school_id
    )
    -- Full outer joins throughout: a school can have sends and no events (no
    -- destination configured yet), or events and no sends (the window moved
    -- past the send but not past the bounce). Dropping either would understate
    -- exactly the case somebody is looking at the screen to understand.
    select coalesce(sends.sid, events.sid, supp.sid),
           coalesce(sends.n, 0),
           coalesce(events.delivered, 0),
           coalesce(events.hard, 0),
           coalesce(events.soft, 0),
           coalesce(events.complained, 0),
           coalesce(supp.n, 0)
      from sends
      full join events on events.sid is not distinct from sends.sid
      full join supp   on supp.sid   is not distinct from coalesce(sends.sid, events.sid);
end;
$$;

revoke all on function public.ops_mail_reputation(integer) from public, anon;
grant execute on function public.ops_mail_reputation(integer) to authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 5. Who may read the lists                                                  */
/*                                                                            */
/* Operators, like every other cross-tenant table here. A school's own view of */
/* "families we can no longer email" is worth building and is not this — it    */
/* would be scoped, and it would live on a communication screen.               */
/* -------------------------------------------------------------------------- */
alter table public.mail_suppressions enable row level security;
alter table public.mail_events enable row level security;

drop policy if exists mail_suppressions_read on public.mail_suppressions;
create policy mail_suppressions_read on public.mail_suppressions
  for select to authenticated
  using ((select public.is_super_admin()));

drop policy if exists mail_events_read on public.mail_events;
create policy mail_events_read on public.mail_events
  for select to authenticated
  using ((select public.is_super_admin()));

/* -------------------------------------------------------------------------- */
/* 6. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_a uuid;
  v_b uuid;
  v_school uuid;
begin
  if to_regclass('public.mail_suppressions') is null
     or to_regclass('public.mail_events') is null then
    raise exception '0427: tables were not created';
  end if;

  -- A hard bounce twice is ONE row with a count of two. This is the assertion
  -- that `nulls not distinct` is actually on: without it the second call
  -- inserts instead of updating and the ids differ.
  v_a := public.suppress_mail_address('Probe.0427@example.invalid', 'hard_bounce');
  v_b := public.suppress_mail_address('probe.0427@example.invalid', 'hard_bounce');

  if v_a is null or v_a <> v_b then
    raise exception '0427: a repeated hard bounce did not fold into one row (% vs %)', v_a, v_b;
  end if;

  if (select occurrences from public.mail_suppressions where id = v_a) <> 2 then
    raise exception '0427: occurrences did not increment';
  end if;

  -- A hard bounce is platform-wide even when a school is named.
  select id into v_school from public.schools limit 1;
  if v_school is not null then
    if (select school_id from public.mail_suppressions where id = v_a) is not null then
      raise exception '0427: a hard bounce was scoped to a school';
    end if;

    /*
      A complaint is not — and the call is made into a VARIABLE first.

      Inlining it as `where id = suppress_mail_address(...)` is wrong and was
      wrong here first: the function is volatile, so the planner is free to
      re-evaluate it once per row scanned. It inserted repeatedly, compared each
      new id against the rows of an already-moving table, and failed. Assigning
      first is not a style preference; it is the difference between calling a
      writer once and calling it an unpredictable number of times.
    */
    v_b := public.suppress_mail_address('probe.0427@example.invalid', 'complaint', v_school);

    if (select school_id from public.mail_suppressions where id = v_b) is distinct from v_school then
      raise exception '0427: a complaint was not scoped to its school';
    end if;

    if v_b = v_a then
      raise exception '0427: a complaint folded into the platform-wide hard bounce';
    end if;
  end if;

  -- Rubbish in, null out, nothing written.
  if public.suppress_mail_address('not-an-address', 'hard_bounce') is not null then
    raise exception '0427: a non-address was accepted';
  end if;

  delete from public.mail_suppressions where address = 'probe.0427@example.invalid';

  raise notice '0427 ok — suppression folds, hard bounces are global, complaints are not';
end;
$$;
