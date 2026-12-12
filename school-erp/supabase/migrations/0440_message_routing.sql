-- 0440 — which channel a message actually goes out on, and the memory that
-- stops us asking WhatsApp the same question twice.
--
-- ── Why this is the largest lever in the scale plan ────────────────────────
-- At 500 schools this platform sends on the order of 500,000 messages a day.
-- SCALE-PLAN prices that at ₹75,000–125,000 PER DAY by SMS. Servers are not the
-- running cost of this product; messages are.
--
-- The plan's own answer was push, at ₹0. That answer does not survive contact
-- with this deployment: the FCM edge function has never been deployed,
-- `device_tokens` holds no rows in any tenant, `deliver.ts` returns without
-- sending for `push`, `message_log` has never recorded one, and there is no
-- mobile app — the parent portal is a web page, so "push if the app is
-- installed" means a browser notification permission on a site a parent visits
-- occasionally. FCM v1 also has no multicast: it is one HTTPS request per
-- token, so the plan's "2M messages = 4,000 calls" is really 2M calls.
--
-- WhatsApp is the lever that exists. `lib/messaging/whatsapp.ts` is a working
-- Meta Cloud API adapter, it has sent real messages from this codebase, an
-- Indian parent already has WhatsApp, and a utility-template conversation costs
-- a fraction of an SMS. This migration is what lets a school choose it.
--
-- ── Why it is OFF by default, for every school ─────────────────────────────
-- Because moving a school's parents from SMS to WhatsApp is a COMMERCIAL
-- decision — it needs a WhatsApp Business account and approved templates — and
-- a migration that flipped five hundred schools onto a channel their families
-- have not been told about would be this system making that decision for them.
-- No row means "behave exactly as you did yesterday", which is what every
-- school gets until somebody opens the screen.
--
-- ── Why urgency overrides the saving ───────────────────────────────────────
-- A rung-1 message — a one-time passcode, a health incident, the school shutting
-- — goes by SMS whatever the policy says. SMS lands on a phone with no app, no
-- data connection and no template approval queue. Saving four rupees on the
-- message that tells a parent their child is being taken to hospital is not a
-- saving.

begin;

-- ---------------------------------------------------------------------------
-- 1. The policy, per school
-- ---------------------------------------------------------------------------

create table public.message_routing_settings (
  school_id        uuid primary key references public.schools(id) on delete cascade,

  -- The whole switch. False — and no row at all — is today's behaviour: every
  -- channel a rule ticks gets its own message, exactly as before.
  is_enabled       boolean not null default false,

  -- Where a non-urgent message goes when the school has switched this on.
  preferred_channel text not null default 'whatsapp'
                    check (preferred_channel in ('sms', 'whatsapp')),

  -- Where it goes when the preferred channel cannot carry it — the number is
  -- not on WhatsApp, or the gateway refused it outright.
  fallback_channel  text not null default 'sms'
                    check (fallback_channel in ('sms', 'whatsapp')),

  -- The rung at or below which the saving is not worth making. 1 by default:
  -- OTPs, emergencies and closures go by SMS however cheap WhatsApp is.
  urgent_up_to      smallint not null default 1
                    check (urgent_up_to between 0 and 5),

  -- What a rung-1 message uses. Separate from `fallback_channel` because they
  -- answer different questions — "this is too important to economise on" and
  -- "the cheap channel did not work" — and a school may reasonably want the
  -- urgent one to be SMS while the fallback is something else.
  urgent_channel    text not null default 'sms'
                    check (urgent_channel in ('sms', 'whatsapp')),

  updated_at       timestamptz not null default now(),
  updated_by       uuid references public.profiles(id) on delete set null
);

comment on table public.message_routing_settings is
  'Per-school channel policy (0440). No row = disabled = every ticked channel '
  'gets its own message, which is how this platform behaved before this table.';

comment on column public.message_routing_settings.urgent_up_to is
  'Messages at this priority or lower ignore the policy and use urgent_channel.';

select public.apply_tenant_rls('message_routing_settings', 'communication');

grant all on table public.message_routing_settings
  to postgres, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The numbers WhatsApp will not take
