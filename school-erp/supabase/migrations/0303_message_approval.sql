-- =============================================================================
-- 0303 — MESSAGE APPROVAL: a campaign somebody else signs off before it leaves.
--
-- ── The gap this closes ───────────────────────────────────────────────────
-- Until now, anyone holding `communication.edit` could press Send and four
-- hundred families were told. That is the right posture for a small school and
-- the wrong one for most: the SMS credits are real money, the wording is the
-- school's voice, and a message cannot be recalled. Every school that has asked
-- for this has asked for the same three things — a draft that waits, a named
-- person who reads it, and the ability for that person to FIX the wording
-- rather than bounce it back over a comma.
--
-- ── Why the approval is a second column and not a `status` value ──────────
-- `communications.status` is the delivery story: draft → sent → failed. A
-- message awaiting sign-off is still a draft — it has not been attempted, it
-- has no counts, and every list, report and dashboard written since 0008 reads
-- `status` on that understanding. Folding 'pending' into it would silently
-- reclassify those rows for a dozen readers that never asked about approval.
-- So approval travels alongside, in `approval_status`, and the two are read
-- together exactly where they matter: the send.
--
-- ── Why the guard is here and not only in the action ──────────────────────
-- `features/access/approvals.ts` states the house rule for this table: a row in
-- the settings catalogue is a promise, and the promise is kept by a guard in
-- the database. An approval enforced only in `sendCommunication` is bypassed by
-- the next code path that learns to send — and there are already three.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The act becomes routable                                                */
/* -------------------------------------------------------------------------- */

/*
 * `message_send` joins the two exits in `approval_routes`, so a school can name
 * WHO signs a message off using the screen it already names approvers on. Empty
 * or absent means the same as it does there: anyone holding the approve grant.
 */
alter table public.approval_routes
  drop constraint if exists approval_routes_action_key_check;
alter table public.approval_routes
  add constraint approval_routes_action_key_check
  check (action_key in ('student_exit', 'staff_exit', 'message_send'));

/* -------------------------------------------------------------------------- */
/* 2. What this school wants signed off                                       */
/* -------------------------------------------------------------------------- */

create table if not exists public.communication_approval_settings (
  school_id uuid primary key references public.schools(id) on delete cascade,

  /**
   * The master switch. FALSE by default, and deliberately: turning this table's
   * existence into an approval requirement would stop every school's messages
   * on the morning of the upgrade.
   */
  is_enabled boolean not null default false,

  /**
   * Which channels need a signature.
   *
   * A school will happily let a class teacher post a notice on the board and
   * still want a second pair of eyes on an SMS that costs money and cannot be
   * unsent. Defaulting to the two paid channels says that out loud; a school
   * that wants everything ticks everything.
   */
  channels text[] not null default array['sms', 'whatsapp']::text[],

  /**
   * An administrator's own send goes straight out.
   *
   * On by default because the alternative — a head of school queueing a message
   * for their own approval — is the version of this feature people switch off
   * in week two. Read against whoever presses Send, which is the person taking
   * the act, and in practice is the author.
   */
  exempt_admins boolean not null default true,

  /** An approver may sign off a message they wrote themselves. */
  allow_self_approval boolean not null default false,

  /**
   * An approver may correct the wording before approving.
   *
   * The whole reason this is not a two-button screen: bouncing a message back
   * because of a missing date costs a day, and the person who spotted it is
   * sitting in front of the text. What they change is recorded, so "who wrote
   * this" still has an answer afterwards.
   */
  allow_approver_edit boolean not null default true,

  /** A rejection must say why. Nobody can act on "no". */
  require_reject_remark boolean not null default true,

  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

comment on table public.communication_approval_settings is
  'One row per school. Whether a campaign needs signing off before it sends, '
  'and on which channels. No row means no approval — the posture every school '
  'ran under before 0303.';

drop trigger if exists trg_communication_approval_settings_touch
  on public.communication_approval_settings;
create trigger trg_communication_approval_settings_touch
  before update on public.communication_approval_settings
  for each row execute function public.touch_updated_at();

/*
 * Written under the settings grant, read under communication: the composer has
 * to be able to tell an author "this will go for approval" BEFORE they press
 * send, and the author holds no settings grant.
 */
select public.apply_tenant_rls('communication_approval_settings', 'settings');

drop policy if exists communication_approval_settings_select
  on public.communication_approval_settings;
create policy communication_approval_settings_select
  on public.communication_approval_settings
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('communication', false))
  );

