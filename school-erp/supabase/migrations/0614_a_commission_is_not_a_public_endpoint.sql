/*
  0603's commission accrual answers the anon key.

  ── What is open ───────────────────────────────────────────────────────────
  `accrue_partner_commissions(date, uuid, uuid)` is SECURITY DEFINER and writes
  money — a share of each invoice, into `platform_partner_commissions`.
  Demonstrated against the live project with nothing but
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, the key that ships in the client bundle:

      POST /rest/v1/rpc/accrue_partner_commissions   ->  200

  Called with no arguments it accrues for EVERY partner and school, which is
  what the pg_cron job in `0617_the_month_prepares_itself.sql` relies on.

  ── Why 0603's revoke missed it ────────────────────────────────────────────
  0603 line 487 does the right thing by two of the three names:

      revoke all on function public.accrue_partner_commissions(date, uuid, uuid)
        from anon, authenticated;

  and the live ACL is

      =X/postgres | postgres=X/postgres | service_role=X/postgres

  The first entry has an EMPTY grantee, which in `pg_proc.proacl` means PUBLIC.
  Every role is a member of PUBLIC, so revoking `anon` and `authenticated` by
  name took nothing away: both still reach the function through the PUBLIC
  grant, and PostgREST exposes it to either key.

  This is the mirror of what 0597 fixed three hours earlier in the same
  afternoon. That one revoked `from public, authenticated` and left `anon`
  holding it; this one revokes `from anon, authenticated` and leaves PUBLIC
  holding it. The rule that survives both: **name all three** — `public`, `anon`
  and `authenticated` — because Supabase's default privileges grant the two
  roles BY NAME and a function also carries a PUBLIC grant of its own.

  ── Why this is a separate migration and not an edit to 0603 ───────────────
  0603 is already applied, so editing it would change nothing on this database
  and would silently diverge the file from what ran. The tables are untouched:
  `platform_partners`, `platform_partner_commissions` and
  `platform_partner_payouts` each grant `authenticated` the usual privileges and
  each has RLS enabled with a policy, which is the ordinary Supabase shape. Only
  the definer function needed closing, because a definer function is the one
  thing RLS does not apply to.

  ── Nothing legitimate loses access ───────────────────────────────────────
  Checked before writing. Three callers, none of them a signed-in user:

    · `src/app/api/billing/invoice-sweep/route.ts`      createAdminClient()
    · `src/features/platform/partners/actions.ts`       createAdminClient()
      (and behind `requireModule('partners', …)`, which is correct and was
       simply not in the path — PostgREST reaches the function directly)
    · the pg_cron job in 0617, which runs as the job owner

  `service_role` is re-granted explicitly so this file says out loud who may
  run it. `postgres` keeps it as owner.
*/

revoke all on function public.accrue_partner_commissions(date, uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.accrue_partner_commissions(date, uuid, uuid)
  to service_role;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
  Asserted here rather than left to G32, because the guard reads the migration
  text and this block reads the catalogue — and the whole defect was a revoke
  that looked right in the text.
*/
do $$
declare
  v_open text;
begin
  -- 1. Neither role, nor PUBLIC, may execute it any more. `has_function_privilege`
  --    resolves PUBLIC membership, so this is the question that was being
  --    answered wrongly by reading the revoke line.
  select string_agg(r.rolname, ', ' order by r.rolname) into v_open
    from (values ('anon'), ('authenticated')) as r(rolname)
   where has_function_privilege(
           r.rolname,
           'public.accrue_partner_commissions(date, uuid, uuid)',
           'EXECUTE');

  if v_open is not null then
    raise exception 'accrue_partner_commissions still executable by: %', v_open;
  end if;

  -- 2. And the sweep that is supposed to run it still can, or the platform
  --    quietly stops paying the people who introduced the schools.
  if not has_function_privilege(
       'service_role',
       'public.accrue_partner_commissions(date, uuid, uuid)',
       'EXECUTE')
  then
    raise exception 'service_role lost EXECUTE on accrue_partner_commissions';
  end if;
end $$;
