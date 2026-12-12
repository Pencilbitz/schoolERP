-- =============================================================================
-- 0592 — a notice is something you were told
--
-- ── The report ──────────────────────────────────────────────────────────────
-- "inbox show only they received ... through sms, email, notification, notice,
--  whatsapp channel"
--
-- Four of those five arrive. The fifth never could.
--
-- `my_staff_inbox` (0589, 0590) reads `message_log` and `notifications`, and
-- neither of them has ever held a notice. A notice is not delivered — that is
-- its whole definition — so no gateway row is written for it and the
-- dispatcher raises no bell. It is a `communications` row with
-- `channel = 'notice'`, and the only screen that read it was the one listing
-- what the school had PUT UP.
--
-- Which means a staff circular — "leave goes through the app from Friday" —
-- was addressed to every teacher in the building and appeared in nobody's
-- inbox. The one channel a school reaches for most often was the one channel
-- that could not answer "what was I told".
--
-- ── Why this is not the same list as the Notices screen ───────────────────
-- It is not duplication, and the two answer different questions.
--
--   * The Notices SCREEN is the school's board: every notice in every state,
--     including the drafts and the ones dated for next week, whoever they are
--     for. It is an author's view, and it is behind the `communication` grant.
--   * The INBOX is this person's post: notices actually PUT UP, and only the
--     ones addressed to somebody like them.
--
-- A sent campaign already appears twice in exactly this way — once in Sent for
-- the office, once in each recipient's Inbox — and nobody finds that confusing,
-- because they are two different sentences about one act.
--
-- ── Who a notice is for ───────────────────────────────────────────────────
-- `audience` in ('all', 'staff'), and nothing else. The column is the old
-- five-word vocabulary that the board is read off, and 0589 §3 is what makes
-- it trustworthy here: before that migration every segment-model notice wrote
-- the literal 'all', so a staff-only circular claimed the whole school and a
-- parents-only one did too. With that fixed forward and backfilled, the word
-- means what it says.
--
-- `class` is deliberately absent. A class notice is addressed to the children
-- in it and their families; a teacher who teaches that class is not its
-- audience, and putting it in her inbox would make the one folder that is
-- supposed to be hers fill up with other people's post.
--
-- ── Where the read receipt comes from ─────────────────────────────────────
-- `communication_reads` (0117) — one row per reader per notice, which the
-- family portal has written since it got a board. The staff side can write and
-- read the same table, so a notice is properly unread until somebody opens it,
-- and a gateway delivery stays correctly incapable of being either.
-- =============================================================================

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
  v_staff  boolean;
begin
  if v_uid is null then return; end if;

  v_school := public.current_school_id();
  if v_school is null then return; end if;

  -- Whether this login is on the payroll of the school it is standing in.
  --
  -- The notice arm hangs off it: a 'staff' circular is for staff, and this
  -- function is reachable by any authenticated session — a parent calling it
  -- gets their own bell rows and nothing else, which is right, and must not
  -- start getting the staff room's mail because the audience word happened to
  -- be 'all'.
  select exists (
    select 1 from public.staff s
     where s.profile_id = v_uid and s.school_id = v_school
  ) into v_staff;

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
    author.full_name,
    ml.created_at
  from public.message_log ml
  left join public.communications c
    on ml.entity_type = 'communications'
   and c.id = ml.entity_id
   and c.school_id = v_school
  left join public.profiles author on author.id = c.created_by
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
    actor.full_name,
    n.created_at
  from public.notifications n
  left join public.profiles actor on actor.id = n.actor_id
  where n.school_id = v_school
    and n.user_id = v_uid

  union all

  /* ── the board half: what the school put up for people like me ───────── */
  select
    c.id,
    'notice'::text,
    'notice'::text,
    case when r.read_at is null then 'unread' else 'read' end,
    'notice'::text,
    c.title,
    -- A notice has no redacted first line to keep: it was never handed to a
    -- gateway. The body IS the message and the row shows it directly.
    c.body,
    c.body,
    c.tag,
    null::text,
    null::text,
    null::text,
    r.read_at,
    c.id,
    author.full_name,
    -- When it went UP. `created_at` is only when somebody started writing it,
    -- and a notice drafted in August and put up in November belongs under
    -- November on a board sorted by date.
    coalesce(c.sent_at, c.created_at)
  from public.communications c
  left join public.profiles author on author.id = c.created_by
  left join public.communication_reads r
    on r.communication_id = c.id and r.profile_id = v_uid
  where v_staff
    and c.school_id = v_school
    and c.channel = 'notice'
    -- A draft is not a notice yet. Verbatim from `notice_visible_to_me`.
    and c.status = 'sent'
    and c.audience in ('all', 'staff')

  order by created_at desc
  limit v_limit;
end $$;

comment on function public.my_staff_inbox(int) is
  'Every SMS, email, WhatsApp, push, in-app alert and BOARD NOTICE this school '
  'sent the CALLER, newest first, with the campaign title, tag and author '
  '(0589, 0590, 0592). Takes no school and no ids: the school is '
  'current_school_id() and the person is auth.uid(). The notice arm is staff '
  'only and reads its receipt from communication_reads. Read by the phone''s '
  'Messages inbox.';

revoke all on function public.my_staff_inbox(int) from public, anon;
grant execute on function public.my_staff_inbox(int) to authenticated;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* Owner-run: `auth.uid()` is null here, so this proves the DDL, the grants    */
/* and the SHAPE of the predicate, and nothing about what a teacher sees. The  */
/* reading half is the app driver, which signs in as a real staff login.       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid oid;
  v_def text;
begin
  v_oid := to_regprocedure('public.my_staff_inbox(integer)');
  if v_oid is null then
    raise exception '0592: my_staff_inbox(int) did not survive the drop';
  end if;
  if not exists (
    select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
  ) then
    raise exception '0592: my_staff_inbox must be security definer and stable';
  end if;
  -- The specific danger of a drop+create: the ACL comes back as Supabase's
  -- default, which is EXECUTE to PUBLIC.
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0592: dropping my_staff_inbox restored anon execute';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0592: authenticated cannot execute my_staff_inbox';
  end if;

  v_def := pg_get_functiondef(v_oid);

  -- The two halves of the new arm that make it safe, asserted rather than
  -- assumed: a notice arm that forgot either one would hand the staff room's
  -- mail to every parent with a login.
  if v_def not like '%communication_reads%' then
    raise exception '0592: the notice arm has no read receipt';
  end if;
  if v_def not like '%v_staff%' then
    raise exception '0592: the notice arm is not gated on being staff';
  end if;
  if v_def not like '%c.audience in (''all'', ''staff'')%' then
    raise exception '0592: the notice arm does not narrow by audience';
  end if;

  raise notice '0592 ok — a staff notice reaches the inbox it was addressed to';
end $$;
