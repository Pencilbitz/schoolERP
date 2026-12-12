-- New functions in public start callable by no client role.
--
-- 0718 revoked execute from anon and authenticated on every definer function
-- they do not call, but Supabase's default privileges grant every new function
-- in public to anon, authenticated and (through PUBLIC) everyone, so each new
-- migration would quietly reopen it. From here a function postgres creates in
-- public is callable only by postgres and service_role (the secret key, the
-- server and cron). A migration that adds one a client calls, or that a policy
-- calls, grants it in the same migration:
--
--   grant execute on function public.my_fn(uuid) to authenticated;   -- signed in
--   grant execute on function public.my_fn(uuid) to anon;            -- signed-out pages too
--
-- create or replace on an existing function keeps its grants; drop and create
-- (a changed signature) does not, so re-grant after it. Trigger functions need
-- no grant.
--
-- The PUBLIC default can only be taken away for all schemas at once, so it is
-- given back in the other schemas postgres creates functions in (extensions, iam, part), which
-- keep working as before. Functions supabase_admin creates (extensions it
-- installs) are not affected.

alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema extensions, iam, part grant execute on functions to public;
