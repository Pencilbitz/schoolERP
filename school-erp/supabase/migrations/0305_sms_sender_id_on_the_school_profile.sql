-- =============================================================================
-- 0305 — THE SMS SENDER ID BELONGS TO THE SCHOOL, NOT TO THE GATEWAY ROW.
--
-- 0304 moved the email sender onto the school's own profile, for the reason
-- that one mail server now serves every tenant: the credentials are the
-- platform's, and the only per-school part of a message is who it comes from.
-- The SMS gateway is in exactly the same position — one account, one API key,
-- edited once in the master console — and its `config ->> 'sender_id'` was the
-- one genuinely per-school value trapped inside a row no school admin may read.
--
-- So it moves to `schools.sms_sender_id`, beside `schools.email`, and the same
-- screen asks for both.
--
-- ── What a sender ID actually is ───────────────────────────────────────────
-- Not free text, and this is the part that surprises people. On an Indian route
-- a sender ID is a six-character header REGISTERED ON THE DLT PORTAL against
-- the entity that owns the gateway account. A school may type anything here;
-- the carrier will deliver only what is registered, and it drops the rest
-- WITHOUT TELLING ANYBODY — no bounce, no error from the gateway, just messages
-- that never arrive. That is why the column is only checked for shape, and why
-- the screen that offers it has to say where a real one comes from.
--
-- Six characters is the DLT norm; the bound is 3..11 because non-Indian routes
-- allow alphanumeric headers up to eleven, and a school on one of those must
-- not be refused by a check written for a country it does not send in.
--
-- ── Why nullable, and why no backfill from `school_integrations` ───────────
-- Nullable because a school that has never sent an SMS has no sender ID and
-- inventing one would be worse than the blank. No backfill because
-- `send.ts` reads `schools.sms_sender_id ?? config.sender_id` — the gateway
-- row stays the fallback, so every tenant configured before today keeps sending
-- on its existing header until somebody fills the profile in. A backfill would
-- copy the value and then have two places to keep in step, which is the exact
-- problem this migration exists to remove.
-- =============================================================================

alter table public.schools
  add column if not exists sms_sender_id text;

comment on column public.schools.sms_sender_id is
  'The header this school''s SMS goes out as, set on Settings → School profile. Must be registered on the DLT portal against the gateway account''s entity or the carrier drops the message silently. Falls back to school_integrations.config->>sender_id. See 0305.';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'schools_sms_sender_id_shape'
  ) then
    alter table public.schools
      add constraint schools_sms_sender_id_shape
      check (
        sms_sender_id is null
        or (char_length(btrim(sms_sender_id)) between 3 and 11)
      );
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Verification — the column accepts a real header and refuses a silly one.
--
-- Written against a school that already exists and put straight back, for the
-- reason recorded in 0146: creating a throwaway school seeds it a chart of fee
-- heads that 0126 forbids deleting, and the probe school is then stranded.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_before text;
  v_refused boolean := false;
begin
  select id, sms_sender_id into v_school, v_before
    from public.schools order by created_at limit 1;

  if v_school is null then
    raise notice '0305: no school to probe against; column added unverified.';
    return;
  end if;

  -- A registered-looking six-character header must be accepted.
  update public.schools set sms_sender_id = 'ZZPROB' where id = v_school;

  -- Twelve characters is past every route's limit and must not be.
  begin
    update public.schools set sms_sender_id = 'ZZPROBETOOLONG' where id = v_school;
  exception
    when check_violation then v_refused := true;
  end;

  -- Put the school back exactly as it was, whichever way the probe went.
  update public.schools set sms_sender_id = v_before where id = v_school;

  if not v_refused then
    raise exception
      '0305: an over-long sender ID was accepted. The shape check did not take.';
  end if;

  raise notice '0305: verified — sender ID column accepts 3..11 characters and refuses more.';
end $$;
