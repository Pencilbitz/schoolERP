-- =============================================================================
-- 0050 — The raw issuer really is granted to nobody
--
-- 0049 said `revoke all on function public.portal_issue_credential_raw(...)
-- from public` and believed that was the end of it. It was not. This project
-- carries the standard Supabase default privileges:
--
--     alter default privileges in schema public
--       grant execute on functions to anon, authenticated, service_role;
--
-- so a new function in `public` is granted to those roles DIRECTLY, not by way
-- of PUBLIC. Revoking from PUBLIC removed a grant that was not the one being
-- used, and `anon` kept its own.
--
-- Caught by asking rather than by reading: an anonymous call to the raw issuer
-- came back `P0001 That application was not found.` — the function's own
-- message, which means it ran. A refusal would have been `42501`.
--
-- What that hole was worth: the raw issuer takes an enquiry id and a school id
-- and asks no permission questions, so anyone with a valid enquiry uuid could
-- have issued themselves a working passcode to that family's application. A
-- uuid is not guessable, which is the only reason this was not immediately
-- exploitable — and "not guessable" is not an access control.
-- =============================================================================

revoke all on function public.portal_issue_credential_raw(uuid, uuid, uuid)
  from public, anon, authenticated;

-- Belt and braces for the two functions that DO have doors, in case the same
-- default privilege ever hands `anon` something it should not have. Both
-- re-derive their own checks internally, so this is defence in depth rather
-- than the only thing standing there.
revoke all on function public.portal_issue_credential(uuid) from public, anon;
grant execute on function public.portal_issue_credential(uuid) to authenticated;

revoke all on function public.portal_approve_enquiry(uuid) from public, anon;
grant execute on function public.portal_approve_enquiry(uuid) to authenticated;
