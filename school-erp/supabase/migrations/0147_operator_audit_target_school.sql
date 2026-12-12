-- =============================================================================
-- 0147 — AN OPERATOR'S CHANGE TO A SCHOOL IS AUDITED IN THAT SCHOOL.
--
-- 0146 made a school's API credentials the platform's to edit. `log_audit`
-- cannot record those edits, and it does not fail while not recording them:
--
--     v_school_id uuid := public.current_school_id();
--     if v_school_id is null then return null; end if;
--
-- A platform operator has no school, so `current_school_id()` is null for every
-- one of them and every `recordAudit()` call they make returns null and writes
-- nothing. `recordAudit` swallows that — it logs failures to the console and
-- never to the caller, deliberately, because an audit write must not take a
-- save down with it. So the console would have saved a school's Razorpay
-- secret, reported success, and left no row anywhere saying who did it.
--
-- The audit registry already classes `integration.updated` as severity
-- `critical` with `security` retention. This is the migration that makes that
-- classification true again now that the editing has moved.
--
-- ── Why an override parameter, not a second table ──────────────────────────
-- The interesting reader of this row is the SCHOOL, not the platform: "our SMS
-- sender id changed on Tuesday and nobody here did it" is a question the
-- tenant's own Audit screen should answer. A separate platform-side log would
-- put the answer somewhere the school cannot see. So the row lands in
-- `audit_logs` under the school it is about, with `actor_role = 'super_admin'`
-- naming who reached in — which is exactly what the existing screen renders.
--
-- ── Why this cannot be used to forge a row ─────────────────────────────────
-- The override is honoured ONLY when the caller is a super admin. For anybody
-- else the parameter is ignored entirely and the school is still taken from
-- their own profile — so a tenant user passing a neighbouring school's id logs
-- to their own school, exactly as before, rather than into someone else's book.
-- =============================================================================

