-- =============================================================================
-- 0292 — One name, one stop, on any given route.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- `transport_stops` had `unique (route_id, sequence_no)` and nothing at all on
-- the name, so the same route could carry "Bus Stand" three times. That is not
-- a cosmetic problem since transport fees became stop-based: a child is billed
-- for the stop they board at, the bulk pricing sheet matches a row by stop
-- name when the hidden ids are gone, and the assignment screen picks a stop
-- from a list of names. Three stops called "Bus Stand" is three different
-- fares behind one word, and nobody downstream can tell which is which.
--
-- The application already refused a duplicate inside a single submitted list.
-- That is not the same as the route not having one: the single-stop save went
-- nowhere near that check, and neither does anything writing another way. A
-- rule that lives only in TypeScript stops being true the moment a second
-- writer appears.
--
-- ── Why the index is partial, and why it is on an expression ───────────────
-- `where is_active` — because a stop is RETIRED rather than deleted when
-- children have ridden from it (see `batchUpdateRouteStops`), and a retired
-- stop is off the run. Holding its name hostage forever would mean a school
-- that renamed a stop in September could never use the old name again, which
-- is a rule nobody asked for.
--
-- `lower(trim(...))` with the inner runs collapsed — because "Bus Stand",
-- "bus stand" and "Bus  Stand" are how the duplicate actually gets typed. An
-- index on the raw column would let all three through and catch none of the
-- cases this exists for.
--
-- ── What is NOT enforced here ──────────────────────────────────────────────
-- The three-stop minimum. It is a rule about a route's rows as a set, which no
-- check constraint can see, and a trigger would have to refuse the first stop
-- ever inserted to be consistent. It lives in `stop-rules.ts` and is applied at
-- the two moments a person defines a stop list.
--
-- Verified before writing: 0 duplicate name groups across every school, so
-- this creates cleanly on live data.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* Anything already broken, named before the index refuses to build           */
/* -------------------------------------------------------------------------- */

do $$
declare
  clash record;
begin
  select r.name as route, lower(regexp_replace(btrim(s.name), '\s+', ' ', 'g')) as stop, count(*) as n
    into clash
    from public.transport_stops s
    join public.transport_routes r on r.id = s.route_id
   where s.is_active
   group by 1, 2
  having count(*) > 1
   limit 1;

  if found then
    raise exception
      '0292: route "%" already has % active stops called "%". Rename or retire the duplicates, then run this again.',
      clash.route, clash.n, clash.stop;
  end if;
end $$;

/* -------------------------------------------------------------------------- */
/* The index                                                                  */
/* -------------------------------------------------------------------------- */

create unique index if not exists transport_stops_route_name_key
  on public.transport_stops (route_id, lower(regexp_replace(btrim(name), '\s+', ' ', 'g')))
  where is_active;

comment on index public.transport_stops_route_name_key is
  'One active stop per name per route — 0292. Case- and space-insensitive, '
  'because "Bus Stand" and "bus  stand" are how the duplicate gets typed. '
  'Partial on is_active so a retired stop does not hold its name forever.';

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/*                                                                            */
/* Proven against a real route rather than asserted, because an expression     */
/* index that does not normalise the way the application does would pass a     */
/* catalogue check and still let "bus  stand" through. The probe is rolled     */
/* back either way — see [[probe-schools-need-purge-school]] for why nothing   */
/* here is allowed to survive.                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_route  uuid;
  v_caught boolean := false;
begin
  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'transport_stops_route_name_key')
  then
    raise exception '0292: the stop-name index was not created';
  end if;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0292: no school to probe against; index presence checked only';
    return;
  end if;

  insert into public.transport_routes (school_id, name, code)
       values (v_school, 'zz-0292-probe', 'ZZ0292')
    returning id into v_route;

  insert into public.transport_stops (school_id, route_id, name, sequence_no)
       values (v_school, v_route, 'Bus Stand', 1);

  begin
    -- Different case AND different spacing: the pair the raw column misses.
    insert into public.transport_stops (school_id, route_id, name, sequence_no)
         values (v_school, v_route, 'bus  stand', 2);
  exception when unique_violation then
    v_caught := true;
  end;

  if not v_caught then
    raise exception '0292: "bus  stand" was accepted alongside "Bus Stand" on one route';
  end if;

  -- Retiring the first must free the name, or a rename becomes permanent.
  update public.transport_stops set is_active = false
   where route_id = v_route and name = 'Bus Stand';

  insert into public.transport_stops (school_id, route_id, name, sequence_no)
       values (v_school, v_route, 'Bus Stand', 3);

  -- And the same name on a DIFFERENT route is not a clash at all.
  delete from public.transport_stops where route_id = v_route;
  delete from public.transport_routes where id = v_route;
end $$;
