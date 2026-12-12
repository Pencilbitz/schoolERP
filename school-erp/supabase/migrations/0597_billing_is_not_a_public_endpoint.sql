/*
  Six SECURITY DEFINER functions that a stranger could run.

  ── What was open ──────────────────────────────────────────────────────────
  Three of them answered the ANON key — the one published in the client bundle,
  readable by anybody who opens the site. Demonstrated against the live project
  with nothing but that key:

      POST /rest/v1/rpc/generate_due_invoices   ->  200
      POST /rest/v1/rpc/generate_po_invoices    ->  200

  Both take `p_school uuid default null`, and both read null as EVERY SCHOOL
  (`where ... and (p_school is null or ss.school_id = p_school)`). So an
  unauthenticated request could raise platform billing invoices across the whole
  estate. `complete_application_provisioning` carried the same grant and tags a
  school code to a purchase order.

  The other three were open to any signed-in user of any tenant, and take the
  school as an argument rather than deriving it from the session — so a user of
  school A could name school B:

      normalise_class_schedule_mappings   writes B's transport instalment map
      seed_template_merge_fields_0566     writes B's template merge fields
      transport_fee_head_name             reads  B's transport fee head name

  ── Why the application's own guard did not stop it ────────────────────────
  It is not in the path. `features/platform/onboarding/actions.ts` does check
  `requireModule('billing', 'create')` before every one of these, and that check
  is correct — but PostgREST exposes `public` functions directly, so
  `/rest/v1/rpc/<name>` never runs a line of our server actions. The grant is
  the only thing standing there.

  ── Why the previous revoke missed ─────────────────────────────────────────
  0588 already tried, on one of them:

      revoke all on function public.generate_due_invoices(date, uuid)
        from public, authenticated;

  Supabase's default privileges grant EXECUTE to `anon`, `authenticated` AND
  `service_role` BY NAME, not through `PUBLIC`. So `from public` removes nothing
  that was ever there, and naming only `authenticated` leaves `anon` holding the
  grant — which is precisely the hole the two 200s above came through. The
  mirror-image mistake is just as easy: 0558 and 0566 revoked `from public, anon`
  and left `authenticated`.

  Every revoke below therefore names all three. `scripts/ci/sharding-seam.mjs`
  deliberately does NOT parse revokes — its header records that the attempt
  under-reported five functions that are still callable today — so the six are
  added to that guard's hand-written `revoked` list instead, carrying this
  explanation and the ACL check it asks for. The verification block at the foot
  of this file is what actually holds the database to it.

  ── Why revoke and not `assert_tenant` ────────────────────────────────────
  G32's standing advice is to add `perform public.assert_tenant(p_school)`, and
  for a function a tenant user is MEANT to call that is the right fix. None of
  these six is. Checked before writing this:

    * The three billing/onboarding functions have exactly one caller each, and
      all three go through `createAdminClient()` — the service role. An
      `assert_tenant` would refuse the cron that is supposed to run them, since
      a service-role call has no tenant session to assert.
    * The other three have NO application caller at all. They are reached only
      from inside other SECURITY DEFINER functions, where the privilege check is
      made against the owner rather than the caller, so revoking the caller's
      grant cannot break them. `seed_template_merge_fields_0566` is called by
      `seed_template_merge_fields` (itself definer); the remaining two are left
      over from migration-time backfills and are called by nothing.

  Nothing is re-granted to `authenticated` or `anon`. `service_role` keeps the
  three the application actually calls, and is named explicitly rather than left
  to a default privilege, so this file says out loud who may run them.
*/

/* ── Platform billing and onboarding: service role only ──────────────────── */

revoke all on function public.generate_due_invoices(date, uuid)
  from public, anon, authenticated;
grant execute on function public.generate_due_invoices(date, uuid)
  to service_role;

revoke all on function public.generate_po_invoices(date, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.generate_po_invoices(date, uuid, uuid)
  to service_role;

revoke all on function public.complete_application_provisioning(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.complete_application_provisioning(uuid, uuid, uuid)
  to service_role;

/* ── Three with no application caller: nobody but the owner ──────────────── */

revoke all on function public.normalise_class_schedule_mappings(uuid, jsonb)
  from public, anon, authenticated;

revoke all on function public.seed_template_merge_fields_0566(uuid)
  from public, anon, authenticated;

revoke all on function public.transport_fee_head_name(uuid)
  from public, anon, authenticated;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
  Asserted here rather than left to the guard, because the guard reads this
  repository and this block reads the database. A revoke that named the wrong
  signature would be silently accepted by Postgres and would leave the hole
  open; this refuses to apply instead.
*/
do $$
declare
  v_leaked text;
begin
  select string_agg(format('%s(%s) still open to %s',
                           p.proname,
                           pg_get_function_identity_arguments(p.oid),
                           r.rolname),
                    '; ' order by p.proname)
    into v_leaked
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   cross join (values ('anon'), ('authenticated')) as r(rolname)
   where n.nspname = 'public'
     and p.proname in ('generate_due_invoices',
                       'generate_po_invoices',
                       'complete_application_provisioning',
                       'normalise_class_schedule_mappings',
                       'seed_template_merge_fields_0566',
                       'transport_fee_head_name')
     and has_function_privilege(r.rolname, p.oid, 'EXECUTE');

  if v_leaked is not null then
    raise exception 'EXECUTE not fully revoked: %', v_leaked;
  end if;

  -- And the three the application calls must still be runnable by the role that
  -- calls them, or the billing cron fails closed and silently stops invoicing.
  if not has_function_privilege('service_role',
        'public.generate_due_invoices(date, uuid)', 'EXECUTE')
     or not has_function_privilege('service_role',
        'public.generate_po_invoices(date, uuid, uuid)', 'EXECUTE')
     or not has_function_privilege('service_role',
        'public.complete_application_provisioning(uuid, uuid, uuid)', 'EXECUTE')
  then
    raise exception 'service_role lost EXECUTE on a function the application calls';
  end if;
end $$;
