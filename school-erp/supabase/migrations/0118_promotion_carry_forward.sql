-- =============================================================================
-- 0118 — WHAT A CHILD LOSES BY BEING PROMOTED.
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- `promote_students` copies a child forward by naming the columns it carries.
-- Two it never named: `fee_category_id` and `house_id`. So a child on RTE or
-- Staff Ward arrived in the new session allocated to nothing, and 0044 is
-- explicit that this is not a harmless default — "Null means the school has not
-- allocated them yet, which is not the same as General." The fee a concession
-- family owes in the new year was therefore decided by an omission in a column
-- list, and silently: nothing errors, the child is simply billed as though the
-- concession had never been granted. Their house went the same way, which is
-- smaller but no more correct — a child does not change house by moving up a
-- year.
--
-- ── Why copying the id is right here ───────────────────────────────────────
-- Both `student_fee_categories` and `houses` are keyed `unique (school_id,
-- name)` with no `academic_session_id`: they belong to the school, not to the
-- year. So the id stays valid across a session boundary and is carried as-is.
-- Had either been session-scoped this would have needed a lookup by name in the
-- target year instead, and copying the id would have pointed the new row at
-- last year's record.
--
-- ── What is deliberately NOT carried ───────────────────────────────────────
--   * `section` / `section_id` — re-assigned in the new year, as before.
--   * `roll_no` — re-issued by `generate_roll_numbers()` per class-section.
--   * `class_id` — resolved by the `sync_student_scope_ids` trigger (0022)
--     from `class_name` and the target session. Setting it here would fight
--     that trigger for no gain.
--
-- No backfill accompanies this. `promoted_from_id` only exists from 0103, and
-- at the time of writing no row carries one, so there is no promoted student to
-- repair — and a blanket fill of nulls on older rows would be guessing at
-- allocations a school may have set by hand.
-- =============================================================================

create or replace function public.promote_students(
  p_student_ids   uuid[],
  p_to_session_id uuid,
  p_to_class_name text,
  p_kind          text default 'permanent',
  p_reason        text default null
)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_school_id    uuid := public.current_school_id();
  v_count        int  := 0;
  v_from_session uuid;
  v_from_class   text;
  v_kind         text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'permanent');
  v_reason       text := nullif(btrim(coalesce(p_reason, '')), '');
  v_run_id       uuid;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to promote students';
  end if;
  if v_kind not in ('permanent', 'provisional') then
    raise exception 'Unknown promotion kind: %', p_kind;
  end if;
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    return 0;
  end if;

  -- The target session must belong to the caller's school.
  if not exists (
    select 1 from public.academic_sessions
    where id = p_to_session_id and school_id = v_school_id
  ) then
    raise exception 'Target session does not belong to this school';
  end if;

  select academic_session_id, class_name into v_from_session, v_from_class
  from public.students
  where id = p_student_ids[1] and school_id = v_school_id;

  -- Promoting into the year the child is already in puts two rows for one
  -- child inside one session, which no amount of undoing tidies afterwards.
  if v_from_session is not distinct from p_to_session_id then
    raise exception 'These students are already in that academic session';
  end if;

  -- The run is written first so every row it creates can name it, which is
  -- what lets one batch be found again and undone as a batch.
  insert into public.promotion_runs (
    school_id, from_session_id, to_session_id, from_class_name, to_class_name,
    student_count, performed_by, action, kind, note)
  values (v_school_id, v_from_session, p_to_session_id, v_from_class, p_to_class_name,
          0, auth.uid(), 'promote', v_kind, v_reason)
  returning id into v_run_id;

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name, gender,
    dob, email, phone, guardian_name, guardian_phone, father_name, mother_name,
    class_name, section, religion, blood_group, date_of_admission, status,
    promoted, username, login_enabled, photo_url, details, custom_fields,
    promoted_from_id, promotion_run_id, promotion_kind, provisional_reason,
    -- 0118: the allocations that belong to the child, not to the year.
    fee_category_id, house_id
  )
  select
    s.school_id, p_to_session_id, s.admission_no, s.first_name, s.last_name, s.gender,
    s.dob, s.email, s.phone, s.guardian_name, s.guardian_phone, s.father_name, s.mother_name,
    p_to_class_name,
    null,              -- section is re-assigned in the new year
    s.religion, s.blood_group, s.date_of_admission, 'active',
    false, s.username, s.login_enabled, s.photo_url, s.details, s.custom_fields,
    s.id, v_run_id, v_kind,
    case when v_kind = 'provisional' then v_reason end,
    s.fee_category_id, s.house_id
  from public.students s
  where s.id = any (p_student_ids)
    and s.school_id = v_school_id
    and not s.promoted;

  get diagnostics v_count = row_count;

  update public.students
     set promoted = true
   where id = any (p_student_ids)
     and school_id = v_school_id
     and not promoted;

  update public.promotion_runs set student_count = v_count where id = v_run_id;

  return v_count;
