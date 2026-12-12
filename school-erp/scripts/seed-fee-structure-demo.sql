/*
 * Dummy fee structure for the school coded DEMO, session 2026-2027.
 *
 * Written to give the three fee-structure screens something to show: a class
 * priced in full, a class with a head switched on and never priced, a
 * concessional category, and a category nobody has started. The states matter
 * more than the figures — the screens report completeness, and a seed where
 * everything is priced tests only one of the paths they draw.
 *
 * Safe to re-run: it does nothing if the quarterly plan is already there.
 * Note that fee_structures and fee_schedules REFUSE deletion (they are what a
 * family was billed), so this can be emptied and archived but not undone.
 *
 *   npx supabase db query --remote -f scripts/seed-fee-structure-demo.sql
 */
do $$
declare
  v_school   uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- "Demo"
  v_session  uuid := '047fbed6-c879-4150-9e67-5b9e66d405ba';  -- 2026 -2027
  v_lkg      uuid := 'ebb2ce6b-54e8-41ea-927f-78ec5ed5ae58';
  v_ukg      uuid := '5a814abe-cc63-45a9-b334-5a3171d42cbf';
  v_general  uuid := '5b1534ed-6801-4447-96bf-7ac388450c53';
  v_rte      uuid := 'a825ce1f-3b28-4095-9508-67b23c4a3617';
  v_staff    uuid := '34eb47e8-9be3-4ebb-903a-179f13d246e6';
  v_tuition  uuid := '9290689f-5736-430d-b134-1a1fee308906';
  v_admis    uuid := '56ef59a0-8b0e-4933-bc0e-cc175bf568bd';
  v_transp   uuid := '1e1214b7-be73-4808-a642-0c7a4c1b3341';
  v_activity uuid := 'b3a4fb11-c424-42bf-9afb-75490128e1b0';
  v_exam     uuid := 'af0da2e7-adcf-4d17-846a-1794c5cf1d53';
  v_optional uuid := '73bdf190-2ab3-4883-8efb-ba3ce0250334';
  v_quarterly uuid;
  v_annual    uuid;
  v_q1 uuid; v_q2 uuid; v_q3 uuid; v_q4 uuid;
  v_full uuid;
  v_structure uuid;
  v_item uuid;
  v_class uuid;
  v_head uuid;
