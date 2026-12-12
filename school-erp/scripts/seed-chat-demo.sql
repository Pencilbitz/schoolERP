-- =============================================================================
-- DEMO chat fixture.
--
-- `messages` was empty in EVERY tenant, so the chat thread had never rendered
-- with content — which is how a shrink-wrapped thread pane and a missing empty
-- state survived. This seeds one DM and one department group in DEMO, spread
-- over three local days so day dividers, sender runs, replies, edits, a
-- deleted message, reactions, a star, a pin and the read/delivered ticks all
-- have something to draw.
--
-- Idempotent: it does nothing if the DM already carries messages.
-- =============================================================================
do $$
declare
  v_school   uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- DEMO
  v_admin    uuid := '88a7d23d-c248-4b9d-94cd-333812694483';  -- Administrator (the seat the user browses in)
  v_staff    uuid := '0cba23e5-60e7-43db-92bf-a683c8e8fce7';  -- Demo User
  v_group    uuid := 'cee723c4-8d70-46e4-a7bb-c78e94e7bf52';  -- Administration (department group)
  v_dm       uuid;
  v_today    date := (now() at time zone 'Asia/Kolkata')::date;
  m6         uuid := gen_random_uuid();
  m9         uuid := gen_random_uuid();
  m11        uuid := gen_random_uuid();
  g1         uuid := gen_random_uuid();