end $$;

revoke all on function public.promote_students(uuid[], uuid, text, text, text) from public, anon;
grant execute on function public.promote_students(uuid[], uuid, text, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Verification — by round trip, not by reading the function back.
--
-- Asserting that the source text mentions the columns would pass on a function
-- that names them and carries nulls. So this promotes a real child and reads
-- the allocations off the row that comes out.
--
-- The migration owner has no profile, so `current_school_id()` would be null
-- and the function would refuse itself. `auth.uid()` resolves from
-- `request.jwt.claims`, so the claim is set transaction-locally to a profile
-- that actually holds the grant — which also means `can_access` is exercised
-- rather than bypassed. Everything the probe creates is removed on the way out,
-- and the whole file is one transaction, so a failure leaves nothing behind.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   uuid;
  v_profile  uuid;
  v_from     uuid;
  v_to       uuid;
  v_cat      uuid;
  v_house    uuid;
  v_src      uuid;
  v_new      uuid;
  v_n        int;
  v_got_cat  uuid;
  v_got_hse  uuid;
  v_can      boolean := false;
begin
  -- A school with at least two sessions, and someone in it who may promote.
  select s.id, a1.id, a2.id into v_school, v_from, v_to
    from public.schools s
    join public.academic_sessions a1 on a1.school_id = s.id
    join public.academic_sessions a2 on a2.school_id = s.id and a2.id <> a1.id
   limit 1;

  if v_school is null then
    raise notice '0118: no school with two sessions — round trip skipped';
    return;
  end if;

  -- Whichever profile comes first is, in this project, a `staff` login with no
  -- promotion grant — and stopping on that basis is precisely how a
  -- verification comes to pass without ever running. Look for one that actually
  -- holds the grant, and treat finding none as a failure rather than a reason
  -- to skip: a school with two sessions and nobody who may promote is itself
  -- worth failing on.
  for v_profile in
    select p.id from public.profiles p where p.school_id = v_school
  loop
    perform set_config('request.jwt.claims',
                       json_build_object('sub', v_profile)::text, true);
    if public.can_access('promotion', true) then
      v_can := true;
      exit;
    end if;
  end loop;

  if not v_can then
    raise exception '0118: no profile in this school may promote, so the round trip could not run';
  end if;

  insert into public.student_fee_categories (school_id, name)
  values (v_school, '0118 probe category') returning id into v_cat;
  insert into public.houses (school_id, name)
  values (v_school, '0118 probe house') returning id into v_house;

  insert into public.students (
    school_id, academic_session_id, first_name, class_name, fee_category_id, house_id)
  values (v_school, v_from, '0118 probe child', '0118-probe-class', v_cat, v_house)
  returning id into v_src;

  v_n := public.promote_students(array[v_src], v_to, '0118-probe-class-next');
  if v_n <> 1 then
    raise exception '0118: the probe child was not promoted (got %)', v_n;
  end if;

  select id, fee_category_id, house_id into v_new, v_got_cat, v_got_hse
    from public.students where promoted_from_id = v_src;

  if v_got_cat is distinct from v_cat then
    raise exception '0118: promotion dropped the fee category (expected %, got %)',
      v_cat, v_got_cat;
  end if;
  if v_got_hse is distinct from v_house then
    raise exception '0118: promotion dropped the house (expected %, got %)',
      v_house, v_got_hse;
  end if;

  -- And the things that must NOT be carried are still clear.
  if exists (select 1 from public.students
              where id = v_new and (section is not null or roll_no is not null)) then
    raise exception '0118: promotion carried a section or roll number forward';
  end if;

  delete from public.students where id = v_new;
  delete from public.students where id = v_src;
  delete from public.promotion_runs
   where school_id = v_school and to_class_name = '0118-probe-class-next';
  delete from public.houses where id = v_house;
  delete from public.student_fee_categories where id = v_cat;

  raise notice '0118: round trip passed — fee category and house carried forward';
end $$;

notify pgrst, 'reload schema';
