-- =============================================================================
-- 0464 — the getter that writes
--
-- `exam_default_term(p_school_id, p_session_id)` reads like a lookup and is one
-- until it misses, at which point it INSERTS a "Full Year" term into the school
-- it was handed. 0463 took the four functions whose NAMES said they wrote —
-- `next_*`, `record_*`, `suppress_*` — and this one was not among them.
--
-- Worth remembering rather than just fixing: **volatility, not the name, is what
-- says a definer function writes.** `provolatile = 'v'` plus an `insert` in the
-- body found this in one query, where reading the list by name did not.
--
--     select proname, provolatile, prosrc ~* 'insert |update |delete '
--     from pg_proc … where prosecdef and arguments ~ 'p_school'
--
-- Two more on G32's list are `stable` and genuinely only read — `payroll_round`
-- and `series_single_head`. They leak a rounding rule and a series shape, and
-- they are left: `payroll_round` is called per payslip line, and an
-- `assert_tenant` on that path buys a trivial secret at a per-row cost.
--
-- `record_login` takes a school CODE as text rather than an id, and runs before
-- anybody is signed in — `assert_tenant` exempts `anon`, so it would be a no-op
-- with a type error. Left, deliberately.
-- =============================================================================

begin;

CREATE OR REPLACE FUNCTION public.exam_default_term(p_school_id uuid, p_session_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  -- 0464 — it INSERTS a term row with the school id it is handed, so without
  -- this line any signed-in user could create a term in somebody else's
  -- school. Missed by 0463, which took the four names that looked like
  -- writers; this one reads like a getter and writes on the miss path.
  perform public.assert_tenant(p_school_id);

  select t.id into v_id from public.terms t
   where t.academic_session_id = p_session_id
   order by t.sort_order, t.name limit 1;
  if v_id is not null then return v_id; end if;

  insert into public.terms (school_id, academic_session_id, name)
  values (p_school_id, p_session_id, 'Full Year')
  on conflict (academic_session_id, name) do update set name = excluded.name
  returning id into v_id;
  return v_id;
end $function$;

commit;
