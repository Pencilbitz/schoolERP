-- =============================================================================
-- 0298 — AUTOMATIC ALERTS: the messages nobody presses send on.
--
-- ── What is already true, and why it is not enough ────────────────────────
-- This system already sends without a person: the fee reminder
-- (`features/fees/reminders.ts`), the parent portal credentials
-- (`features/parents/sms-template.ts`), a published result
-- (`features/exams/result-message.ts`), a health incident
-- (`features/health/notify-incident.ts`). Each is switched on inside its own
-- module, each carries its own hard-coded sentence, and NO SCREEN LISTS THEM.
-- Settings → Communication says so out loud: the "Automatic alerts" tile has
-- had `href: null` since it was written, because pointing it at any one module
-- would be a lie about what it opens.
--
-- So a school cannot answer two questions it asks constantly: "what does this
-- system send on its own?" and "make it stop / make it say this instead".
--
-- ── What this migration adds ──────────────────────────────────────────────
-- 1. A template may say WHICH automatic alert it is the text for, and which
--    module it belongs to. Until now a template was a loose notice with a name.
-- 2. A template may carry its approval trail — the sender header it was
--    approved under, whether the registration is submitted, approved or
--    refused, and when. `dlt_template_id` alone records the happy ending and
--    nothing about the three weeks before it, which is exactly the period a
--    school needs to see on a screen.
-- 3. `communication_alert_rules` — one row per school per event, saying whether
--    it fires, on which channels, and to whom.
--
-- ── And it closes a channel that was offered and refused ──────────────────
-- 0144 taught `communications` and `message_log` to carry WhatsApp. It did NOT
-- touch this table, and `COMMUNICATION_CHANNELS` in the TypeScript has listed
-- whatsapp since. The templates screen has therefore been offering a channel
-- the database rejects with a check violation on save — the same shape of
-- silent-until-you-try failure 0144 was written to end.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. WhatsApp becomes a channel a template may be written for                */
/*                                                                            */
/* Rebuilt rather than dropped, and guarded below: a channel that already has  */
/* rows must never leave the list, or existing templates become unreadable to  */
/* their own constraint.                                                      */
/* -------------------------------------------------------------------------- */

alter table public.communication_templates
  drop constraint if exists communication_templates_channel_check;

alter table public.communication_templates
  add constraint communication_templates_channel_check
  check (channel in ('push', 'sms', 'email', 'notice', 'whatsapp'));

do $$
declare
  v_def     text;
  v_channel text;
