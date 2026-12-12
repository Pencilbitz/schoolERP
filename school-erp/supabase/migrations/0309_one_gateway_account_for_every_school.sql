-- =============================================================================
-- 0309 — ONE GATEWAY ACCOUNT, SHARED BY EVERY SCHOOL.
--
-- 0304 and 0305 moved the email sender and the SMS sender header onto the
-- school's own profile, and both said the same thing in their headers: the
-- credentials are the PLATFORM's — one account, one API key, edited once in the
-- master console — and the only per-school part of a message is who it comes
-- from. That was the intended shape and it was half-built. There was nowhere to
-- put the platform's half.
--
-- `school_integrations.school_id` is NOT NULL, so "the API key" has only ever
-- had one home: a row per school, holding the same secret over and over. With
-- four tenants that is four copies of one Spring Edge key; rotating it is four
-- edits, and a school provisioned on a Tuesday sends nothing until somebody
-- remembers to paste it in a fifth time. The silence is the dangerous part —
-- a school with no gateway row does not bounce, does not error and does not
-- appear in any log. It simply never sends, and finds out from a parent.
--
-- This table is the platform's half.
--
-- ── The resolution order, which is the whole design ────────────────────────
-- `lib/messaging/send.ts` reads a school's own row FIRST and falls back here.
-- The order matters in both directions:
--
--   * A school with its own row keeps it. A tenant that brought its own gateway
--     account, or was configured before today, is untouched by this migration
--     and by anything an operator does to the shared account.
--   * A school with NO row uses the shared account. That is now the normal
--     case, and it means provisioning a school involves no credential step at
--     all — it can send the moment it states a sender ID on its own profile.
--
-- ── Why `is_enabled` still exists on a platform row ────────────────────────
-- It is the master switch, and it is the honest way to stop the platform
-- sending without deleting a key somebody would then have to find again. It
-- does NOT mean "every school sends": SMS still needs the school's own sender
-- header, and a school without one is skipped with a sentence naming the screen
-- that fixes it. See `smsSenderId` in `lib/messaging/send.ts`.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- A per-school override of the shared SECRET. Either a school has its own
-- account (its own row, its own key) or it uses the platform's. A row that took
-- half its credentials from one place and half from another is a configuration
-- nobody can reason about at three in the morning when nothing is arriving.
--
-- ── One WhatsApp number for every school ───────────────────────────────────
-- Worth stating plainly, because it is a product consequence and not a
-- technical one. SMS carries a per-school sender header, so a parent sees their
-- own school's name. WhatsApp does not: Meta sends from the phone number that
-- owns the credential, so every school sharing this row shares one WhatsApp
-- number. A school that needs its own number needs its own row.
-- =============================================================================

create table if not exists public.platform_integrations (
  id uuid primary key default gen_random_uuid(),
  -- One row per channel. The unique constraint is the point: "the platform's
  -- SMS gateway" has to be a single answerable question.
  kind text not null unique,
  provider text not null,
  is_enabled boolean not null default false,
  is_verified boolean not null default false,
  verified_at timestamptz,
  last_error text,
  config jsonb not null default '{}'::jsonb,
  -- Never returned to a browser. The console reports which keys are SET; the
  -- values are read in the Node process with the service role and go no
  -- further. Same rule as `school_integrations`, and for the same reason.
  secrets jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint platform_integrations_kind_known
    check (kind in ('sms', 'whatsapp', 'smtp'))
);

comment on table public.platform_integrations is
  'The delivery accounts shared by every tenant — one SMS gateway, one WhatsApp account. A school''s own school_integrations row wins where it exists; this is the fallback. Per-school identity (sender header, sender address) lives on schools, not here. See 0309.';

comment on column public.platform_integrations.is_enabled is
  'The master switch for this channel platform-wide. Not a promise that every school sends: SMS still requires the school''s own sms_sender_id.';

-- The house trigger, same as `school_integrations`.
drop trigger if exists trg_platform_integrations_touch on public.platform_integrations;
create trigger trg_platform_integrations_touch
  before update on public.platform_integrations
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- RLS — the super admin, and nobody else.
--
-- Mirrors `school_integrations` exactly (0146). This table holds a live API key
-- that can spend the platform's money, and it is not scoped to a tenant at all,
-- so there is no version of "a school admin may read their own" that applies.
-- The send path uses the service role and bypasses this; that is the boundary
-- documented at the top of `lib/messaging/send.ts`.
-- -----------------------------------------------------------------------------
alter table public.platform_integrations enable row level security;

drop policy if exists platform_integrations_select on public.platform_integrations;
create policy platform_integrations_select
  on public.platform_integrations for select
  using ((select public.is_super_admin()));

drop policy if exists platform_integrations_write on public.platform_integrations;
create policy platform_integrations_write
  on public.platform_integrations for all
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

-- -----------------------------------------------------------------------------
-- Verification.
--
-- Three things, and the third is the one worth the block: that `kind` really is
-- unique, because the entire resolution order in `send.ts` assumes "the
-- platform's SMS gateway" names at most one row. A second row would make which
-- key is used depend on insertion order, silently.
--
-- Written and put straight back — no probe school is involved, so there is
-- nothing here that 0126 or purge_school() has to clean up after.
-- -----------------------------------------------------------------------------
do $$
declare
  v_id uuid;
  v_refused_duplicate boolean := false;
  v_refused_kind boolean := false;
begin
  insert into public.platform_integrations (kind, provider)
    values ('smtp', 'zz-probe')
    returning id into v_id;

  -- A second row for the same channel must be impossible.
  begin
    insert into public.platform_integrations (kind, provider) values ('smtp', 'zz-probe-2');
  exception
    when unique_violation then v_refused_duplicate := true;
  end;

  -- And a channel nothing can send on must be refused outright.
  begin
    insert into public.platform_integrations (kind, provider) values ('carrier-pigeon', 'zz');
  exception
    when check_violation then v_refused_kind := true;
  end;

  delete from public.platform_integrations where id = v_id;

  if not v_refused_duplicate then
    raise exception
      '0309: two rows for one channel were accepted. The unique constraint did not take.';
  end if;

  if not v_refused_kind then
    raise exception
      '0309: an unknown channel was accepted. The kind check did not take.';
  end if;

  raise notice '0309: verified — one row per channel, and only channels that can send.';
end $$;
