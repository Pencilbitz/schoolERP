-- Supabase's advisor flagged pg_trgm, btree_gist and pg_net as installed in
-- `public` (lint 0014): their functions and operators sat beside the app's own,
-- exposed through the API and able to shadow or be shadowed by them.
--
-- pg_trgm and btree_gist are relocatable. Indexes, exclusion constraints and
-- views hold their operators and classes by OID, so they keep working; no
-- function here names a pg_trgm or btree_gist object, and every role that runs
-- migrations or API requests already has `extensions` on its search_path.
--
-- pg_net is not relocatable, so it is dropped and created again in
-- `extensions`. Its objects still live in the `net` schema, under the same
-- names, so dispatch_sweep_now() and sweep_alerts_by_school(), which call
-- net.http_post by name, are unaffected; the issue_pg_net_access event trigger
-- grants net.http_get/http_post again as before. The request queue was empty;
-- the old response log (kept six hours by pg_net) is not carried over.

alter extension pg_trgm set schema extensions;
alter extension btree_gist set schema extensions;

drop extension pg_net;
create extension pg_net with schema extensions;