begin
  select pg_get_constraintdef(oid) into v_def
    from pg_constraint where conname = 'communication_templates_channel_check';

  foreach v_channel in array array['push', 'sms', 'email', 'notice'] loop
    if v_def not like '%''' || v_channel || '''%' then
      raise exception '0298: channel % was dropped from the template constraint', v_channel;
    end if;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 2. What a template is FOR                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The module this template belongs to — fees, students, staff, visitors.
 *
 * Free text against a catalogue in the application rather than a check
 * constraint: the list of modules this product has grows every few weeks, and a
 * constraint would mean a migration each time somebody writes a template for a
 * module that already exists. Wrong values are inert — they group under
 * "Other" — where a rejected insert would lose the school's text.
 */
alter table public.communication_templates
  add column if not exists category text not null default 'general';

/**
 * Which automatic alert this is the text for. Null for a notice somebody
 * composes by hand, which is most of them.
 *
 * Matched against `features/communication/alert-catalogue.ts`. Deliberately not
 * a foreign key: the catalogue is code, not rows, because its default sentences
 * have to be readable by a client component (the same reason
 * `features/fees/sms-template.ts` is a plain module) and because an event this
 * build has never heard of must not delete a school's text on upgrade.
 */
alter table public.communication_templates
  add column if not exists event_key text;

/**
 * The sender header this body was approved under.
 *
 * Six characters on an Indian DLT account, and the registration is per-header:
 * the same words under a different header are a different template and are
 * dropped. `school_integrations.config.sender_id` holds the school's usual one;
 * this records the one THIS text was actually cleared under, which is the only
 * thing that answers "why did this message not arrive".
 */
alter table public.communication_templates
  add column if not exists sender_id text;

/**
 * Where the registration has got to.
 *
 * `none`      — needs none. A notice, a push, an email.
 * `draft`     — written here, not yet sent to the operator or to Meta.
 * `submitted` — with them. Weeks, typically.
 * `approved`  — carries, and `dlt_template_id` should be filled in.
 * `rejected`  — refused. The reason belongs in `approval_note`, because the
 *               next person to look will otherwise resubmit the same text.
 *
 * Defaulted to `none` and not derived from the channel: an SMS template a
 * school has decided not to register is a real state, and inferring the status
 * from "is there an id" would make it unrepresentable.
 */
alter table public.communication_templates
  add column if not exists approval_status text not null default 'none';

alter table public.communication_templates
  drop constraint if exists communication_templates_approval_status_check;

alter table public.communication_templates
  add constraint communication_templates_approval_status_check
  check (approval_status in ('none', 'draft', 'submitted', 'approved', 'rejected'));

/** When the operator answered. Null while nobody has. */
alter table public.communication_templates
  add column if not exists approval_date date;

/** What they said — above all, why a refusal was a refusal. */
alter table public.communication_templates
  add column if not exists approval_note text;

comment on column public.communication_templates.event_key is
  'Which automatic alert this text serves, against the catalogue in '
  'features/communication/alert-catalogue.ts. Null for a hand-composed notice.';

comment on column public.communication_templates.approval_status is
  'How far the DLT / WhatsApp registration has got. An SMS that is not approved '
  'is accepted by the gateway and dropped downstream, so this is the difference '
  'between a message that arrives and one nobody can explain.';

/**
 * One template per event per channel, per school.
 *
 * Two texts for "fee due, by SMS" is not a richer configuration, it is a
 * coin toss at send time — and the loser is discovered when a parent quotes
 * back a sentence nobody can find. Partial, so the hand-composed notices
 * (`event_key is null`) are unaffected and may still be as numerous as a school
 * likes.
 */
create unique index if not exists idx_communication_templates_event
  on public.communication_templates (school_id, event_key, channel)
  where event_key is not null;

create index if not exists idx_communication_templates_category
  on public.communication_templates (school_id, category);

/* -------------------------------------------------------------------------- */
/* 3. Whether an alert fires at all                                           */
/* -------------------------------------------------------------------------- */

/**
 * One row per school per automatic alert.
 *
 * ── Why a row and not a column on the template ────────────────────────────
 * "Does this fire" and "what does it say" are different decisions made by
 * different people at different times. A school switches the absence alert off
 * for exam week without wanting to lose the four bodies it has registered, and
 * an SMS body under review must not drag the push notification off the air with
 * it. Separating them also lets an event be switched on before any text exists,
 * which is the honest state for the alerts this build does not yet fire.
 *
 * ── Why absent means off ──────────────────────────────────────────────────
 * No row is the state of every school the moment this migration runs, and no
 * school has agreed to anything. An upgrade that starts sending is the worst
 * outcome this table could produce, so the default is silence and switching one
 * on is an act.
 */
create table if not exists public.communication_alert_rules (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  /** Matches a key in the application's alert catalogue. See `event_key` above. */
  event_key   text not null check (length(btrim(event_key)) > 0),

  is_enabled  boolean not null default false,

  /**
   * Which ways it goes out. Empty means "on, but no carrier chosen" — which the
   * screen shows as an incomplete rule rather than pretending it is armed.
   */
  channels    text[] not null default '{}'::text[]
                check (channels <@ array['notice', 'push', 'sms', 'email', 'whatsapp']::text[]),

  audience    text not null default 'parents'
                check (audience in ('all', 'students', 'staff', 'parents', 'class')),

  /**
   * How many days before the thing itself. A fee due on the 10th with
   * `lead_days = 3` is announced on the 7th; zero means "when it happens",
   * which is what an absence or a visitor arrival wants.
   */
  lead_days   int not null default 0 check (lead_days between 0 and 60),

  /**
   * The hour to send at, school local time. Null means "as it happens".
   *
   * A digest — absences, dues — is worth nothing at 03:00 and irritating at
   * 22:00, and an hour is as fine-grained as any school has ever asked for.
   */
  send_hour   int check (send_hour between 0 and 23),

  note        text,

  updated_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  unique (school_id, event_key)
);

create index if not exists idx_communication_alert_rules_school
  on public.communication_alert_rules (school_id, event_key);

drop trigger if exists trg_communication_alert_rules_touch on public.communication_alert_rules;
create trigger trg_communication_alert_rules_touch before update
  on public.communication_alert_rules
  for each row execute function public.touch_updated_at();

comment on table public.communication_alert_rules is
  'Which events send a message on their own, per school. No row means off — an '
  'upgrade must never start sending on a school''s behalf.';

/* -------------------------------------------------------------------------- */
/* 4. Row-level security                                                      */
/*                                                                            */
/* No `iam.scope_map` row, like `communication_templates` itself: an alert rule */
/* belongs to the school, not to a class or a section, so there is nothing to  */
/* narrow it BY and the legacy shape — this school, plus the `communication`   */
/* page grant — is the whole rule.                                            */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('communication_alert_rules', 'communication');

/* -------------------------------------------------------------------------- */
/* 5. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_tpl    uuid;
  v_rule   uuid;
  v_caught boolean;
begin
  select s.id into v_school from public.schools s limit 1;

  if v_school is null then
    raise notice '0298: no school to verify against; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- The channel this table has been refusing since 0144.
  ---------------------------------------------------------------------------
  insert into public.communication_templates
    (school_id, name, title, body, channel, category, event_key,
     sender_id, approval_status)
  values (v_school, '0298 probe whatsapp', 'Fee due',
          'Dear Parent, {{amount}} is due for {{student_name}}.',
          'whatsapp', 'fees', '0298.probe', 'SCHOOL', 'submitted')
  returning id into v_tpl;

  ---------------------------------------------------------------------------
  -- One text per event per channel. A second is a coin toss at send time.
  ---------------------------------------------------------------------------
  v_caught := false;
  begin
    insert into public.communication_templates
      (school_id, name, title, body, channel, event_key)
    values (v_school, '0298 probe duplicate', 'Fee due', 'Again.',
            'whatsapp', '0298.probe');
  exception when unique_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0298: two templates were allowed to serve one event on one channel';
  end if;

  ---------------------------------------------------------------------------
  -- ...but the same event on a DIFFERENT channel is the normal case, and the
  -- hand-composed notices must be unaffected by the index entirely.
  ---------------------------------------------------------------------------
  insert into public.communication_templates
    (school_id, name, title, body, channel, event_key)
  values (v_school, '0298 probe sms', 'Fee due', 'Dear Parent, {{amount}} is due.',
          'sms', '0298.probe');

  insert into public.communication_templates (school_id, name, title, body)
  values (v_school, '0298 probe loose a', 't', 'b');
  insert into public.communication_templates (school_id, name, title, body)
  values (v_school, '0298 probe loose b', 't', 'b');

  ---------------------------------------------------------------------------
  -- An approval status outside the five is a typo somebody would otherwise
  -- read as "not approved" for a template that carries fine.
  ---------------------------------------------------------------------------
  v_caught := false;
  begin
    update public.communication_templates
       set approval_status = 'pending' where id = v_tpl;
  exception when check_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0298: an unknown approval status was accepted';
  end if;

  ---------------------------------------------------------------------------
  -- A rule, and the two things it must refuse.
  ---------------------------------------------------------------------------
  insert into public.communication_alert_rules
    (school_id, event_key, is_enabled, channels, audience, lead_days, send_hour)
  values (v_school, '0298.probe', true, array['sms', 'whatsapp'], 'parents', 3, 9)
  returning id into v_rule;

  v_caught := false;
  begin
    update public.communication_alert_rules
       set channels = array['sms', 'telegram'] where id = v_rule;
  exception when check_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0298: a rule was armed on a channel nothing can carry';
  end if;

  v_caught := false;
  begin
    insert into public.communication_alert_rules (school_id, event_key)
    values (v_school, '0298.probe');
  exception when unique_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0298: one event was allowed two rules in one school';
  end if;

  -- Off is the default. An upgrade must not start sending.
  insert into public.communication_alert_rules (school_id, event_key)
  values (v_school, '0298.probe.default');

  if (select is_enabled from public.communication_alert_rules
       where school_id = v_school and event_key = '0298.probe.default') then
    raise exception '0298: a new alert rule armed itself';
  end if;

  ---------------------------------------------------------------------------
  -- The rule and the template are independent: retiring the text must not
  -- disarm the rule, and vice versa.
  ---------------------------------------------------------------------------
  delete from public.communication_templates
   where school_id = v_school and event_key = '0298.probe';

  if not exists (
    select 1 from public.communication_alert_rules
     where school_id = v_school and event_key = '0298.probe' and is_enabled
  ) then
    raise exception '0298: deleting a template disarmed the rule that used it';
  end if;

  delete from public.communication_alert_rules
   where school_id = v_school and event_key like '0298.probe%';
  delete from public.communication_templates
   where school_id = v_school and name like '0298 probe%';

  raise notice '0298: verified — whatsapp carries, one text per event per channel, rules default to off';
end $$;

notify pgrst, 'reload schema';
