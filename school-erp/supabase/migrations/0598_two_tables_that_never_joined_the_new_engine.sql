/*
  Two scope decisions that never became scoped policies.

  `npm run ci:scope` (G6, check 1) reports:

      ✗ 2 table(s) carry a scope decision but answer to the legacy engine
        alone: admission_portal_lookups, payment_gateways

  That check exists because `apply_tenant_rls` picks the policy shape by READING
  `iam.scope_map`. A migration that inserts its scope row *after* calling the
  helper gets the legacy single-engine shape and no complaint from anywhere —
  twenty tables had drifted into that state before 0073 went looking. The two
  below are the remainder, and they are not the same case as each other.

  ── admission_portal_lookups: a genuine miss ───────────────────────────────
  An ordinary school-scoped table (the abuse log behind the public enquiry
  form), decided as `admission.enquiries` with `school_col = school_id` and
  nothing narrower. Its four policies read

      school_id = current_school_id() and can_access('admissions', …)

  which isolates the tenant correctly — this was never a leak — but names only
  the legacy engine, so the table could never follow the others across the IAM
  cutover. Regenerated here, which is all it ever needed.

  ── payment_gateways: the decision was wrong, not the policies ─────────────
  This one must NOT be regenerated, and the guard's advice is actively dangerous
  here. The table holds merchant credentials — `payment_gateways.secrets` is the
  gateway's secret key — and its two policies are deliberately hand-written:

      payment_gateways_select   is_super_admin()
      payment_gateways_write    is_super_admin()

  Operator-owned on purpose. `src/types/database.ts` calls it "Operator-owned by
  RLS"; `features/fees/gateway-data.ts` reads it "through the definer function"
  rather than the table; `features/fees/actions.ts` records that the fee module
  "no longer read or write `payment_gateways` at all". Generating the standard
  school-scoped quartet would replace `is_super_admin()` with
  `school_id = current_school_id() and can_access('integrations', …)` and hand
  every tenant administrator direct read access to their own API secrets — a
  wider grant than the one the application deliberately gave up.

  So the fix is the bookkeeping, not the policies. `iam.scope_map.generated` is
  the column that records which tables the generator owns —
  `iam_scope_ungenerated()` filters on `where m.generated`, so clearing it is
  the declared way to say "these policies are hand-written and meant to be".
  The scope row itself stays: the resource path is still what the gateway screen
  authorises against, and deleting it would trip check 2 in the other direction.

  Neither table can narrow below school (no class, section, branch, department
  or owner column), so neither appears in that check's `leaky` set and no rows
  cross scope at cutover either way.
*/

/* ── The genuine miss: give it both engines ──────────────────────────────── */

select public.apply_tenant_rls('admission_portal_lookups', 'admissions');

/* ── The wrong decision: record that these policies are hand-written ─────── */

update iam.scope_map
   set generated = false,
       note = 'Merchant accounts and their credentials. Policies are HAND-WRITTEN '
              || 'is_super_admin() on purpose — operator-owned, and tenants read it '
              || 'only through the definer RPCs (see features/fees/gateway-data.ts). '
              || 'Not generated: the standard school-scoped shape would widen access '
              || 'to payment secrets. Read display names via payment_gateway_options.'
 where table_name = 'payment_gateways';

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
  Three claims, asserted here rather than left to the guard: the regenerated
  table really did get the dual-engine shape, the credentials table really did
  keep its operator-only policies, and the guard's own query is now empty.
*/
do $$
declare
  v_count int;
  v_bad   text;
begin
  -- 1. admission_portal_lookups now names both engines. The generated shape is
  --    recognised by `rls_enabled` appearing in the select policy's predicate,
  --    which is the same thing `iam_scope_ungenerated()` looks for.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename  = 'admission_portal_lookups'
       and policyname = 'admission_portal_lookups_select'
       and qual like '%rls_enabled%')
  then
    raise exception 'admission_portal_lookups did not get the generated policy shape';
  end if;

  -- 2. payment_gateways kept is_super_admin() and gained nothing wider. If a
  --    future hand-edit or a stray apply_tenant_rls call widens it, this fails.
  select count(*) into v_count
    from pg_policies
   where schemaname = 'public' and tablename = 'payment_gateways';

  select string_agg(policyname, ', ') into v_bad
    from pg_policies
   where schemaname = 'public'
     and tablename  = 'payment_gateways'
     and coalesce(qual, with_check) not ilike '%is_super_admin%';

  if v_count <> 2 or v_bad is not null then
    raise exception
      'payment_gateways policies changed: % policies, not-operator-only: %',
      v_count, coalesce(v_bad, 'none');
  end if;

  -- 3. And the question the guard actually asks now answers empty.
  select string_agg(table_name, ', ') into v_bad
    from public.iam_scope_ungenerated();

  if v_bad is not null then
    raise exception 'scope decisions still answering the legacy engine alone: %', v_bad;
  end if;
end $$;
