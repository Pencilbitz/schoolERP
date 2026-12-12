-- =============================================================================
-- 0589 — a teacher can read her own post, and a staff circular stops landing
--        on every parent's board
--
-- ── The report ──────────────────────────────────────────────────────────────
-- "in app staff side in communication sending okay but needed option like
--  inbox, send, draft, schdule — they want see there recived right"
--
-- The staff screen on the phone was an OUTBOX wearing the word Communication.
-- It listed `communications` newest-first and nothing else, so the one question
-- a person opening a mailbox is actually asking — *what was I told* — had no
-- answer anywhere in the app. The web has had that folder since the mailbox was
-- built; the phone had the composer and not the inbox.
--
-- Two things are needed and neither of them existed:
--
--   1. A read a staff login can make of the post addressed to IT. `message_log`
--      (0051) and `notifications` (0012) between them hold every SMS, email,
--      WhatsApp and in-app alert this system has ever aimed at a person, and a
--      phone session could reach neither usefully — see below for why this is a
--      function rather than two selects.
--
--   2. A tag on the family's own history, so the filter the report asks for
--      ("add tag option, based on that also they can filter") has something to
--      filter by on BOTH sides. The column is on `communications` and has been
--      since the mailbox got its tag picker; `my_message_history` simply never
--      handed it back.
--
-- And one defect found on the way, fixed here because the staff inbox is the
-- screen that would have made it embarrassing: see §3.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. What this system sent ME, as a member of staff
--
-- ── Why a function and not a policy arm ────────────────────────────────────
-- The same two reasons 0568 gives for the family's half, unchanged. `message_log`
-- stores what was DIALLED, so "is this row mine" is a question about a set of
-- address spellings and a per-row normalisation would be a sequential scan of
-- the school's whole history. And the table is partitioned (0424), where an
-- `alter policy` means replaying a policy set across every partition.
--
-- ── Why it is not just `my_message_history` ────────────────────────────────
-- Because that function deliberately refuses staff rows. Its header settles
-- why: a circular to a teacher who happens to share a parent's phone number is
-- the school's internal mail and not that family's business, so
-- `recipient_kind = 'staff'` never matches there by address. The staff inbox is
-- the other side of exactly that line, and it resolves its addresses from the
-- `staff` record rather than from `guardians` — which is the fix the web's own
-- Inbox needed for the same reason: a staff login here is a synthetic
-- `emp0001@dev.staff.local` while the campaign went to the email on the staff
-- row, so matching on the LOGIN's address found nothing.
--
-- ── Why the bell is in the same result set ─────────────────────────────────
-- Because a person does not have two inboxes. Since the alert dispatcher began
-- routing `push` and `notice` into the notification centre, most of what a
-- clerk is actually told — a fee bounce they were copied on, a leave
-- application naming them as approver — is a `notifications` row and not a
-- gateway delivery at all. Two tables, one pile, one `source` column so the
-- screen can still say which is which and offer "mark read" only on the half
-- that has a read receipt to write.
--
-- ── Why it takes no school and no ids ──────────────────────────────────────
-- The fifth shape in the definer audit: a function taking an entity id and no
-- school is as open as one taking the school, because possessing the uuid
-- becomes the permission. This takes a LIMIT and nothing else. The school is
-- `current_school_id()`, the person is `auth.uid()`, and it is revoked from
-- `public` so the anon key cannot reach it.
-- -----------------------------------------------------------------------------

