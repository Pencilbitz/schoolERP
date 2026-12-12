-- =============================================================================
-- 0590 — an inbox says who sent it
--
-- ── The report ──────────────────────────────────────────────────────────────
-- "in parent side and staff side there inbox show only they received and only
--  content and who send and when through sms, email, notification, notice,
--  whatsapp channel"
--
-- Four facts per row and no more: WHAT it said, WHO sent it, WHEN, and down
-- WHICH channel. 0589 gave both inboxes three of those. The missing one is the
-- sender, and it is the one that turns a row from a log entry into a message —
-- "the office sent this" reads differently from a line of text with a time
-- against it.
--
-- ── Where a sender actually comes from ─────────────────────────────────────
-- Three cases, and only one of them has a person in it.
--
--   * A CAMPAIGN was composed by a colleague. `communications.created_by` is
--     that person and `profiles.full_name` is their name.
--   * An ALERT was sent by the dispatcher because something happened — a fee
--     fell due, a child was marked absent. Nobody pressed send, and there is no
--     honest name to put on it.
--   * A BELL row may carry `actor_id`: the person whose action caused it, which
--     for a leave approval or a chat mention is exactly who a reader means by
--     "who sent this".
--
-- Null is returned for the second case rather than a stand-in. The app says
-- "The school", which is true and is a sentence; inventing a name in SQL would
-- put a colleague's name on something they did not write.
--
-- ── Why this is a drop and not a replace ───────────────────────────────────
-- A changed RETURNS TABLE is a changed signature, and `create or replace`
-- refuses it. A drop resets the ACL to Supabase's defaults — which hands `anon`
-- EXECUTE on a definer read (0545) — so the revoke and the grant are re-stated
-- and then asserted at the bottom rather than trusted. The argument lists are
-- unchanged, so every caller still compiles.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The staff inbox
--
-- Verbatim from 0589 bar the one new column and the two joins behind it. See
-- that migration's header for why this is a definer, why it resolves addresses
-- from the `staff` record, and why the bell is in the same result set.
-- -----------------------------------------------------------------------------

drop function if exists public.my_staff_inbox(int);

create function public.my_staff_inbox(p_limit int default 150)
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
  -- 0590. The colleague who composed it. Null where nobody did — an automatic
  -- alert has no author, and the app says "The school" rather than guessing.
  sender         text,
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
  if v_uid is null then return; end if;

  v_school := public.current_school_id();
  if v_school is null then return; end if;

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
  /* ── the gateway half: what left the building with my name on it ──────── */
  select
    ml.id,
    'log'::text,
    ml.channel,
    ml.status,
    ml.purpose,
    c.title,
    ml.preview,
    c.body,
    c.tag,
    null::text,
    ml.recipient,
    ml.error,
    null::timestamptz,
    c.id,
    -- Only a campaign has an author. An alert's sender is the dispatcher,
    -- which is not a person and is not named here.
    author.full_name,
    ml.created_at
  from public.message_log ml
  left join public.communications c
    on ml.entity_type = 'communications'
   and c.id = ml.entity_id
   and c.school_id = v_school
  left join public.profiles author
    on author.id = c.created_by
  where ml.school_id = v_school
    and (
      ml.recipient_profile_id = v_uid
      or (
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
    -- `actor_id` is whoever's action raised this — the colleague who approved
    -- the leave, the person who mentioned you. Null for a system event.
    actor.full_name,
    n.created_at
  from public.notifications n
  left join public.profiles actor on actor.id = n.actor_id
  where n.school_id = v_school
    and n.user_id = v_uid

  order by created_at desc
  limit v_limit;
end $$;

comment on function public.my_staff_inbox(int) is
  'Every SMS, email, WhatsApp, push and in-app alert this school sent the '
  'CALLER, newest first, with the campaign title, tag and AUTHOR where the '
  'message was one (0589, 0590). Takes no school and no ids: the school is '
  'current_school_id() and the person is auth.uid(). The staff half of 0568 — '
  'addresses resolve from the staff record, and staff-addressed rows are not '
  'excluded. Read by the phone''s Messages inbox.';

revoke all on function public.my_staff_inbox(int) from public, anon;
grant execute on function public.my_staff_inbox(int) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. The family's own history
--
-- Same addition, same reason. A parent reading "Fee instalment due 10
-- September" is entitled to know the office sent it rather than being left to
-- infer that from a gap on the row.
-- -----------------------------------------------------------------------------

drop function if exists public.my_message_history(int);

create function public.my_message_history(p_limit int default 200)
returns table (
  id              uuid,
  channel         text,
  status          text,
  purpose         text,
  recipient       text,
  preview         text,
  error           text,
  created_at      timestamptz,
  campaign_id     uuid,
  campaign_title  text,
  about           text,
  campaign_tag    text,
  -- 0590. Who composed the campaign. Null for an automatic alert.
  campaign_sender text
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
  -- Verbatim from 0568/0589 below this line, bar the one new column. See 0568
  -- for why `recipient_kind = 'staff'` can never match by address here.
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
    c.tag,
    author.full_name
  from public.message_log ml
  left join public.communications c
    on ml.entity_type = 'communications'
   and c.id = ml.entity_id
   and c.school_id = v_school
  left join public.profiles author
    on author.id = c.created_by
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
  'first (0568), with the campaign''s filing tag (0589) and its author (0590). '
  'Takes no school and no ids: the school is current_school_id() and the '
  'person is auth.uid(). Read by /parent/messages and by the phone''s portal.';

revoke all on function public.my_message_history(int) from public, anon;
grant execute on function public.my_message_history(int) to authenticated;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid oid;
  v_name text;
begin
  foreach v_name in array array['my_staff_inbox', 'my_message_history'] loop
    v_oid := to_regprocedure('public.' || v_name || '(integer)');
    if v_oid is null then
      raise exception '0590: %(int) did not survive the drop', v_name;
    end if;
    if not exists (
      select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
    ) then
      raise exception '0590: % must be security definer and stable', v_name;
    end if;
    -- The specific danger of a drop+create: the ACL comes back as Supabase's
    -- default, which is EXECUTE to PUBLIC.
    if has_function_privilege('anon', v_oid, 'EXECUTE') then
      raise exception '0590: dropping % restored anon execute', v_name;
    end if;
    if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
      raise exception '0590: authenticated cannot execute %', v_name;
    end if;
  end loop;

  -- And that the new columns are actually on them, since that was the point.
  if pg_get_functiondef(to_regprocedure('public.my_staff_inbox(integer)'))
     not like '%sender%' then
    raise exception '0590: my_staff_inbox does not return a sender';
  end if;
  if pg_get_functiondef(to_regprocedure('public.my_message_history(integer)'))
     not like '%campaign_sender%' then
    raise exception '0590: my_message_history does not return campaign_sender';
  end if;

  raise notice '0590 ok — both inboxes can say who sent it';
end $$;
