-- =============================================================================
-- 0042 — The enquiry form's locked fields match what it actually renders
--
-- Two corrections, both found by wiring the form rather than by reading it:
--
--   `academic_session_id` is a real select on the enquiry form and was not in
--   the lock list. An enquiry with no admission session cannot be counted
--   against a seat or converted, so hiding it produces a record the pipeline
--   cannot move.
--
--   `status` was locked but the form has no input for it — the stage is moved by
--   the pipeline stepper. Locking a field nobody can edit protects nothing; it
--   only makes the rule harder to read.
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
           when 'enquiry'     then p_field_key in ('student_name', 'class_applied',
                                                   'academic_session_id')
           when 'application' then p_field_key in ('student_name', 'class_applied',
                                                   'academic_session_id')
           when 'portal'      then p_field_key in ('student_name', 'class_applied', 'phone')
           else false
         end
$$;

update public.form_field_settings
   set is_visible = true
 where form_key in ('enquiry', 'application')
   and source = 'column'
   and field_key = 'academic_session_id'
   and not is_visible;

do $$
begin
  if not public.form_field_locked('enquiry', 'column', 'academic_session_id') then
    raise exception '0042: the enquiry session field is still hidable';
  end if;
  if not public.form_field_locked('application', 'column', 'academic_session_id') then
    raise exception '0042: the application session field is still hidable';
  end if;
  if public.form_field_locked('enquiry', 'column', 'status') then
    raise exception '0042: status is still locked on a form that cannot edit it';
  end if;
  if not public.form_field_locked('student', 'column', 'academic_session_id') then
    raise exception '0042: 0041''s student lock was lost';
  end if;
  raise notice '0042: enquiry/application session locked, phantom status lock removed';
end $$;
