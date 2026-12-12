do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_past     uuid;   -- last day well behind us
  v_lastday  uuid;   -- last day is TODAY
  v_future   uuid;   -- last day still to come
  v_promoted uuid;   -- last year's read-only record
  v_tc_soon  uuid;   -- TC issued, leaving date in the future
  v_tc_past  uuid;   -- TC issued, leaving date behind us
  v_exit     uuid;
  v_today    date := (now() at time zone 'Asia/Kolkata')::date;
  v_status   text;
  v_from     date;
  v_type     text;
  v_reason   text;
  v_ok       text := '';
begin
  insert into public.schools (name, code) values ('ZZ G-leave probe', 'zz-gleave-probe')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name) values (v_school, '2099-2100')
    returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Probe') returning id into v_class;

  -- 0087 refuses an exit that arrives already approved unless the school has
  -- switched approval off. This probe is about the leaving DATE, not about who
  -- signs it off, so it switches approval off rather than inventing an approver
  -- and a route to satisfy a rule it is not testing.
  insert into public.student_settings (school_id, exit_approval_required)
    values (v_school, false)
    on conflict (school_id) do update set exit_approval_required = false;

  insert into public.students (school_id, academic_session_id, class_id, first_name,
                               status, inactive_type, inactive_reason, inactive_from)
    values (v_school, v_session, v_class, 'Past', 'active',
            'relocated', 'Family moved in the spring.', v_today - 30)
    returning id into v_past;

  insert into public.students (school_id, academic_session_id, class_id, first_name,
                               status, inactive_type, inactive_reason, inactive_from)
    values (v_school, v_session, v_class, 'Lastday', 'active',
            'relocated', 'Today is their last day.', v_today)
    returning id into v_lastday;

  insert into public.students (school_id, academic_session_id, class_id, first_name,
                               status, inactive_type, inactive_reason, inactive_from)
    values (v_school, v_session, v_class, 'Future', 'active',
            'relocated', 'Leaving at the end of term.', v_today + 21)
    returning id into v_future;

  insert into public.students (school_id, academic_session_id, class_id, first_name,
                               status, promoted, inactive_type, inactive_reason, inactive_from)
    values (v_school, v_session, v_class, 'Promoted', 'active', true,
            'relocated', 'Last year''s row.', v_today - 30)
    returning id into v_promoted;

  ---------------------------------------------------------------------------
  -- The sweep.
  ---------------------------------------------------------------------------
  perform public.apply_due_student_deactivations();

  -- 1. A last day already behind us takes the child off the roll.
  select status into v_status from public.students where id = v_past;
  if v_status <> 'inactive' then
    raise exception 'G-leave: a student whose last day was a month ago is still on the roll (%)', v_status;
  end if;
  v_ok := v_ok || '1';

  -- 2. Today's last day does NOT. They attended today; they come off tomorrow.
  select status into v_status from public.students where id = v_lastday;
  if v_status <> 'active' then
    raise exception 'G-leave: a student was taken off the roll on the very day they last attended';
  end if;
  v_ok := v_ok || '2';

  -- 3. Neither does a date still to come.
  select status into v_status from public.students where id = v_future;
  if v_status <> 'active' then
    raise exception 'G-leave: a student was taken off the roll three weeks early';
  end if;
  v_ok := v_ok || '3';

  -- 4. Last year's history is not rewritten, however overdue it looks.
  select status into v_status from public.students where id = v_promoted;
  if v_status <> 'active' then
    raise exception 'G-leave: the sweep rewrote a promoted record';
  end if;
  v_ok := v_ok || '4';

  -- 5. Running it again changes nothing new — it is safe on every schedule.
  perform public.apply_due_student_deactivations();
  select status into v_status from public.students where id = v_lastday;
  if v_status <> 'active' then
    raise exception 'G-leave: a second run flipped a student the first correctly left alone';
  end if;
  v_ok := v_ok || '5';

  -- 6. Catching up. Move the future student's last day into the past — the way
  --    a night the job did not run leaves the world — and the next run must
  --    still apply it rather than waiting for a date that has gone.
  update public.students set inactive_from = v_today - 200 where id = v_future;
  perform public.apply_due_student_deactivations();
  select status into v_status from public.students where id = v_future;
  if v_status <> 'inactive' then
    raise exception 'G-leave: an overdue leaving date was skipped instead of caught up';
  end if;
  v_ok := v_ok || '6';

  ---------------------------------------------------------------------------
  -- The certificate path.
  ---------------------------------------------------------------------------
  insert into public.students (school_id, academic_session_id, class_id, first_name)
    values (v_school, v_session, v_class, 'TcSoon') returning id into v_tc_soon;

  insert into public.student_exits (school_id, student_id, leaving_date, reason, status)
    values (v_school, v_tc_soon, v_today + 14, 'Father transferred to Pune.', 'approved')
    returning id into v_exit;

  update public.student_exits
     set status = 'issued', tc_no = 'ZZTC-SOON', issued_on = v_today
   where id = v_exit;

  -- 7. The paper is issued, the desk is not yet empty.
  select status, inactive_from into v_status, v_from
    from public.students where id = v_tc_soon;
  if v_status <> 'active' then
    raise exception 'G-leave: issuing a TC a fortnight early took the child off the roll immediately';
  end if;
  if v_from <> v_today + 14 then
    raise exception 'G-leave: the certificate''s own leaving date was not recorded as the schedule (%)', v_from;
  end if;
  v_ok := v_ok || '7';

  -- 8. And the schedule is real: the sweep applies it once the day has passed.
  update public.students set inactive_from = v_today - 1 where id = v_tc_soon;
  perform public.apply_due_student_deactivations();
  select status into v_status from public.students where id = v_tc_soon;
  if v_status <> 'inactive' then
    raise exception 'G-leave: a TC-scheduled student was never picked up by the sweep';
  end if;
  v_ok := v_ok || '8';

  -- 9. A TC whose leaving date has passed still applies at once, as before.
  insert into public.students (school_id, academic_session_id, class_id, first_name)
    values (v_school, v_session, v_class, 'TcPast') returning id into v_tc_past;
  insert into public.student_exits (school_id, student_id, leaving_date, reason, status)
    values (v_school, v_tc_past, v_today - 7, 'Left before the certificate was asked for.', 'approved')
    returning id into v_exit;
  update public.student_exits
     set status = 'issued', tc_no = 'ZZTC-PAST', issued_on = v_today
   where id = v_exit;

  select status, inactive_type, inactive_reason into v_status, v_type, v_reason
    from public.students where id = v_tc_past;
  if v_status <> 'inactive' then
    raise exception 'G-leave: a TC for a date already past left the student on the roll';
  end if;
  v_ok := v_ok || '9';

  -- 10. And it says why — the gap 0252 declared closed and 0069 never closed.
  if v_type is null or v_reason is null then
    raise exception 'G-leave: a TC-issued student is inactive with no recorded reason';
  end if;
  v_ok := v_ok || 'A';

  -- 11. Coming back clears the note, so a returning child carries no leaving date.
  update public.students set status = 'active' where id = v_tc_past;
  select inactive_from, inactive_type into v_from, v_type
    from public.students where id = v_tc_past;
  if v_from is not null or v_type is not null then
    raise exception 'G-leave: a student made active again still carries a leaving date';
  end if;
  v_ok := v_ok || 'B';

  ---------------------------------------------------------------------------
  -- Every assertion passed. Raise, so school, students, exits and all are
  -- rolled back — the same trick G13 uses, and the reason this can be run
  -- against a live database without leaving a probe school behind.
  ---------------------------------------------------------------------------
  raise exception 'G-LEAVE PASS %', v_ok;
end $$;
