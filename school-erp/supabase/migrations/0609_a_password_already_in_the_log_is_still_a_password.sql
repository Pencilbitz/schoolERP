-- =============================================================================
-- 0609 — a password already in the log is still a password
--
-- ── What is in the table ────────────────────────────────────────────────────
-- `message_log.preview` holds the first line of what was sent, redacted. For
-- every credential message the school has ever sent, that line is
--
--     "Dear Parent, your school portal login for DEMO is 9840022317 and
--      password is mkqr4783"
--
-- in full. `redact()` in `lib/messaging/send.ts` masks a run of eight or more
-- CAPITALS and digits; `generatePassword()` mints four lowercase letters and
-- four digits, which that pattern cannot match, and `sendParentCredentials`
-- did not pass `secret: true`. So the password was legible to every member of
-- the school holding the `communication` module, to anybody who exported the
-- log to a spreadsheet, and — because the phone's Messages screen prints
-- `preview` verbatim under a "Copy the message" button — to anybody holding an
-- unlocked family phone.
--
-- The application has been fixed at both ends: `send.ts` writes no preview for
-- these purposes, and the portal withholds the wording of any row that has
-- one. Neither reaches the rows ALREADY written, and those are the ones whose
-- passwords are still current — a portal password is not rotated on a
-- schedule, so a credential SMS from eight months ago is a working login
-- today.
--
-- ── Why the ROW is kept ─────────────────────────────────────────────────────
-- "Credentials went to this number at 10:04 on the 14th" is the whole point of
-- the log and the only place that answer exists. A family that did not ask for
-- a password reset needs to be able to see that one happened, and the office
-- needs to be able to prove the sheet went out. It is the CONTENT that is
-- dropped, and only the content: channel, purpose, recipient, status, error and
-- timestamp are untouched.
--
-- ── Why the purposes are named ──────────────────────────────────────────────
-- The same argument the two application-side copies make, and this list is
-- the third place it is written: a substring match on 'login' or 'password'
-- would swallow `fee.reminder` the day somebody renames it, and would miss
-- `admission.credentials` entirely. Keep it in step with `SECRET_PURPOSES` in
-- `src/lib/messaging/secret-purposes.ts`, which is now the single list both
-- the sender and the portal read.
--
-- ── Why this is not reversible, and why that is correct ─────────────────────
-- There is no `down`. The point of the statement is that the plaintext stops
-- existing; a migration that could put it back would be a copy of it. Anybody
-- who needs to know what a credential message SAID has the template.
-- =============================================================================

begin;

update public.message_log
   set preview = null
 where purpose in (
         -- Portal credentials, per surface.
         'parent.login',
         'parent.password_reset',
         'student.login',
         'admission.login',
         'admission.credentials',
         -- Staff credentials, from the credential desk. Just as much a working
         -- password, and they reach the family portal too: `my_message_history`
         -- matches `recipient_profile_id` before it looks at any address, so a
         -- teacher who is also a parent at the school read her own password SMS
         -- inside the family portal's window.
         'staff.login',
         'staff.password_reset',
         -- The one-time codes. Short-lived, and a live six-digit code sat on a
         -- family's Messages screen for as long as the row stayed in the
         -- window — which is longer than the code's own validity in any school
         -- that sends few messages.
         'auth.password_reset_code',
         'auth.sign_in_code'
       )
   and preview is not null;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * Runs as the OWNER, so it sees every tenant's rows — which is the point: this
 * is a platform-wide scrub and a per-school check would prove nothing about the
 * school nobody looked at.
 *
 * The second half is the one worth having. Asserting "no credential row has a
 * preview" only proves the UPDATE ran; asserting that non-credential rows still
 * have theirs proves the `where` clause did not take the whole column with it,
 * which is the way this statement could go wrong and still look successful.
 */
do $$
declare
  v_secret_left bigint;
  v_kept        bigint;
  v_rows        bigint;
begin
  select count(*) into v_secret_left
    from public.message_log
   where purpose in (
           'parent.login', 'parent.password_reset', 'student.login',
           'admission.login', 'admission.credentials',
           'staff.login', 'staff.password_reset',
           'auth.password_reset_code', 'auth.sign_in_code'
         )
     and preview is not null;

  if v_secret_left > 0 then
    raise exception '0609: % credential row(s) still carry their wording', v_secret_left;
  end if;

  select count(*) into v_rows from public.message_log;
  select count(*) into v_kept from public.message_log where preview is not null;

  -- Only meaningful on a database that has sent anything at all. A fresh
  -- tenant has no log, and an empty table must not fail a scrub.
  if v_rows > 0 and v_kept = 0 and exists (
    select 1 from public.message_log
     where purpose is null
        or purpose not in (
             'parent.login', 'parent.password_reset', 'student.login',
             'admission.login', 'admission.credentials',
             'staff.login', 'staff.password_reset',
             'auth.password_reset_code', 'auth.sign_in_code'
           )
  ) then
    raise exception
      '0609: every preview in the log is gone — the where clause was too wide';
  end if;

  raise notice '0609 ok — no credential message in the log carries its wording (% previews kept)', v_kept;
end $$;

commit;
