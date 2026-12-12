-- =============================================================================
-- 0491 — a forgotten password can be reset by a code, to an address OR a number
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `/forgot-password` asked for an email address and nothing else, and answered
-- it with `auth.resetPasswordForEmail` — a link, to a mailbox.
--
-- Most people who sign into this system have neither. Every account minted by
-- the bulk-activation flows carries a SYNTHETIC address — `.staff.local`,
-- `.student.local`, `.parent.local` — which is not a mailbox anywhere; it is a
-- string that exists so Supabase has something unique to key a user on. A
-- parent signs in with their mobile number (0316: one number is one login), a
-- teacher with an employee id. Typing either into that screen produced the same
-- reassuring "if an account exists, we have sent a link" and no link, ever,
-- because there was nowhere for one to go.
--
-- So the recovery path worked only for the minority of accounts that were
-- created by somebody typing a real address — and the majority's only recovery
-- was to telephone the school and ask an administrator to reset it by hand on
-- the credential desk.
--
-- ── What this table is ──────────────────────────────────────────────────────
-- One row per reset attempt: who it is for, where the code was sent, the HASH
-- of the code, and how many times somebody has guessed at it. The code itself
-- is never stored — `code_hash` is a SHA-256 of the code, the row id and a
-- server-side pepper, so a copy of this table is not a list of live codes.
--
-- The second hash is the interesting one. Proving the code and choosing the new
-- password are two round trips, and something has to carry the right to do the
-- second across the gap. A SESSION would be the obvious carrier and is the
-- wrong one: it would hand a working login to somebody who has proved a mailbox
-- and not yet proved they can choose a password, and it would leave that login
-- standing if they walked away at the password screen. So the carrier is a
-- single-use ticket, minted on successful verification, stored here hashed, and
-- spent by the password write. It opens one door, once.
--
-- ── Why RLS with no policies ────────────────────────────────────────────────
-- Not a strict door — a wall, and deliberately. Every row here is a step in
-- somebody's account recovery, and nothing in the application has any business
-- reading one: not the school administrator, not the platform operator, not the
-- owner of the account. The three server actions in
-- `features/auth/password-reset-actions.ts` reach it on the service role, which
-- bypasses RLS, and they are the only readers there will ever be.
--
-- This is the shape 0487 described: RLS enabled with no policy refuses every
-- role, including a school administrator holding all thirty-two page keys, and
-- there is no grant that opens it. Here that is the point rather than the bug.
--
-- ── The one that is null on purpose ─────────────────────────────────────────
-- `user_id` is nullable, and a null one is not an orphan. An identifier that
-- matches no account still gets a challenge row and still gets a challenge id
-- back, so an attacker typing a thousand mobile numbers at the screen cannot
-- tell which of them belong to somebody: the screens are identical and the
-- codes are equally unguessable. A void row's `code_hash` is random bytes that
-- no code will ever hash to, so it verifies for nobody, including its author.
-- =============================================================================

create table if not exists public.password_reset_challenges (
  id           uuid primary key default gen_random_uuid(),

  /* Null = a challenge for an identifier that matched nothing. See above. */
  user_id      uuid references public.profiles(id) on delete cascade,

  /* Whose gateway carried it, for the message log. Null on the link fallback,
     which goes out on the project's own mailer rather than a school's. */
  school_id    uuid references public.schools(id) on delete set null,

  channel      text not null check (channel in ('email', 'sms')),

  /* The address or number the code actually went to — needed to resend, and to
     rate-limit by destination rather than by account (an attacker aiming at
     somebody else's number must not be able to spend their quota anonymously). */
  destination  text not null,

  code_hash    text not null,

  /* Minted only once the code has been proved; see the header. */
  ticket_hash  text,

  attempts     smallint not null default 0,

  expires_at   timestamptz not null,
  verified_at  timestamptz,
  consumed_at  timestamptz,
  created_at   timestamptz not null default now()
);

comment on table public.password_reset_challenges is
  'One password-reset attempt: hashed code, hashed ticket, attempt count. '
  'Service role only — RLS is enabled with no policies on purpose (0491).';

comment on column public.password_reset_challenges.user_id is
  'Null when the identifier matched no account. A void challenge that can never '
  'verify, so the screens look identical and the table is not an account oracle.';

/* The rate-limit read: "how many codes has this destination asked for lately". */
create index if not exists idx_password_reset_destination
  on public.password_reset_challenges (destination, created_at desc);

/* Expiring a user's older challenges when they start a new one. */
create index if not exists idx_password_reset_user
  on public.password_reset_challenges (user_id, created_at desc)
  where user_id is not null;

create index if not exists idx_password_reset_expires
  on public.password_reset_challenges (expires_at);

alter table public.password_reset_challenges enable row level security;

/*
 * No policies, and the grants taken away as well.
 *
 * RLS alone would already refuse every row, but a table with a select grant and
 * no policy is one `create policy` away from being readable, and the next
 * person to add one will be reading a migration, not this comment. Removing the
 * grant means the door has to be built before it can be opened.
 */
revoke all on public.password_reset_challenges from anon, authenticated;

/* -------------------------------------------------------------------------- */
/* Retention                                                                  */
/* -------------------------------------------------------------------------- */

/*
 * Spent and expired challenges are not history worth keeping.
 *
 * A consumed row proves nothing after the fact — the password change itself is
 * in `login_events` — and an expired one is a hashed code nobody can use. What
 * they are is a growing list of which addresses and numbers asked to recover an
 * account, which is a privacy liability with no reader.
 *
 * The actions delete a person's own stale rows as they go, so this exists for
 * the tail: challenges from somebody who started a reset and never came back.
 * Call it from the sweep clock, or by hand.
 */
create or replace function public.purge_password_reset_challenges(p_older_than interval default interval '7 days')
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_removed integer;
begin
  delete from public.password_reset_challenges
  where created_at < now() - p_older_than;

  get diagnostics v_removed = row_count;
  return v_removed;
end;
$function$;

revoke all on function public.purge_password_reset_challenges(interval) from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_policies integer;
  v_rls      boolean;
  v_id       uuid;
begin
  select relrowsecurity into v_rls
  from pg_class
  where oid = 'public.password_reset_challenges'::regclass;

  if not v_rls then
    raise exception '0491: row level security is not enabled on password_reset_challenges';
  end if;

  select count(*) into v_policies
  from pg_policies
  where schemaname = 'public' and tablename = 'password_reset_challenges';

  if v_policies <> 0 then
    raise exception '0491: expected no policies on password_reset_challenges, found %', v_policies;
  end if;

  /* A void challenge — the shape an unknown identifier produces — must insert. */
  insert into public.password_reset_challenges (user_id, channel, destination, code_hash, expires_at)
  values (null, 'sms', '0000000000', 'not-a-real-hash', now() + interval '10 minutes')
  returning id into v_id;

  /* And a channel this application never sends on must be refused. */
  begin
    insert into public.password_reset_challenges (channel, destination, code_hash, expires_at)
    values ('carrier-pigeon', 'x', 'y', now());
    raise exception '0491: the channel check constraint did not fire';
  exception
    when check_violation then null;
  end;

  delete from public.password_reset_challenges where id = v_id;

  raise notice '0491 OK: challenge table is closed, constrained and writable by the service role';
end;
$$;
