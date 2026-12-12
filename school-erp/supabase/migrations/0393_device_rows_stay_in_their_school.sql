-- =============================================================================
-- 0393 — A device row may not walk into another school
--
-- ── The hole ───────────────────────────────────────────────────────────────
-- Found by auditing every UPDATE policy that lets a person write their own row
-- — the same shape that produced 0392's privilege escalation.
--
-- `device_tokens_update` is:
--
--   USING (profile_id = auth.uid())        -- and no WITH CHECK
--
-- Postgres reuses the USING expression as the check when WITH CHECK is absent,
-- so `profile_id` is safe: the row must still belong to the caller afterwards.
-- `school_id` is not mentioned anywhere, and so is free.
--
-- A parent could therefore take their own push-notification token and move it
-- into another school:
--
--   update device_tokens set school_id = '<another school>' where id = <mine>;
--
-- Verified as a real signed-in parent during testing: accepted. The token then
-- sits in the other school's audience, and that school's broadcast push
-- notifications — notices, alerts, whatever it sends its families — are
-- delivered to a stranger's phone. The INSERT policy already scopes this
-- correctly (`school_id = current_school_id()`); only the UPDATE forgot.
--
-- `user_devices` carries the same shape for the same reason: its WITH CHECK is
-- `(user_id = auth.uid()) OR (school_id = current_school_id() AND
-- is_school_admin())`, and the first branch is satisfied whatever `school_id`
-- says. A signed-in session row could be parked in another tenant's device
-- list, where that school's administrator reads it as one of their own.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- Say `school_id` out loud in both checks. Nothing else changes: a person still
-- edits their own rows, an administrator still manages their own school's.
-- =============================================================================

-- ── device_tokens ───────────────────────────────────────────────────────────

drop policy if exists device_tokens_update on public.device_tokens;

create policy device_tokens_update on public.device_tokens
  for update
  using (profile_id = (select auth.uid()))
  with check (
    profile_id = (select auth.uid())
    and school_id = (select public.current_school_id())
  );

comment on policy device_tokens_update on public.device_tokens is
  'A person may update their own push token, and it stays in their own school. '
  'The school_id was previously unconstrained, so a token could be moved into '
  'another tenant''s notification audience. See 0393.';


-- ── user_devices ────────────────────────────────────────────────────────────

drop policy if exists user_devices_update on public.user_devices;

create policy user_devices_update on public.user_devices
  for update
  using (
    user_id = (select auth.uid())
    or (school_id = (select public.current_school_id()) and (select public.is_school_admin()))
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      user_id = (select auth.uid())
      or (select public.is_school_admin())
    )
  );

comment on policy user_devices_update on public.user_devices is
  'A session row stays in the school it was raised in, whoever edits it. See 0393.';


-- ── Self-check ──────────────────────────────────────────────────────────────
-- Prove the refusal, as a real parent, against a school that is not theirs.
-- Everything here is rolled back; the probe row never survives.

do $$
declare
  v_parent  uuid;
  v_home    uuid;
  v_other   uuid;
  v_id      uuid;
  v_blocked boolean := false;
begin
  select p.id, p.school_id into v_parent, v_home
    from public.profiles p
   where p.role = 'parent' and p.school_id is not null
   limit 1;

  select s.id into v_other from public.schools s where s.id <> v_home limit 1;

  if v_parent is null or v_other is null then
    raise notice '0393: no parent or no second school to test against — policies installed, self-check skipped';
    return;
  end if;

  insert into public.device_tokens (school_id, profile_id, token, platform, audience)
  values (v_home, v_parent, 'zz-0393-selfcheck', 'web', 'parent')
  returning id into v_id;

  begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_parent::text, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    update public.device_tokens set school_id = v_other where id = v_id;
    -- RLS refuses by raising, but a policy that silently matched nothing would
    -- leave the row where it was. Check the row rather than trusting the verb.
    perform set_config('role', 'postgres', true);
    if (select school_id from public.device_tokens where id = v_id) = v_home then
      v_blocked := true;
    end if;
  exception when others then
    v_blocked := true;
  end;

  perform set_config('role', 'postgres', true);
  delete from public.device_tokens where id = v_id;

  if not v_blocked then
    raise exception '0393 FAILED: a push token could still be moved into another school';
  end if;
  raise notice '0393: a device row can no longer leave its school';
end $$;
