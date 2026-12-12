-- =============================================================================
-- 0558 — TRANSPORT IS ONE FEE HEAD, AND THE SCHOOL NAMED IT.
--
-- `ensureStopFeeHead` has made a fee head PER STOP since it was written, named
-- `Stop Fee - <stop>`. The argument at the time was reporting: two stops on one
-- route stay separable in a collection report if each has its own head.
--
-- What it costs is everything else. A school with forty stops has forty fee
-- heads, and every screen that offers a head to pick from — the receipt book
-- mapping, the certificate mapping, the fee structure builder, the concession
-- and fine screens, the tax overrides — offers forty rows of `Stop Fee - …`
-- that nobody wants to address individually. "The transport receipt book" then
-- means ticking forty boxes and re-ticking them every time a stop is added,
-- which is not a mapping a school can keep correct.
--
-- Transport is ONE head. The school already names it: `feeName` on
-- `transport_fee_settings`, shown on Transport → Fee settings and defaulting to
-- "Transport fee". That is the name the head takes.
--
-- ── What is given up, stated plainly ──────────────────────────────────────
-- A by-head report can no longer separate one stop from another, because they
-- are no longer different heads. Per-stop FARES are untouched — those live in
-- `stop_installment_pricing`, keyed by stop, and always did — so a school still
-- charges Palladam and Vellakinar different amounts. What is lost is only the
-- ability to group a collection report BY STOP through the fee head, and the
-- transport module's own reports group by stop directly.
--
-- ── Why existing stops are moved rather than left alone ───────────────────
-- Asked and answered: migrate every stop. Two models side by side is the worst
-- of both — the heads list stays long, and which model a stop is on depends on
-- when it was last priced, which nobody can see from any screen.
--
-- ── What is NOT rewritten ─────────────────────────────────────────────────
-- History. Fee structures, allocations and receipts that already name a
-- `Stop Fee - …` head keep naming it: that is what was billed and what was
-- collected, and repointing them would make last term's receipts describe a
-- head that did not exist when they were issued. The old heads are ARCHIVED,
-- not deleted — they vanish from every picker and still resolve their own name
-- in a historical report.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The name the school chose                                               */
/* -------------------------------------------------------------------------- */

create or replace function public.transport_fee_head_name(p_school_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    nullif(btrim(
      (select ss.features -> 'transport_fee_settings' ->> 'feeName'
         from public.school_settings ss
        where ss.school_id = p_school_id)
    ), ''),
    -- The same default the application ships in
    -- DEFAULT_TRANSPORT_FEE_SETTINGS, so a school that has never opened the
    -- transport fee settings gets the head the screen would have offered it.
    'Transport fee'
  )
$$;

comment on function public.transport_fee_head_name(uuid) is
  'The single fee head transport fares are billed against, named by the school '
  'on Transport → Fee settings (transport_fee_settings.feeName). One head per '
  'school per year — see 0558 for why it is not one per stop.';

