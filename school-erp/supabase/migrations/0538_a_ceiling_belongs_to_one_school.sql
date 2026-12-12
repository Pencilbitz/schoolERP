-- =============================================================================
-- 0538 — A DISCOUNT CEILING BELONGS TO ONE SCHOOL.
--
-- `fee_discount_ceiling(p_profile)` — added by 0336 to answer "how much may
-- this person give away" — is SECURITY DEFINER and takes an identifier it never
-- checks. It reads `fee_discount_limits` past RLS and returns the group's name
-- and its two figures to whoever asked.
--
-- Demonstrated on 2026-09-28, signed in as the DEMO01 admin and naming a DEMO
-- profile:
--
--     fee_discount_ceiling('88a7d23d-…')
--       -> [{ limit_name: 'Counter_staff', max_amount: 1000, max_percent: 10 }]
--
-- ---------------------------------------------------------------------------
-- Why G32 does not flag it
--
-- The sharding guard looks for a definer function that takes a SCHOOL id and
-- never compares it, which is the shape 0287 was written about and the shape
-- every violation since has had. This one takes a PROFILE id and reaches a
-- school through two joins, so there is no `p_school` for the guard to notice
-- and it reports the function as clean. The hole is the same hole; only the
-- parameter is spelled differently.
--
-- ---------------------------------------------------------------------------
-- Why this filters rather than raising
--
-- 0531 guards `academic_session_on` with `assert_tenant`, which raises — and
-- that is right there, because the caller NAMED another school and there is no
-- innocent reading of it. Here the caller names a person, and "that person has
-- no ceiling that applies to you" is an ordinary answer rather than a refusal.
-- It is also the answer RLS would have given had this not been definer, which
-- is the behaviour a definer function should be imitating.
--
-- It matters for a second reason: `loadDiscountCeiling` has never expected an
-- error from this call and returns `NO_CEILING` for an empty result. A raise
-- would travel back as a thrown action rather than as a ceiling, and the first
-- screen to meet it would be the counter mid-payment.
--
-- ---------------------------------------------------------------------------
-- Why nothing that works today is refused
--
-- The one caller is `loadDiscountCeiling`, and all three of its call sites pass
-- `session.userId` — a caller asking about themselves. Their own membership row
-- and the group it points at are both in their own school, so the added
-- predicate is already true for every legitimate call.
--
-- The `auth.role()` escape is `assert_tenant`'s, for `assert_tenant`'s reason:
-- service_role, a migration, psql and a trigger inside a definer chain have no
-- school of their own, and `current_school_id()` is null for all of them. Left
-- unguarded they would silently start reading no ceiling at all, which for a
-- ceiling means "unlimited".
--
-- The body below is 0336's, unaltered but for the one added clause.
-- =============================================================================

create or replace function public.fee_discount_ceiling(p_profile uuid)
returns table (limit_name text, max_amount numeric, max_percent numeric)
language sql
stable
security definer
set search_path to ''
as $function$
  select l.name, l.max_amount, l.max_percent
    from public.fee_discount_limit_members m
    join public.fee_discount_limits l on l.id = m.limit_id
   where m.profile_id = p_profile
     and l.is_active
     and (
       -- Not a signed-in tenant user, so there is no school to compare
       -- against. See `assert_tenant` in 0287.
       coalesce((select auth.role()), '') <> 'authenticated'
       or l.school_id = (select public.current_school_id())
     )
   limit 1
$function$;

comment on function public.fee_discount_ceiling(uuid) is
  'The ceiling on what one person may give away. SECURITY DEFINER, so since '
  '0538 it answers only for a group in the caller''s own school — it takes a '
  'profile id rather than a school id, which is why G32 never flagged it. '
  'See 0287.';

revoke all on function public.fee_discount_ceiling(uuid) from public, anon;
grant execute on function public.fee_discount_ceiling(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- Self-check — your own ceiling still answers, another school's does not
-- -----------------------------------------------------------------------------
do $$
declare
  v_member  uuid;
  v_home    uuid;
  v_outside uuid;
  v_name    text;
  v_leaked  boolean := false;
begin
  -- Somebody who actually holds a ceiling, and the school it belongs to.
  select m.profile_id, l.school_id into v_member, v_home
    from public.fee_discount_limit_members m
    join public.fee_discount_limits l on l.id = m.limit_id
   where l.is_active
   limit 1;

  -- A signed-in user of a DIFFERENT school to ask on their behalf.
  select p.id into v_outside
    from public.profiles p
   where p.school_id is distinct from v_home
     and p.school_id is not null
     and p.is_active
   limit 1;

  if v_member is null then
    raise notice '0538: no ceiling exists to verify against, guard installed, self-check skipped';
    return;
  end if;

  -- The member asking about themselves still gets their ceiling.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_member::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  select c.limit_name into v_name from public.fee_discount_ceiling(v_member) c;

  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);

  if v_name is null then
    raise exception '0538 FAILED: the guard took away a ceiling from its own holder';
  end if;

  -- An outsider asking about them gets nothing.
  if v_outside is not null then
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_outside::text, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);

    if exists (select 1 from public.fee_discount_ceiling(v_member)) then
      v_leaked := true;
    end if;

    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', null, true);

    if v_leaked then
      raise exception '0538 FAILED: another school''s ceiling was still answered';
    end if;
  else
    raise notice '0538: no second school to test the refusal with';
  end if;

  -- The service role, which has no school, must keep reading it.
  if not exists (select 1 from public.fee_discount_ceiling(v_member)) then
    raise exception '0538 FAILED: the guard blocked an unauthenticated caller';
  end if;

  raise notice '0538: ceiling answers for its holder, refuses another school, still answers the service role';
end $$;
