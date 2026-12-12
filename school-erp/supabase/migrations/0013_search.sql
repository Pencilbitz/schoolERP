-- =============================================================================
-- 0013 — GLOBAL SEARCH.
--
-- Phase 0 backfill. One RPC behind the ⌘K palette that sweeps every entity a
-- user is allowed to see, in a single round trip.
--
-- SECURITY DEFINER because it reads several tables, so every branch re-checks
-- `can_access()` for its own page key — a Front Desk user searching "Kumar"
-- gets enquiries but never staff salaries. Skipping that check here would turn
-- the palette into a way around RLS.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- Trigram indexes keep partial-name matching off sequential scans once a school
-- has a few thousand students.
create extension if not exists pg_trgm;

create index if not exists idx_students_search_trgm
  on public.students using gin (
    (coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' ||
     coalesce(admission_no, '') || ' ' || coalesce(phone, '')) gin_trgm_ops
  );

create index if not exists idx_staff_search_trgm
  on public.staff using gin (
    (coalesce(first_name, '') || ' ' || coalesce(last_name, '') || ' ' ||
     coalesce(employee_no, '') || ' ' || coalesce(phone, '')) gin_trgm_ops
  );

create index if not exists idx_enquiries_search_trgm
  on public.admission_enquiries using gin (
    (coalesce(student_name, '') || ' ' || coalesce(parent_name, '') || ' ' ||
     coalesce(enquiry_no, '') || ' ' || coalesce(application_no, '') || ' ' ||
     coalesce(phone, '')) gin_trgm_ops
  );

-- -----------------------------------------------------------------------------
-- global_search
--
-- `rank` is a hand-rolled relevance score rather than ts_rank: an exact
-- identifier hit (admission number, employee number) must always outrank a
-- fuzzy name match, which full-text scoring does not guarantee.
-- -----------------------------------------------------------------------------
drop function if exists public.global_search(text, integer);
create or replace function public.global_search(
  p_query text,
  p_limit integer default 8
)
returns table (
  kind     text,
  id       uuid,
  title    text,
  subtitle text,
  meta     text,
  url      text,
  rank     integer
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_q         text := lower(trim(coalesce(p_query, '')));
  v_like      text;
  v_limit     integer := least(greatest(coalesce(p_limit, 8), 1), 25);
begin
  -- One character matches half the school; make the caller type more.
  if v_school_id is null or length(v_q) < 2 then
    return;
  end if;

  v_like := '%' || v_q || '%';

  if public.can_access('students', false) then
    return query
    select
      'student'::text,
      s.id,
      trim(s.first_name || ' ' || coalesce(s.last_name, '')),
      nullif(trim(coalesce(s.class_name, '') || ' ' || coalesce(s.section, '')), ''),
      s.admission_no,
      '/students/' || s.id,
      case
        when lower(coalesce(s.admission_no, '')) = v_q then 100
        when lower(s.first_name) like v_q || '%' then 80
        else 50
      end
    from public.students s
    where s.school_id = v_school_id
      and s.status = 'active'
      and not s.promoted
      and (
        lower(coalesce(s.first_name, '')) like v_like
        or lower(coalesce(s.last_name, '')) like v_like
        or lower(coalesce(s.admission_no, '')) like v_like
        or coalesce(s.phone, '') like v_like
        or lower(coalesce(s.guardian_name, '')) like v_like
      )
    order by 7 desc, 3
    limit v_limit;
  end if;

  if public.can_access('staff', false) then
    return query
    select
      'staff'::text,
      st.id,
      trim(st.first_name || ' ' || coalesce(st.last_name, '')),
      nullif(trim(coalesce(st.designation, '') || ' · ' || coalesce(st.department, '')), ' · '),
      st.employee_no,
      '/staff/' || st.id,
      case
        when lower(coalesce(st.employee_no, '')) = v_q then 100
        when lower(st.first_name) like v_q || '%' then 80
        else 50
      end
    from public.staff st
    where st.school_id = v_school_id
      and st.status = 'active'
      and (
        lower(coalesce(st.first_name, '')) like v_like
        or lower(coalesce(st.last_name, '')) like v_like
        or lower(coalesce(st.employee_no, '')) like v_like
        or coalesce(st.phone, '') like v_like
        or lower(coalesce(st.email, '')) like v_like
      )
    order by 7 desc, 3
    limit v_limit;
  end if;

  if public.can_access('admissions', false) then
    return query
    select
      'enquiry'::text,
      e.id,
      e.student_name,
      nullif(trim(coalesce(e.class_applied, '') || ' · ' || initcap(e.status)), ' · '),
      coalesce(e.application_no, e.enquiry_no),
      '/admission/' || e.id,
      case
        when lower(coalesce(e.enquiry_no, '')) = v_q
          or lower(coalesce(e.application_no, '')) = v_q then 100
        when lower(e.student_name) like v_q || '%' then 80
        else 50
      end
    from public.admission_enquiries e
    where e.school_id = v_school_id
      and (
        lower(coalesce(e.student_name, '')) like v_like
        or lower(coalesce(e.parent_name, '')) like v_like
        or lower(coalesce(e.enquiry_no, '')) like v_like
        or lower(coalesce(e.application_no, '')) like v_like
        or coalesce(e.phone, '') like v_like
      )
    order by 7 desc, 3
    limit v_limit;
  end if;

  if public.can_access('fees', false) then
    return query
    select
      'receipt'::text,
      r.id,
      'Receipt ' || coalesce(r.receipt_no, '—'),
      -- A receipt hangs off either a student or an enquiry, never both.
      coalesce(nullif(trim(s.first_name || ' ' || coalesce(s.last_name, '')), ''), e.student_name),
      r.fee_for || ' · ' || to_char(r.amount, 'FM999999990.00'),
      '/fees/collection',
      case when lower(coalesce(r.receipt_no, '')) = v_q then 100 else 50 end
    from public.fee_receipts r
    left join public.students s            on s.id = r.student_id
    left join public.admission_enquiries e on e.id = r.enquiry_id
    where r.school_id = v_school_id
      and r.deleted_at is null
      and (
        lower(coalesce(r.receipt_no, '')) like v_like
        or lower(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')) like v_like
        or lower(coalesce(e.student_name, '')) like v_like
      )
    order by 7 desc, 3
    limit v_limit;
  end if;
end $$;

grant execute on function public.global_search(text, integer) to authenticated;

notify pgrst, 'reload schema';
