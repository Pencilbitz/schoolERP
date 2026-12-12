-- =============================================================================
-- DEMO — late fees that differ by class (0494).
--
-- `fee_fines` was empty in EVERY tenant, so /fees/fines had never rendered with
-- a row in it and the class table added by 0494 had nothing to stand on. This
-- seeds the two rules a school actually keeps, and prices them the way a school
-- actually prices them — which is the whole point of the migration:
--
--   Late payment fee    ₹10 a day after five days' grace, capped at ₹1,000.
--                       Except: the primary grades pay ₹5, the senior grades
--                       pay ₹15 to a ₹1,500 ceiling, and the kindergarten is
--                       not fined at all.
--
--   Cheque return       ₹500 once, when the bank sends one back. Halved for
--                       the kindergarten, because the class table applies to a
--                       bounce charge too — the cheque has no instalment, but
--                       the family still belongs to a class.
--
-- Idempotent: re-running it re-prices the same two rules rather than making
-- four. Safe to run against DEMO alone — every statement is scoped by code.
-- =============================================================================
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_late    uuid;
  v_bounce  uuid;
begin
  select s.id into v_school from public.schools s where s.code = 'DEMO';
  if v_school is null then raise exception 'No DEMO school'; end if;

  select a.id into v_session
    from public.academic_sessions a
   where a.school_id = v_school and a.is_active
   order by a.start_date limit 1;
  if v_session is null then raise exception 'DEMO has no active year'; end if;

  /* ---- The late fee ------------------------------------------------------ */

  insert into public.fee_fines
    (school_id, academic_session_id, name, fine_kind, fine_type, value,
     grace_days, max_amount, mapping_mode, is_active)
  values
    (v_school, v_session, 'Late payment fee', 'late', 'daily', 10,
     5, 1000, 'fee_type', true)
  on conflict (school_id, academic_session_id, name) do update
     set fine_type = excluded.fine_type,
         value = excluded.value,
         grace_days = excluded.grace_days,
         max_amount = excluded.max_amount,
         is_active = true,
         archived_at = null
  returning id into v_late;

  /* ---- The bounce charge ------------------------------------------------- */

  insert into public.fee_fines
    (school_id, academic_session_id, name, fine_kind, fine_type, value,
     grace_days, max_amount, mapping_mode, is_active)
  values
    (v_school, v_session, 'Cheque return charge', 'cheque_bounce', 'fixed', 500,
     0, null, 'fee_type', true)
  on conflict (school_id, academic_session_id, name) do update
     set fine_type = excluded.fine_type,
         value = excluded.value,
         is_active = true,
         archived_at = null
  returning id into v_bounce;

  /* ---- And what each class pays ------------------------------------------ */

  delete from public.fee_fine_class_rates
   where fine_id in (v_late, v_bounce) and academic_session_id = v_session;

  -- The kindergarten is not fined at all. Expressible nowhere before 0494:
  -- this rule is head-mapped, so there is no target row to leave them out of.
  insert into public.fee_fine_class_rates
    (school_id, fine_id, academic_session_id, class_id, is_exempt)
  select v_school, v_late, v_session, c.id, true
    from public.classes c
   where c.academic_session_id = v_session and c.name in ('LKG', 'UKG');

  -- The primary grades pay half, on the rule's own ceiling.
  insert into public.fee_fine_class_rates
    (school_id, fine_id, academic_session_id, class_id, value)
  select v_school, v_late, v_session, c.id, 5
    from public.classes c
   where c.academic_session_id = v_session and c.name in ('Grade 1', 'Grade 2');

  -- Grade 3 is deliberately left alone: it is charged the rule, and a fixture
  -- with no such class would not show what "blank inherits" looks like.

  -- The senior grades pay more, and are held to a higher ceiling.
  insert into public.fee_fine_class_rates
    (school_id, fine_id, academic_session_id, class_id, value, max_amount)
  select v_school, v_late, v_session, c.id, 15, 1500
    from public.classes c
   where c.academic_session_id = v_session and c.name in ('Grade 4', 'Grade 5');

  -- A returned cheque costs the kindergarten half.
  insert into public.fee_fine_class_rates
    (school_id, fine_id, academic_session_id, class_id, value)
  select v_school, v_bounce, v_session, c.id, 250
    from public.classes c
   where c.academic_session_id = v_session and c.name in ('LKG', 'UKG');

  raise notice 'DEMO: 2 fine rules, % class rate(s).',
    (select count(*) from public.fee_fine_class_rates
      where fine_id in (v_late, v_bounce) and academic_session_id = v_session);
end $$;
