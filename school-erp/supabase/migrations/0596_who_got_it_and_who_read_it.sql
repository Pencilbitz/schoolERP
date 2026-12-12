-- =============================================================================
-- 0596 — who got it, and who read it
--
-- ── The report ──────────────────────────────────────────────────────────────
-- "recipient details also show — to see for that, யாருக்கு send பண்ணுனிங்க,
--  யாருக்கு எல்லாம் deliver ஆயிருச்சு and யாரு read ஆச்சு, like notice,
--  notification means show பண்ணு"
--
-- Three questions about one campaign: WHO was it sent to, who did it actually
-- reach, and who has read it. The phone could answer none of them. It showed
-- "212 delivered", which is a number, and a school ringing round the twelve
-- who did not get it had no way to learn which twelve.
--
-- ── Why one function and not three selects ────────────────────────────────
-- The first two questions live in `message_log`, which a staff session can
-- read directly — the browser does exactly that. The third cannot be asked
-- that way at all.
--
-- `notifications` is `user_id = auth.uid() and school_id = current_school_id()`
-- (0508), and that is correct: a person's bell is nobody else's business. But
-- it means "who has opened the in-app copy of this circular" is a question the
-- table will never answer to a caller, however senior — every row but their
-- own is invisible. A definer is the only way to ask it, and once one exists
-- the other two arms belong in it too: one round trip from a phone instead of
-- four, and one place where "who got it" is decided.
--
-- ── What is NOT in here, and why ──────────────────────────────────────────
-- No address resolution. `identifyRecipients` on the web turns a dialled
-- number back into a person by searching the roll, the guardians and the staff
-- — a real piece of work, built because `message_log.recipient` is all that
-- older rows have. Reimplementing it in SQL would be a second copy of a
-- subtle thing, and the two would drift.
--
-- Instead this reads `recipient_profile_id` (0517), which records who the
-- sender MEANT, and falls back to showing the address itself. A row written
-- since 0517 gets a name; an older one gets the number it was sent to, which
-- is honest and is what the office has to dial anyway.
--
-- ── The arity, and why it bit ────────────────────────────────────────────
-- The three arms are unioned, so every one of them must list all EIGHT
-- columns in the same order. Two of them listed seven — the bell and the board
-- read had no `kind` — and nothing caught it until the screen was opened on a
-- real campaign: a plpgsql body is not planned at CREATE time, so the function
-- was accepted, the grants were asserted, the self-verification passed, and
-- the first caller got "each UNION query must have the same number of
-- columns".
--
-- The block at the bottom cannot close that gap. It runs as the OWNER, for
-- whom `auth.uid()` is null, so the function returns at its first line and the
-- query is never planned. What catches it is signing in and opening the
-- screen, which is how this one was found.
--
-- ── Who may ask ───────────────────────────────────────────────────────────
-- The campaign must be in the caller's own school AND they must hold
-- `communication`. Both, not either: the id alone must not be the permission
-- (the fifth shape in the definer audit), and a person who cannot open the
-- module must not read its delivery trail through a function.
-- =============================================================================

