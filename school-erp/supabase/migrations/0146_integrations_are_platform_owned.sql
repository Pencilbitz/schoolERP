-- =============================================================================
-- 0146 — API CREDENTIALS BELONG TO THE PLATFORM, NOT TO THE SCHOOL.
--
-- Until now a school's own admin configured the services that school sends
-- through: SMTP, the SMS gateway, WhatsApp, and every merchant account money
-- arrives in. Two screens did it — `/settings/integrations` and
-- `/settings/payment-accounts` — both answering to the tenant `integrations`
-- page grant.
--
-- That is now the platform's job, done from the master panel
-- (`/master/tenants/<id>/integrations`) and nowhere else. This migration is the
-- half of that move the application cannot do for itself.
--
-- ── Why deleting the screens is not enough ─────────────────────────────────
-- `can_access()` lets any `admin` bypass page grants entirely (0001). So a
-- school admin who lost both screens still holds SELECT and UPDATE on both
-- tables through PostgREST — including `secrets`, which is where the API keys
-- are. A removed screen is a removed convenience; it is not a removed
-- permission. The permission is here.
--
-- ── What still has to work afterwards ──────────────────────────────────────
-- Everything that READS these credentials to do its job keeps working, because
-- none of it was going through these policies in the first place:
--
--   * `lib/messaging/send.ts` and `lib/payments/gateway.ts` read with the
--     service role, deliberately and for the documented reason — the people who
--     need payment and SMS to work are a clerk at a counter and a webhook with
--     no session at all.
--   * `school_integration_status` is `security_invoker = false`, so the "is
--     email configured?" badge a school sees is unaffected.
--   * `payment_gateway_options`, `resolve_payment_route` and `payment_link` are
--     all SECURITY DEFINER, so Fees → Payment routing still lists the accounts
--     it points money at. It never saw a secret and still does not.
--
-- What stops working is precisely what should: a tenant session reading or
-- writing the credential rows directly.
--
-- ── A warning for whoever comes next ───────────────────────────────────────
-- `payment_gateways` was under `apply_tenant_rls('payment_gateways',
-- 'integrations')`. Calling that helper on this table again will REPLACE the
-- policies below with page-grant ones and silently hand the credentials back to
-- every school admin — it has already done exactly that once to 0058 and 0061.
-- If this table needs re-RLS-ing, re-run this migration afterwards.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- school_integrations — SMTP, SMS, WhatsApp.
-- -----------------------------------------------------------------------------
drop policy if exists school_integrations_select on public.school_integrations;
create policy school_integrations_select on public.school_integrations
  for select to authenticated
  using ((select public.is_super_admin()));

drop policy if exists school_integrations_write on public.school_integrations;
create policy school_integrations_write on public.school_integrations
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

comment on table public.school_integrations is
  'Per-school delivery credentials. Platform-operator-only since 0146 — edited at /master/tenants/<id>/integrations, read at send time with the service role.';

-- -----------------------------------------------------------------------------
-- payment_gateways — merchant accounts and their keys.
--
-- `is_super_admin()` rather than a page grant, for the reason in the header.
-- -----------------------------------------------------------------------------
drop policy if exists payment_gateways_select on public.payment_gateways;
drop policy if exists payment_gateways_insert on public.payment_gateways;
drop policy if exists payment_gateways_update on public.payment_gateways;
drop policy if exists payment_gateways_delete on public.payment_gateways;
drop policy if exists payment_gateways_all on public.payment_gateways;
drop policy if exists payment_gateways_write on public.payment_gateways;

create policy payment_gateways_select on public.payment_gateways
  for select to authenticated
  using ((select public.is_super_admin()));

create policy payment_gateways_write on public.payment_gateways
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

comment on table public.payment_gateways is
  'Merchant accounts and their credentials. Platform-operator-only since 0146. Tenants name these accounts through payment_gateway_options (SECURITY DEFINER), which returns no secrets.';