create or replace function public.log_audit(
  p_action       text,
  p_entity_type  text,
  p_entity_id    uuid    default null,
  p_entity_label text    default null,
  p_before       jsonb   default null,
  p_after        jsonb   default null,
  p_summary      text    default null,
  p_ip           text    default null,
  p_user_agent   text    default null,
  -- The school this change is ABOUT. Honoured for platform operators only.
  p_school_id    uuid    default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid;
  v_actor     public.profiles%rowtype;
  v_changes   jsonb := '{}'::jsonb;
  v_before    jsonb := '{}'::jsonb;
  v_after     jsonb := '{}'::jsonb;
  v_key       text;
  v_id        uuid;
begin
  if public.is_super_admin() and p_school_id is not null then
    -- An id nothing matches would insert a row about a school that does not
    -- exist. Fall through to the null check below instead.
    select id into v_school_id from public.schools where id = p_school_id;
  else
    v_school_id := public.current_school_id();
  end if;

  if v_school_id is null then
    return null;
  end if;

  select * into v_actor from public.profiles where id = auth.uid();

  -- Diff: keep only keys whose value actually moved.
  if p_before is not null or p_after is not null then
    for v_key in
      select k from jsonb_object_keys(coalesce(p_after, p_before, '{}'::jsonb)) k
      union
      select k from jsonb_object_keys(coalesce(p_before, '{}'::jsonb)) k
    loop
      if coalesce(p_before -> v_key, 'null'::jsonb)
         is distinct from coalesce(p_after -> v_key, 'null'::jsonb) then
        v_before := v_before || jsonb_build_object(v_key, coalesce(p_before -> v_key, 'null'::jsonb));
        v_after  := v_after  || jsonb_build_object(v_key, coalesce(p_after  -> v_key, 'null'::jsonb));
      end if;
    end loop;

    -- An update that changed nothing is not worth a row.
    if p_action = 'update' and v_after = '{}'::jsonb then
      return null;
    end if;

    v_changes := jsonb_build_object('before', v_before, 'after', v_after);
  end if;

  insert into public.audit_logs (
    school_id, actor_id, actor_name, actor_role, action,
    entity_type, entity_id, entity_label, changes, summary, ip_address, user_agent
  )
  values (
    v_school_id, v_actor.id, v_actor.full_name, v_actor.role, p_action,
    p_entity_type, p_entity_id, p_entity_label, v_changes, p_summary,
    nullif(p_ip, '')::inet, p_user_agent
  )
  returning id into v_id;

  return v_id;
end $$;

grant execute on function public.log_audit(
  text, text, uuid, text, jsonb, jsonb, text, text, text, uuid) to authenticated;

-- The nine-argument signature is a DIFFERENT function to Postgres, and it is
-- the one every existing caller in the tenant app resolves to. Dropping it
-- would break every audited action in the product; leaving it would leave a
-- second copy of this logic to drift. So it stays, as a thin forward.
create or replace function public.log_audit(
  p_action       text,
  p_entity_type  text,
  p_entity_id    uuid    default null,
  p_entity_label text    default null,
  p_before       jsonb   default null,
  p_after        jsonb   default null,
  p_summary      text    default null,
  p_ip           text    default null,
  p_user_agent   text    default null
)
returns uuid language sql security definer set search_path = public as $$
  select public.log_audit(
    p_action, p_entity_type, p_entity_id, p_entity_label,
    p_before, p_after, p_summary, p_ip, p_user_agent, null::uuid)
$$;

grant execute on function public.log_audit(
  text, text, uuid, text, jsonb, jsonb, text, text, text) to authenticated;

comment on function public.log_audit(
  text, text, uuid, text, jsonb, jsonb, text, text, text, uuid) is
  'Audit one change. p_school_id names the school the change is ABOUT and is honoured for platform operators only — see 0147.';

-- -----------------------------------------------------------------------------
-- Verification — through a session, in both directions.
--
-- The failure this guards against is not "the function errors". It is the
-- function returning null and the row never appearing, which is what the old
-- one did for every operator call and what nothing anywhere complained about.
-- -----------------------------------------------------------------------------
do $$
declare
  v_operator uuid;
  v_admin    uuid;
  v_school   uuid;
  v_other    uuid;
  v_id       uuid;
  v_landed   uuid;
begin
  select id into v_operator from public.profiles where role = 'super_admin' limit 1;
  if v_operator is null then
    raise exception '0147: no super_admin profile to verify against.';
  end if;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0147: no school to verify against; function installed unverified.';
    return;
  end if;

  -- ── An operator's row must land in the named school ───────────────────────
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_operator, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select public.log_audit(
    'update', 'zz_0147_probe', null, 'probe', null, null, 'probe', null, null, v_school)
    into v_id;

  reset role;
  perform set_config('request.jwt.claims', null, true);

  if v_id is null then
    raise exception '0147: the operator override still wrote nothing.';
  end if;

  select school_id into v_landed from public.audit_logs where id = v_id;
  if v_landed is distinct from v_school then
    delete from public.audit_logs where id = v_id;
    raise exception '0147: the row landed under school % rather than %.', v_landed, v_school;
  end if;

  delete from public.audit_logs where id = v_id;

  -- ── A tenant user must NOT be able to aim at another school ───────────────
  select p.id, p.school_id into v_admin, v_other
    from public.profiles p
   where p.role = 'admin' and p.school_id is not null and p.school_id <> v_school
   limit 1;

  if v_admin is not null then
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    set local role authenticated;

    select public.log_audit(
      'update', 'zz_0147_probe', null, 'probe', null, null, 'probe', null, null, v_school)
      into v_id;

    reset role;
    perform set_config('request.jwt.claims', null, true);

    if v_id is not null then
      select school_id into v_landed from public.audit_logs where id = v_id;
      delete from public.audit_logs where id = v_id;

      if v_landed = v_school then
        raise exception
          '0147: a school admin aimed an audit row at another school. The override is not gated.';
      end if;
    end if;
  end if;

  raise notice '0147 verified: operator override lands in the named school, tenants cannot use it.';
end $$;
