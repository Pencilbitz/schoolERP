/*
 * Clears the examination module in the school coded DEMO back to a clean slate.
 *
 * DEMO's exam list had accumulated ten assessments named by somebody testing
 * the create form — `drg`, `tt`, `65`, `JHG` — nine of them with no marks and
 * no subjects, plus five report-card templates pinned to them. They drown the
 * two real assessments on every screen in the module and make the dashboard's
 * "9 open for entry" a lie.
 *
 * It empties the table completely, `Unit Test I` and `Unit Test II` included.
 * Those two were real, but their 48 marks were keyed the whole-paper way
 * (`exam_marks.class_subject_id`) while `seed-exams-demo.sql` builds every
 * assessment out of columns (`exam_activity_marks`, totalled by trigger into
 * `exam_marks.subject_map_id`). Keeping them would leave each of their subjects
 * on the card TWICE — once per shape — and each row looks correct on its own.
 *
 * ── Why the status is reset before anything is deleted ───────────────────────
 * `guard_exam_setup_locked` and `guard_exam_marks_locked` refuse every write to
 * a locked or published assessment's subjects, columns and marks — and a
 * CASCADE fires those triggers just as a hand-written DELETE would. `ee` is
 * published, so deleting it raises "This assessment is published" from inside
 * the cascade, which reads like a bug in the delete. Re-opening first is the
 * same move the UI makes you make.
 *
 *   psql "$DATABASE_URL" -f scripts/seed-exams-demo-purge.sql
 */
do $$
declare
  v_school uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- "Demo"
  v_exams  uuid[];
  v_cards  int;
begin
  select coalesce(array_agg(id), '{}')
    into v_exams
    from exams
   where school_id = v_school;

  if cardinality(v_exams) = 0 then
    raise notice 'Nothing to purge — the exam list is already clean.';
    return;
  end if;

  raise notice 'Purging % assessment(s): %',
    cardinality(v_exams),
    (select string_agg(name, ', ' order by name) from exams where id = any (v_exams));

  -- The guards read `exams.status`, not the operation. Re-open first.
  update exams set status = 'open' where id = any (v_exams);

  -- Cards pinned to a doomed assessment. `document_templates.exam_id` is
  -- ON DELETE SET NULL, so leaving them would turn every one of them into a
  -- rival "general card" the resolver has to score — and one of them would win
  -- the next report card the school prints.
  delete from document_templates
   where school_id = v_school
     and kind = 'report_card'
     and exam_id = any (v_exams);
  get diagnostics v_cards = row_count;
  raise notice 'Removed % pinned report-card template(s).', v_cards;

  delete from exams where id = any (v_exams);

  raise notice 'Done. % assessment(s) remain.',
    (select count(*) from exams where school_id = v_school);
end $$;
