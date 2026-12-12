/*
 * 0359 — the addressable subject tokens, in the designer's keyword palette.
 *
 * ── What these are ──────────────────────────────────────────────────────────
 * `{{line_subject}}` repeats ONE table row over every subject, which is what
 * lets a card serve a class with six subjects and a class with nine without
 * being redesigned. Its cost is that the design can say nothing about a
 * PARTICULAR subject — it cannot put Hindi third, shade that row, or head it
 * "Second Language — Hindi" when the timetable calls it "Hindi". Every row is
 * the same row.
 *
 * `{{subject_3_marks}}` is the other half of the trade: the design writes its
 * own row, with its own label and its own colour, and asks for one subject's
 * figure by position. `reportCardValues` publishes every slot in the flat value
 * map, so they resolve anywhere in a document — inside a block-built card or a
 * hand-written one.
 *
 * ── Why they have to be rows in this table ──────────────────────────────────
 * The designer's keyword panel is `template_merge_fields`, and it is also what
 * decides whether a token counts as "unresolved": a token that is neither a
 * known field nor a sample value is warned about. So a token offered by the
 * engine and absent here works perfectly and is reported as a mistake, which is
 * how a school learns to ignore that warning.
 *
 * ── Why twelve slots and five tokens, not twenty and thirteen ───────────────
 * The engine publishes twenty slots and thirteen tokens each — 260 entries. A
 * searchable palette with 260 near-identical rows in it is not a palette. Twelve
 * covers every board's subject count with room to spare, and the five here are
 * the ones a card prints; the rest (`_percent`, `_class_percent`, `_bar`,
 * `_bar_rest`, `_group_1..4`) still resolve, and are documented on the panel's
 * own heading rather than listed twenty times.
 *
 * Seeded for every school that exists, and for the categories to sort after the
 * plain Examination block (60-74), which is what a designer reads first.
 */

insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select
  s.id,
  'Examination-Subject-Slots',
  format('Subject %s — %s', slot.n, field.label),
  format('subject_%s_%s', slot.n, field.key),
  format('subject_%s_%s', slot.n, field.key),
  100 + (slot.n - 1) * 10 + field.pos
from public.schools s
cross join generate_series(1, 12) as slot(n)
cross join (values
  ('name',   'Name',   1),
  ('max',    'Max',    2),
  ('marks',  'Marks',  3),
  ('grade',  'Grade',  4),
  ('result', 'Result', 5)
) as field(key, label, pos)
on conflict (school_id, token) do nothing;

/*
  And the one that says how many of the slots are real, so a design can print
  "6 subjects" rather than counting them itself.
*/
insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select s.id, 'Examination-Subject-Slots', 'How many subjects', 'subject_count', 'subject_count', 99
from public.schools s
on conflict (school_id, token) do nothing;
