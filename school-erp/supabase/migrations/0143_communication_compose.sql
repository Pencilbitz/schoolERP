-- =============================================================================
-- 0143 — COMMUNICATION: a campaign may name several groups and several channels.
--
-- ── What the composer could not say before ────────────────────────────────
-- `communications` carries ONE `channel` and ONE `audience` word. That models a
-- notice to a class. It cannot model the thing schools actually do, which is
-- "tell these five departments and every father, by app if they have it and by
-- SMS if they do not". Every part of that is missing: several groups, filters
-- within a group, several channels, and an order to try them in.
--
-- ── Why the old columns stay ──────────────────────────────────────────────
-- `channel` and `audience` are NOT NULL with checks, and hundreds of rows use
-- them. Dropping them would rewrite the record of what was sent — and a
-- campaign is exactly that, a record. So they remain, the new columns sit
-- beside them, and `channel` keeps being written as the FIRST of `channels` so
-- every existing list, filter and report keeps reading. A campaign composed
-- under the old model reads back identically; one composed under the new model
-- degrades to something the old readers still understand.
--
-- ── Why `segments` is jsonb and not a table ───────────────────────────────
-- A segment is not an entity. It has no life of its own, is never queried
-- across campaigns, and is meaningless detached from the campaign that chose
-- it — it is the ARGUMENT the audience was resolved from, kept so the campaign
-- can say what it meant. A child table would add a join to every read for a
-- shape nothing else joins to. It is validated in `audience.ts` on the way in.
--
-- ── The numbering ─────────────────────────────────────────────────────────
-- 0133 is used TWICE in this tree (`0133_chat_mentions_reactions_links.sql` and
-- `0133_parent_portal.sql`) and 0134 is taken, so this is 0143. The duplicate
-- is not this migration's to fix, but it is worth knowing that the pair applies
-- in filename order and nothing guarantees which ran first.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. How it was composed                                                     */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists mode text not null default 'normal';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'communications_mode_check'
  ) then
    alter table public.communications
      add constraint communications_mode_check check (mode in ('smart', 'normal'));
  end if;
end $$;

comment on column public.communications.mode is
  '`smart` cascades one message per person — app, then email, then SMS — and '
  'stops at the first channel that carries it. `normal` sends on every channel '
  'in `channels`, to everyone reachable on it. The difference is cost: smart '
  'spends an SMS credit only where nothing cheaper reached.';

/* -------------------------------------------------------------------------- */
/* 2. Which channels, in order                                                */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists channels text[] not null default '{}';

/**
 * Backfill from the single channel, so an old campaign answers the new question
 * truthfully rather than answering "none".
 */
update public.communications
   set channels = array[channel]
 where cardinality(channels) = 0;

comment on column public.communications.channels is
  'The channels this campaign uses, in cascade order for `smart` mode. '
  '`channel` is kept as the first of these so every reader written before 0143 '
  'still returns a sensible answer.';

/* -------------------------------------------------------------------------- */
/* 3. Which groups, with their filters                                        */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists segments jsonb not null default '[]'::jsonb;

comment on column public.communications.segments is
  'The audience as CHOSEN: [{"kind":"staff","filters":["<department-id>"]}]. '
  'An empty `filters` means the whole group. This is the argument the recipient '
  'list was resolved from, not the list itself — the list belongs in '
  'message_log, one row per person, which is what answers "was my child told".';

/* -------------------------------------------------------------------------- */
/* 4. How it should be treated                                                */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists priority text not null default 'normal';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'communications_priority_check'
  ) then
    alter table public.communications
      add constraint communications_priority_check
      check (priority in ('low', 'normal', 'high'));
  end if;
end $$;

alter table public.communications
  add column if not exists tag text;

/**
 * The DLT registration this campaign was composed under.
 *
 * Copied onto the campaign and not read through the template, unlike
 * `registrationFor` in `deliver.ts` — because the composer now lets a school
 * pick an approved template for a one-off message that is not saved as a
 * template at all. When it IS from a template this is a copy of that
 * template's id at compose time, which is the right way round for a record.
 */
alter table public.communications
  add column if not exists dlt_template_id text;

create index if not exists idx_communications_tag
  on public.communications (school_id, tag)
  where tag is not null;

/* -------------------------------------------------------------------------- */
/* Verification — by round trip                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_comm     uuid;
  v_channels text[];
  v_segments jsonb;
  v_legacy   text;
begin
  select s.id into v_school from public.schools s limit 1;

  if v_school is null then
    raise notice '0143: no school to verify against; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- A campaign can name several channels and several groups, and read back
  -- exactly what it was given. `segments` round-tripping matters more than it
  -- looks: jsonb reorders object keys, so a naive equality check on the whole
  -- document passes or fails for reasons that have nothing to do with storage.
  -- Compared element by element instead.
  ---------------------------------------------------------------------------
  insert into public.communications
    (school_id, title, body, channel, audience, mode, channels, segments, priority, tag)
  values
    (v_school, '0143 verification', 'body', 'push', 'all', 'smart',
     array['push', 'email', 'sms'],
     '[{"kind":"staff","filters":["a","b"]},{"kind":"parents","filters":[]}]'::jsonb,
     'high', 'verification')
  returning id into v_comm;

  select channels, segments into v_channels, v_segments
    from public.communications where id = v_comm;

  if v_channels is distinct from array['push', 'email', 'sms'] then
    raise exception '0143: the channel cascade did not survive the round trip';
  end if;

  if jsonb_array_length(v_segments) <> 2 then
    raise exception '0143: a campaign lost one of the groups it addressed';
  end if;

  if v_segments -> 0 ->> 'kind' <> 'staff'
     or jsonb_array_length(v_segments -> 0 -> 'filters') <> 2 then
    raise exception '0143: a segment lost its filters';
  end if;

  ---------------------------------------------------------------------------
  -- An EMPTY filter list means "the whole group" and must not read back as
  -- null. This is the distinction the column exists to keep: "no filter" and
  -- "filtered to nothing" mean opposite things.
  ---------------------------------------------------------------------------
  if v_segments -> 1 -> 'filters' is null
     or jsonb_typeof(v_segments -> 1 -> 'filters') <> 'array' then
    raise exception '0143: an unfiltered group read back as null instead of empty';
  end if;

  ---------------------------------------------------------------------------
  -- The old columns still answer. A reader written before this migration must
  -- not see null where it has always seen a word.
  ---------------------------------------------------------------------------
  select channel into v_legacy from public.communications where id = v_comm;
  if v_legacy is null or v_legacy <> 'push' then
    raise exception '0143: the legacy channel column stopped answering';
  end if;

  ---------------------------------------------------------------------------
  -- The checks refuse nonsense.
  ---------------------------------------------------------------------------
  begin
    update public.communications set mode = 'telepathy' where id = v_comm;
    raise exception '0143: an unknown compose mode was accepted';
  exception
    when check_violation then null;
  end;

  begin
    update public.communications set priority = 'urgent' where id = v_comm;
    raise exception '0143: an unknown priority was accepted';
  exception
    when check_violation then null;
  end;

  delete from public.communications where id = v_comm;

  raise notice '0143: verified — cascade order, segment filters, legacy columns, checks';
end $$;

/* -------------------------------------------------------------------------- */
/* Backfill check                                                             */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_orphans int;
begin
  select count(*) into v_orphans
    from public.communications where cardinality(channels) = 0;

  if v_orphans > 0 then
    raise exception '0143: % campaign(s) still name no channel after backfill', v_orphans;
  end if;
end $$;

notify pgrst, 'reload schema';
