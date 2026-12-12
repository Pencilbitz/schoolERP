-- 0336_discount_limits.sql
--
-- What one person is allowed to give away, and what an approver may change.
--
-- ── Part one: a ceiling with a name ────────────────────────────────────────
-- The approval bands answer "who signs for this much". They do not answer "may
-- this person propose it at all" — and a school that has told its counter clerk
-- "you can settle up to a thousand yourself" means the second. Under bands
-- alone a clerk can raise a ₹40,000 discount and it simply queues: the request
-- exists, a family has been told something, and somebody senior now has to say
-- no to a promise that should never have been made at the window.
--
-- So a limit is a REFUSAL, not a queue. Above it, the action does not happen.
--
-- Named rather than per-person, because a school does not think one clerk at a
-- time: it thinks "counter staff up to ₹1,000, senior accountants up to
-- ₹10,000", and then puts people in those groups as they join and leave. One
-- row to change when the policy changes, not fourteen.
--
-- ── Why two ceilings and not one ───────────────────────────────────────────
-- A concession is a rupee figure or a percentage, and they cannot be compared.
-- 10% is ₹900 on one bill and ₹9,000 on another, so a single `max_amount` would
-- either have to guess a bill or let every percentage through. Two columns, and
-- a null in either means "no ceiling of that kind" — which is how a school that
-- only cares about rupees leaves the percentage side alone.
--
-- ── Why one person is in at most one group ─────────────────────────────────
-- The unique index on `profile_id`. Two groups would mean answering "the
-- loosest or the tightest wins" for ever afterwards, on a screen about money,
-- and neither answer is obviously right. One membership, one ceiling, and a
-- school that wants somebody moved moves them.
--
-- ── Part two: amending at approval ─────────────────────────────────────────
-- `adhoc_original_value` is what a one-off discount was asked for, kept when an
-- approver grants a different figure. The value itself is overwritten, because
-- the value is what the bill computes from — but "approved at ₹1,200" is only
-- half the record if nobody can see it was proposed at ₹2,000.
--
-- ONLY adhoc. A catalogue scheme's value is shared by every student holding it,
-- so amending "Staff ward 50%" at one child's approval would silently re-price
-- every other child on it. The approve screen offers the box for one-offs and
-- explains its absence on the rest.

create table if not exists public.fee_discount_limits (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  /** The largest fixed-rupee discount a member may give. Null is no ceiling. */
  max_amount  numeric(12,2) check (max_amount is null or max_amount >= 0),
  /** The largest percentage a member may give. Null is no ceiling. */
  max_percent numeric(5,2)  check (max_percent is null or (max_percent >= 0 and max_percent <= 100)),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create unique index if not exists fee_discount_limits_name_idx
  on public.fee_discount_limits (school_id, lower(name));

create table if not exists public.fee_discount_limit_members (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  limit_id   uuid not null references public.fee_discount_limits(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- One person, one ceiling — see the note above.
create unique index if not exists fee_discount_limit_members_person_idx
  on public.fee_discount_limit_members (school_id, profile_id);

create index if not exists fee_discount_limit_members_limit_idx
  on public.fee_discount_limit_members (limit_id);

select public.apply_tenant_rls('fee_discount_limits', 'fees');
select public.apply_tenant_rls('fee_discount_limit_members', 'fees');

alter table public.fee_concessions
  add column if not exists adhoc_original_value numeric(12,2);

comment on column public.fee_concessions.adhoc_original_value is
  'What a one-off discount was proposed at, when an approver granted a different figure (0336). Null on everything never amended.';

/* -------------------------------------------------------------------------- */
/* Who may give away how much                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The ceiling that applies to one person, or nulls when none does.
 *
 * A person in no group is unlimited — the restriction is opt-in, so switching
 * this feature on changes nothing until a school actually puts somebody in a
 * group. An inactive group is the same as no group, which is how a school
 * suspends a policy without unpicking its membership.
 */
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
   limit 1
$function$;

revoke all on function public.fee_discount_ceiling(uuid) from public, anon;
grant execute on function public.fee_discount_ceiling(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_person uuid;
  v_limit  uuid;
  v_name   text;
  v_amount numeric;
begin
  select id into v_school from public.schools order by created_at limit 1;
  select id into v_person from public.profiles where school_id = v_school limit 1;
  if v_school is null or v_person is null then
    raise notice '0336: nothing to verify against, skipping';
    return;
  end if;

  -- Somebody in no group has no ceiling at all.
  if exists (select 1 from public.fee_discount_ceiling(v_person)) then
    raise exception '0336: a person in no group already has a ceiling';
  end if;

  insert into public.fee_discount_limits (school_id, name, max_amount, max_percent)
  values (v_school, 'ZZ verification 0336', 1000, 10)
  returning id into v_limit;

  insert into public.fee_discount_limit_members (school_id, limit_id, profile_id)
  values (v_school, v_limit, v_person);

  select limit_name, max_amount into v_name, v_amount
    from public.fee_discount_ceiling(v_person);

  if v_name is distinct from 'ZZ verification 0336' or v_amount is distinct from 1000 then
    raise exception '0336: the ceiling did not resolve (% / %)', v_name, v_amount;
  end if;

  -- One person cannot be in two groups.
  begin
    insert into public.fee_discount_limits (school_id, name, max_amount)
    values (v_school, 'ZZ verification 0336 second', 5000);
    insert into public.fee_discount_limit_members (school_id, limit_id, profile_id)
    select v_school, id, v_person from public.fee_discount_limits
     where school_id = v_school and name = 'ZZ verification 0336 second';
    raise exception '0336: the same person was accepted into two groups';
  exception
    when unique_violation then null;
  end;

  -- An inactive group is the same as no group.
  update public.fee_discount_limits set is_active = false where id = v_limit;
  if exists (select 1 from public.fee_discount_ceiling(v_person)) then
    raise exception '0336: an inactive group still imposed a ceiling';
  end if;

  delete from public.fee_discount_limits
   where school_id = v_school and name like 'ZZ verification 0336%';
end $$;
