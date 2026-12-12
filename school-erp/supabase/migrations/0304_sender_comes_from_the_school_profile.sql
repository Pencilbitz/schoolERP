-- =============================================================================
-- 0304 — THE SENDER IS THE SCHOOL'S OWN PROFILE ADDRESS.
--
-- 0302 taught `school_integration_status` to report the address a school sends
-- as, resolving it the way the send path did at the time:
--
--     coalesce(config ->> 'from_email', schools.email)
--
-- That order has been inverted. One mail server is now shared by every tenant —
-- same host, same credentials, edited once in the master console — so the only
-- per-school part of sending is WHO IT COMES FROM, and that is asked for on
-- Settings → School profile, the one place the school itself can reach. The
-- operator no longer types a sender at all.
--
-- `senderIdentity()` in `lib/messaging/send.ts` therefore reads:
--
--     schools.email  ??  config ->> 'from_email'
--
-- and this view has to say the same thing. A view that disagrees with the send
-- path is worse than a view that says nothing: it is a screen confidently
-- showing a school an address its parents will never see.
--
-- ── Why the config fallback survives at all ────────────────────────────────
-- Tenants configured before the move have their sender in `config` and nothing
-- on their profile. Dropping the fallback would stop them sending on the day
-- this shipped, silently, with `skipped` rows nobody was watching for. It stays
-- until every school has filled its profile in.
--
-- ── What this view still must never carry ──────────────────────────────────
-- Host, port, username, sid — none of them. They are not credentials, but
-- together they are the map of somebody else's mail infrastructure, and they
-- are now the PLATFORM's rather than the school's. Two named fields only, for
-- the same reason 0302 named them: a key added to `config` later cannot then
-- widen this view by accident.
-- =============================================================================

create or replace view public.school_integration_status
with (security_invoker = false) as
  select
    i.school_id,
    i.kind,
    i.provider,
    i.is_enabled,
    i.is_verified,
    i.verified_at,
    -- Profile first. Null on every non-smtp row rather than a blank string, so
    -- a caller can tell "no sender" from "not a mail row".
    case
      when i.kind = 'smtp'
        then coalesce(nullif(trim(s.email), ''), nullif(trim(i.config ->> 'from_email'), ''))
    end as from_email,
    case
      when i.kind = 'smtp'
        then coalesce(s.name, nullif(trim(i.config ->> 'from_name'), ''))
    end as from_name
  from public.school_integrations i
  join public.schools s on s.id = i.school_id
  where i.school_id = public.current_school_id();

grant select on public.school_integration_status to authenticated;

comment on view public.school_integration_status is
  'What a tenant may know about its own delivery integrations: which channels exist, whether they are on and verified, and — for email — the address its mail goes out as, which it sets on its own school profile. Never credentials. See 0304.';

-- -----------------------------------------------------------------------------
-- Verification — the view and the send path must resolve the SAME address.
--
-- Read through a real session, because a view that exists is not a view a
-- tenant can read. The probe takes a kind the school has no row for and gives
-- it straight back, so no live credential is touched — same discipline as 0146
-- and 0302, and for the same reason: an upsert onto an existing row would
-- overwrite a school's working mail account and the cleanup would delete it.
-- -----------------------------------------------------------------------------
do $$
declare
  v_admin  uuid;
  v_school uuid;
  v_probe  uuid;
  v_view   text;
  v_expect text;
begin
  select p.school_id, p.id into v_school, v_admin
    from public.profiles p
    join public.schools s on s.id = p.school_id
   where p.role = 'admin' and p.school_id is not null
   order by s.created_at
   limit 1;

  if v_school is null then
    raise notice '0304: no school admin to verify against; view installed unverified.';
    return;
  end if;

  if exists (select 1 from public.school_integrations
              where school_id = v_school and kind = 'smtp') then
    raise notice '0304: school % already has an smtp row; read-back probe skipped.', v_school;
    return;
  end if;

  -- A config sender that is NOT the profile's, so the coalesce order is
  -- actually exercised. If the view returned this, the inversion did not take.
  insert into public.school_integrations (school_id, kind, provider, config)
  values (v_school, 'smtp', 'zz-0304-probe',
          jsonb_build_object('from_email', 'zz-0304-should-lose@example.invalid'))
  returning id into v_probe;

  select coalesce(nullif(trim(email), ''), 'zz-0304-should-lose@example.invalid')
    into v_expect
    from public.schools where id = v_school;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select from_email into v_view
    from public.school_integration_status where kind = 'smtp';

  reset role;
  perform set_config('request.jwt.claims', null, true);

  delete from public.school_integrations where id = v_probe;

  if v_view is distinct from v_expect then
    raise exception
      '0304: the view resolves the sender as % but the send path resolves it as %. They disagree.',
      coalesce(v_view, '<null>'), coalesce(v_expect, '<null>');
  end if;

  raise notice '0304: verified — the profile wins, sender resolves to %.', v_view;
end $$;
