-- =============================================================================
-- 0493 — a code can sign you in, not only let you change a password
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- 0491 gave `/forgot-password` a code that reaches an address OR a mobile
-- number, because most accounts here have no mailbox. One screen away, "sign in
-- with a code" still asked for an email and refused every synthetic
-- `.staff.local` / `.student.local` / `.parent.local` address by name.
--
-- So the two screens disagreed about who exists. A parent whose only identifier
-- is a mobile number could reset a password they had forgotten and could not
-- use a code to sign in with — which is the same person, the same number, the
-- same gateway, and a different answer.
--
-- ── Why the same table rather than a second one ────────────────────────────
-- Everything 0491 built around the code is exactly what a sign-in code needs:
-- the peppered hash, the five-attempt ceiling taken with a compare-and-set, the
-- three-per-quarter-hour limit counted on the DESTINATION rather than the
-- account, and the void challenge that makes an identifier matching nobody
-- indistinguishable from one that does. A second table would be a second copy
-- of all of it, and the copy is where the next hole opens.
--
-- What differs is only what happens AFTER the code is proved — a ticket to
-- change a password, or a session — and that is code, not schema.
--
-- ── Why the table keeps its name ───────────────────────────────────────────
-- `password_reset_challenges` now holds sign-in challenges too, which is a
-- wart. Renaming it would be tidier and costs more than it is worth: G12 reads
-- each migration for the objects it creates and cannot see an `alter table …
-- rename to`, so the rename would make 0491 report as never having run, in a
-- guard that already carries two false alarms. The comment below is the fix
-- with the better ratio.
--
-- ── Why the rate limit is NOT scoped to the purpose ────────────────────────
-- Deliberate. The harm a limit exists to bound — an SMS the school pays for, a
-- phone made to buzz all afternoon by somebody who knows the number — is
-- identical whichever screen asked. Counting the two purposes separately would
-- hand an attacker six messages per quarter hour instead of three by alternating
-- between them. So the count stays on `destination` alone; only the EXPIRY of a
-- person's outstanding challenges is scoped, because starting a sign-in should
-- not silently kill a password reset somebody is halfway through.
-- =============================================================================

alter table public.password_reset_challenges
  add column if not exists purpose text not null default 'password_reset';

alter table public.password_reset_challenges
  drop constraint if exists password_reset_challenges_purpose_known;

alter table public.password_reset_challenges
  add constraint password_reset_challenges_purpose_known
  check (purpose in ('password_reset', 'sign_in'));

comment on table public.password_reset_challenges is
  'One authentication challenge: hashed code, hashed ticket, attempt count. '
  'Despite the name it serves BOTH purposes — see the purpose column (0493). '
  'Service role only: RLS is enabled with no policies on purpose (0491).';

comment on column public.password_reset_challenges.purpose is
  'password_reset = the code buys a ticket to set a new password. '
  'sign_in = the code mints a session. A challenge opened for one is never '
  'accepted by the other, so a code phished from a reset cannot be walked into '
  'a login.';

comment on column public.password_reset_challenges.ticket_hash is
  'Set on successful verification of a password_reset challenge, and spent by '
  'the password write. Always null on a sign_in challenge — that one mints a '
  'session instead, and has nothing to carry across a second round trip.';

/*
 * The rate-limit read is unchanged and still lands on this index: the count is
 * on `destination` alone, deliberately, so alternating purposes cannot buy a
 * second allowance. The purpose-scoped read is the expiry sweep, which is
 * narrow enough by user_id already.
 */
create index if not exists idx_password_reset_purpose
  on public.password_reset_challenges (user_id, purpose, created_at desc)
  where user_id is not null;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_id uuid;
begin
  /* Everything 0491 wrote must still read as a password reset. */
  if exists (select 1 from public.password_reset_challenges where purpose is null) then
    raise exception '0493: a challenge came through the backfill with no purpose';
  end if;

  /* A sign-in challenge must be storable. */
  insert into public.password_reset_challenges
    (user_id, channel, destination, code_hash, expires_at, purpose)
  values (null, 'sms', '0000000000', 'not-a-real-hash', now() + interval '10 minutes', 'sign_in')
  returning id into v_id;

  /* And the default must still be the older of the two, so anything written by
     code that predates this migration keeps meaning what it meant. */
  delete from public.password_reset_challenges where id = v_id;

  insert into public.password_reset_challenges
    (user_id, channel, destination, code_hash, expires_at)
  values (null, 'sms', '0000000001', 'not-a-real-hash', now() + interval '10 minutes')
  returning id into v_id;

  if (select purpose from public.password_reset_challenges where id = v_id) <> 'password_reset' then
    raise exception '0493: the default purpose is not password_reset';
  end if;

  /* A third purpose must be refused rather than stored. */
  begin
    insert into public.password_reset_challenges
      (user_id, channel, destination, code_hash, expires_at, purpose)
    values (null, 'sms', 'x', 'y', now(), 'unlock-the-safe');
    raise exception '0493: the purpose check constraint did not fire';
  exception
    when check_violation then null;
  end;

  delete from public.password_reset_challenges where id = v_id;

  raise notice '0493 OK: a challenge now says what it is for, and defaults to the old meaning';
end;
$$;
