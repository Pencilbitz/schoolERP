-- =============================================================================
-- 0492 — a login message goes out on the PLATFORM's DLT unless the school
--        has a registration of its own
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- 0309 shared one gateway ACCOUNT across every tenant and left the DLT identity
-- per school: "each school still needs two things of its own — a sender header,
-- registered on the DLT portal against the entity that owns the account". For
-- a fee reminder that is right. The parent should see their school's name.
--
-- For the messages that get somebody INTO the system it is a deadlock. A school
-- provisioned this morning has no header and no registration, so:
--
--   * `sendSms` skips with "This school has no SMS sender ID", and
--   * the only people who could fix that are the people who cannot sign in.
--
-- Every one of these is an authentication message. The password-reset code
-- added by 0491, the staff and parent login credentials, and the resets for
-- both. Until the school completes a DLT registration — days, in practice, and
-- an Indian statutory process — nobody at that school can recover a password by
-- any route except telephoning somebody who already has one.
--
-- ── Why these messages and not the rest ─────────────────────────────────────
-- Because of who they are FROM. A fee reminder is from the school and carries
-- its identity to a parent; a reset code is from the software, about an
-- account, and nothing about it is improved by wearing the school's header. So
-- the auth class sends under the platform's own entity, which is registered
-- once, by us, and covers every tenant from the moment it exists.
--
-- ── The override, and why it is one field and not a switch ──────────────────
-- A school that HAS its own DLT entity should use it: the header is its name in
-- a parent's message list, and some schools care about that on every message.
-- `auth_sms_sender_id` is that override. Null — the default, and what every
-- school starts with — means "use the platform's". A value means "use mine".
--
-- The presence of the value IS the switch, so there is no boolean to get out of
-- step with it. A school cannot end up with `use_own_dlt = true` and no header,
-- which is a state that sends nothing and reads as configured.
--
-- ── Why the template bag comes with it ──────────────────────────────────────
-- Not optional extra credit: under DLT a content template is registered by a
-- principal entity AGAINST a header. Using this school's header with the
-- platform's template id is a mismatch, and a mismatch is not refused — the
-- gateway accepts it, returns success, and the carrier drops the message. That
-- is the silent failure `lib/messaging` exists to make unspellable, so the
-- header and the ids it was registered with travel together or not at all.
--
-- Empty is correct and common: Spring Edge carries no template id in its send
-- call at all and matches on the body, so a school on the ordinary provider
-- needs the header and nothing else. The bag is read only for Kaleyra.
-- =============================================================================

alter table public.schools
  add column if not exists auth_sms_sender_id text,
  add column if not exists auth_sms_dlt_templates jsonb not null default '{}'::jsonb;

comment on column public.schools.auth_sms_sender_id is
  'This school''s OWN DLT header for login, OTP and password-reset SMS. Null (the default) means those go out on the platform''s header and templates, so a school with no DLT registration can still recover a password. See 0492.';

comment on column public.schools.auth_sms_dlt_templates is
  'The template ids registered against auth_sms_sender_id, keyed as config.dlt_templates is. Read only when auth_sms_sender_id is set, and only by Kaleyra — Spring Edge matches on the body and carries no id.';

/*
 * The same shape the profile form enforces, at the table.
 *
 * Three to eleven characters: six is the Indian DLT norm, and non-Indian routes
 * take alphanumeric headers up to eleven. A school on one of those must not be
 * refused by a rule written for a country it does not send in. Blank is not
 * allowed to be stored as `''` — that is a value that reads as an override and
 * sends as nothing, so it has to be null or a real header.
 */
alter table public.schools
  drop constraint if exists schools_auth_sms_sender_id_shape;

alter table public.schools
  add constraint schools_auth_sms_sender_id_shape
  check (auth_sms_sender_id is null or char_length(trim(auth_sms_sender_id)) between 3 and 11);

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_default jsonb;
begin
  /*
   * Every existing school must have come out of this migration on the
   * platform's DLT — that is the whole point, and a backfill that quietly set
   * something else would be invisible until a reset code failed to arrive.
   */
  if exists (select 1 from public.schools where auth_sms_sender_id is not null) then
    raise exception '0492: a school already carries an auth sender — the default was meant to be null';
  end if;

  select auth_sms_dlt_templates into v_default from public.schools limit 1;
  if v_default is distinct from '{}'::jsonb and v_default is not null then
    raise exception '0492: the template bag did not default to empty, it is %', v_default;
  end if;

  select id into v_school from public.schools limit 1;

  if v_school is not null then
    /* A header shorter than any gateway accepts must be refused, not stored. */
    begin
      update public.schools set auth_sms_sender_id = 'XX' where id = v_school;
      raise exception '0492: the sender-shape constraint did not fire';
    exception
      when check_violation then null;
    end;

    /* And a real one must go in and come back out. */
    update public.schools set auth_sms_sender_id = 'SRADAR' where id = v_school;

    if (select auth_sms_sender_id from public.schools where id = v_school) <> 'SRADAR' then
      raise exception '0492: the override did not store';
    end if;

    update public.schools set auth_sms_sender_id = null where id = v_school;
  end if;

  raise notice '0492 OK: every school defaults to the platform DLT, and an override is storable';
end;
$$;
