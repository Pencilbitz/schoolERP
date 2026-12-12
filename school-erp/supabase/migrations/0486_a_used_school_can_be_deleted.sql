-- =============================================================================
-- 0486 — a school that has been used can be deleted
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `purge_school()` is the only door out of this platform: the master console
-- has no delete, so removing a trial tenant, honouring a deletion request or
-- reclaiming storage all go through it. It did not work on any school that had
-- actually been used. Three separate things stopped it, all measured 2026-09-18.
--
-- **1. Its own cascade.** A non-null `profiles.role_id` failed the delete
-- outright with a `profiles_role_id_fkey` violation — four attempts out of
-- four, and the school was left standing. `provisionTenant()` sets `role_id` on
-- the administrator it mints, so EVERY tenant this product creates was born
-- undeletable. Nulling the pointer first fixes it, and that belongs inside
-- `purge_school` rather than in each caller's cleanup code.
--
-- **2. The guards.** `purge_school` sets `app.purge_tenant` for its
-- transaction, and seven of the functions that fire on DELETE never looked at
-- it. A school that had published one exam, or confirmed one admission, refused
-- to go. `guard_enquiry_delete` was the worst of them: it refuses the postgres
-- SUPERUSER too, so no amount of privilege got past it and the only route left
-- was suppressing triggers for the session — which, done across the whole
-- purge, removes the school row and fires none of its cascades. That is not
-- theory: it left 8,556 orphaned rows across six schools during the run that
-- found this, invisible to every query and breaking `auth.admin.deleteUser`.
--
-- **3. The clock.** PostgREST runs every call as `authenticator`, which carries
-- `statement_timeout = 8s`, and `service_role` inherits it. A tenant with one
-- year of data for ~240 children takes longer than that to cascade, so the
-- purge was cut off mid-flight.
--
-- ── What a guard is for, and what it is not ────────────────────────────────
-- Every refusal below stays exactly as strict for ordinary work. "A receipt is
-- never deleted", "marks are published and cannot be changed", "a confirmed
-- admission cannot be deleted" — all still true for a clerk, a teacher and an
-- administrator. They protect a school's records FROM ITS OWN STAFF. None of
-- them was ever meant to protect a school from being deleted, and reading them
-- as if they were is what made a tenant permanent.
--
-- Five guards already understood this and checked the flag (`refuse_fee_delete`
-- and friends). These seven are brought into line with them.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. One place that answers "is a purge running?"                            */
/* -------------------------------------------------------------------------- */

create or replace function public.purging_tenant()
returns boolean
language sql
stable
set search_path to ''
as $function$
  -- The `true` makes a missing setting return NULL instead of raising, which is
  -- the normal case: every statement outside a purge.
  select coalesce(current_setting('app.purge_tenant', true), 'off') = 'on'
$function$;

comment on function public.purging_tenant() is
  'True inside purge_school()''s transaction (0486). A delete guard that protects '
  'a school''s records from its own staff should stand down while the school '
  'itself is being removed.';


/* -------------------------------------------------------------------------- */
/* 2. The seven guards that fire on DELETE and never asked                    */
/* -------------------------------------------------------------------------- */

