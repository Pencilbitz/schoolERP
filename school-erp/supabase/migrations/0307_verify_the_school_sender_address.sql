-- =============================================================================
-- 0307 — PROVE A SCHOOL CONTROLS THE ADDRESS IT SENDS AS.
--
-- 0304 made `schools.email` the From line on every message a school sends, and
-- put the field on a screen the school itself fills in. Which means a typo now
-- has consequences it did not have when the address was decorative: mail goes
-- out claiming to be from an address nobody owns, replies land nowhere, and
-- the first anybody hears of it is a parent saying they wrote back and got no
-- answer.
--
-- So the address gets proved. The application mails a one-time link to it, and
-- clicking that link is the proof — the only proof there is that somebody at
-- the school can actually READ what parents reply to.
--
-- ── What this does NOT prove ───────────────────────────────────────────────
-- That the provider will send AS the address. Those are different questions
-- with different answers: Gmail relays only as the account that authenticated
-- or an alias verified INSIDE that Gmail account, and nothing this application
-- does can change that. A school can be verified here and still have its From
-- line rewritten in transit. The screen has to say so, or the badge becomes a
-- promise the system cannot keep.
--
-- ── Why the token is hashed ────────────────────────────────────────────────
-- The row is readable by every admin of the school. A raw token sitting in it
-- is a link anybody with table access can follow — which would make the proof
-- "somebody at this school could read the database", not "somebody could read
-- the mailbox". Only the sha256 is stored; the raw value exists in the email
-- and nowhere else.
--
-- ── Why the address is stored beside the timestamp ─────────────────────────
-- `email_verified_for` is what makes the badge honest when the address CHANGES.
-- Without it, a school verifies `office@real.edu`, edits the field to something
-- else, and keeps a green tick over an address nobody has proved. The trigger
-- below clears the proof the moment the address stops matching, so the badge
-- can only ever refer to the address currently on the profile.
-- =============================================================================

alter table public.schools
  add column if not exists email_verified_at    timestamptz,
  add column if not exists email_verified_for   text,
  add column if not exists email_verify_hash    text,
  add column if not exists email_verify_expires timestamptz;

comment on column public.schools.email_verified_at is
  'When somebody last followed the link mailed to schools.email. Proves the mailbox is readable; proves NOTHING about whether the provider will relay as it. Cleared by trigger when the address changes. See 0307.';
comment on column public.schools.email_verified_for is
  'The address the proof refers to. The badge is only shown while this equals schools.email.';
comment on column public.schools.email_verify_hash is
  'sha256 of the outstanding one-time token, never the token itself. Null once used or expired.';

-- -----------------------------------------------------------------------------
-- Changing the address throws the proof away.
--
-- A BEFORE trigger rather than application code, because the profile screen is
-- not the only thing that can write this column — the platform console, a
-- future import, a support fix through SQL. Any of them editing the address and
-- leaving a stale tick behind would be showing a school a guarantee about an
-- address nobody checked.
-- -----------------------------------------------------------------------------
create or replace function public.clear_sender_proof_on_change()
returns trigger
language plpgsql
as $$
begin
  -- `is distinct from` rather than `<>`: either side may legitimately be null,
  -- and `null <> null` is null, which would let a school NULL its address and
  -- keep the badge.
  if new.email is distinct from old.email then
    new.email_verified_at    := null;
    new.email_verified_for   := null;
    new.email_verify_hash    := null;
    new.email_verify_expires := null;
  end if;
  return new;
end $$;

drop trigger if exists schools_clear_sender_proof on public.schools;
create trigger schools_clear_sender_proof
  before update of email on public.schools
  for each row
  execute function public.clear_sender_proof_on_change();

-- -----------------------------------------------------------------------------
-- Verification — the trigger must actually fire.
--
-- Written against an existing school and put straight back, for the reason
-- recorded in 0146: a throwaway school is seeded a chart of fee heads that 0126
-- forbids deleting, and the probe school is then stranded.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   uuid;
  v_email    text;
  v_verified timestamptz;
  v_still    timestamptz;
begin
  select id, email into v_school, v_email
    from public.schools order by created_at limit 1;

  if v_school is null then
    raise notice '0307: no school to probe against; trigger installed unverified.';
    return;
  end if;

  -- Plant a proof, then change the address out from under it.
  update public.schools
     set email_verified_at  = now(),
         email_verified_for = coalesce(v_email, 'zz-0307@example.invalid'),
         email              = coalesce(v_email, 'zz-0307@example.invalid')
   where id = v_school;

  select email_verified_at into v_verified from public.schools where id = v_school;
  if v_verified is null then
    update public.schools set email = v_email where id = v_school;
    raise exception '0307: the proof could not be planted; the probe cannot test anything.';
  end if;

  update public.schools set email = 'zz-0307-different@example.invalid' where id = v_school;
  select email_verified_at into v_still from public.schools where id = v_school;

  -- Put the school back exactly as it was, whichever way the probe went. The
  -- update itself re-fires the trigger and clears the proof, which is correct:
  -- nothing was ever really verified here.
  update public.schools
     set email              = v_email,
         email_verified_at  = null,
         email_verified_for = null
   where id = v_school;

  if v_still is not null then
    raise exception
      '0307: the address changed and the proof survived. A school can show a tick over an unverified address.';
  end if;

  raise notice '0307: verified — changing the sender address clears its proof.';
end $$;