create or replace function public.my_staff_inbox(p_limit int default 150)
returns table (
  id             uuid,
  source         text,
  channel        text,
  status         text,
  purpose        text,
  title          text,
  preview        text,
  body           text,
  tag            text,
  link           text,
  recipient      text,
  error          text,
  read_at        timestamptz,
  campaign_id    uuid,
  created_at     timestamptz
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_school uuid;
  v_limit  int  := least(greatest(coalesce(p_limit, 150), 1), 500);
  v_addr   text[] := '{}';
  v_one    text;
  v_trim   text;
  v_digits text;
  v_ten    text;
begin
  -- No login, no post. An empty set rather than a raise: this is a read, and a
  -- screen that has lost its session should render empty and let the session
  -- guard do the redirecting.
  if v_uid is null then return; end if;

  v_school := public.current_school_id();
  if v_school is null then return; end if;

  /*
    Every spelling of every address this login is reachable at.

    `staff` first and deliberately. The address a campaign was sent to is the
    one on the STAFF record, because that is the record the sender resolves a
    staff audience out of; the login's own `profiles.email` is routinely a
    synthetic local address no message has ever gone to. Both are read, because
    a school that keys its staff logins properly has them agree and a school
    that does not would otherwise get an empty screen.

    Scoped to the active school on the staff side: one person is on the payroll
    of more than one tenant on this database, and a circular from one of them is
    not a record the others should hand over.
  */
  for v_one in
    select value from (
      select s.phone as value
        from public.staff s
       where s.profile_id = v_uid and s.school_id = v_school
      union
      select s.email
        from public.staff s
       where s.profile_id = v_uid and s.school_id = v_school
      union
      select p.phone from public.profiles p where p.id = v_uid
      union
      select p.email from public.profiles p where p.id = v_uid
    ) t
    where value is not null and btrim(value) <> ''
  loop
    v_trim := btrim(v_one);

    -- As stored, and folded. An email is one address in any case and the column
    -- is case-sensitive text.
    v_addr := v_addr || v_trim || lower(v_trim);

    /*
      And the four ways an Indian mobile is written. The last ten digits are the
      only part two spellings agree on, so the alternatives are built from them
      — as LITERAL strings, not as a per-row normalisation, because
      `right(regexp_replace(recipient, …), 10)` on the left of a comparison is an
      index the planner cannot use.
    */
    v_digits := regexp_replace(v_trim, '\D', '', 'g');
    if length(v_digits) >= 10 then
      v_ten  := right(v_digits, 10);
      v_addr := v_addr || array[
        v_ten, '0' || v_ten, '91' || v_ten,
        '+91' || v_ten, '+91 ' || v_ten, '0091' || v_ten
      ];
    end if;
  end loop;

  return query
  /* ── the gateway half: what left the building with my name on it ──────── */
  select
    ml.id,
    'log'::text,
    ml.channel,
    ml.status,
    ml.purpose,
    /*
      The campaign's own title where the message was one, and NULL where it was
      not.

      `preview` holds a redacted first line, and for an alert that IS the whole
      message. A campaign's first line is not its subject, though, so the row
      gets the title the office composed it under rather than leaving a reader
      to infer the point of a circular from its opening clause.

      Left null for an alert rather than filled in with the purpose key here:
      turning `alert.fee.due_reminder` into "Fee due reminder" is a vocabulary
      the app already owns on both platforms, and a second copy of it in SQL
      would be the thing that drifts.
    */
    c.title,
    ml.preview,
    c.body,
    c.tag,
    null::text,
    ml.recipient,
    ml.error,
    /*
      Null, and not a guess. A gateway delivery has no read receipt — nobody
      knows whether an SMS was looked at — and a column that said "read" because
      the row is old would be an invention. The screen shows these as post, not
      as unread post.
    */
    null::timestamptz,
    c.id,
    ml.created_at
  from public.message_log ml
  left join public.communications c
    on ml.entity_type = 'communications'
   and c.id = ml.entity_id
   and c.school_id = v_school
  where ml.school_id = v_school
    and (
      -- Who the sender MEANT (0517). Also the only arm that can answer for a
      -- push, whose `recipient` is a profile id and not an address.
      ml.recipient_profile_id = v_uid
      or (
        /*
          Identity first, address only as the fallback — and only for rows that
          record no identity AT ALL. A row written since 0517 always says which
          hat it was addressed to, even when the recipient has no login, so a
          note to somebody's CHILD no longer appears under their own name as a
          teacher merely because the mailbox is shared.
        */
        ml.recipient_profile_id is null
        and ml.recipient_kind is null
        and ml.recipient = any(v_addr)
      )
    )

  union all

  /* ── the in-app half: what I was told inside the app ─────────────────── */
  select
    n.id,
    'bell'::text,
    'push'::text,
    case when n.read_at is null then 'unread' else 'read' end,
    coalesce(n.category, 'notification'),
    n.title,
    n.body,
    n.body,
    n.category,
    n.link,
    null::text,
    null::text,
    n.read_at,
    null::uuid,
    n.created_at
  from public.notifications n
  where n.school_id = v_school
    and n.user_id = v_uid

  order by created_at desc
  limit v_limit;
end $$;

comment on function public.my_staff_inbox(int) is
  'Every SMS, email, WhatsApp, push and in-app alert this school sent the '
  'CALLER, newest first, with the campaign title and tag where the message was '
  'one (0589). Takes no school and no ids: the school is current_school_id() '
  'and the person is auth.uid(). The staff half of 0568 — addresses resolve '
  'from the staff record, and staff-addressed rows are not excluded. Read by '
  'the phone''s Communication inbox.';

/*
  The grant, and the assertion that the revoke took.

  `pg_default_acl` grants EXECUTE to `anon` on every function created in
  `public`, so a new definer function is anon-callable the moment it exists and
  the revoke is the only thing between that and a caller. `revoke … from anon`
  alone is a no-op — the privilege comes from PUBLIC — so `public` is named, and
  the result is asserted in the verification block rather than trusted.
*/
revoke all on function public.my_staff_inbox(int) from public, anon;
grant execute on function public.my_staff_inbox(int) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. The tag, on the family's own history
--
-- `communications.tag` is what the composer's twelve chips write — Fee
-- reminder, Holiday, PTM, Exam. The mailbox on the web filters by it; the
-- portal could not, because `my_message_history` joined the campaign for its
-- TITLE and handed back nothing else from it.
--
-- ── Why this is a drop and not a replace ───────────────────────────────────
-- A changed RETURNS TABLE is a changed signature as far as `create or replace`
-- is concerned, and it refuses. A drop resets the ACL to Supabase's defaults —
-- which hands `anon` execute on a definer read (0545) — so the revoke and the
-- grant are re-stated immediately below and asserted at the bottom. The
-- argument list is unchanged, so every caller still compiles.
-- -----------------------------------------------------------------------------

drop function if exists public.my_message_history(int);

create function public.my_message_history(p_limit int default 200)
returns table (
  id             uuid,
  channel        text,
  status         text,
  purpose        text,
  recipient      text,
  preview        text,
  error          text,
  created_at     timestamptz,
  campaign_id    uuid,
  campaign_title text,
  about          text,
  -- 0589. The filing tag of the campaign this delivery belonged to. Null for
  -- an automatic alert, which nobody filed.
  campaign_tag   text
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_school uuid;
  v_limit  int  := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_addr   text[] := '{}';
  v_one    text;
  v_trim   text;
  v_digits text;
  v_ten    text;
begin
  -- Verbatim from 0568 below this line, bar the one new column. See that
  -- migration's header for why each arm is the shape it is — in particular why
  -- `recipient_kind = 'staff'` can never match by address here, which is the
  -- line `my_staff_inbox` above sits on the other side of.
  if v_uid is null then return; end if;

  v_school := public.current_school_id();
  if v_school is null then return; end if;

  for v_one in
    select value from (
      select g.phone as value
        from public.guardians g
       where g.profile_id = v_uid and g.school_id = v_school
      union
      select g.email
        from public.guardians g
       where g.profile_id = v_uid and g.school_id = v_school
      union
      select p.phone from public.profiles p where p.id = v_uid
      union
      select p.email from public.profiles p where p.id = v_uid
    ) t
    where value is not null and btrim(value) <> ''
  loop
    v_trim := btrim(v_one);
    v_addr := v_addr || v_trim || lower(v_trim);

    v_digits := regexp_replace(v_trim, '\D', '', 'g');
    if length(v_digits) >= 10 then
      v_ten  := right(v_digits, 10);
      v_addr := v_addr || array[
        v_ten, '0' || v_ten, '91' || v_ten,
        '+91' || v_ten, '+91 ' || v_ten, '0091' || v_ten
      ];
    end if;
  end loop;

  return query
  select
    ml.id,
    ml.channel,
    ml.status,
    ml.purpose,
    ml.recipient,
    ml.preview,
    ml.error,
    ml.created_at,
    c.id,
    c.title,
    case
      when st.id is not null
        then btrim(st.first_name || ' ' || coalesce(st.last_name, ''))
    end,
    c.tag
  from public.message_log ml
  left join public.communications c
    on ml.entity_type = 'communications'
   and c.id = ml.entity_id
   and c.school_id = v_school
  left join public.students st
    on ml.entity_type = 'students'
   and st.id = ml.entity_id
   and st.school_id = v_school
   and exists (
     select 1
       from public.guardian_students gs
       join public.guardians g on g.id = gs.guardian_id
      where gs.student_id = st.id
        and g.profile_id = v_uid
   )
  where ml.school_id = v_school
    and (
      ml.recipient_profile_id = v_uid
      or (
        ml.recipient_profile_id is null
        and coalesce(ml.recipient_kind, 'guardian') <> 'staff'
        and ml.recipient = any(v_addr)
      )
    )
  order by ml.created_at desc
  limit v_limit;
end $$;

comment on function public.my_message_history(int) is
  'Every SMS, email, WhatsApp and push this school sent the CALLER, newest '
  'first (0568), with the campaign''s filing tag (0589). Takes no school and '
  'no ids: the school is current_school_id() and the person is auth.uid(). '
  'Read by /parent/messages and by the phone''s portal.';

revoke all on function public.my_message_history(int) from public, anon;
grant execute on function public.my_message_history(int) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. A staff circular is not a parent's notice
--
-- ── The defect ─────────────────────────────────────────────────────────────
-- `communications.audience` is the five-word vocabulary that predates the
-- segment model, and the segment composer — on the web and on the phone alike —
-- writes the literal string 'all' into it for every campaign it saves. Both
-- headers say so, and both give the same reason: a campaign addressed to "8B
-- parents and the transport staff" cannot be said in five words, and 'all' is
-- the honest answer where none of them fits.
--
-- It is not the honest answer when exactly one of them DOES fit, and the notice
-- board is read off that column. `notice_visible_to_me` (0117, 0319) answers
-- `when 'staff' then false` — the rule is there, it is correct, and nothing has
-- ever been able to reach it, because a staff-only notice arrives at it
-- claiming to be for the whole school. Every notice a school has ever put up
-- for its teachers has been sitting on every parent's board.
--
-- Nobody noticed because nobody was looking at the staff side. Building the
-- staff inbox is what made it visible, so it is fixed here.
--
-- ── What is fixed where ────────────────────────────────────────────────────
-- Forward: both composers now derive the word from the segments, and write
-- 'all' only where the segments genuinely span more than one of the five. That
-- is app-side, in `composeCommunication` and in `Comms.save`.
--
-- Backward: the rows already on the boards, below. Confined to `channel =
-- 'notice'` — a push or an SMS does not consult `audience` at all, and
-- rewriting the column on a delivered message would be editing a historical
-- record to fix a screen.
-- -----------------------------------------------------------------------------

update public.communications c
   set audience = 'staff'
 where c.channel = 'notice'
   and c.audience = 'all'
   -- A segment-model row, and one whose segments name staff and nobody else.
   -- `jsonb_array_length` guards the empty array: a row with no segments is a
   -- pre-0143 campaign whose 'all' is the author's own word and not a default.
   and c.segments is not null
   and jsonb_typeof(c.segments) = 'array'
   and jsonb_array_length(c.segments) > 0
   and not exists (
     select 1
       from jsonb_array_elements(c.segments) seg
      where coalesce(seg->>'kind', '') <> 'staff'
   );


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* This block runs as the OWNER, for whom `auth.uid()` is null and every       */
/* policy is bypassed — so it can prove the DDL and the GRANTS and nothing     */
/* about what a teacher sees. The reading half is the app driver, which signs  */
/* in as a real staff login and opens the screen.                             */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid    oid;
  v_leaked int;
begin
  -- ── the staff inbox ──
  v_oid := to_regprocedure('public.my_staff_inbox(integer)');
  if v_oid is null then
    raise exception '0589: my_staff_inbox(int) is missing';
  end if;
  if not exists (
    select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
  ) then
    raise exception '0589: my_staff_inbox must be security definer and stable';
  end if;
  -- Asserted rather than trusted: `revoke` reports success and changes nothing
  -- when the privilege came from PUBLIC and PUBLIC was not named.
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0589: anon can execute my_staff_inbox';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0589: authenticated cannot execute my_staff_inbox';
  end if;

  -- ── the family's history, re-created ──
  v_oid := to_regprocedure('public.my_message_history(integer)');
  if v_oid is null then
    raise exception '0589: my_message_history(int) did not survive the drop';
  end if;
  if not exists (
    select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
  ) then
    raise exception '0589: my_message_history must be security definer and stable';
  end if;
  -- The specific danger of a drop+create: the ACL comes back as Supabase's
  -- default, which is EXECUTE to PUBLIC.
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0589: dropping my_message_history restored anon execute';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0589: authenticated cannot execute my_message_history';
  end if;
  -- And that the new column is actually on it, since the whole point of the
  -- drop was to widen the return.
  if pg_get_functiondef(v_oid) not like '%campaign_tag%' then
    raise exception '0589: my_message_history does not return campaign_tag';
  end if;

  -- ── no staff-only notice still claims the whole school ──
  select count(*) into v_leaked
    from public.communications c
   where c.channel = 'notice'
     and c.audience = 'all'
     and c.segments is not null
     and jsonb_typeof(c.segments) = 'array'
     and jsonb_array_length(c.segments) > 0
     and not exists (
       select 1 from jsonb_array_elements(c.segments) seg
        where coalesce(seg->>'kind', '') <> 'staff'
     );
  if v_leaked > 0 then
    raise exception '0589: % staff notices are still addressed to everybody', v_leaked;
  end if;

  raise notice '0589 ok — the staff inbox reads, and no staff notice is on a parent board';
end $$;