begin
  -- The DM, created the way find_or_create_conversation would have.
  select id into v_dm
    from public.conversations
   where school_id = v_school
     and kind = 'dm'
     and dm_key = least(v_admin::text, v_staff::text) || ':' || greatest(v_admin::text, v_staff::text);

  if v_dm is null then
    insert into public.conversations (school_id, kind, dm_key, created_by)
    values (
      v_school, 'dm',
      least(v_admin::text, v_staff::text) || ':' || greatest(v_admin::text, v_staff::text),
      v_admin
    )
    returning id into v_dm;

    insert into public.conversation_participants (conversation_id, profile_id, role)
    values (v_dm, v_admin, 'member'), (v_dm, v_staff, 'member')
    on conflict do nothing;
  end if;

  if exists (select 1 from public.messages where conversation_id = v_dm) then
    raise notice 'DM already seeded — nothing to do.';
    return;
  end if;

  -- ── Two days ago ────────────────────────────────────────────────────────
  insert into public.messages (school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at) values
    (v_school, v_dm, v_staff, 'Good morning. The LKG-A fee cards for the new term are ready for your review.',
      ((v_today - 2)::timestamp + time '09:15') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:15') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:20') at time zone 'Asia/Kolkata'),
    (v_school, v_dm, v_admin, 'Thanks. Did you include the transport component for the Palladam route?',
      ((v_today - 2)::timestamp + time '09:22') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:22') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:29') at time zone 'Asia/Kolkata'),
    (v_school, v_dm, v_admin, 'And please double-check the sibling discounts while you are in there.',
      ((v_today - 2)::timestamp + time '09:23') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:23') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:29') at time zone 'Asia/Kolkata'),
    (v_school, v_dm, v_staff, 'Yes, both are in. Transport is split across the three instalments as agreed.',
      ((v_today - 2)::timestamp + time '09:31') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:31') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:33') at time zone 'Asia/Kolkata'),
    (v_school, v_dm, v_staff, 'I will send the summary sheet across shortly.',
      ((v_today - 2)::timestamp + time '09:32') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:32') at time zone 'Asia/Kolkata',
      ((v_today - 2)::timestamp + time '09:33') at time zone 'Asia/Kolkata');

  -- ── Yesterday ───────────────────────────────────────────────────────────
  insert into public.messages (id, school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at)
  values (m6, v_school, v_dm, v_admin, 'Got the summary. The arrears column looks off for the promoted students.',
      ((v_today - 1)::timestamp + time '11:05') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '11:05') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '11:18') at time zone 'Asia/Kolkata');

  insert into public.messages (school_id, conversation_id, sender_id, body, reply_to_id, created_at, delivered_at, read_at)
  values (v_school, v_dm, v_staff, 'Checking it now.', m6,
      ((v_today - 1)::timestamp + time '11:20') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '11:20') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '11:22') at time zone 'Asia/Kolkata');

  insert into public.messages (school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at, edited_at)
  values (v_school, v_dm, v_staff, 'Fixed — it was carrying forward last year''s closing balance twice.',
      ((v_today - 1)::timestamp + time '11:47') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '11:47') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '11:55') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '11:49') at time zone 'Asia/Kolkata');

  insert into public.messages (id, school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at)
  values (m9, v_school, v_dm, v_admin, 'Perfect, thank you.',
      ((v_today - 1)::timestamp + time '12:02') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '12:02') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '12:04') at time zone 'Asia/Kolkata');

  -- One message retracted, so the "This message was deleted" bubble renders.
  insert into public.messages (school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at, deleted_at)
  values (v_school, v_dm, v_staff, 'Ignore that last file, wrong version.',
      ((v_today - 1)::timestamp + time '14:30') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '14:30') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '14:35') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '14:31') at time zone 'Asia/Kolkata');

  -- ── Today ───────────────────────────────────────────────────────────────
  insert into public.messages (id, school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at, pinned_at, pinned_by)
  values (m11, v_school, v_dm, v_staff, 'Reminder: the fee counter closes at 3 PM today for the audit.',
      (v_today::timestamp + time '08:40') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '08:40') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '08:41') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '08:42') at time zone 'Asia/Kolkata',
      v_admin);

  -- The newest pair is delivered but NOT read, so both tick states show.
  insert into public.messages (school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at) values
    (v_school, v_dm, v_admin, 'Noted. I will finish the reconciliation before then.',
      (v_today::timestamp + time '08:44') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '08:44') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '08:46') at time zone 'Asia/Kolkata'),
    (v_school, v_dm, v_staff, 'One more thing — two cheques from yesterday are still unreconciled.',
      (v_today::timestamp + time '09:05') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:05') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:06') at time zone 'Asia/Kolkata'),
    (v_school, v_dm, v_staff, 'RECO0001 still has 28,800 left on it.',
      (v_today::timestamp + time '09:06') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:06') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:06') at time zone 'Asia/Kolkata'),
    (v_school, v_dm, v_admin, 'I will pull the pooled cheque report and close them off.',
      (v_today::timestamp + time '09:11') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:11') at time zone 'Asia/Kolkata',
      null);

  -- A reaction and a star, so both chips render.
  insert into public.message_reactions (message_id, profile_id, conversation_id, emoji)
  values (m9, v_staff, v_dm, '👍') on conflict do nothing;
  insert into public.message_reactions (message_id, profile_id, conversation_id, emoji)
  values (m11, v_admin, v_dm, '✅') on conflict do nothing;
  insert into public.message_stars (message_id, profile_id) values (m11, v_admin) on conflict do nothing;

  -- ── The Administration group ────────────────────────────────────────────
  insert into public.messages (id, school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at)
  values (g1, v_school, v_group, v_admin,
      'Team — the transport staff assignment screen is live. Please try the bulk assign flow and report anything odd.',
      ((v_today - 1)::timestamp + time '16:10') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '16:10') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '16:40') at time zone 'Asia/Kolkata');

  insert into public.messages (school_id, conversation_id, sender_id, body, reply_to_id, created_at, delivered_at, read_at)
  values (v_school, v_group, v_staff, 'Tried it this morning — worked well. The stop list could use a search box though.', g1,
      (v_today::timestamp + time '10:15') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '10:15') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '10:20') at time zone 'Asia/Kolkata');

  insert into public.messages (school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at)
  values (v_school, v_group, v_admin, 'Agreed. I will log it for the next pass.',
      (v_today::timestamp + time '10:22') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '10:22') at time zone 'Asia/Kolkata',
      null);

  insert into public.message_reactions (message_id, profile_id, conversation_id, emoji)
  values (g1, v_staff, v_group, '🎉') on conflict do nothing;

  raise notice 'Seeded DM % and group %.', v_dm, v_group;
end $$;

-- =============================================================================
-- A CUSTOM group, so the membership and permission controls have somewhere to
-- run. Every group in the database was 'class' or 'department' — both are kept
-- in step with the school record by a sync trigger, so `add_group_member` and
-- `update_group_conversation` refuse them outright and the panel correctly
-- showed a read-only roster. Nothing could exercise add/remove/admin/policies.
-- =============================================================================
do $$
declare
  v_school uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- DEMO
  v_admin  uuid := '88a7d23d-c248-4b9d-94cd-333812694483';  -- Administrator
  v_staff  uuid := '0cba23e5-60e7-43db-92bf-a683c8e8fce7';  -- Demo User
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_group  uuid;
begin
  select id into v_group
    from public.conversations
   where school_id = v_school and kind = 'group' and group_kind = 'custom' and name = 'Fee Desk';

  if v_group is not null then
    raise notice 'Fee Desk already seeded — nothing to do.';
    return;
  end if;

  insert into public.conversations (school_id, kind, group_kind, name, description, send_policy, created_by)
  values (
    v_school, 'group', 'custom', 'Fee Desk',
    'Counter staff and reconciliation.',
    'everyone', v_admin
  )
  returning id into v_group;

  -- The creator is the admin, exactly as create_group_conversation leaves it.
  insert into public.conversation_participants (conversation_id, profile_id, role)
  values (v_group, v_admin, 'admin'), (v_group, v_staff, 'member')
  on conflict do nothing;

  insert into public.messages (school_id, conversation_id, sender_id, body, created_at, delivered_at, read_at) values
    (v_school, v_group, v_admin, 'Starting this group for the counter — cheque reconciliation and day-end totals.',
      (v_today::timestamp + time '09:20') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:20') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:24') at time zone 'Asia/Kolkata'),
    (v_school, v_group, v_staff, 'Noted. I will post the day-end sheet here every evening.',
      (v_today::timestamp + time '09:26') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:26') at time zone 'Asia/Kolkata',
      null);

  raise notice 'Seeded custom group %.', v_group;
