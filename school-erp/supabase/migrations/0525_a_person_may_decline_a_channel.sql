-- =============================================================================
-- 0525 — a person may decline a channel
--
-- ── What is missing ────────────────────────────────────────────────────────
-- Nothing anywhere records that a parent would rather not be texted. The
-- notification engine brief asks for preferences (§27) and this database has
-- no table of any shape that holds one: `school_subscriptions` is billing,
-- `student_optional_fees` is fees. So every catalogued event goes out on every
-- channel its rule ticks, to everybody the audience resolves to, for ever.
--
-- ── Why only the exceptions are stored ─────────────────────────────────────
-- A row per person per module per channel is 15 modules x 4 channels = 60 rows
-- each. At the 500 schools this is designed for that is tens of millions of
-- rows saying "yes, as usual". So ABSENCE MEANS ENABLED: a row exists only
-- where somebody has actually declined something, and the table stays the size
-- of the disagreements rather than the size of the estate.
--
-- The cost of that choice is that "has this person ever been asked?" cannot be
-- answered from this table. That is the right trade — nobody asks it, and the
-- screen shows a switch that is on by default because it IS on by default.
--
-- ── What a preference may NOT switch off ───────────────────────────────────
-- Rung 1. `priority.ts` keeps the list and states the test: is the message
-- worthless if it arrives an hour late? A one-time passcode, a child taken
-- ill, the school shut for a flood. A parent who has declined SMS has declined
-- the fee reminder, not the sentence telling them their child is unwell, and a
-- preferences table that could suppress those would be a liability wearing a
-- feature's clothes.
--
-- That rule is enforced in `preferences.ts`, not here: the rungs live in code
-- beside the catalogue, deliberately, so that no school can promote its own
-- newsletter into the band nobody may decline.
--
-- ── Why `notice` is not a channel here ─────────────────────────────────────
-- The in-app bell is the RECORD of what a school sent, and the Inbox is built
-- on it. Letting somebody switch that off would leave them with no way to find
-- a message they were told about — it is the one delivery that costs nothing,
-- bounces from nothing, and is the fallback when every other channel failed.
-- =============================================================================

create table if not exists public.notification_preferences (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  /** An `ALERT_MODULES` value — fees, attendance, exams … */
  module      text not null,
  channel     text not null,
  /** Present and false is the only interesting state; see the header. */
  is_enabled  boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint notification_preferences_module_check check (module in (
    'fees','students','attendance','staff','front_office','admission','exams',
    'transport','library','health','discipline','academics','portal',
    'inventory','payroll'
  )),
  -- No 'notice': the bell is the record, not a channel to be declined.
  constraint notification_preferences_channel_check check (channel in (
    'sms','email','whatsapp','push'
  )),
  constraint notification_preferences_once unique (school_id, profile_id, module, channel)
);

comment on table public.notification_preferences is
  'Per-person, per-module, per-channel opt-outs (0525). ABSENCE MEANS ENABLED '
  '— only disagreements are stored. Rung-1 messages ignore this table; see '
  'priority.ts and preferences.ts.';

-- The only question asked of it: what has this handful of people declined for
-- this module? Covering, so the read never touches the heap.
create index if not exists idx_notification_preferences_lookup
  on public.notification_preferences (school_id, module, profile_id, channel)
  include (is_enabled);

create trigger trg_notification_preferences_touch
  before update on public.notification_preferences
  for each row execute function public.touch_updated_at();

alter table public.notification_preferences enable row level security;

/*
 * A person's own, in the school this session is standing in.
 *
 * Both halves, for the reason 0508 had to state for the bell: an account is
 * not confined to one school, so "mine" without a school is another tenant's
 * business. A school admin is deliberately NOT given read here — how a parent
 * wishes to be contacted is not roll data, and nothing in the product needs to
 * list it. The sweep reads it with the service role, which bypasses this.
 */
drop policy if exists notification_preferences_own on public.notification_preferences;
create policy notification_preferences_own on public.notification_preferences
  for all to authenticated
  using (profile_id = (select auth.uid()) and school_id = (select public.current_school_id()))
  with check (profile_id = (select auth.uid()) and school_id = (select public.current_school_id()));

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
begin
  if to_regclass('public.notification_preferences') is null then
    raise exception '0525: the table was not created';
  end if;

  if not exists (
    select 1 from pg_policies
     where schemaname='public' and tablename='notification_preferences'
       and policyname='notification_preferences_own'
  ) then
    raise exception '0525: the table is readable by anyone';
  end if;

  if not (select relrowsecurity from pg_class where oid='public.notification_preferences'::regclass) then
    raise exception '0525: row level security is off';
  end if;

  -- `notice` must not be storable: see the header.
  begin
    insert into public.notification_preferences (school_id, profile_id, module, channel)
    values ((select id from public.schools limit 1), (select id from public.profiles limit 1), 'fees', 'notice');
    raise exception '0525: the bell can be switched off, and must not be';
  exception
    when check_violation then null;
  end;

  raise notice '0525 ok — a person may decline a channel, and may not decline an emergency';
end $$;