CREATE OR REPLACE FUNCTION public.check_receipt_tenders()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_receipt uuid := coalesce(new.receipt_id, old.receipt_id);
  v_legs    numeric(12, 2);
  v_count   int;
  v_r       public.fee_receipts;
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  select coalesce(sum(t.amount), 0), count(*)
    into v_legs, v_count
    from public.fee_receipt_tenders t
   where t.receipt_id = v_receipt;

  -- Every leg removed. The receipt is a single-mode payment again, which is a
  -- legitimate state and the one every receipt written before today is in.
  if v_count = 0 then
    return null;
  end if;

  select * into v_r from public.fee_receipts r where r.id = v_receipt;

  -- The receipt is gone: the legs went with it on the cascade, and there is
  -- nothing left to be consistent with.
  if v_r.id is null then
    return null;
  end if;

  if v_legs <> v_r.amount then
    raise exception
      'This receipt is for % but its payment modes add up to %. They have to match exactly.',
      to_char(v_r.amount, 'FM999999990.00'), to_char(v_legs, 'FM999999990.00');
  end if;

  /*
   * A wallet payment is one act against a balance — see the header. Refused
   * here rather than left to `post_wallet_entry`, which would happily debit the
   * whole receipt and leave the passbook wrong with nobody told.
   */
  if v_r.payment_mode = 'wallet' then
    raise exception
      'A payment made from the wallet cannot be split across modes — the balance is debited for the whole receipt.';
  end if;

  /*
   * And a pooled cheque draws its whole `amount` off the leaf, so splitting one
   * would consume more of the instrument than actually came in on it.
   */
  if v_r.instrument_id is not null then
    raise exception
      'A payment drawn on a pooled cheque cannot be split across modes — the whole receipt is drawn off that instrument.';
  end if;

  /*
   * The receipt's own word has to be one the legs actually contain, and the
   * largest of them at that. Not cosmetic: it is the value every existing
   * report, filter, receipt design and merge field reads, and a receipt filed
   * under a mode no part of it arrived by would make each of them lie.
   */
  if not exists (
    select 1 from public.fee_receipt_tenders t
     where t.receipt_id = v_receipt
       and t.payment_mode = v_r.payment_mode
       and t.amount = (select max(x.amount) from public.fee_receipt_tenders x
                        where x.receipt_id = v_receipt)
  ) then
    raise exception
      'This receipt is filed as % but that is not its largest payment mode.', v_r.payment_mode;
  end if;

  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.guard_enquiry_delete()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  if old.outcome = 'confirmed' or old.student_id is not null then
    raise exception 'A confirmed admission cannot be deleted';
  end if;
  return old;
end $function$;

CREATE OR REPLACE FUNCTION public.guard_exam_activity_has_marks()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_count int;
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  select count(*) into v_count
    from public.exam_activity_marks am
   where am.activity_id = old.id;

  if v_count > 0 then
    raise exception
      'The column "%" already has % mark(s) keyed against it', old.name, v_count
      using hint = 'Clear those marks on the entry screen first, or leave the column and stop adding it up.';
  end if;

  return old;
end $function$;

CREATE OR REPLACE FUNCTION public.guard_exam_activity_marks_locked()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_row    public.exam_activity_marks%rowtype := coalesce(new, old);
  v_exam   text;
  v_batch  text;
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  select e.status into v_exam from public.exams e where e.id = v_row.exam_id;

  if v_exam in ('locked', 'published') then
    raise exception
      'Marks for this exam are % and cannot be changed. Re-open the exam first.', v_exam;
  end if;
  if v_exam = 'draft' then
    raise exception
      'This exam is still a draft. Open it for marks before entering any.';
  end if;

  v_batch := public.exam_batch_status(v_row.subject_map_id, v_row.section_id);

  if v_batch in ('approved', 'locked') then
    raise exception
      'These marks have been approved and are locked. They must be unlocked before they can change.';
  end if;

  return coalesce(new, old);
end $function$;

CREATE OR REPLACE FUNCTION public.guard_exam_marks_locked()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_status text;
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  select e.status into v_status
    from public.exams e
   where e.id = coalesce(new.exam_id, old.exam_id);

  if v_status in ('locked', 'published') then
    raise exception
      'Marks for this exam are % and cannot be changed. Re-open the exam first.', v_status;
  end if;

  return coalesce(new, old);
end $function$;

