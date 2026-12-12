/**
 * Releases DEMO's two finished assessments to its families.
 *
 * ── Why `exams.status = 'published'` is not enough ──────────────────────────
 * The status on the assessment is the office's word for "we are done marking".
 * What a family can actually READ is `exam_publications`, one row per class (or
 * per section), and `exam_result_published()` — which every parent-facing read
 * and the `exam_marks` select policy go through — answers from that table
 * alone. So a seed that sets the status and stops produces an assessment the
 * staff screens call published and the parent portal shows nothing for, which
 * is the most confusing state in the module.
 *
 * `exam_publish` (0110, extended by 0140) is the same RPC `publishResults`
 * calls, so this takes the identical path: it refuses an assessment whose marks
 * are still open, resolves the report card itself, and stamps `release_at`.
 * Nothing here re-implements a rule.
 *
 * Re-runnable: `exam_publish` upserts the publication for a class.
 *
 *   set -a; . ./.env.local; set +a
 *   node --experimental-strip-types --import ./scripts/fixtures/register.mjs \
 *        scripts/seed-exam-publications-demo.mjs
 */
import { DEMO_SCHOOL_ID as SCHOOL, demoClient } from './fixtures/demo-session.mjs';

/** 2026 -2027. */
const SESSION = '047fbed6-c879-4150-9e67-5b9e66d405ba';

/** The assessments whose papers are behind us. The rest are still being sat. */
const RELEASED = ['UT1', 'UT2'];

const sb = await demoClient();

const { data: exams, error: examError } = await sb
  .from('exams')
  .select('id, name, code, status, ends_on')
  .eq('school_id', SCHOOL)
  .eq('academic_session_id', SESSION)
  .in('code', RELEASED);
if (examError) throw new Error(examError.message);

const { data: classes, error: classError } = await sb
  .from('classes')
  .select('id, name')
  .eq('academic_session_id', SESSION)
  .order('sort_order');
if (classError) throw new Error(classError.message);

for (const exam of exams ?? []) {
  for (const klass of classes ?? []) {
    /*
      Skipped rather than attempted where the class was never in the
      assessment: `exam_publish` would happily write a publication for a class
      with no subjects mapped, and the parent portal would then offer a family
      a result card with nothing on it.
    */
    const { count } = await sb
      .from('exam_subject_maps')
      .select('id', { count: 'exact', head: true })
      .eq('exam_id', exam.id)
      .eq('class_id', klass.id);

    if (!count) {
      console.log(`— ${exam.code} · ${klass.name}: not mapped, skipped.`);
      continue;
    }

    const { error } = await sb.rpc('exam_publish', {
      p_exam_id: exam.id,
      p_class_id: klass.id,
      p_section_id: null,
      p_publish: true,
      p_reason: null,
      p_template_id: null,
      /*
        Null, meaning "now". `release_at` is a SCHEDULE, and 0140 refuses a time
        already past — so back-dating it to the week the papers finished is not
        available and should not be: a card cannot have been readable before
        anybody released it. The publication's own `published_at` records when
        the release actually happened, which is the honest date.
      */
      p_release_at: null,
    });

    if (error) throw new Error(`${exam.code} · ${klass.name} — ${error.message}`);
    console.log(`✓ ${exam.code} · ${klass.name}`);
  }
}

const { count: published } = await sb
  .from('exam_publications')
  .select('id', { count: 'exact', head: true })
  .eq('school_id', SCHOOL)
  .eq('status', 'published');

console.log(`\n${published} class-publications are live.`);