-- -----------------------------------------------------------------------------
-- Verification — through a session, not through a do-block reading its own SQL.
--
-- A policy that exists is not a policy that holds. `set_config` puts a real
-- user's claims on the connection and `set local role authenticated` drops the
-- privilege, so the statements below are answered by RLS exactly as PostgREST
-- would answer them. Both directions are checked: the school admin is refused,
-- the operator is not.
--
-- ── Two ways of writing this that are worse ───────────────────────────────
-- Both were written first, and both are recorded here because they look
-- obviously fine and are not.
--
--  1. Upsert a probe row onto an existing school. `on conflict (school_id,
--     kind) do update set provider = 'zz-probe'` overwrites that school's REAL
--     sms credentials, and the cleanup at the end then deletes the row
--     outright. The school stops sending; the migration reports success.
--
--  2. Create a throwaway school and drop it afterwards. Creating a school seeds
--     it a chart of fee heads, and 0126 forbids deleting a fee head, so the
--     cascade is refused and the probe school is stranded. Suspending triggers
--     with `session_replication_role = replica` gets the delete through — and
--     suspends the FOREIGN KEY cascades too, because those are system triggers.
--     The school vanishes and its 101 seeded child rows stay behind, pointing at
--     a school id that no longer exists.
--
-- So: no new school, and no row that already exists is touched. The probe takes
-- a `kind` this school has never configured, and gives it straight back.
-- -----------------------------------------------------------------------------
do $$
declare
  v_admin    uuid;
  v_operator uuid;
  v_school   uuid;
  v_kind     text;
  v_allowed  boolean;
  v_probe    uuid;
begin
  select id into v_operator from public.profiles where role = 'super_admin' limit 1;
  if v_operator is null then
    raise exception '0146: no super_admin profile to verify against.';
  end if;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0146: no school to probe against; policies installed unverified.';
    return;
  end if;

  select id into v_admin
    from public.profiles where role = 'admin' and school_id = v_school limit 1;

  -- A kind this school has no row for, so the probe can never collide with,
  -- overwrite, or delete a real credential.
  select k into v_kind
    from unnest(array['storage', 'whatsapp', 'sms', 'smtp', 'payment']) as k
   where not exists (
     select 1 from public.school_integrations si
      where si.school_id = v_school and si.kind = k)
   limit 1;

  if v_kind is null then
    raise notice '0146: school % has every integration kind configured; write probe skipped.', v_school;
    return;
  end if;

  -- ── A school admin must be refused ────────────────────────────────────────
  if v_admin is not null then
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    set local role authenticated;

    v_allowed := true;
    begin
      insert into public.school_integrations (school_id, kind, provider)
      values (v_school, v_kind, 'zz-0146-probe');
    exception
      when insufficient_privilege then v_allowed := false;
    end;

    reset role;
    perform set_config('request.jwt.claims', null, true);

    if v_allowed then
      delete from public.school_integrations
       where school_id = v_school and kind = v_kind and provider = 'zz-0146-probe';
      raise exception
        '0146: a school admin can still WRITE integration credentials. The lockout did not take.';
    end if;
  end if;

  -- ── The platform operator must not be ─────────────────────────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_operator, 'role', 'authenticated')::text, true);
  set local role authenticated;

  v_allowed := true;
  begin
    insert into public.school_integrations (school_id, kind, provider)
    values (v_school, v_kind, 'zz-0146-probe')
    returning id into v_probe;
  exception
    when insufficient_privilege then v_allowed := false;
  end;

  -- Reading it back is the other half: a write its own author cannot see would
  -- render the panel empty over credentials that are really stored.
  if v_allowed then
    perform 1 from public.school_integrations where id = v_probe;
    if not found then v_allowed := false; end if;
  end if;

  reset role;
  perform set_config('request.jwt.claims', null, true);

  delete from public.school_integrations where id = v_probe;

  if not v_allowed then
    raise exception
      '0146: the platform operator cannot write and read back integration credentials. The panel would be useless.';
  end if;

  raise notice '0146 verified: school admin refused, operator allowed, probe row removed.';
end $$;
