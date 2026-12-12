# SchoolRadar repository

Two parts. Work from inside the one you are changing.

- `school-erp/`: the web ERP (Next.js + Supabase). Run `npm`, `node scripts/…`
  and the Supabase CLI from `school-erp/`; its `.env.local` lives there.
  `school-erp/CLAUDE.md` applies.
- `school-erp-app/`: the Flutter app, a client of `school-erp/`'s APIs. Grep
  `school-erp-app/` before changing a `my_*` portal function in
  `school-erp/supabase/migrations`.

The CRM is a different repository (`eduorbiq-crm`) with a different database.
Never commit keys: no `.env*`, `*.pem`, keystores or `key.properties`.

New functions in `public` are callable only by `postgres` and `service_role`
(migration 0719). A migration that adds a function the app calls or a policy
uses must grant it in the same migration, or callers get "permission denied":
`grant execute on function public.my_fn(uuid) to authenticated;` (add `anon`
for signed-out pages). `create or replace` keeps grants; drop and create does
not, so grant again. Trigger functions need no grant.

@school-erp/AGENTS.md
