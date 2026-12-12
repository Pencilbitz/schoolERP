/*
 * 0362 — the register, in the report card's keyword palette.
 *
 * `{{attendance_present_days}}` and its four companions resolve as of 0361, and
 * a token the engine answers but `template_merge_fields` does not list is
 * reported to the designer as UNRESOLVED — that table is both the palette and
 * the "is this a real token" check. Offering a working token and flagging it as
 * a mistake is how a school learns to ignore the warning that matters.
 */
insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select s.id, 'Examination-Attendance', field.label, field.token, field.token, 500 + field.pos
from public.schools s
cross join (values
  ('attendance_present_days', 'Days present',    1),
  ('attendance_absent_days',  'Days absent',     2),
  ('attendance_leave_days',   'Days on leave',   3),
  ('attendance_working_days', 'Working days',    4),
  ('attendance_percentage',   'Attendance %',    5)
) as field(token, label, pos)
on conflict (school_id, token) do nothing;
