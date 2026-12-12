import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { signStoredManyOn } from '@/lib/storage/signed';

import {
  RESULT_MARKS_TEMPLATE_KEY,
  RESULT_PURPOSE,
  RESULT_TEMPLATE_KEY,
  type ResultFigures,
  resultEmailBody,
  resultEmailSubject,
  resultMarksSms,
  resultSms,
} from '@/features/exams/result-message';
import {
  makeGrader,
  reportCardValues,
  type ReportCard,
  type ReportLine,
} from '@/features/exams/report-card-print';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import { inFeeYear } from '@/features/fees/year-scope';
import { renderTemplate } from '@/features/templates/merge';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { sendEmail, sendSms } from '@/lib/messaging/send';
import { mapWithLimit } from '@/lib/db/map-with-limit';
import { pushBell } from '@/features/notifications/ring';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';

/**
 * Sending the result messages a school queued for later — the other half of
 * 0140's schedule.
 *
 * ── Why this file contains no query ───────────────────────────────────────
 * It runs under the service role, which bypasses RLS completely, so any query
 * written here that forgot `school_id = …` would read every tenant's children.
 * `exam_notification_batch` (0142) hands over one notification's entire payload
 * — school, exam, design, grade bands, and one entry per family carrying only
 * that family's child — and takes the tenant from the row rather than from
 * anything said here. There is nothing to filter, so there is nothing to forget
 * to filter.
 *
 * ── Why a failure marks the row rather than throwing ──────────────────────
 * A sweep is unattended. Twenty-four queued messages must not be lost because
 * the fifth one names a school whose SMTP password expired; that one is marked
 * failed with its reason and the sweep carries on. The reason lands on the row,
 * where the school can see it, rather than in a log nobody reads.
 */

interface BatchRecipient {
  student_id: string;
  student_name: string;
  admission_no: string | null;
  roll_no: number | null;
  class_name: string | null;
  section: string | null;
  guardian_name: string | null;
  phone: string | null;
  email: string | null;
  profile_id: string | null;
  released: boolean;
  figures: {
    subjects_counted: number | null;
    subjects_failed: number | null;
    total: number | null;
    out_of: number | null;
    percent: number | null;
    grade: string | null;
    grace_marks: number | null;
    result_status: string | null;
    rank: number | null;
    rank_of: number | null;
  } | null;
  lines: {
    /** Which subject map the row came from (0371) — how components are found. */
    subject_map_id: string | null;
    subject: string;
    max: number | null;
    obtained: number | null;
    absent: boolean;
    pass: number | null;
    graded: boolean;
    scale_id: string | null;
    /** A grade somebody CHOSE — the only grade a graded subject has (0365). */
    grade: string | null;
  }[];
  remark_class: string | null;
  remark_principal: string | null;
  remark_subject: string | null;
}

interface Batch {
  skip?: string;
  notification_id: string;
  school_id: string;
  exam_id: string;
  exam_name: string;
  channels: ('sms' | 'email' | 'app')[];
  include_marks: boolean;
  attach_card: boolean;
  school: { name: string; address: string; phone: string };
  template: {
    id: string;
    name: string;
    page_size: string;
    html: string;
    show_marks: boolean;
    show_grade: boolean;
    show_rank: boolean;
    show_result: boolean;
  } | null;
  bands: { scale_id: string; is_default: boolean; grade: string; min_percent: number; max_percent: number }[];
  recipients: BatchRecipient[];
}

export interface SweepOutcome {
  id: string;
  status: 'sent' | 'failed' | 'skipped';
  families: number;
  sent: number;
  failed: number;
  skipped: number;
  error?: string;
}

