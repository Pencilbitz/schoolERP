-- =============================================================================
-- 0153 — THE PANEL'S OWN HOSTNAMES ARE NOT FOR SALE.
--
-- `schools.subdomain` is a tenant's vanity host: `acme.eduorbiq.com` resolves
-- to the school "acme". 0010 forbade nine names that must never resolve to a
-- tenant — `www`, `api`, `app`, `admin`, `super`, `auth`, `static`, `assets`,
-- `mail`.
--
-- Two are missing, and both are the platform console's own:
--
--   * `console` — the application has refused it since the console was built
--     (`RESERVED_SUBDOMAINS` in features/platform/tenants/schema.ts), but the
--     database never has. The comment on that constant claims it "mirrors the
--     check constraint in 0010"; it did not, and a subdomain arriving from
--     anywhere other than that one form would have been accepted.
--   * `master` — the panel moved to `/master` on 2026-08-21. Nothing reserved
--     it, because it did not exist as a name until that day.
--
-- ── Why this is worth a migration ──────────────────────────────────────────
-- Not because a school would ask for `master.eduorbiq.com` on purpose. Because
-- the host is how this deployment decides which tenant a request belongs to
-- (`school_by_subdomain`), and a tenant sitting on a name the platform also
-- answers on is the sort of ambiguity that is discovered during an incident
-- rather than before one.
--
-- ── Why not `not valid` ────────────────────────────────────────────────────
-- The check below raises if any school already holds either name, so the
-- constraint goes on validated. A school that somehow holds one has to be
-- renamed deliberately — grandfathering it in would preserve exactly the
-- ambiguity this closes.
-- =============================================================================

do $$
declare
  v_offender text;
begin
  select subdomain into v_offender
  from public.schools
  where lower(subdomain) in ('console', 'master')
  limit 1;

  if v_offender is not null then
    raise exception
      'Subdomain % is now reserved for the platform console. Move that school before running 0153.',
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
      -- Added by 0153. Keep in step with RESERVED_SUBDOMAINS in
      -- features/platform/tenants/schema.ts — the two lists are meant to be the
      -- same list, and drifted once already.
      'console', 'master'
    )
  )
);

-- -----------------------------------------------------------------------------
-- Round trip. A constraint that exists is not a constraint that fires, and the
-- interesting failure here is a predicate that accepts everything — or one that
-- is now so strict it rejects the vanity hosts every tenant already uses. Both
-- directions are checked, and the school is put back exactly as it was found.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_before  text;
  v_name    text;
  v_blocked boolean;
begin
  select id, subdomain into v_school, v_before
    from public.schools order by created_at limit 1;

  if v_school is null then
    raise notice '0153: no school to probe against; constraint installed unverified.';
    return;
  end if;

  foreach v_name in array array['console', 'master']
  loop
    v_blocked := false;
    begin
      update public.schools set subdomain = v_name where id = v_school;
    exception
      when check_violation then v_blocked := true;
    end;

    if not v_blocked then
      update public.schools set subdomain = v_before where id = v_school;
      raise exception '0153: the subdomain "%" was accepted. The constraint did not take.', v_name;
    end if;
  end loop;

  -- The control: a name that is NOT reserved must still be allowed, or this
  -- migration has broken every tenant's vanity host rather than reserving two.
  v_blocked := false;
  begin
    update public.schools set subdomain = 'zz-0153-probe' where id = v_school;
  exception
    when check_violation then v_blocked := true;
  end;

  update public.schools set subdomain = v_before where id = v_school;

  if v_blocked then
    raise exception '0153: an ordinary subdomain was refused. The pattern is now too strict.';
  end if;

  raise notice '0153 verified: console and master refused, ordinary names still accepted.';
end $$;
