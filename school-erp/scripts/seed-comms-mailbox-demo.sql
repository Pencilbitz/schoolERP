-- =============================================================================
-- The staff mailbox, with something in all four folders — DEMO only.
--
-- ── Why this is needed ─────────────────────────────────────────────────────
-- The folders, the notices-or-messages lens and the tag filter are all real
-- reads, and on DEMO they had almost nothing to read:
--
--   * Scheduled was empty in every tenant on this database. Nobody has ever
--     dated a campaign here, so the folder that exists to catch "it goes out
--     on Monday and nobody has looked at it" could not be seen working.
--   * Nothing, anywhere, was TAGGED. The tag box has existed for a while and
--     lived behind a chevron inside a collapsed panel headed "Urgency and
--     filing", so no sender ever found it — which means the filter that reads
--     it had nothing to filter by, on the phone and on the web alike.
--   * Every bell row on the admin login was already read, so the Inbox badge
--     and the unread dot had no state to show.
--
-- ── What this does NOT do ──────────────────────────────────────────────────
-- It invents no deliveries. Every row in `message_log` and `notifications`
-- stays exactly as it is: those are the record of what this system actually
-- did, and a seeded one would be a sentence somebody could act on ("the
-- gateway refused your fee reminder") about a message nobody sent. The only
-- change on that side is three `read_at` values set back to null, which is a
-- receipt and not a message.
--
-- Re-runnable. The tags are set by title match and the two new campaigns are
-- keyed on their own titles.
--
--   supabase db query --remote -f scripts/seed-comms-mailbox-demo.sql
-- =============================================================================

do $$
declare
  v_school uuid;
  v_author uuid;
begin
  select id into v_school from public.schools where code = 'DEMO';
  if v_school is null then
    raise exception 'no DEMO school on this database';
  end if;

  -- The school's own admin, so the rows have an author the app can name.
  -- `school_members.user_id`, not `profile_id`: a profile id IS the auth user
  -- id on this system, and the column is named for the second.
  select p.id into v_author
    from public.profiles p
    join public.school_members m on m.user_id = p.id and m.school_id = v_school
   where p.email = 'admin@gmail.com'
   limit 1;
  if v_author is null then
    select user_id into v_author
      from public.school_members
     where school_id = v_school and is_active
     limit 1;
  end if;

  /* ---- 1. file what is already there ---------------------------------- */
  --
  -- By title, because these are real campaigns somebody really sent and the
  -- tag should be the one a reader would have chosen. `where tag is null`, so
  -- a tag anybody sets by hand later is never overwritten.
  update public.communications c
     set tag = v.tag
    from (values
      ('Half day on Friday 18 September',        'Holiday'),
      ('Half day on Friday',                     'Holiday'),
      ('Annual Day — Friday 11 September',       'Event'),
      ('Annual Day rehearsal - Friday 11 September', 'Event'),
      ('Annual day rehearsal timings',           'Event'),
      ('Fee instalment due 10 September',        'Fee reminder')
    ) as v(title, tag)
   where c.school_id = v_school
     and c.title = v.title
     and c.tag is null;

  /* ---- 2. something waiting on a date --------------------------------- */
  --
  -- A staff notice, deliberately: it is also the case 0589 §3 is about. The
  -- segments name staff and nobody else, so `audience` must come out 'staff'
  -- and NOT 'all' — otherwise this sits on every parent's board until Monday,
  -- which is exactly the defect that migration closed.
  if not exists (
    select 1 from public.communications
     where school_id = v_school and title = 'Staff meeting — Monday, 4 pm'
  ) then
    insert into public.communications (
      school_id, title, body, channel, audience, mode, channels, segments,
      priority, tag, status, scheduled_for, created_by
    ) values (
      v_school,
      'Staff meeting — Monday, 4 pm',
      'The staff room, straight after the last bell. Term 3 timetable, the '
      'exam calendar, and the transport roster for December.',
      'notice',
      -- The word the board is read off. One group, so it gets its own word.
      'staff',
      'normal',
      array['notice'],
      '[{"kind":"staff","filters":[],"roles":[],"genders":[],"ids":[],'
      '"classes":[],"houses":[],"routes":[],"children":[]}]'::jsonb,
      'normal',
      'General',
      'draft',
      -- Far enough out that the minute-by-minute sweep leaves it alone and
      -- somebody opening Scheduled actually finds it there.
      (now() + interval '4 days')::date + time '09:00',
      v_author
    );
  end if;

  /* ---- 2b. and one already on the staff board ------------------------- */
  --
  -- Sent, so `notice_visible_to_me` actually evaluates it — a draft is not a
  -- notice yet and the board's rule never reaches one. This is the row that
  -- demonstrates 0589 §3 is working: a teacher finds it, and a parent signed
  -- into the same school does not, because the audience says 'staff' instead
  -- of the 'all' every segment-model notice used to claim.
  if not exists (
    select 1 from public.communications
     where school_id = v_school and title = 'Staff room: the new leave form'
  ) then
    insert into public.communications (
      school_id, title, body, channel, audience, mode, channels, segments,
      priority, tag, status, sent_at, created_by
    ) values (
      v_school,
      'Staff room: the new leave form',
      'Leave now goes through the app — Approvals on the staff side, and your '
      'own under Leave. The paper form on the staff room door comes down on '
      'Friday.',
      'notice',
      'staff',
      'normal',
      array['notice'],
      '[{"kind":"staff","filters":[],"roles":[],"genders":[],"ids":[],'
      '"classes":[],"houses":[],"routes":[],"children":[]}]'::jsonb,
      'normal',
      'General',
      'sent',
      now() - interval '2 days',
      v_author
    );
  end if;

  /* ---- 3. and something written but never sent ------------------------ */
  if not exists (
    select 1 from public.communications
     where school_id = v_school and title = 'PTM — Saturday 5 December'
  ) then
    insert into public.communications (
      school_id, title, body, channel, audience, mode, channels, segments,
      priority, tag, status, created_by
    ) values (
      v_school,
      'PTM — Saturday 5 December',
      'Parent-teacher meeting, 9 am to 1 pm. Slots go up on the portal on '
      'Monday — one per child, fifteen minutes each.',
      'push',
      'parents',
      'smart',
      array['push', 'email', 'sms'],
      '[{"kind":"parents","filters":[],"roles":[],"genders":[],"ids":[],'
      '"classes":[],"houses":[],"routes":[],"children":[]}]'::jsonb,
      'normal',
      'PTM',
      'draft',
      v_author
    );
  end if;

  /* ---- 4. a few unread, so the badge has something to say -------------- */
  --
  -- A receipt, not a message. The three newest bell rows on the admin login
  -- go back to unread; nothing about what was sent changes.
  update public.notifications
     set read_at = null
   where id in (
     select n.id from public.notifications n
      where n.school_id = v_school
        and n.user_id = v_author
      order by n.created_at desc
      limit 3
   );

  raise notice 'seeded: % tagged, % scheduled, % drafts, % unread for the admin',
    (select count(*) from public.communications
      where school_id = v_school and tag is not null),
    (select count(*) from public.communications
      where school_id = v_school and status = 'draft' and scheduled_for is not null),
    (select count(*) from public.communications
      where school_id = v_school and status = 'draft' and scheduled_for is null),
    (select count(*) from public.notifications
      where school_id = v_school and user_id = v_author and read_at is null);
end $$;
