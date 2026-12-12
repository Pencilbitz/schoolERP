-- =============================================================================
-- 0412 — the address a school's mail leaves from, and who verified it.
--
-- ── What this replaces ─────────────────────────────────────────────────────
-- Every school on this deployment sends through ONE Gmail account. Not a shared
-- row — an actual copy: `school_integrations` holds four rows of kind `smtp`,
-- all four naming smtp.gmail.com and the same `eduorbiqtech@gmail.com` app
-- password. Rotating that credential is four edits today and five hundred in
-- October.
--
-- The cap is the sharper problem. Gmail relays 500 messages a day per account,
-- for the whole account, and refuses the 501st with a 5xx. One school sending a
-- fee reminder to four hundred parents spends four fifths of every other
-- school's day. There is no per-school accounting, no way to raise it, and the
-- failure is not visible anywhere in this product — `message_log` records the
-- refusal per message, and nobody reads a log they have no reason to open.
--
-- SES replaces it: one account, per-school sending identities, a published
-- quota and an API that says why it refused.
--
-- ── Why a table, when the credentials live in `platform_integrations` ──────
-- Because a credential and an identity are different facts with different
-- lifetimes. The access key is one secret for the platform and belongs beside
-- the SMS key. An identity is per school, is verified by DNS rather than by a
-- password, takes hours to a day to go green, and has records the school's own
-- IT must publish before it ever will. Storing that inside a `secrets` blob
-- would make "which schools can actually send" a question no query could ask —
-- which is the same blindness this migration exists to end.
--
-- ── The two ways a school gets an address ──────────────────────────────────
-- 1. The platform's own verified domain. Onboarding needs no DNS at all: the
--    school sends as `<code>@<platform domain>` with Reply-To its own office
--    address, so a parent replies to the school and not to this software.
-- 2. The school's own domain, once a row here says SES has verified it. Then
--    the From address is the school's real one and the mail is DKIM-signed by
--    its own DNS, which is the best deliverability available.
--
-- Both, in that order, resolved by `resolveMailSender` in lib/messaging/send.ts.
-- A school that has published its records overtakes the default the moment SES
-- confirms them, and nothing has to be switched over by hand.
--
-- ── What this migration does NOT do ────────────────────────────────────────
-- It does not move any school off Gmail. Four schools are sending live mail
-- through that account right now and a migration that deleted their rows would
-- stop them the moment it ran, before an SES key exists to catch them. The move
-- is an operator act on /master/integrations, offered only once the shared SES
-- account is enabled and verified, and it names the number of schools it is
-- about to move before it moves them.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The identities                                                          */
/*                                                                            */
/* `school_id` is NULLABLE and the null row is the important one: it is the    */
/* platform's own domain, the fallback every school without DNS of its own     */
/* sends on. Making it not-null would have meant inventing a fake school to    */
/* own the record that belongs to nobody.                                     */
/* -------------------------------------------------------------------------- */
create table if not exists public.mail_identities (
  id              uuid primary key default gen_random_uuid(),

  school_id       uuid references public.schools(id) on delete cascade,

  -- A domain ('greenwood.edu') or a single address. A domain is what a school
  -- should register: SES then relays as any address on it, so a school that
  -- later changes office@ to admin@ does not have to verify anything again.
  identity        text not null check (length(btrim(identity)) > 0),
  identity_type   text not null default 'domain'
                    check (identity_type in ('domain', 'email')),

  -- SES's `VerifiedForSendingStatus`, cached. The authority is AWS; this is
  -- what the console shows between checks, and `last_checked_at` is how old
  -- that answer is. A screen that displayed this without the timestamp would
  -- be claiming something it cannot know.
  verified        boolean not null default false,
  dkim_status     text,
  -- The three CNAME names to publish. Kept because the school's IT department
  -- asks for them again a week later, and re-reading them from SES needs a key
  -- the person answering that email does not have.
  dkim_tokens     text[] not null default '{}',

  last_checked_at timestamptz,
  last_error      text,

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.mail_identities is
  'SES sending identities. One row per verified domain; school_id null is the platform''s own.';

-- An identity exists once in an SES account no matter who asked for it, so two
-- schools cannot both hold 'greenwood.edu'. Lower-cased because DNS is.
create unique index if not exists idx_mail_identities_identity
  on public.mail_identities (lower(btrim(identity)));

-- "What can this school send as" — the question the sender asks on every mail.
create index if not exists idx_mail_identities_school
  on public.mail_identities (school_id);

drop trigger if exists trg_mail_identities_touch on public.mail_identities;
create trigger trg_mail_identities_touch
  before update on public.mail_identities
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. Who may read it                                                         */
/*                                                                            */
/* Operators. Verification is operator work — it needs the SES key — and the   */
/* table carries nothing a school screen asks for. The sender reaches it with  */
/* the service role, as it already does for `school_integrations`.             */
/* -------------------------------------------------------------------------- */
alter table public.mail_identities enable row level security;

drop policy if exists mail_identities_read on public.mail_identities;
create policy mail_identities_read on public.mail_identities
  for select to authenticated
  using ((select public.is_super_admin()));

drop policy if exists mail_identities_write on public.mail_identities;
create policy mail_identities_write on public.mail_identities
  to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

/* -------------------------------------------------------------------------- */
/* 3. The platform's row                                                      */
/*                                                                            */
/* Created empty and disabled. `platform_integrations` already accepts kind    */
/* `smtp` — nothing has ever written one, because the master console offered   */
/* tabs for SMS and WhatsApp only and email was configured per school. The row */
/* is seeded here so the new panel has something to edit, and so that          */
/* `loadIntegration` has a fallback the moment an operator fills it in.        */
/*                                                                            */
/* `is_enabled` false is load-bearing: a row that arrived enabled with no key  */
/* would take every school that has no row of its own OFF Gmail and onto       */
/* nothing, which is a silent outage caused by a migration.                    */
/* -------------------------------------------------------------------------- */
insert into public.platform_integrations (kind, provider, is_enabled, config, secrets)
values ('smtp', 'ses_api', false, '{}'::jsonb, '{}'::jsonb)
on conflict (kind) do nothing;

/* -------------------------------------------------------------------------- */
/* 4. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_row_count integer;
begin
  select count(*) into v_row_count
    from public.platform_integrations
   where kind = 'smtp';

  if v_row_count <> 1 then
    raise exception '0412: expected exactly one platform smtp row, found %', v_row_count;
  end if;

  if (select is_enabled from public.platform_integrations where kind = 'smtp') then
    raise exception '0412: the shared mail account must arrive switched off';
  end if;

  if to_regclass('public.mail_identities') is null then
    raise exception '0412: mail_identities was not created';
  end if;

  raise notice '0412 ok — mail_identities created, shared mail row seeded (off)';
end;
$$;
