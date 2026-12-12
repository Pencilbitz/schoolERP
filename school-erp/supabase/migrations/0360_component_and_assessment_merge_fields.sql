/*
 * 0360 — the two axes a consolidated card is built on, in the keyword palette.
 *
 * A report card model had exactly one figure per subject: the total. Two levels
 * a school actually prints were unreachable from a design:
 *
 *   COMPONENTS  the pieces a subject is marked out of — Written 68/80,
 *               Internal 17/20. Keyed on the build screen, stored in
 *               `exam_activity_marks`, and never once read by the print path.
 *   ASSESSMENTS the same subject across the year — Unit Test I, the
 *               Half-Yearly, the Annual, side by side on one row. Every
 *               consolidated card prints this and the model held one exam.
 *
 * Both are keyed by POSITION, on the argument the combined columns (0346) are
 * keyed on: a design cannot name a column or an assessment, because the next
 * school calls it something else and next year's does not exist yet — but every
 * school's second column is its second.
 *
 * As in 0359, the palette lists a usable subset rather than everything the
 * engine publishes: 4 components × 4 fields and 6 assessments × 4 fields. The
 * rest resolve and are documented rather than listed.
 */

-- The subject's components, on the repeating row.
insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select
  s.id,
  'Examination-Components',
  format('This subject — component %s %s', col.n, field.label),
  format('line_col_%s%s', col.n, field.suffix),
  format('line_col_%s%s', col.n, field.suffix),
  300 + (col.n - 1) * 10 + field.pos
from public.schools s
cross join generate_series(1, 4) as col(n)
cross join (values
  ('',       'Marks', 1),
  ('_name',  'Name',  2),
  ('_max',   'Max',   3),
  ('_grade', 'Grade', 4)
) as field(suffix, label, pos)
on conflict (school_id, token) do nothing;

-- Their headings, once for the card.
insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select s.id, 'Examination-Components',
       format('Component %s heading', col.n),
       format('col_%s_name', col.n), format('col_%s_name', col.n),
       340 + col.n
from public.schools s cross join generate_series(1, 4) as col(n)
on conflict (school_id, token) do nothing;

-- The year's assessments, on the repeating row.
insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select
  s.id,
  'Examination-Across-The-Year',
  format('This subject in assessment %s — %s', ex.n, field.label),
  format('line_exam_%s%s', ex.n, field.suffix),
  format('line_exam_%s%s', ex.n, field.suffix),
  400 + (ex.n - 1) * 10 + field.pos
from public.schools s
cross join generate_series(1, 6) as ex(n)
cross join (values ('', 'Marks', 1), ('_grade', 'Grade', 2)) as field(suffix, label, pos)
on conflict (school_id, token) do nothing;

-- And each assessment's own heading and totals.
insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select
  s.id,
  'Examination-Across-The-Year',
  format('Assessment %s — %s', ex.n, field.label),
  format('exam_%s%s', ex.n, field.suffix),
  format('exam_%s%s', ex.n, field.suffix),
  470 + (ex.n - 1) * 10 + field.pos
from public.schools s
cross join generate_series(1, 6) as ex(n)
cross join (values
  ('_name',    'Name',       1),
  ('_total',   'Total',      2),
  ('_out_of',  'Out of',     3),
  ('_percent', 'Percentage', 4),
  ('_grade',   'Grade',      5),
  ('_result',  'Result',     6)
) as field(suffix, label, pos)
on conflict (school_id, token) do nothing;