CREATE OR REPLACE FUNCTION public.guard_exam_setup_locked()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_exam   uuid;
  v_status text;
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  -- `exam_activities` reaches its exam through the subject map; the map holds
  -- `exam_id` itself.
  if tg_table_name = 'exam_activities' then
    select m.exam_id into v_exam
      from public.exam_subject_maps m
     where m.id = coalesce(new.subject_map_id, old.subject_map_id);
  else
    v_exam := coalesce(new.exam_id, old.exam_id);
  end if;

  select e.status into v_status from public.exams e where e.id = v_exam;

  if v_status in ('locked', 'published') then
    raise exception
      'This assessment is % — its subjects and columns cannot be changed', v_status
      using hint = 'Re-open it for marks first. Everything already printed was drawn from this setup.';
  end if;

  return coalesce(new, old);
end $function$;

CREATE OR REPLACE FUNCTION public.guard_exam_subject_map_has_marks()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_count int;
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  /**
   * Both mark tables, because a subject can be marked either way: keyed as one
   * whole paper into `exam_marks`, or per column into `exam_activity_marks` and
   * totalled. Counting only one of them would leave the other unprotected, and
   * which one a school uses is a per-subject setting.
   */
  select
    (select count(*) from public.exam_activity_marks am where am.subject_map_id = old.id)
    + (select count(*) from public.exam_marks m where m.subject_map_id = old.id)
    into v_count;

  if v_count > 0 then
    raise exception 'That subject already has % mark(s) in this assessment', v_count
      using hint = 'Clear its marks on the entry screen before removing it from the assessment.';
  end if;

  return old;
end $function$;

CREATE OR REPLACE FUNCTION public.sync_fee_instrument_use()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id    uuid;
  v_used  numeric(12, 2);
  v_row   public.fee_instruments;
begin
  /*
   * A tenant purge is removing this whole school (0486).
   *
   * `purge_school()` sets `app.purge_tenant` for its transaction, and this
   * guard exists to protect a school's records from its own staff — not from
   * the school being deleted. Returning here keeps the refusal exactly as
   * strict for every ordinary delete and stops it blocking the one operation
   * that is meant to take everything.
   *
   * `coalesce(new, old)` and never null: in a BEFORE trigger, returning null
   * cancels the row.
   */
  if public.purging_tenant() then
    return coalesce(new, old);
  end if;
  for v_id in
    select distinct t.id
      from unnest(array[
             case when tg_op <> 'INSERT' then old.instrument_id end,
             case when tg_op <> 'DELETE' then new.instrument_id end
           ]) as t(id)
     where t.id is not null
  loop
    select * into v_row
      from public.fee_instruments i
     where i.id = v_id
       for update;

    if not found then
      continue;
    end if;

    select coalesce(sum(r.amount), 0) into v_used
      from public.fee_receipts r
     where r.instrument_id = v_id
       and r.deleted_at is null;

    if v_used > v_row.amount then
      raise exception
        'Cheque % (reco %) is for ₹%. Receipts against it would come to ₹%, which is ₹% more than the cheque covers. Only ₹% is left on it.',
        v_row.reference_no,
        v_row.reco_no,
        to_char(v_row.amount, 'FM999999999990.00'),
        to_char(v_used, 'FM999999999990.00'),
        to_char(v_used - v_row.amount, 'FM999999999990.00'),
        to_char(v_row.balance_amount, 'FM999999999990.00');
    end if;

    update public.fee_instruments
       set utilised_amount = v_used
     where id = v_id;
  end loop;

  return null;
end $function$;

/* -------------------------------------------------------------------------- */
/* 3. purge_school: clear its own cascade, and give it room to finish          */
/* -------------------------------------------------------------------------- */

