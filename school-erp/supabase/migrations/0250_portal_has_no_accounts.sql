-- =============================================================================
-- 0250 — The admission portal has no accounts
--
-- An applicant is not a user of this system, and this removes the apparatus
-- that pretended otherwise: a second credential store, parallel to the real one
-- in `guardian_accounts`, holding passcodes for people who are not yet anybody's
-- parent here.
--
-- ── Why it went ────────────────────────────────────────────────────────────
-- The public form never needed it. `portal_submit_enquiry` takes an application
-- from a stranger and always has — the acknowledgement says "No account is
-- needed" — so the passcode was only ever for coming BACK: to read a stage, or
-- to finish a form started on a bus. Both of those now have an answer that
-- costs the family nothing:
--
--   * reading a stage      `portal_enquiry_status`, and since 0247
--                          `portal_applications_by_phone` — the mobile number
--                          they applied with, no account
--   * finishing the form   `portal_update_enquiry` (0247), on the reference and
--                          the phone together
--
-- What is left is a login whose only remaining purpose was to exist. A school
-- issuing one had to write a passcode on a slip of paper and hand it over,
-- because nothing in this codebase can send a message; a parent holding one had
-- a second password for the same school, distinct from the parent-portal
-- password they get when the child is admitted, and no way to tell which of the
-- two a screen was asking for.
--
-- A username and a password are now created in exactly one place: when an
-- admission is CONFIRMED, the student record exists, and the family becomes a
-- school parent with a `guardian_accounts` row. One door, one credential.
--
-- ── What this deletes ──────────────────────────────────────────────────────
-- `admission_portal_credentials` holds bcrypt hashes and nothing recoverable,
-- and `admission_portal_sessions` holds twelve-hour tokens. There is no data
-- here that survives the feature — a hash of a passcode for a login that no
-- longer exists is not a record of anything. Nothing else in the schema reads
-- either table: checked against `pg_depend` and against every other function
-- body before this was written.
--
-- Message history is NOT touched. `message_log` rows with purpose
-- 'admission.login' stay exactly where they are — the school did send those, and
-- the mailbox still names the purpose. What goes is the ability to send another.
--
-- ── Approval stays; approval-by-passcode does not ──────────────────────────
-- `admission_settings.portal_requires_approval` is KEPT, and this is the one
-- thing in here worth reading twice.
--
-- Under the old design it gated a credential: submitting the form either minted
-- a passcode there and then, or waited for somebody in the office to press
-- Approve, which minted it instead. `portal_approve_enquiry` did the stage move
-- and the minting together, so the two looked like one act.
--
-- They were never one act. 0248 separates them: the gate now decides whether a
-- family may go on from the enquiry section of the public form to the
-- application section, and the school moving the record to Application IS the
-- approval. No credential is involved in any of that — the parent comes back on
-- their reference and their mobile number. So the setting survives with a
-- meaning it can actually keep, and only the function that welded it to a
-- passcode goes.
--
-- `portal_login_days` has no such second life. It was the lifetime of a login,
-- and there are no logins.
-- =============================================================================

-- Functions first: `portal_apply` calls `portal_issue_credential_raw`, and
-- dropping a table out from under a function that reads it leaves the function
-- in place and broken until somebody calls it.
drop function if exists public.portal_apply(uuid, jsonb, text);
drop function if exists public.portal_approve_enquiry(uuid);
drop function if exists public.portal_issue_credential(uuid);
drop function if exists public.portal_issue_credential_raw(uuid, uuid, uuid);
drop function if exists public.portal_my_application(text);
-- `portal_requires_approval(uuid)` is NOT dropped. It reads a column that
-- survives, and approval survives with it — see above.
drop function if exists public.portal_sign_in(uuid, text, text, text);
drop function if exists public.portal_sign_out(text);

-- Sessions before credentials: the session rows point at the credential they
-- were opened from.
drop table if exists public.admission_portal_sessions;
drop table if exists public.admission_portal_credentials;

-- Only the login's lifetime. `portal_requires_approval` stays — see above.
alter table public.admission_settings
  drop column if exists portal_login_days;