create or replace function public.campaign_recipients(
  p_campaign uuid,
  p_limit int default 500
)
returns table (
  source     text,
  name       text,
  kind       text,
  channel    text,
  status     text,
  error      text,
  at         timestamptz,
  read_at    timestamptz
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_school uuid;
  v_limit  int := least(greatest(coalesce(p_limit, 500), 1), 2000);
begin
  if auth.uid() is null or p_campaign is null then return; end if;

  v_school := public.current_school_id();
  if v_school is null then return; end if;

  -- The campaign has to be THIS school's, and the caller has to hold the
  -- module. An empty set rather than a raise: this is a read behind a screen
  -- the session guard has already answered for, and a sheet that throws where
  -- it could show nothing is a worse screen.
  if not exists (
    select 1 from public.communications c
     where c.id = p_campaign and c.school_id = v_school
  ) then
    return;
  end if;
  if not public.can_access('communication', false) then
    return;
  end if;

  /*
    Wrapped, and the columns named.

    `order by at desc` on a bare `union all` is rejected — across a set
    operation an ORDER BY may only name an OUTPUT column, and the arms are
    unnamed selects, so `at` resolves to nothing (and to the OUT parameter of
    the same name, which is worse). Naming the columns on the subquery alias
    gives the sort something real to point at, and qualifying every reference
    with `t.` keeps it clear of the eight OUT parameters sharing those names.
  */
  return query
  select t.source, t.name, t.kind, t.channel, t.status, t.error, t.at, t.read_at
  from (
  /* ── what left the building, one row per attempt ─────────────────────── */
  select
    'log'::text,
    -- Who the sender MEANT (0517), or the address itself. No roll search: see
    -- the header for why that stays on the web.
    coalesce(nullif(btrim(p.full_name), ''), ml.recipient),
    coalesce(ml.recipient_kind, 'other'),
    ml.channel,
    ml.status,
    ml.error,
    ml.created_at,
    -- A gateway has no read receipt. Never invented.
    null::timestamptz
  from public.message_log ml
  left join public.profiles p on p.id = ml.recipient_profile_id
  where ml.school_id = v_school
    and ml.entity_type = 'communications'
    and ml.entity_id = p_campaign

  union all

  /* ── the in-app copy, and whether it has been opened ─────────────────── */
  --
  -- The arm the policy on `notifications` makes impossible any other way.
  select
    'bell'::text,
    coalesce(nullif(btrim(p.full_name), ''), 'Somebody with a login'),
    -- The hat is unknown here and is NOT guessed. `notifications` records who
    -- a row is for and not which of their roles it was aimed at, and a bell
    -- that claimed "Parent" for a teacher would be the exact mistake 0517
    -- exists to prevent.
    'other'::text,
    'app'::text,
    case when n.read_at is null then 'unread' else 'read' end,
    null::text,
    n.created_at,
    n.read_at
  from public.notifications n
  left join public.profiles p on p.id = n.user_id
  where n.school_id = v_school
    and n.entity_type = 'communications'
    and n.entity_id = p_campaign

  union all

  /* ── and who has read it off the board ───────────────────────────────── */
  --
  -- A notice is sent to nobody: it is a page, so there is no attempt to list
  -- and the ONLY per-person fact about one is who has opened it. For a
  -- campaign that also went out, these sit alongside the deliveries and
  -- answer a different question about the same people.
  select
    'notice'::text,
    coalesce(nullif(btrim(p.full_name), ''), 'Somebody with a login'),
    'other'::text,
    'board'::text,
    'read'::text,
    null::text,
    r.read_at,
    r.read_at
  from public.communication_reads r
  left join public.profiles p on p.id = r.profile_id
  where r.school_id = v_school
    and r.communication_id = p_campaign
  ) as t(source, name, kind, channel, status, error, at, read_at)
  order by t.at desc nulls last
  limit v_limit;
end $$;

comment on function public.campaign_recipients(uuid, int) is
  'Who one campaign went to, what happened to each attempt, and who has read '
  'it — gateway deliveries, in-app copies and board reads in one list (0596). '
  'A definer because `notifications` is user_id = auth.uid(), so "who opened '
  'the in-app copy" cannot be asked any other way. Gated on the campaign being '
  'in current_school_id() AND the caller holding `communication`. Read by the '
  'phone''s campaign sheet.';

/*
  The grant, and the assertion that the revoke took.

  `pg_default_acl` grants EXECUTE to `anon` on every function created in
  `public`, so a new definer is anon-callable the moment it exists and the
  revoke is the only thing between that and a caller. `revoke … from anon`
  alone is a no-op — the privilege comes from PUBLIC — so `public` is named.
*/
revoke all on function public.campaign_recipients(uuid, int) from public, anon;
grant execute on function public.campaign_recipients(uuid, int) to authenticated;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* Owner-run: `auth.uid()` is null here, so this proves the DDL, the grants    */
/* and the shape of the gate, and nothing about what a clerk sees. The reading */
/* half is the app driver, which signs in as a real staff login and opens a    */
/* campaign.                                                                   */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid oid;
  v_def text;
begin
  v_oid := to_regprocedure('public.campaign_recipients(uuid, integer)');
  if v_oid is null then
    raise exception '0596: campaign_recipients(uuid, int) is missing';
  end if;
  if not exists (
    select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
  ) then
    raise exception '0596: campaign_recipients must be security definer and stable';
  end if;

  -- Asserted rather than trusted: `revoke` reports success and changes nothing
  -- when the privilege came from PUBLIC and PUBLIC was not named.
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0596: anon can execute campaign_recipients';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0596: authenticated cannot execute campaign_recipients';
  end if;

  v_def := pg_get_functiondef(v_oid);

  -- Both halves of the gate, asserted. A definer over `notifications` that
  -- checked only the id would hand any authenticated caller the delivery trail
  -- of any campaign whose uuid they could obtain.
  if v_def not like '%c.school_id = v_school%' then
    raise exception '0596: the gate does not confine the campaign to this school';
  end if;
  if v_def not like '%can_access(''communication'', false)%' then
    raise exception '0596: the gate does not require the communication grant';
  end if;

  raise notice '0596 ok — a campaign can say who got it and who read it';
end $$;