end $$;

-- =============================================================================
-- Monitor assignments, so /chat/monitor has something to show. `chat_monitors`
-- was empty in every tenant, which is why the Monitoring section only ever
-- read "no group has been assigned to you to monitor".
--
-- Administrator watches two class groups and the Academics department — a
-- monitor reads these without being a participant (0156), which is exactly the
-- read-only case the monitored-group pages exist for.
-- =============================================================================
do $$
declare
  v_school uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- DEMO
  v_admin  uuid := '88a7d23d-c248-4b9d-94cd-333812694483';  -- Administrator
  v_added  int  := 0;
begin
  if exists (select 1 from public.chat_monitors where monitor_profile_id = v_admin and is_active) then
    raise notice 'Monitor assignments already seeded — nothing to do.';
    return;
  end if;

  -- Two class sections…
  insert into public.chat_monitors (school_id, monitor_profile_id, scope_kind, section_id, is_active, created_by)
  select v_school, v_admin, 'section', c.sync_section_id, true, v_admin
    from public.conversations c
   where c.school_id = v_school and c.group_kind = 'class' and c.sync_section_id is not null
   order by c.name
   limit 2;
  get diagnostics v_added = row_count;

  -- …and one department the admin is not a member of.
  insert into public.chat_monitors (school_id, monitor_profile_id, scope_kind, department_id, is_active, created_by)
  select v_school, v_admin, 'department', c.sync_department_id, true, v_admin
    from public.conversations c
   where c.school_id = v_school and c.group_kind = 'department' and c.name = 'Academics'
     and c.sync_department_id is not null;

  raise notice 'Seeded % section monitors plus Academics.', v_added;
end $$;

-- =============================================================================
-- Traffic inside one monitored class group, so the monitor pages show a real
-- conversation rather than an empty state. The synced groups have no
-- participants in any tenant (their sync never ran for schools created after
-- the migrations), so the roster is seeded here too — without it every sender
-- resolves to "Unknown".
--
-- Administrator is deliberately NOT a participant: they read this as a
-- monitor, which is the whole point of the screen.
-- =============================================================================
do $$
declare
  v_school uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- DEMO
  v_staff  uuid := '0cba23e5-60e7-43db-92bf-a683c8e8fce7';  -- Demo User
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_lkg    uuid;
begin
  select id into v_lkg
    from public.conversations
   where school_id = v_school and group_kind = 'class' and name = 'LKG - A';
  if v_lkg is null then
    raise notice 'LKG - A group not found — skipping.';
    return;
  end if;
  if exists (select 1 from public.messages where conversation_id = v_lkg) then
    raise notice 'LKG - A already seeded — nothing to do.';
    return;
  end if;

  insert into public.conversation_participants (conversation_id, profile_id, role)
  values (v_lkg, v_staff, 'admin')
  on conflict do nothing;

  insert into public.messages (school_id, conversation_id, sender_id, body, created_at, delivered_at) values
    (v_school, v_lkg, v_staff, 'Good morning parents — tomorrow is a half day, buses leave at 12:15.',
      ((v_today - 1)::timestamp + time '08:05') at time zone 'Asia/Kolkata',
      ((v_today - 1)::timestamp + time '08:05') at time zone 'Asia/Kolkata'),
    (v_school, v_lkg, v_staff, 'Please send the signed consent slips for the zoo visit by Friday.',
      (v_today::timestamp + time '09:40') at time zone 'Asia/Kolkata',
      (v_today::timestamp + time '09:40') at time zone 'Asia/Kolkata');

  raise notice 'Seeded LKG - A traffic.';
end $$;