-- ---------------------------------------------------------------------------
--
-- ── Why remember at all ───────────────────────────────────────────────────
-- Without a memory, every message to a parent who does not use WhatsApp costs
-- one wasted API call and one fallback's delay — every message, every day, for
-- ever. At 500,000 a day with even a fifth of families off WhatsApp that is a
-- hundred thousand pointless round trips daily, and a hundred thousand parents
-- who get everything a few minutes later than everybody else.
--
-- ── Why this is platform-wide and `mail_suppressions` (0427) is not ────────
-- They are different kinds of fact. A hard bounce is about a mailbox and a
-- complaint is about a RELATIONSHIP — this person marked THIS school's mail as
-- spam — which is why that table has a nullable `school_id`. "This number does
-- not have WhatsApp" is a fact about the number and about nobody's
-- relationship with anybody. One row serves every school, and the fifth school
-- to try the same parent does not have to learn it again.
--
-- ── Why it is not a suppression list ──────────────────────────────────────
-- Nothing here stops a message being sent. It changes which channel carries it,
-- and the parent gets the message either way. A number in this table is still
-- reached, by SMS, which is what it could always be reached by.
create table public.channel_unreachable (
  id            uuid primary key default gen_random_uuid(),

  channel       text not null check (channel in ('sms', 'whatsapp')),
  -- Stored exactly as the send path normalises it, so the lookup needs no
  -- cleverness at read time.
  recipient     text not null check (length(btrim(recipient)) > 0),

  -- 'not_registered' — the provider says this number cannot receive here.
  -- 'refused'        — it refused for a reason that will not change by itself.
  -- 'manual'         — somebody said so.
  reason        text not null check (reason in ('not_registered', 'refused', 'manual')),
  /** The provider's own words, for whoever has to explain it to a school. */
  detail        text,

  occurrences   integer not null default 1 check (occurrences > 0),
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

create unique index idx_channel_unreachable_lookup
  on public.channel_unreachable (channel, recipient);

comment on table public.channel_unreachable is
  'Numbers a channel cannot deliver to (0440). Platform-wide: it is a fact '
  'about the number. Nothing is suppressed — the message goes by another '
  'channel instead.';

-- Written by the drain worker with the service role, and read by it. No school
-- owns these rows, so there is no tenant policy that could describe them: RLS
-- is on with no policy at all, which denies `authenticated` outright.
alter table public.channel_unreachable enable row level security;
grant all on table public.channel_unreachable to postgres, service_role;

-- Records that a channel could not reach a number, and returns whether this is
-- the first time. Upsert rather than insert: a parent without WhatsApp is
-- discovered once per school per message run otherwise, and the count is what
-- separates "one bad afternoon at Meta" from a number that genuinely has no
-- WhatsApp.
create or replace function public.note_channel_unreachable(
  p_channel   text,
  p_recipient text,
  p_reason    text,
  p_detail    text default null
) returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_new boolean;
begin
  insert into public.channel_unreachable (channel, recipient, reason, detail)
  values (p_channel, pg_catalog.btrim(p_recipient), p_reason, pg_catalog.left(p_detail, 500))
  on conflict (channel, recipient) do update
    set occurrences  = public.channel_unreachable.occurrences + 1,
        last_seen_at = pg_catalog.now(),
        reason       = excluded.reason,
        detail       = coalesce(excluded.detail, public.channel_unreachable.detail)
  returning (xmax = 0) into v_new;

  return v_new;
end
$$;

revoke all on function public.note_channel_unreachable(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.note_channel_unreachable(text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. The outbox learns to carry a second address
-- ---------------------------------------------------------------------------
--
-- ── Why the fallback is decided and RENDERED at enqueue time ───────────────
-- Because the wording is per channel and the words belong to the school. An SMS
-- body is a different sentence from a WhatsApp one: it has a 160-character
-- meter and a DLT registration that must match it word for word. A worker that
-- fell back by re-rendering would need the event, the template, the audience
-- row and the school — four reads per fallback, against records that may have
-- changed since — and it would be a second renderer out of sight of the one the
-- composer uses.
--
-- So the decision writes both sentences, once, in the statement that queues the
-- message. Falling back is then a column swap, and what the parent receives is
-- the text somebody wrote for the channel they receive it on.
alter table public.message_outbox
  add column fallback_channel   text
    check (fallback_channel in ('sms', 'email', 'push', 'whatsapp')),
  add column fallback_body      text,
  add column fallback_dlt_id    text,
  add column fallback_template_id text;

comment on column public.message_outbox.fallback_channel is
  'Where this message goes if the primary channel refuses it outright (0440). '
  'Null = no fallback; a terminal failure is terminal.';

-- A fallback with nothing to say is a message that arrives blank.
alter table public.message_outbox
  add constraint message_outbox_fallback_has_a_body
  check (fallback_channel is null or fallback_body is not null);

commit;