revoke all on function public.transport_fee_head_name(uuid) from public, anon;
grant execute on function public.transport_fee_head_name(uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 2. Every stop moves onto it                                                */
/*                                                                            */
/* Keyed on the YEAR the stop's current head belongs to, not on the school's   */
/* current year: a fee head is year-scoped, and moving a stop onto this year's */
/* head would silently re-file a fare that was set for last year.              */
/* -------------------------------------------------------------------------- */
do $$
declare
  r         record;
  v_name    text;
  v_target  uuid;
  v_moved   int := 0;
begin
  for r in
    select st.id as stop_id, st.school_id, f.academic_session_id, f.id as old_head
      from public.transport_stops st
      join public.fee_types f on f.id = st.fee_type_id
     where f.name like 'Stop Fee - %'
  loop
    v_name := public.transport_fee_head_name(r.school_id);

    select id into v_target
      from public.fee_types
     where school_id = r.school_id
       and academic_session_id is not distinct from r.academic_session_id
       and name = v_name;

    if v_target is null then
      -- `optional` for the same reason the per-stop head was: a bus seat is
      -- opted into, and a mandatory head would charge every child in the class
      -- whether or not they ride.
      insert into public.fee_types (school_id, academic_session_id, name, label, nature, is_active)
      values (r.school_id, r.academic_session_id, v_name, v_name, 'optional', true)
      returning id into v_target;
    end if;

    update public.transport_stops set fee_type_id = v_target where id = r.stop_id;
    v_moved := v_moved + 1;
  end loop;

  raise notice '0558: moved % stop(s) onto their school''s named transport head', v_moved;
end $$;


/* -------------------------------------------------------------------------- */
/* 3. The abandoned per-stop heads are archived                               */
/*                                                                            */
/* Only the ones nothing points at any more, and only ever archived. A head    */
/* that some other row still names is left exactly as it is — this migration   */
/* tidies the picker, it does not decide that a school's historical head was a */
/* mistake.                                                                    */
/* -------------------------------------------------------------------------- */
update public.fee_types f
   set archived_at = now(), is_active = false
 where f.name like 'Stop Fee - %'
   and f.archived_at is null
   and not exists (select 1 from public.transport_stops st where st.fee_type_id = f.id);


/* -------------------------------------------------------------------------- */
/* 4. Verification                                                            */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_sess   uuid;
  v_route  uuid;
  v_s1     uuid;
  v_s2     uuid;
  v_h1     uuid;
  v_h2     uuid;
  v_left   int;
  v_heads  int;
begin
  insert into public.schools (name, code) values ('ZZ 0558 probe', 'ZZ0558')
  returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0558', '2020-04-01', '2021-03-31') returning id into v_sess;

  -- The school has named its transport head something of its own. Updated
  -- rather than inserted: creating a school already creates its settings row.
  update public.school_settings
     set features = coalesce(features, '{}'::jsonb)
       || jsonb_build_object(
            'transport_fee_settings', jsonb_build_object('feeName', 'Bus Fare'))
   where school_id = v_school;

  if public.transport_fee_head_name(v_school) <> 'Bus Fare' then
    raise exception '0558: the school''s own transport head name was not read';
  end if;

  insert into public.transport_routes (school_id, name, code)
  values (v_school, 'R1', 'R1') returning id into v_route;

  -- Two stops, each on its own legacy head, exactly as the old code left them.
  insert into public.fee_types (school_id, academic_session_id, name, nature, is_active)
  values (v_school, v_sess, 'Stop Fee - Alpha', 'optional', true) returning id into v_h1;
  insert into public.fee_types (school_id, academic_session_id, name, nature, is_active)
  values (v_school, v_sess, 'Stop Fee - Beta', 'optional', true) returning id into v_h2;

  insert into public.transport_stops (school_id, route_id, name, sequence_no, fee_type_id)
  values (v_school, v_route, 'Alpha', 1, v_h1) returning id into v_s1;
  insert into public.transport_stops (school_id, route_id, name, sequence_no, fee_type_id)
  values (v_school, v_route, 'Beta', 2, v_h2) returning id into v_s2;

  -- Re-run the move over this school only, the same statement as above.
  declare
    r        record;
    v_target uuid;
    v_name   text;
  begin
    for r in
      select st.id as stop_id, st.school_id, f.academic_session_id
        from public.transport_stops st
        join public.fee_types f on f.id = st.fee_type_id
       where f.name like 'Stop Fee - %' and st.school_id = v_school
    loop
      v_name := public.transport_fee_head_name(r.school_id);
      select id into v_target from public.fee_types
       where school_id = r.school_id
         and academic_session_id is not distinct from r.academic_session_id
         and name = v_name;
      if v_target is null then
        insert into public.fee_types (school_id, academic_session_id, name, label, nature, is_active)
        values (r.school_id, r.academic_session_id, v_name, v_name, 'optional', true)
        returning id into v_target;
      end if;
      update public.transport_stops set fee_type_id = v_target where id = r.stop_id;
    end loop;
  end;

  -- Both stops now share ONE head, and it is the one the school named.
  select count(distinct fee_type_id) into v_heads
    from public.transport_stops where school_id = v_school;
  if v_heads <> 1 then
    raise exception '0558: the two stops did not converge on one head (got %)', v_heads;
  end if;

  if (select f.name from public.fee_types f
       join public.transport_stops st on st.fee_type_id = f.id
      where st.id = v_s1) <> 'Bus Fare' then
    raise exception '0558: the stop did not move onto the school''s named head';
  end if;

  -- And the legacy heads, now pointed at by nothing, archive away.
  update public.fee_types f
     set archived_at = now(), is_active = false
   where f.school_id = v_school and f.name like 'Stop Fee - %'
     and f.archived_at is null
     and not exists (select 1 from public.transport_stops st where st.fee_type_id = f.id);

  select count(*) into v_left from public.fee_types
   where school_id = v_school and name like 'Stop Fee - %' and archived_at is null;
  if v_left <> 0 then
    raise exception '0558: % legacy stop head(s) were left in the picker', v_left;
  end if;

  -- Archived, NOT deleted: a historical allocation still resolves its name.
  if (select count(*) from public.fee_types
       where school_id = v_school and name like 'Stop Fee - %') <> 2 then
    raise exception '0558: a legacy head was deleted rather than archived';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
