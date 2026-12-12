-- =============================================================================
-- 0302 — A SCHOOL MAY SEE THE ADDRESS ITS OWN MAIL GOES OUT AS.
--
-- Since 0146 the mail account belongs to the platform: the host, the username
-- and the password are edited at /master/tenants/<id>/integrations, and a
-- school admin can neither read nor write `school_integrations`. That is right
-- for a password. It is wrong for the SENDER ADDRESS, which is not a secret at
-- all — it is printed on the school's prospectus, and every parent who has
-- received a fee reminder already has it.
--
-- The consequence was that a school could not answer "what address do our
-- parents see?" from inside the application. `school_integration_status`, the
-- one view a tenant may read, returned the kind, the provider and whether it
-- was on — and deliberately no config, because config is where the API keys'
-- neighbours live.
--
-- ── What is added, and why only this much ──────────────────────────────────
-- Two fields, `from_email` and `from_name`, plucked out of `config` by name.
-- Not `config` itself: that bag also carries `host`, `port`, `username` and
-- `sid`, and while none of those is a credential, together they are the map of
-- somebody else's mail infrastructure. Naming the two fields means a key added
-- to `config` later cannot silently widen this view — which is exactly how a
-- `select config` here would eventually leak something.
--
-- ── Why the school's own profile is the fallback ───────────────────────────
-- `lib/messaging/send.ts` sends as `config.from_email` when the operator set
-- one and as `schools.email` — the address the school states on Settings →
-- School profile — when they did not. The view has to agree with the send
-- path, or it becomes a screen that confidently shows the wrong address. So the
-- same coalesce is written here, joined to `schools`.
--
-- ── security_invoker stays false ───────────────────────────────────────────
-- Unchanged and load-bearing. The view runs as its owner, which is how a
-- tenant reads a row that 0146's policies refuse them. The `where` clause on
-- `current_school_id()` is therefore the ONLY thing keeping one school out of
-- another's row — do not remove it, and do not add a column without asking
-- whether every school may see it.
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
    -- Only meaningful for the smtp row; null everywhere else rather than a
    -- blank string, so a caller can tell "no sender" from "not a mail row".
    case
      when i.kind = 'smtp'
        then coalesce(nullif(trim(i.config ->> 'from_email'), ''), nullif(trim(s.email), ''))
    end as from_email,
    case
      when i.kind = 'smtp'
        then coalesce(nullif(trim(i.config ->> 'from_name'), ''), s.name)
    end as from_name
  from public.school_integrations i
  join public.schools s on s.id = i.school_id
  where i.school_id = public.current_school_id();

grant select on public.school_integration_status to authenticated;

comment on view public.school_integration_status is
  'What a tenant may know about its own delivery integrations: which channels exist, whether they are on and verified, and — for email — the address its mail goes out as. Never credentials. See 0302.';

-- -----------------------------------------------------------------------------
-- Verification — through a session, because a view that exists is not a view
-- that a tenant can read.
--
-- The probe row is taken on a `kind` the school has no row for, given back
-- immediately, and never touches a real credential. Same discipline as 0146,
-- and for the same reason: upserting onto an existing row would overwrite a
-- school's live mail account and the cleanup would then delete it outright.
-- -----------------------------------------------------------------------------
do $$
declare
  v_admin   uuid;
  v_school  uuid;
  v_probe   uuid;
  v_from    text;
  v_email   text;
begin
  select p.school_id, p.id into v_school, v_admin
    from public.profiles p
    join public.schools s on s.id = p.school_id
   where p.role = 'admin' and p.school_id is not null
   order by s.created_at
   limit 1;

  if v_school is null then
    raise notice '0302: no school admin to verify against; view installed unverified.';
    return;
  end if;

  -- Nothing to compare against if this school has already configured email —
  -- the probe would collide with the row under test.
  if exists (select 1 from public.school_integrations
              where school_id = v_school and kind = 'smtp') then
    raise notice '0302: school % already has an smtp row; read-back probe skipped.', v_school;
    return;
  end if;

  select nullif(trim(email), '') into v_email from public.schools where id = v_school;

  insert into public.school_integrations (school_id, kind, provider, config)
  values (v_school, 'smtp', 'zz-0302-probe', '{}'::jsonb)
  returning id into v_probe;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select from_email into v_from
    from public.school_integration_status where kind = 'smtp';

  reset role;
  perform set_config('request.jwt.claims', null, true);

  delete from public.school_integrations where id = v_probe;

  -- `is distinct from` rather than `<>`: both sides are legitimately null when
  -- the school has stated no address of its own, and that is a PASS — the view
  -- agreed with the send path, which would also have found nothing.
  if v_from is distinct from v_email then
    raise exception
      '0302: the sender address a school reads (%) is not the one it stated (%). The view and the send path disagree.',
      coalesce(v_from, '<null>'), coalesce(v_email, '<null>');
  end if;

  raise notice '0302: verified — a school admin reads its own sender address (%).',
    coalesce(v_from, '<none stated>');
end $$;