/* -------------------------------------------------------------------------- */
/* 3. Where a campaign's approval stands                                      */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists approval_status text not null default 'not_required';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'communications_approval_status_check'
  ) then
    alter table public.communications
      add constraint communications_approval_status_check
      check (approval_status in ('not_required', 'pending', 'approved', 'rejected'));
  end if;
end $$;

comment on column public.communications.approval_status is
  '`not_required` is both "this school does not ask" and "this channel is not '
  'covered" — the send is what decides, and it decides at send time so that '
  'changing the settings does not retro-stamp a year of history.';

/** The remark. On a rejection it is the reason; on an approval, an optional note. */
alter table public.communications
  add column if not exists approval_note text;

alter table public.communications
  add column if not exists approval_by uuid references public.profiles(id) on delete set null;
alter table public.communications
  add column if not exists approval_at timestamptz;
alter table public.communications
  add column if not exists submitted_at timestamptz;
alter table public.communications
  add column if not exists submitted_by uuid references public.profiles(id) on delete set null;

/*
 * Partial: the queue is the only thing anybody reads this by, and it is a
 * handful of rows against a table that grows by every campaign ever sent.
 */
create index if not exists idx_communications_pending_approval
  on public.communications (school_id, submitted_at desc)
  where approval_status = 'pending';

/* -------------------------------------------------------------------------- */
/* 4. The trail                                                               */
/* -------------------------------------------------------------------------- */

/*
 * Why a table and not three columns: an approver may edit, and a message may go
 * round twice. `approval_status` holds where it stands NOW, which is what the
 * queue needs, and answers none of "what did it say when it was rejected",
 * "who changed the wording", "how many times has this been round". Those are
 * the questions asked when something goes out wrong, which is the only day
 * anybody looks at this at all.
 */
create table if not exists public.communication_approval_events (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  communication_id uuid not null references public.communications(id) on delete cascade,

  action text not null check (action in ('submitted', 'edited', 'approved', 'rejected', 'withdrawn')),

  /** What the person typed. Required for a rejection by the action, not by the column. */
  remark text,

  /**
   * The wording as it stood after this event.
   *
   * Stored, not diffed: an approver who fixes a date and approves has produced
   * the text that actually went out, and reconstructing it later from a chain
   * of edits is how a record becomes an argument.
   */
  title text,
  body  text,

  actor_id   uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_communication_approval_events_message
  on public.communication_approval_events (communication_id, created_at);

comment on table public.communication_approval_events is
  'One row per act in a campaign''s approval — submitted, edited, approved, '
  'rejected, withdrawn — with the wording as it stood at that moment.';

select public.apply_tenant_rls('communication_approval_events', 'communication');

/* -------------------------------------------------------------------------- */
/* 5. The route, readable by the people it governs                            */
/* -------------------------------------------------------------------------- */

/*
 * 0087 opened `approval_routes` for reading to anyone who can see the STUDENT
 * register, because the only act routed then was a student exit. A message
 * approver holds `communication` and very often nothing else, and under that
 * policy the row simply is not there for them — so the settings card would show
 * "anyone with the grant" to the one person it is about, and the guard below,
 * which runs as the caller, would read an empty route and wave the decision
 * through. Widened rather than replaced: the students clause stays exactly as
 * it was.
 */
drop policy if exists approval_routes_select on public.approval_routes;
create policy approval_routes_select on public.approval_routes
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('students', false))
      or (select public.can_access('staff', false))
      or (select public.can_access('communication', false))
    )
  );

/**
 * The route, read past RLS.
 *
 * The guard must not depend on whether the person being guarded can see the
 * table: a rule that switches itself off for exactly the callers it exists to
 * stop is not a rule. Definer, and it answers with ids for one act only.
 */
create or replace function public.message_approval_route(p_school_id uuid)
returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select r.approver_ids
       from public.approval_routes r
      where r.school_id = p_school_id and r.action_key = 'message_send'),
    '{}'::uuid[])
$$;

revoke all on function public.message_approval_route(uuid) from public, anon;
grant execute on function public.message_approval_route(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. The guard                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Nothing sends while it is waiting, and nothing sends after it was refused.
 *
 * Deliberately narrow. It does not decide WHETHER a campaign needs approval —
 * that is the settings' job and it is decided once, at submit time, because a
 * rule changed in March must not reach back and un-send February. What it does
 * is make `approval_status` mean something no code path can talk its way past.
 */
/** May somebody sign off their own message here? Definer, for the reason above. */
create or replace function public.message_approval_allows_self(p_school_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.allow_self_approval
       from public.communication_approval_settings s
      where s.school_id = p_school_id),
    false)