export async function sweepResultNotifications(
  admin: SupabaseClient,
  portalUrl: string | null,
  limit = 10,
): Promise<SweepOutcome[]> {
  const { data: due, error } = await admin.rpc('exam_notifications_due', { p_limit: limit });
  if (error || !due || due.length === 0) return [];

  const outcomes: SweepOutcome[] = [];

  /*
   * Which publication each queued message belongs to — one read for the whole
   * sweep, not one inside the loop.
   *
   * The loop used to call `publicationOf(admin, row.id)` after every successful
   * send: a round trip per notification, and `exam_notifications_due` hands over
   * up to a hundred of them (0142 caps `p_limit` at 100, so the list needs no
   * chunking of its own). Read before the sends rather than after because the
   * answer cannot move underneath: `exam_notifications.publication_id` is
   * written by the inserts in `publish-actions.ts` and `result-run-actions.ts`
   * and by nothing else — no action and no migration ever updates it — so this
   * is the same value the per-row read would have found.
   */
  const publicationIds = await publicationsOf(
    admin,
    (due as { id: string }[]).map((row) => row.id),
  );

  /*
   * Bounded by `limit`, not by the school: `exam_notifications_due` caps
   * `p_limit` at 100 (0142) and the only caller passes 25. So the reads inside
   * this loop are per QUEUED MESSAGE — at most a couple of dozen of them — and
   * they stay sequential on purpose: each iteration sends real SMS and email and
   * then writes the row that records what it sent.
   */
  for (const row of due) {
    try {
      const { data: payload } = await admin.rpc('exam_notification_batch', {
        p_notification_id: row.id,
      });
      const batch = payload as Batch | null;

      if (!batch) {
        await close(admin, row.id, 'failed', { families: 0, sent: 0, failed: 0, skipped: 0 },
          'The publication this message belonged to no longer exists.');
        outcomes.push({ id: row.id, status: 'failed', families: 0, sent: 0, failed: 0, skipped: 0 });
        continue;
      }

      // Withdrawn between queueing and sending. The school pulled the results
      // back for a reason, and this message is the one thing that could not be
      // pulled back with them.
      if (batch.skip) {
        await close(admin, row.id, 'failed', { families: 0, sent: 0, failed: 0, skipped: 0 },
          'The results were withdrawn before this message went out.');
        outcomes.push({ id: row.id, status: 'skipped', families: 0, sent: 0, failed: 0, skipped: 0 });
        continue;
      }

      const counts = await send(admin, batch, portalUrl);
      await close(admin, row.id, 'sent', counts, null);

      // The publication's own "families were told" stamp, so the publish screen
      // reads the same whether the send happened now or was queued last week.
      //
      // Guarded rather than `?? ''`: an empty string is not a uuid, so a
      // notification whose publication had gone sent Postgres a 22P02 on a
      // statement whose error nobody reads — the stamp silently did not happen
      // and the screen went on saying nobody had been told.
      const publicationId = publicationIds.get(row.id) ?? null;
      if (publicationId) {
        await admin
          .from('exam_publications')
          .update({ notified_at: new Date().toISOString() })
          .eq('id', publicationId);
      }

      outcomes.push({ id: row.id, status: 'sent', ...counts });
    } catch (thrown) {
      const message = thrown instanceof Error ? thrown.message : String(thrown);
      await close(admin, row.id, 'failed', { families: 0, sent: 0, failed: 0, skipped: 0 }, message);
      outcomes.push({
        id: row.id,
        status: 'failed',
        families: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        error: message,
      });
    }
  }

  return outcomes;
}

/* -------------------------------------------------------------------------- */

/** Rows per `insert` statement — the same 200 `bulk-upload/commit.ts` uses. */
const INSERT_CHUNK = 200;

/** notification id → the publication it belongs to, for the whole due list. */
async function publicationsOf(
  admin: SupabaseClient,
  notificationIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (notificationIds.length === 0) return out;

  const { data } = await admin
    .from('exam_notifications')
    .select('id, publication_id')
    .in('id', notificationIds);

  for (const row of data ?? []) {
    if (row.publication_id) out.set(row.id, row.publication_id);
  }
  return out;
}

