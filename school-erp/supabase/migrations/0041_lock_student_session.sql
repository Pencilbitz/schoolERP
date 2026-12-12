-- =============================================================================
-- 0041 — `academic_session_id` joins the student form's locked fields
--
-- 0039's lock list was written from the record's own schema and missed a field
-- the form actually renders: the academic session select. A student row with no
-- session is not reachable from any year the school can select — it exists and
-- no screen can find it.
--
-- 0039 is edited in step so a fresh install and an upgraded one agree; this
-- migration is what applies the change to a database that already ran it.
-- =============================================================================

create or replace function public.form_field_locked(
  p_form_key  text,
  p_source    text,
  p_field_key text
) returns boolean
language sql immutable set search_path = '' as $$
  select p_source = 'column' and case p_form_key
           when 'student'     then p_field_key in ('first_name', 'class_name', 'status',
                                                   'academic_session_id')
           when 'staff'       then p_field_key in ('first_name', 'status')
           when 'enquiry'     then p_field_key in ('student_name', 'class_applied', 'status')
           when 'application' then p_field_key in ('student_name', 'class_applied', 'status')
           when 'portal'      then p_field_key in ('student_name', 'class_applied', 'phone')
           else false
         end
$$;

-- Any row that hid it before it was locked is corrected rather than left to be
-- overruled by the resolver on every render.
update public.form_field_settings
   set is_visible = true
 where form_key = 'student'
   and source = 'column'
   and field_key = 'academic_session_id'
   and not is_visible;

do $$
begin
  if not public.form_field_locked('student', 'column', 'academic_session_id') then
    raise exception '0041: the student session field is still hidable';
  end if;
  if public.form_field_locked('staff', 'column', 'academic_session_id') then
    raise exception '0041: the lock leaked onto the staff form';
  end if;
  raise notice '0041: student academic_session_id locked';
end $$;