begin
  if exists (select 1 from fee_schedules
              where school_id = v_school and academic_session_id = v_session
                and name = 'Quarterly 2026-27') then
    raise notice 'Already seeded — nothing to do.';
    return;
  end if;

  /* ---- Who is offered what ------------------------------------------------
   * A category reaches a class only where it is mapped to it, and a head the
   * same. Without both the pricing screens have nothing to draw. */
  foreach v_class in array array[v_lkg, v_ukg] loop
    insert into fee_category_classes (school_id, academic_session_id, category_id, class_id)
    select v_school, v_session, c.id, v_class
      from unnest(array[v_general, v_rte, v_staff]) as c(id)
     where not exists (
       select 1 from fee_category_classes x
        where x.academic_session_id = v_session and x.class_id = v_class and x.category_id = c.id);

    insert into fee_type_classes (school_id, academic_session_id, fee_type_id, class_id)
    select v_school, v_session, t.id, v_class
      from unnest(array[v_tuition, v_admis, v_transp, v_activity, v_exam, v_optional]) as t(id)
     where not exists (
       select 1 from fee_type_classes x
        where x.academic_session_id = v_session and x.class_id = v_class and x.fee_type_id = t.id);
  end loop;

  /* ---- Two plans, so the picker is a real choice ------------------------- */
  insert into fee_schedules (school_id, academic_session_id, name, description)
  values (v_school, v_session, 'Quarterly 2026-27', 'Four instalments, one a term')
  returning id into v_quarterly;

  insert into fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date, period_start_date, period_end_date)
  values (v_school, v_quarterly, 1, 'Quarter 1', '2026-04-01', '2026-04-15', '2026-04-01', '2026-06-30')
  returning id into v_q1;
  insert into fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date, period_start_date, period_end_date)
  values (v_school, v_quarterly, 2, 'Quarter 2', '2026-07-01', '2026-07-15', '2026-07-01', '2026-09-30')
  returning id into v_q2;
  insert into fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date, period_start_date, period_end_date)
  values (v_school, v_quarterly, 3, 'Quarter 3', '2026-10-01', '2026-10-15', '2026-10-01', '2026-12-31')
  returning id into v_q3;
  insert into fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date, period_start_date, period_end_date)
  values (v_school, v_quarterly, 4, 'Quarter 4', '2027-01-01', '2027-01-15', '2027-01-01', '2027-03-31')
  returning id into v_q4;

  insert into fee_schedules (school_id, academic_session_id, name, description)
  values (v_school, v_session, 'Annual 2026-27', 'One instalment, due at admission')
  returning id into v_annual;

  insert into fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date, period_start_date, period_end_date)
  values (v_school, v_annual, 1, 'Full year', '2026-04-01', '2026-04-30', '2026-04-01', '2027-03-31')
  returning id into v_full;

  /* ---- LKG × General: priced in full ------------------------------------ */
  insert into fee_structures (school_id, academic_session_id, class_id, category_id, name)
  values (v_school, v_session, v_lkg, v_general, 'LKG — General') returning id into v_structure;

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_tuition, true, v_quarterly, 1) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 3000), (v_school, v_item, v_q2, 3000),
         (v_school, v_item, v_q3, 3000), (v_school, v_item, v_q4, 3000);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_transp, true, v_quarterly, 2) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 1200), (v_school, v_item, v_q2, 1200),
         (v_school, v_item, v_q3, 1200), (v_school, v_item, v_q4, 1200);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_activity, true, v_quarterly, 3) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 500), (v_school, v_item, v_q2, 500),
         (v_school, v_item, v_q3, 500), (v_school, v_item, v_q4, 500);

  -- Charged twice a year, not four times: a head priced in some instalments
  -- and not others is the case the pricing dialog exists for.
  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_exam, true, v_quarterly, 4) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q2, 400), (v_school, v_item, v_q4, 400);

  -- Admission is a one-off, so it sits on the annual plan instead.
  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_admis, true, v_annual, 5) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_full, 5000);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_optional, true, v_quarterly, 6) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 300), (v_school, v_item, v_q2, 300),
         (v_school, v_item, v_q3, 300), (v_school, v_item, v_q4, 300);

  /* ---- LKG × RTE: concessional, and deliberately partial ----------------- */
  insert into fee_structures (school_id, academic_session_id, class_id, category_id, name)
  values (v_school, v_session, v_lkg, v_rte, 'LKG — RTE') returning id into v_structure;

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_tuition, true, v_quarterly, 1) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 500), (v_school, v_item, v_q2, 500),
         (v_school, v_item, v_q3, 500), (v_school, v_item, v_q4, 500);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_exam, true, v_quarterly, 2) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q2, 400), (v_school, v_item, v_q4, 400);

  -- The rest are off: an RTE child is not charged transport or activity here.
  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  select v_school, v_structure, t.id, false, null, 3
    from unnest(array[v_transp, v_activity, v_admis, v_optional]) as t(id);

  /* ---- LKG × Staff Ward: half done -------------------------------------- */
  insert into fee_structures (school_id, academic_session_id, class_id, category_id, name)
  values (v_school, v_session, v_lkg, v_staff, 'LKG — Staff Ward') returning id into v_structure;

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_tuition, true, v_quarterly, 1) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 1500), (v_school, v_item, v_q2, 1500),
         (v_school, v_item, v_q3, 1500), (v_school, v_item, v_q4, 1500);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_transp, true, v_quarterly, 2) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 1200), (v_school, v_item, v_q2, 1200),
         (v_school, v_item, v_q3, 1200), (v_school, v_item, v_q4, 1200);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_activity, true, v_quarterly, 3) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 500), (v_school, v_item, v_q2, 500),
         (v_school, v_item, v_q3, 500), (v_school, v_item, v_q4, 500);

  /* ---- UKG × General: dearer, with one head left unpriced ---------------- */
  insert into fee_structures (school_id, academic_session_id, class_id, category_id, name)
  values (v_school, v_session, v_ukg, v_general, 'UKG — General') returning id into v_structure;

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_tuition, true, v_quarterly, 1) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 3500), (v_school, v_item, v_q2, 3500),
         (v_school, v_item, v_q3, 3500), (v_school, v_item, v_q4, 3500);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_transp, true, v_quarterly, 2) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 1200), (v_school, v_item, v_q2, 1200),
         (v_school, v_item, v_q3, 1200), (v_school, v_item, v_q4, 1200);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_exam, true, v_quarterly, 3) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q2, 450), (v_school, v_item, v_q4, 450);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_admis, true, v_annual, 4) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_full, 5000);

  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_optional, true, v_quarterly, 5) returning id into v_item;
  insert into fee_structure_item_installments (school_id, item_id, installment_id, amount)
  values (v_school, v_item, v_q1, 300), (v_school, v_item, v_q2, 300),
         (v_school, v_item, v_q3, 300), (v_school, v_item, v_q4, 300);

  -- Switched on, priced at nothing. This is the state the screens now warn
  -- about, and a seed that never produces it cannot show the warning working.
  insert into fee_structure_items (school_id, structure_id, fee_type_id, is_active, schedule_id, sort_order)
  values (v_school, v_structure, v_activity, true, null, 6);

  /* ---- UKG × RTE: mapped, nothing priced --------------------------------- */
  insert into fee_structures (school_id, academic_session_id, class_id, category_id, name)
  values (v_school, v_session, v_ukg, v_rte, 'UKG — RTE') returning id into v_structure;

  -- UKG × Staff Ward is left without a structure at all: "nothing started" and
  -- "started and left empty" look different in the data and should look
  -- different on the screen.
end $$;