async function close(
  admin: SupabaseClient,
  id: string,
  status: 'sent' | 'failed',
  counts: { families: number; sent: number; failed: number; skipped: number },
  error: string | null,
) {
  await admin
    .from('exam_notifications')
    .update({
      status,
      families: counts.families,
      sent_count: counts.sent,
      failed_count: counts.failed,
      skipped_count: counts.skipped,
      error,
      completed_at: new Date().toISOString(),
    })
    .eq('id', id);
}

/**
 * One message per child, to that child's own family. The class is in the
 * payload because rank needs it; nothing here ever puts two children in one
 * message.
 */
async function send(
  admin: SupabaseClient,
  batch: Batch,
  portalUrl: string | null,
): Promise<{ families: number; sent: number; failed: number; skipped: number }> {
  const gradeOn = makeGrader(
    [...new Map(batch.bands.map((b) => [b.scale_id, { id: b.scale_id, is_default: b.is_default }])).values()],
    batch.bands,
  );

  const legend = batch.bands
    .filter((band) => band.is_default)
    .sort((a, b) => Number(b.min_percent) - Number(a.min_percent))
    .map((band) => `${band.grade} ${Number(band.min_percent)}-${Number(band.max_percent)}`)
    .join('  ·  ');

  const clean = batch.template ? sanitizeTemplateHtml(batch.template.html) : null;

  /*
    The rest of the letterhead.

    `exam_notification_batch` returns the school's name, address and phone and
    nothing else, so an EMAILED card had no crest, no board and no website
    while the same card printed at the counter had all three — the "one path
    forgets and prints blank" failure this card has had before. Read here
    rather than widened into the RPC: one indexed lookup per batch, and it
    needs no migration to be true everywhere.
  */
  const [{ data: letterhead }, { data: examRow }] = await Promise.all([
    admin
      .from('schools')
      .select('email, board, logo_url, website')
      .eq('id', batch.school_id)
      .maybeSingle(),
    /*
      The year the card is for, and who signs it — the last two blanks on this
      path.

      `sessionName`, `signatoryName` and `signatoryRole` were passed as `''`
      here while the counter print filled all three from these same two rows.
      A design carrying `{{session_name}}` or a signature block therefore
      printed the label and a rule with nothing on it, which reads as the
      school having left it blank.

      Both reads are keyed and school-scoped, exactly as the letterhead above:
      the service role bypasses RLS, so the tenant is stated rather than
      assumed.
    */
    admin
      .from('exams')
      .select('academic_session_id, academic_sessions(name)')
      .eq('id', batch.exam_id)
      .eq('school_id', batch.school_id)
      .maybeSingle(),
  ]);

  /* PostgREST types a to-one embed as an array; take whichever shape arrives. */
  const embedded = examRow?.academic_sessions as
    | { name: string | null }
    | { name: string | null }[]
    | null
    | undefined;
  const sessionName =
    (Array.isArray(embedded) ? embedded[0]?.name : embedded?.name) ?? '';
  /*
   * The fee module's options for the year this exam was sat in (0405).
   *
   * Issued after the exam rather than beside it, because there is one settings
   * row per school per YEAR now and the year is on the exam. Read alongside,
   * `.maybeSingle()` would have thrown the moment a school carried its fee
   * setup into a second year — and this runs headless, so the first anyone
   * would know is a sweep that stopped sending report cards.
   *
   * Through `inFeeYear` rather than a plain `.eq`, for the reason that helper
   * exists: an exam with no year of its own coerced to `''` here, and an empty
   * string is not a uuid — Postgres answers 22P02, the error is discarded a
   * line later, and the school's signatory and admission padding quietly fall
   * back to defaults on a card a parent is holding. `is null` is the query
   * that matches an unfiled settings row; `eq` matches nothing and errors.
   */
  const settingsQuery = admin
    .from('fee_settings')
    .select('options')
    .eq('school_id', batch.school_id);
  const { data: feeSettings } = await inFeeYear<typeof settingsQuery>(
    settingsQuery,
    examRow?.academic_session_id ?? null,
  ).maybeSingle();

  const general = parseGeneralSettings(feeSettings?.options);

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  /**
   * The in-app notifications, buffered rather than inserted one per family.
   *
   * ── What the loop used to do ───────────────────────────────────────────────
   * One `insert` per recipient, inside the per-child loop, counting the result
   * per row. A recipient is a GUARDIAN of a child, so a class of sixty with two
   * parents on file is a hundred and twenty round trips inside a function whose
   * ceiling is 300 seconds — and the sweep may be carrying a hundred of these
   * batches.
   *
   * ── Why the batch is equivalent ───────────────────────────────────────────
   * The rows are independent of one another: nothing here mints a number,
   * allocates money or reads back what the previous insert wrote, so no row
   * depends on another having landed first and the ORDER they are written in
   * carries no meaning. `notifications` carries no unique index but its primary
   * key on a generated `id`, so there is nothing for two rows of one batch to
   * collide over. The counters are sums, so they do not care either.
   *
   * Per-row error attribution is kept, which is the part a plain batch would
   * have lost: PostgREST fails a multi-row insert whole, so a chunk that errors
   * is re-inserted one row at a time and each row is counted on its own answer —
   * exactly the `failed += 1` / `sent += 1` the loop produced, for exactly the
   * same row. That costs one extra statement in the case that used to be the
   * only case. It is the shape `commitRows` in `bulk-upload/commit.ts` uses, and
   * `INSERT_CHUNK` is its constant.
   *
   * ── The one thing that did change ─────────────────────────────────────────
   * The rows are written after the loop, so a throw part way through it leaves
   * them unwritten where before every family reached so far already had theirs.
   * That is the more consistent of the two: `sweepResultNotifications` catches a
   * throw from `send()` and closes the notification with `families: 0, sent: 0`,
   * so those part-written rows were never reflected in any count the school can
   * see. Nothing in the loop is expected to throw in any case — `sendSms` and
   * `sendEmail` return outcomes and never raise, by design (see
   * `lib/messaging/send`).
   */
  const appRows: Record<string, unknown>[] = [];

  const releasable = batch.recipients.filter((person) => person.released);

  /**
   * The children's photographs, for a card designed with a photo block.
   *
   * Fetched here rather than added to `exam_notification_batch`: the RPC is
   * shared with the SMS and app paths, which have no use for a photo, and one
   * query for the whole batch costs less than widening a payload every
   * recipient carries. Missing is fine — `reportCardValues` substitutes a
   * transparent pixel, so the frame prints empty rather than broken.
   */
  const photoOf = new Map<string, string>();
  /* The birthday, on the same read as the photograph — the emailed card runs
     the school's own design, and that design may ask for it. */
  const dobOf = new Map<string, string>();
  /**
   * The school's own commentary, per child.
   *
   * `exam_notification_batch` returns the three built-in remark voices and
   * nothing else, so a holistic card sent by email printed a page of ruled
   * empty lines under headings the school had asked for, while the SAME card
   * printed at the counter carried every sentence. Read here rather than
   * widened into the RPC, for the reason the letterhead is: one indexed read
   * per batch, and it is true everywhere without a migration.
   */
  const commentaryOf = new Map<string, Record<string, string>>();
  /**
   * The components of each subject, and the rubrics judged under them.
   *
   * Keyed by SUBJECT MAP and not by name: "English" in LKG and "English" in
   * Grade 5 are two different maps with their own activities, and attaching one
   * class's rubrics to another's subject on a document sent to a parent is the
   * kind of wrong that nobody catches.
   */
  const partsOfMap = new Map<
    string,
    { id: string; name: string; max: number; rubrics: { id: string; name: string }[] }[]
  >();
  /** student id → rubric id → the grade keyed against it. */
  const rubricGradeOf = new Map<string, Map<string, string | null>>();
  if (batch.attach_card && clean && releasable.length > 0) {
    /*
     * One entry in `releasable` is one GUARDIAN of one child (0142 joins
     * `guardian_students`), so the raw list repeats a child once per parent on
     * file. De-duplicated here and reused by the remarks read below: the same
     * rows either way, through a filter a fraction of the length.
     *
     * Chunked and paged because the filter and the answer are both the roll —
     * a `in (…)` of a thousand uuids is a URL the proxy refuses, and a thousand
     * rows is exactly where PostgREST stops without saying so.
     */
    const releasableStudentIds = [...new Set(releasable.map((person) => person.student_id))];

    const photos = await selectAllIn<{
      id: string;
      photo_url: string | null;
      dob: string | null;
    }>(
      releasableStudentIds,
      (chunk) => admin.from('students').select('id, photo_url, dob').in('id', chunk),
      { label: 'exams.sweep.photos' },
    );

    // `student-docs` went private in 0394, so the stored value is a path. The
    // sweep renders cards through headless Chrome, which fetches every `<img>`
    // with no cookies — a signed link is the only kind that resolves there.
    // Signed on the service-role client the sweep was handed: there is no
    // request session behind this path at all.
    const signedPhotos = await signStoredManyOn(
      admin,
      'student-docs',
      photos.map((row) => row.photo_url),
    );

    for (const row of photos) {
      const signed = row.photo_url ? signedPhotos.get(row.photo_url.trim()) : null;
      if (signed) photoOf.set(row.id, signed);
      if (row.dob) dobOf.set(row.id, row.dob);
    }

    /* The components and their rubrics, for every subject this batch covers. */
    const mapIds = [
      ...new Set(
        releasable.flatMap((person) =>
          person.lines.map((line) => line.subject_map_id).filter((id): id is string => !!id),
        ),
      ),
    ];

    if (mapIds.length > 0) {
      const [{ data: acts }, grades] = await Promise.all([
        admin
          .from('exam_activities')
          .select('id, subject_map_id, name, max_marks')
          .in('subject_map_id', mapIds)
          .is('parent_id', null)
          .order('serial_no'),
        /*
         * One row per child PER RUBRIC — the sharpest multiplication on this
         * path. A class of sixty judged against twenty statements is twelve
         * hundred rows, of which PostgREST returns a thousand and mentions
         * nothing; every child past the cut gets an emailed holistic card with
         * its rubric grades simply absent, which reads as a school that never
         * filled them in.
         */
        selectAll<{ student_id: string; rubric_id: string; grade: string | null }>(
          () =>
            admin
              .from('exam_rubric_grades')
              .select('student_id, rubric_id, grade')
              .eq('exam_id', batch.exam_id),
          { label: 'exams.sweep.rubricGrades' },
        ),
      ]);

      /*
       * The rubrics under those components — a SECOND wave, and the extra hop
       * is the whole point.
       *
       * This read carried no filter at all. The sweep runs under the service
       * role, which bypasses RLS, so `select id, activity_id, name from
       * exam_rubrics` was every rubric every school on the platform has ever
       * written — the one query in this file that does the thing its own header
       * says is impossible here — cut at a thousand rows and then looked up by
       * `activity_id`. At 500 schools which statements a parent's card prints
       * would depend on which tenants happened to sort first.
       *
       * Narrowed by the activities just read, which are themselves narrowed to
       * this batch's subject maps, and by the school on the row —
       * `exam_rubrics.school_id` is NOT NULL and populated on every row, so the
       * filter cannot quietly drop a school's own rubrics. One hop per batch,
       * not per child, for a read that is now both complete and this tenant's.
       *
       * Chunked by activity, so every rubric of one component stays in one
       * chunk and `serial_no` still orders them as the school arranged them.
       * The `id` tiebreak `selectAllIn` appends only decides between two
       * rubrics of the same component sharing a serial number, which PostgREST
       * used to break arbitrarily.
       */
      const activityIds = (acts ?? []).map((row) => row.id as string);
      const rubrics = await selectAllIn<{ id: string; activity_id: string; name: string }>(
        activityIds,
        (chunk) =>
          admin
            .from('exam_rubrics')
            .select('id, activity_id, name')
            .eq('school_id', batch.school_id)
            .in('activity_id', chunk)
            .order('serial_no'),
        { label: 'exams.sweep.rubrics' },
      );

      const rubricsOfActivity = new Map<string, { id: string; name: string }[]>();
      for (const row of rubrics) {
        const bucket = rubricsOfActivity.get(row.activity_id) ?? [];
        bucket.push({ id: row.id, name: row.name });
        rubricsOfActivity.set(row.activity_id, bucket);
      }

      for (const row of acts ?? []) {
        const bucket = partsOfMap.get(row.subject_map_id) ?? [];
        bucket.push({
          id: row.id,
          name: row.name,
          max: Number(row.max_marks),
          rubrics: rubricsOfActivity.get(row.id) ?? [],
        });
        partsOfMap.set(row.subject_map_id, bucket);
      }

      for (const row of grades) {
        const forStudent = rubricGradeOf.get(row.student_id) ?? new Map();
        forStudent.set(row.rubric_id, row.grade);
        rubricGradeOf.set(row.student_id, forStudent);
      }
    }

    /*
     * One row per child per voice per VERSION — the table keeps every draft
     * instead of updating in place, so a class whose remarks were revised twice
     * is three times the roll and well past the 1,000-row answer.
     *
     * Chunked BY STUDENT, which is what makes the paging safe here: every
     * version of one child's remark lands in the same chunk, and the
     * highest-version-wins pass below only ever compares rows of the same child
     * and kind. So it sees exactly what the single ordered query handed it.
     *
     * `selectAllIn` appends `id` as a tiebreak after the `version` sort, which
     * makes a same-version tie deterministic where PostgREST used to pick one
     * arbitrarily. `uq_exam_remarks_version_child` and `…_version_subject` put
     * such a tie out of reach unless a school's own remark type is keyed against
     * two subject maps at the same version.
     */
    const written = await selectAllIn<{
      student_id: string;
      remark_type: string;
      text: string;
      version: number;
    }>(
      releasableStudentIds,
      (chunk) =>
        admin
          .from('exam_remarks')
          .select('student_id, remark_type, text, version')
          .eq('exam_id', batch.exam_id)
          .in('student_id', chunk)
          .order('version', { ascending: false }),
      { label: 'exams.sweep.remarks' },
    );

    /* Highest version first, so the first of each kind is the current one —
       the same rule `loadReportCards` applies, and the reason the table keeps
       every version rather than updating in place. */
    const seen = new Set<string>();
    for (const row of written) {
      const key = `${row.student_id}:${row.remark_type}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // The three built-in voices already arrive on the recipient.
      if (
        row.remark_type === 'subject_teacher' ||
        row.remark_type === 'class_teacher' ||
        row.remark_type === 'principal'
      ) {
        continue;
      }

      const forStudent = commentaryOf.get(row.student_id) ?? {};
      forStudent[row.remark_type] = row.text;
      commentaryOf.set(row.student_id, forStudent);
    }
  }

  for (const person of releasable) {
    const lines: ReportLine[] = person.lines.map((line) => {
      const max = Number(line.max ?? 0);
      const obtained = line.obtained === null ? null : Number(line.obtained);
      const linePercent =
        line.absent || obtained === null || max <= 0 ? null : (obtained / max) * 100;
      return {
        subject: line.subject,
        max,
        obtained,
        absent: line.absent,
        pass: line.pass === null ? null : Number(line.pass),
        graded: line.graded,
        /*
          A chosen grade wins over one worked out from a percentage — the same
          precedence every other print path applies (0192). It is also the ONLY
          grade a co-scholastic subject has: its percentage is null, so deriving
          one would leave the column blank on the very rows 0365 added.
        */
        grade: line.grade ?? gradeOn(line.scale_id, linePercent),
        /*
          The pieces this subject is made of, and the statements judged under
          each — so an emailed holistic card carries the same rubric grades the
          counter's copy does (0371). Empty where the subject was keyed as one
          whole paper, which is most of them.
        */
        components: (line.subject_map_id ? (partsOfMap.get(line.subject_map_id) ?? []) : []).map(
          (part) => ({
            name: part.name,
            max: part.max,
            /* The sweep's batch carries no per-component mark, so the figures
               stay empty and only the RUBRIC grades are filled — which is what
               a holistic card prints at this level anyway. */
            obtained: null,
            grade: null,
            absent: false,
            rubrics: part.rubrics.map((rubric) => ({
              name: rubric.name,
              grade: rubricGradeOf.get(person.student_id)?.get(rubric.id) ?? null,
            })),
          }),
        ),
        /* No number to print, so the number columns stay empty rather than
           showing an em dash that means "not keyed yet". */
        gradeOnly: max <= 0 && obtained === null,
      };
    });

    const figures: ResultFigures | null = person.figures
      ? {
          total: person.figures.total === null ? null : Number(person.figures.total),
          outOf: person.figures.out_of === null ? null : Number(person.figures.out_of),
          percent: person.figures.percent === null ? null : Number(person.figures.percent),
          grade: person.figures.grade,
          resultStatus: person.figures.result_status,
          rank: person.figures.rank,
          rankOf: person.figures.rank_of,
          lines: lines.map((line) => ({
            subject: line.subject,
            max: line.max,
            obtained: line.obtained,
            absent: line.absent,
          })),
        }
      : null;

    const target = {
      schoolId: batch.school_id,
      actorId: null,
      purpose: RESULT_PURPOSE,
      entityType: 'students',
      entityId: person.student_id,
    };

    if (batch.channels.includes('sms')) {
      const withMarks = batch.include_marks && figures;
      const outcome = await sendSms(
        target,
        person.phone,
        withMarks
          ? resultMarksSms(batch.school.name, person.student_name, batch.exam_name, figures)
          : resultSms(batch.school.name, person.student_name, batch.exam_name),
        { key: withMarks ? RESULT_MARKS_TEMPLATE_KEY : RESULT_TEMPLATE_KEY },
      );
      tally(outcome.status);
    }

    if (batch.channels.includes('email')) {
      const body = resultEmailBody(
        batch.school.name,
        person.student_name,
        batch.exam_name,
        portalUrl,
        batch.include_marks ? figures : null,
      );

      let html = body.html;
      if (batch.attach_card && clean && batch.template && figures) {
        const card: ReportCard = {
          studentId: person.student_id,
          studentName: person.student_name,
          comments: commentaryOf.get(person.student_id) ?? {},
          dob: dobOf.get(person.student_id) ?? null,
          photoUrl: photoOf.get(person.student_id) ?? null,
          admissionNo: person.admission_no,
          rollNo: person.roll_no,
          className: person.class_name,
          section: person.section,
          lines,
          total: Number(person.figures?.total ?? 0),
          outOf: Number(person.figures?.out_of ?? 0),
          percent: figures.percent,
          grade: figures.grade,
          graceMarks: Number(person.figures?.grace_marks ?? 0),
          resultStatus: figures.resultStatus,
          remarkSubject: person.remark_subject,
          remarkClass: person.remark_class,
          remarkPrincipal: person.remark_principal,
          absentCount: lines.filter((line) => line.absent).length,
          failedSubjects: Number(person.figures?.subjects_failed ?? 0),
          rank: figures.rank,
          rankOf: Number(figures.rankOf ?? 0),
          /*
            Declared absent, not forgotten.

            This path runs under the service role and may not call
            `loadReportCards`, which is RLS-bound — so the three on-demand
            blocks have no source here until `exam_notification_batch` carries
            them. `null` says "this path did not load it"; `[]` would claim the
            child genuinely has none. Both still print blank, but the type now
            forces the next person to answer the question.
          */
          groupColumns: null,
          terms: null,
          assessments: null,
        };
        const merged = reportCardValues(card, {
          schoolName: batch.school.name,
          schoolAddress: batch.school.address,
          schoolPhone: batch.school.phone,
          schoolEmail: letterhead?.email ?? '',
          schoolBoard: letterhead?.board ?? '',
          schoolLogo: letterhead?.logo_url ?? '',
          schoolWebsite: letterhead?.website ?? '',
          examName: batch.exam_name,
          examId: batch.exam_id,
          sessionName,
          signatoryName: general.signatory_name,
          signatoryRole: general.signatory_role,
          gradeKey: legend,
          showMarks: batch.template.show_marks,
          showGrade: batch.template.show_grade,
          showRank: batch.template.show_rank,
          showResult: batch.template.show_result,
        });
        html = renderTemplate(clean, merged.values, merged.lines, merged.groups);
      }

      const outcome = await sendEmail(
        target,
        person.email,
        resultEmailSubject(batch.exam_name, person.student_name),
        html,
        body.plain,
      );
      tally(outcome.status);
    }

    if (batch.channels.includes('app')) {
      if (!person.profile_id) {
        skipped += 1;
      } else {
        appRows.push({
          school_id: batch.school_id,
          user_id: person.profile_id,
          title: `${batch.exam_name} result published`,
          body:
            batch.include_marks && figures
              ? `${person.student_name}: ${figures.total ?? '—'} of ${figures.outOf ?? '—'}` +
                `${figures.grade ? `, grade ${figures.grade}` : ''}`
              : `The report card for ${person.student_name} is ready to view.`,
          kind: 'success',
          category: 'exams',
          link: '/parent/results',
          entity_type: 'students',
          entity_id: person.student_id,
        });
      }
    }
  }

  // Every buffered row, in one statement per two hundred.
  await flushAppRows();

  function tally(status: string) {
    if (status === 'sent') sent += 1;
    else if (status === 'failed') failed += 1;
    else skipped += 1;
  }

  /**
   * The row was the whole delivery, so a family whose app was closed learned
   * of the result only when they next opened it. Ring the phone for every row
   * that landed — and only those.
   */
  function ringPhone(row: Record<string, unknown>) {
    pushBell({
      schoolId: String(row.school_id ?? ''),
      profileIds: [row.user_id as string | null],
      title: String(row.title ?? ''),
      body: String(row.body ?? ''),
      category: 'exams',
      link: (row.link as string | null) ?? null,
      entityType: (row.entity_type as string | null) ?? null,
      entityId: (row.entity_id as string | null) ?? null,
    });
  }

  async function flushAppRows() {
    const chunks: Record<string, unknown>[][] = [];
    for (let at = 0; at < appRows.length; at += INSERT_CHUNK) {
      chunks.push(appRows.slice(at, at + INSERT_CHUNK));
    }
    appRows.length = 0;

    // A few statements at a time rather than all of them at once: these rows
    // are independent of one another, which is the condition `mapWithLimit`
    // states, and eight is the width it holds the line at.
    await mapWithLimit(chunks, async (slice) => {
      const { error } = await admin.from('notifications').insert(slice);
      if (!error) {
        sent += slice.length;
        slice.forEach(ringPhone);
        return;
      }

      // One refused row poisons the whole statement, so find it — this is the
      // only way the count stays "this family was not told" rather than "two
      // hundred were not".
      const perRow = await mapWithLimit(slice, async (single) =>
        admin.from('notifications').insert(single),
      );
      perRow.forEach(({ error: rowError }, at) => {
        if (rowError) {
          failed += 1;
          return;
        }
        sent += 1;
        ringPhone(slice[at]);
      });
    });
  }

  return { families: releasable.length, sent, failed, skipped };
}