$$;

revoke all on function public.message_approval_allows_self(uuid) from public, anon;
grant execute on function public.message_approval_allows_self(uuid) to authenticated;

create or replace function public.guard_communication_send()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'sent'
     and old.status is distinct from 'sent'
     and new.approval_status in ('pending', 'rejected') then
    raise exception 'This message is waiting on an approval and cannot be sent yet.'
      using hint = 'Communication -> Approvals is where it is decided.';
  end if;

  /* ---- A decision has to come from the person the school named ---------- */
  --
  -- `coalesce(..., false)`: a decision with no decider recorded gives NULL,
  -- NULL is not true, and the check would wave through exactly the row this
  -- exists to refuse — a sign-off nobody's name is on.
  if new.approval_status is distinct from old.approval_status
     and new.approval_status in ('approved', 'rejected')
     and coalesce(array_length(public.message_approval_route(new.school_id), 1), 0) > 0
     and coalesce(new.approval_by = any (public.message_approval_route(new.school_id)), false) = false
  then
    raise exception 'This school routes message approval to a named approver, and this decision is not theirs.'
      using hint = 'Settings -> Message approval names who signs messages off.';
  end if;

  /* ---- Approving your own message, where the school forbids it ---------- */
  if new.approval_status = 'approved'
     and old.approval_status is distinct from 'approved'
     and new.approval_by is not null
     and new.approval_by = new.created_by
     and not coalesce(public.message_approval_allows_self(new.school_id), false)
  then
    raise exception 'You cannot approve a message you wrote yourself at this school.'
      using hint = 'Settings -> Message approval can allow it.';
  end if;

  return new;
end $$;

drop trigger if exists trg_communication_send_guard on public.communications;
create trigger trg_communication_send_guard
  before update on public.communications
  for each row execute function public.guard_communication_send();

/* -------------------------------------------------------------------------- */
/* Verification — the guard, by trying to break it                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_comm   uuid;
  v_caught boolean;
begin
  select s.id into v_school from public.schools s limit 1;

  if v_school is null then
    raise notice '0303: no school to verify against; structure only';
    return;
  end if;

  insert into public.communications (school_id, title, body, channel, audience, status)
  values (v_school, '0303 probe', 'probe body', 'sms', 'all', 'draft')
  returning id into v_comm;

  /* ---- A message not under approval sends as it always did -------------- */
  update public.communications set status = 'sent' where id = v_comm;
  if (select status from public.communications where id = v_comm) <> 'sent' then
    raise exception '0303: an unapproved-but-unguarded message failed to send';
  end if;

  /* ---- Waiting means waiting ------------------------------------------- */
  update public.communications
     set status = 'draft', approval_status = 'pending', submitted_at = now()
   where id = v_comm;

  v_caught := false;
  begin
    update public.communications set status = 'sent' where id = v_comm;
  exception when others then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0303: a pending message was allowed to send';
  end if;

  /* ---- A refusal is not a licence either -------------------------------- */
  update public.communications
     set approval_status = 'rejected', approval_note = 'probe', approval_at = now()
   where id = v_comm;

  v_caught := false;
  begin
    update public.communications set status = 'sent' where id = v_comm;
  exception when others then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0303: a rejected message was allowed to send';
  end if;

  /* ---- Approved, and it goes ------------------------------------------- */
  update public.communications
     set approval_status = 'approved', approval_note = null
   where id = v_comm;
  update public.communications set status = 'sent' where id = v_comm;

  if (select status from public.communications where id = v_comm) <> 'sent' then
    raise exception '0303: an approved message was still refused';
  end if;

  /* ---- The settings row round-trips ------------------------------------- */
  --
  -- Inserted only where there is nothing to disturb, and taken out again. A
  -- probe row left behind is not harmless here: it defaults to off, which the
  -- guard reads the same as absent, but the SCREEN reads it as "configured" and
  -- would stop telling that school its switches have never been saved.
  if not exists (
    select 1 from public.communication_approval_settings where school_id = v_school
  ) then
    insert into public.communication_approval_settings (school_id, is_enabled)
    values (v_school, false);
    delete from public.communication_approval_settings where school_id = v_school;
  end if;

  delete from public.communications where id = v_comm;

  raise notice '0303: verified — pending and rejected cannot send, approved can';
end $$;

notify pgrst, 'reload schema';