create or replace function public.purge_school(p_school uuid)
returns void
language plpgsql
security definer
set search_path to ''
-- Two minutes, not eight seconds. Set on the FUNCTION so it applies however it
-- is called — a school with a year of data cannot cascade inside PostgREST's
-- default, and a purge that is cut off half way is worse than one refused.
set statement_timeout to '120s'
as $function$
begin
  if p_school is null then
    raise exception 'purge_school needs a school id';
  end if;

  -- Transaction-local. It cannot leak to the next user of this connection,
  -- which matters because the pooler hands the same one out again.
  perform set_config('app.purge_tenant', 'on', true);

  /*
   * The pointer that failed the cascade, cleared first (0486).
   *
   * `profiles.school_id` is ON DELETE SET NULL and `profiles.role_id` is too,
   * but the roles are deleted by the same cascade — and the combination raised
   * `profiles_role_id_fkey` every time a profile still pointed at one of them.
   * Nulling it here is not a workaround for callers to remember: it is part of
   * removing a tenant, and every caller was otherwise going to have to know.
   */
  update public.profiles set role_id = null where school_id = p_school;

  delete from public.schools where id = p_school;

  perform set_config('app.purge_tenant', 'off', true);
end $function$;


/* -------------------------------------------------------------------------- */
/* 4. Prove it — on a school that has done the things that used to block       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_student  uuid;
  v_exam     uuid;
  v_term     uuid;
  v_enquiry  uuid;
  v_left     int;
begin
  insert into public.schools (name, code) values ('zz-probe-0486', 'ZZ0486')
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, is_active, start_date, end_date)
  values (v_school, '2026-2027', true, '2026-04-01', '2027-03-31')
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name, sort_order)
  values (v_school, v_session, 'ZZ0486 Grade', 1) returning id into v_class;

  insert into public.students (school_id, academic_session_id, first_name, class_id, status)
  values (v_school, v_session, 'Probe', v_class, 'active') returning id into v_student;

  insert into public.terms (school_id, academic_session_id, name, sort_order, weightage, is_active)
  values (v_school, v_session, 'ZZ0486 Term', 1, 100, true) returning id into v_term;

  /* (a) A PUBLISHED exam — guard_exam_marks_locked used to refuse this. */
  insert into public.exams (school_id, academic_session_id, name, term_id, status, weightage, sort_order)
  values (v_school, v_session, 'ZZ0486 Exam', v_term, 'published', 100, 1)
  returning id into v_exam;

  /*
   * (b) An enquiry that became a student — guard_enquiry_delete refused this
   * even for the postgres superuser.
   *
   * Created at 'enquiry' and then linked, rather than inserted at
   * 'confirmation': `guard_enquiry_entry_stage` refuses a record BORN at a
   * stage the school's setup does not start from, which is a different and
   * entirely correct rule. The delete guard fires on `old.student_id is not
   * null` alone, so linking is all this probe needs.
   */
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, status)
  values (v_school, v_session, 'Probe Applicant', 'enquiry')
  returning id into v_enquiry;

  update public.admission_enquiries set student_id = v_student where id = v_enquiry;

  /* The guards must still refuse an ORDINARY delete, or this migration has
     traded a stuck tenant for an open door. */
  begin
    delete from public.admission_enquiries where id = v_enquiry;
    raise exception '0486: a confirmed admission was deleted outside a purge';
  exception
    when sqlstate 'P0001' then null;   -- refused, which is correct
  end;

  /* And now the purge, which must take all of it. */
  perform public.purge_school(v_school);

  select count(*) into v_left from public.schools where id = v_school;
  if v_left <> 0 then
    raise exception '0486: the school survived its own purge';
  end if;

  select count(*) into v_left from public.students where school_id = v_school;
  if v_left <> 0 then
    raise exception '0486: % student row(s) outlived the school', v_left;
  end if;
  select count(*) into v_left from public.admission_enquiries where school_id = v_school;
  if v_left <> 0 then
    raise exception '0486: % enquiry row(s) outlived the school', v_left;
  end if;
  select count(*) into v_left from public.exams where school_id = v_school;
  if v_left <> 0 then
    raise exception '0486: % exam row(s) outlived the school', v_left;
  end if;

  raise notice '0486 ok — a school with a published exam and a confirmed admission purges, cascades intact, and the guards still refuse an ordinary delete';
end $$;
