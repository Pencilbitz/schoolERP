-- =============================================================================
-- 0531 — THE SESSION LOOKUP CHECKS WHOSE SCHOOL IT IS.
--
-- `academic_session_on(p_school, p_at)` — added by 0509 to stamp a message with
-- the academic year it went out in — is SECURITY DEFINER and takes a school id
-- it never checks. `ci:sharding` flags it, and it is right to:
--
--     A SECURITY DEFINER function runs as its owner, so RLS does not apply to
--     it, and any signed-in user may call it with any arguments.
--
-- The leak is small — an academic session's uuid for a school that is not
-- yours — but the shape is the one 0287 was written to close, and the reason it
-- keeps coming back is that each instance looks harmless on its own.
--
-- ---------------------------------------------------------------------------
-- Why this refuses nothing that works today
--
-- Every caller passes the school of the row being written: the BEFORE trigger
-- on the message tables stamps `new.school_id`, and 0509's backfills pass each
-- row's own `school_id` while running as the migration. `assert_tenant` returns
-- early for anything that is not a signed-in tenant user — service_role,
-- migrations, triggers inside a definer chain — so only a signed-in user naming
-- somebody else's school is turned away, and nothing does that.
--
-- ---------------------------------------------------------------------------
-- Why it becomes plpgsql
--
-- `assert_tenant` is a void function and a `language sql` body has nowhere to
-- put a statement that returns nothing. Converting is the smallest honest
-- change: the query below is 0509's, unaltered.
-- =============================================================================

create or replace function public.academic_session_on(
  p_school uuid,
  p_at     timestamptz
)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.assert_tenant(p_school);

  return (
    select a.id
      from public.academic_sessions a
     where a.school_id = p_school
       and a.start_date is not null
       and a.end_date is not null
       and (p_at at time zone coalesce(
             (select s.timezone from public.school_settings s where s.school_id = p_school),
             'Asia/Kolkata'))::date between a.start_date and a.end_date
     limit 1
  );
end $$;

comment on function public.academic_session_on(uuid, timestamptz) is
  'The academic session a moment falls in, for one school. Guarded by '
  '`assert_tenant` since 0531 — it is SECURITY DEFINER and takes a school id, '
  'so without it any signed-in user could ask about any school. See 0287.';

grant execute on function public.academic_session_on(uuid, timestamptz) to authenticated;


-- -----------------------------------------------------------------------------
-- Self-check — the answer is unchanged for your own school, refused for another
-- -----------------------------------------------------------------------------
do $$
declare
  v_user   uuid;
  v_home   uuid;
  v_other  uuid;
  v_mine   uuid;
  v_leaked boolean := false;
begin
  select p.id, p.school_id into v_user, v_home
    from public.profiles p
   where p.school_id is not null and p.is_active
   limit 1;

  select s.id into v_other from public.schools s where s.id <> v_home limit 1;

  if v_user is null or v_other is null then
    raise notice '0531: no profile or no second school — guard installed, self-check skipped';
    return;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  -- Their own school still answers.
  v_mine := public.academic_session_on(v_home, now());

  -- Somebody else's is refused rather than answered.
  begin
    perform public.academic_session_on(v_other, now());
    v_leaked := true;
  exception when others then
    null;
  end;

  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);

  if v_leaked then
    raise exception '0531 FAILED: another school''s academic session was still answered';
  end if;

  raise notice '0531: own school answers (%), another school is refused',
    coalesce(v_mine::text, 'no session on today');
end $$;

notify pgrst, 'reload schema';
