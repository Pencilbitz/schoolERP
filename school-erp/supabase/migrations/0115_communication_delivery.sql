-- =============================================================================
-- 0115 — COMMUNICATION: making the channels it offers actually deliver.
--
-- CM-1 of Phase 7.
--
-- ── The bug this migration exists for ─────────────────────────────────────
-- `communications.channel` offers push, sms, email and notice. `sendCommunication`
-- invokes one edge function for all four, and that function
-- (`supabase/functions/send-notification`) is Firebase Cloud Messaging and
-- nothing else — it does not read `channel` except to copy it into the push
-- payload as data. So a school that composed an SMS to four hundred parents got
-- a push notification to whoever had the app open, and no SMS at all. Nothing
-- reported a problem, because from the sender's point of view nothing went
-- wrong.
--
-- Meanwhile `lib/messaging` has sent real SMS and email since 0051 — the fee
-- reminders and the admission credentials both use it. The delivery half of
-- this fix is app-side: route each channel to the transport that can carry it.
-- What the DATABASE has to change is the two things that make that possible to
-- do correctly, and one that makes it auditable.
--
-- ── 1. An audience addressed by name cannot be trusted ───────────────────
-- `class_name` and `section` are free text. Rename Grade 5 to Class V and every
-- campaign ever sent to it now addresses nobody — silently, because "no
-- recipients" is not an error. 0071 wrote the same sentence about marks: "every
-- query that wanted to filter a class had to go through the name". Ids here,
-- backfilled from the names, with the names kept so old rows still read.
--
-- ── 2. A campaign that says "delivered: 412" and cannot say to whom ──────
-- `delivered_count` is an integer. When a parent says they were not told, the
-- school has no way to check. `message_log` already answers this for every
-- other message this product sends, and its own header says why it is shaped
-- the way it is: "so an enquiry can show its own message history without a
-- table per entity type". A campaign is another entity type. No new table —
-- `entity_type = 'communications'`, and its channel list widens to admit push.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Address the audience by id                                              */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists class_id uuid references public.classes(id) on delete set null;

alter table public.communications
  add column if not exists section_id uuid references public.sections(id) on delete set null;

/**
 * Backfill from the names, for the campaigns already sent.
 *
 * A name that matches nothing stays null, which is the truthful record: that
 * campaign was addressed to a class this school cannot now identify, and
 * inventing a link would be worse than admitting it.
 */
update public.communications c
   set class_id = k.id
  from public.classes k
 where c.class_id is null
   and c.class_name is not null
   and lower(btrim(k.name)) = lower(btrim(c.class_name))
   and k.school_id = c.school_id;

update public.communications c
   set section_id = s.id
  from public.sections s
 where c.section_id is null
   and c.class_id is not null
   and c.section is not null
   and s.class_id = c.class_id
   and lower(btrim(s.name)) = lower(btrim(c.section));

create index if not exists idx_communications_audience
  on public.communications (school_id, class_id, section_id);

comment on column public.communications.class_id is
  'The class this campaign addresses. `class_name` is kept beside it as the '
  'name at the time of sending — a campaign is a record of what was sent, and '
  'renaming a class must not rewrite history.';

/* -------------------------------------------------------------------------- */
/* 2. Say when it should go out                                               */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists scheduled_for timestamptz;

comment on column public.communications.scheduled_for is
  'When a draft should be sent. Null means "when somebody presses send". '
  'Nothing dispatches on a timer yet — this records the intent so the composer '
  'can show it, and so the sender that will read it has a column to read.';

/* -------------------------------------------------------------------------- */
/* 3. One log, per recipient, whatever the channel                            */
/* -------------------------------------------------------------------------- */

alter table public.message_log drop constraint if exists message_log_channel_check;

alter table public.message_log
  add constraint message_log_channel_check
  check (channel in ('sms', 'email', 'push'));

do $$
begin
  -- Never remove a channel that already has rows: the log is the evidence.
  if exists (
    select 1 from unnest(array['sms', 'email']) as v(c)
     where pg_get_constraintdef(
             (select oid from pg_constraint where conname = 'message_log_channel_check')
           ) not like '%''' || v.c || '''%'
  ) then
    raise exception '0115: an existing message channel was dropped from the log constraint';
  end if;
end $$;

create index if not exists idx_message_log_entity
  on public.message_log (entity_type, entity_id, created_at desc);

/* -------------------------------------------------------------------------- */
/* Verification — by round trip                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_class  uuid;
  v_name   text;
  v_comm   uuid;
  v_found  uuid;
  v_log    uuid;
begin
  select s.id into v_school from public.schools s limit 1;
  select k.id, k.name into v_class, v_name
    from public.classes k where k.school_id = v_school limit 1;

  if v_class is null then
    raise notice '0115: no class to verify against; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- A campaign addressed by NAME resolves to the id, which is the whole point
  -- of the backfill — and a name nobody answers to resolves to nothing rather
  -- than to something wrong.
  ---------------------------------------------------------------------------
  insert into public.communications (school_id, title, body, channel, audience, class_name)
  values (v_school, '0115 verification', 'body', 'notice', 'class', v_name)
  returning id into v_comm;

  update public.communications c
     set class_id = k.id
    from public.classes k
   where c.id = v_comm and lower(btrim(k.name)) = lower(btrim(c.class_name))
     and k.school_id = c.school_id;

  select class_id into v_found from public.communications where id = v_comm;
  if v_found is distinct from v_class then
    raise exception '0115: a campaign named a class the backfill could not find';
  end if;

  update public.communications
     set class_name = 'No Such Class 0115', class_id = null where id = v_comm;
  update public.communications c
     set class_id = k.id
    from public.classes k
   where c.id = v_comm and lower(btrim(k.name)) = lower(btrim(c.class_name))
     and k.school_id = c.school_id;

  select class_id into v_found from public.communications where id = v_comm;
  if v_found is not null then
    raise exception '0115: an unmatched class name was linked to something anyway';
  end if;

  ---------------------------------------------------------------------------
  -- A push outcome can be written down, and a campaign can find its own.
  ---------------------------------------------------------------------------
  insert into public.message_log
    (school_id, channel, purpose, recipient, status, entity_type, entity_id)
  values (v_school, 'push', 'communication.send', 'device', 'sent', 'communications', v_comm)
  returning id into v_log;

  if not exists (
    select 1 from public.message_log
     where entity_type = 'communications' and entity_id = v_comm and channel = 'push'
  ) then
    raise exception '0115: a push outcome could not be recorded against its campaign';
  end if;

  delete from public.message_log where id = v_log;
  delete from public.communications where id = v_comm;

  raise notice '0115: verified — audience by id, unmatched names stay null, push outcomes log';
end $$;

notify pgrst, 'reload schema';
