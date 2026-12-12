-- =============================================================================
-- 0663 — `erp` is the platform's address, not a school's.
--
-- `erp.schoolradar.in` is where the ERP is signed in to, and it is on the
-- Vercel project. But `erp` was not reserved, so `lib/tenant-host.ts` read it
-- as a tenant label, `resolveHostScope` found no school with that subdomain,
-- and every page there answered "No school at this address".
--
-- Reserved in the same change in all three places, as 0153 asks:
-- `lib/tenant-host.ts` RESERVED, `RESERVED_SUBDOMAINS` in the tenants schema,
-- and this constraint. Same list as 0153 plus `erp`.
-- =============================================================================

begin;

do $$
declare
  v_offender text;
begin
  select subdomain into v_offender
    from public.schools
   where lower(subdomain) = 'erp'
   limit 1;
  if v_offender is not null then
    raise exception
      'Subdomain % is now reserved for the platform. Move that school before running 0663.',
      v_offender;
  end if;
end $$;

alter table public.schools drop constraint if exists schools_subdomain_format;
alter table public.schools add constraint schools_subdomain_format check (
  subdomain is null
  or (
    subdomain ~ '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$'
    and subdomain not in (
      'www', 'api', 'app', 'admin', 'super', 'auth', 'static', 'assets', 'mail',
      'console', 'master', 'erp'
    )
  )
);

/* Self-verification: `erp` is refused, an ordinary name is not. */
do $$
declare
  v_school  uuid;
  v_before  text;
  v_blocked boolean := false;
begin
  select id, subdomain into v_school, v_before
    from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0663: no school to probe against; constraint installed unverified.';
    return;
  end if;

  begin
    update public.schools set subdomain = 'erp' where id = v_school;
  exception
    when check_violation then v_blocked := true;
  end;
  if not v_blocked then
    update public.schools set subdomain = v_before where id = v_school;
    raise exception '0663: the subdomain "erp" was accepted. The constraint did not take.';
  end if;

  v_blocked := false;
  begin
    update public.schools set subdomain = 'zz-0663-probe' where id = v_school;
  exception
    when check_violation then v_blocked := true;
  end;
  update public.schools set subdomain = v_before where id = v_school;
  if v_blocked then
    raise exception '0663: an ordinary subdomain was refused. The pattern is now too strict.';
  end if;
end $$;

commit;
