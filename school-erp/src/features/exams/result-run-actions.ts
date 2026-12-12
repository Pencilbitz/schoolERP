'use server';

import { revalidatePath } from 'next/cache';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { reportActionFailure } from '@/lib/error-report';
import { publishRefusal } from '@/features/exams/entry-scope';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import { PdfBusyError, PdfRendererError, renderPdf } from '@/lib/documents/pdf';
import { buildRunCards } from '@/features/exams/result-run-build';
import { RUN_BUCKET, safeName } from '@/features/exams/result-runs';
import {
  createResultRunSchema,
  generationIsStale,
  publishResultRunSchema,
  rescheduleResultRunSchema,
  resultRunIdSchema,
  withdrawResultRunSchema,
} from '@/features/exams/result-run-schema';

/**
 * The result run, from created to downloaded — 0339.
 *
 * ── Why generate and publish are two presses ──────────────────────────────
 * They are two decisions with different costs and different audiences.
 * Generating builds a document for the OFFICE: it takes real seconds, it can be
 * repeated, and nobody outside the building is affected by it. Publishing tells
 * four hundred families. Folding them into one button would mean either
 * releasing results nobody has looked at, or building cards that go out the
 * instant they exist — and schools deliberately do neither.
 *
 * It also puts a document between the school and the release. Before this, the
 * only way to see what a parent would see was to release it to them.
 *
 * ── Why publishing goes through `exam_publish` ────────────────────────────
 * Because visibility already has an owner. 0110's function decides whether a
 * family may read a card, 0140 taught it to honour a future release, and the
 * parent portal and the print path both read the row it writes. A run that set
 * its own visibility flag would be a second answer to that question, and the
 * portal would keep believing the first one.
 *
 * So the run holds the workflow and the publication holds the truth. The run
 * remembers which publication it created, which is how withdrawing knows what
 * to take back.
 */

const LIST_PATH = '/exams/publish';

/* -------------------------------------------------------------------------- */
/* Creating                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Put a run on the list.
 *
 * Nothing is built and nothing is released — this is the school saying "these
 * cards, this window", which is the state that did not exist before. The unique
 * index in 0339 is what refuses a second live run for the same class-section;
 * the message here is the one a person can act on, because a school meeting
 * "duplicate key value violates unique constraint" has learned nothing.
 */
export async function createResultRun(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = createResultRunSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const year = await getAcademicYear();
    if (!year.selected) return fail('Pick an academic session first.');

    const supabase = await createClient();

    // The assessment must actually examine this class, or the run would cover
    // an empty roll and only say so at generate time — after somebody has
    // waited for a render.
    const { count: mapped } = await supabase
      .from('exam_subject_maps')
      .select('id', { count: 'exact', head: true })
      .eq('exam_id', parsed.data.exam_id)
      .eq('class_id', parsed.data.class_id);

    if (!mapped) {
      return fail(
        'This assessment has no subjects mapped for that class, so it examines nobody there.',
      );
    }

    const { data, error } = await supabase
      .from('exam_result_runs')
      .insert({
        school_id: session.schoolId,
        academic_session_id: year.selected.id,
        exam_id: parsed.data.exam_id,
        class_id: parsed.data.class_id,
        section_id: parsed.data.section_id,
        release_from: parsed.data.release_from,
        release_until: parsed.data.release_until,
        status: 'draft',
        created_by: session.userId,
        created_by_name: session.profile?.full_name ?? session.email ?? null,
      })
      .select('id')
      .single();

    if (error) {
      if (error.code === '23505') {
        return fail(
          'There is already a live run for that class in this assessment. Withdraw it before starting another.',
        );
      }
      return failed(error, { action: 'createResultRun' });
    }

    revalidatePath(LIST_PATH);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createResultRun' });
  }
}

/* -------------------------------------------------------------------------- */
/* Generating                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Build the cards and keep them.
 *
 * ── Why the row is claimed before the render starts ───────────────────────
 * A render takes seconds, and two people pressing Generate on the same run
 * would otherwise both render, both upload, and both repoint the row — leaving
 * one object in the bucket that nothing references and no way to know which
 * file the school is looking at. The conditional update is the claim: exactly
 * one caller sees a row come back, and the other is told it is already running.
 *
 * ── Why a fresh object key every time ─────────────────────────────────────
 * The row is repointed only after the new bytes are safely stored. Overwriting
 * in place would mean a failed second attempt destroying the first attempt's
 * good file — the school would press Generate to fix nothing and lose the cards
 * it already had.
 */
export async function generateResultRun(
  input: unknown,
): Promise<ActionResult<{ count: number; roll: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = resultRunIdSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: run } = await supabase
      .from('exam_result_runs')
      .select('id, exam_id, class_id, section_id, status, file_path, updated_at')
      .eq('id', parsed.data.run_id)
      .maybeSingle();

    if (!run) return fail('That run no longer exists.');
    if (run.status === 'withdrawn') {
      return fail('This run has been withdrawn. Start a new one to build the cards again.');
    }
    if (run.status === 'generating' && !generationIsStale(run.updated_at)) {
      return fail('These cards are already being built. Give it a moment and refresh.');
    }

    /** The claim. Only the caller whose update matches a row may render. */
    const { data: claimed } = await supabase
      .from('exam_result_runs')
      .update({ status: 'generating', error: null })
      .eq('id', run.id)
      .in('status', ['draft', 'ready', 'failed', 'published', 'generating'])
      .select('id')
      .maybeSingle();

    if (!claimed) return fail('These cards are already being built. Give it a moment and refresh.');

    const previous = run.file_path;

    const built = await buildRunCards({
      examId: run.exam_id,
      classId: run.class_id,
      sectionId: run.section_id,
    });

    /*
      ── A failed REBUILD must not un-say a live release ───────────────────────
      All three terminal failures wrote `status: 'failed'` flat, discarding
      `published` — while the success path two hundred lines down deliberately
      preserves it, "rebuilding the cards after a corrected mark does not
      un-tell the families".

      The publication is untouched by any of this, so the families go on
      reading the cards. Only the screen changes its mind: the row starts
      saying "Build failed / Not enabled", and with it `Withdraw` disappears
      (it wants published|ready), `Tell` disappears, `discardResultRun` refuses,
      and "Edit the release window" turns up for a release that is live. The
      office is told a card is not out, and loses the one control that would
      take it back.

      The failure is still recorded — that is what `error` is for. The STAGE is
      what must survive it.
    */
    const keepStage = (reason: string) => ({
      status: run.status === 'published' ? ('published' as const) : ('failed' as const),
      error: reason,
    });

    if (!built.ok) {
      await supabase
        .from('exam_result_runs')
        .update(keepStage(built.reason))
        .eq('id', run.id);
      revalidatePath(LIST_PATH);
      return fail(built.reason);
    }

    let bytes: Uint8Array;
    try {
      bytes = await renderPdf(built.cards.html);
    } catch (error) {
      /*
       * A busy renderer must never be written down as a broken design.
       * `status: 'failed'` carrying "open it in the designer" would send a
       * teacher hunting for a fault in markup that lays out perfectly well,
       * and the run would keep saying so until somebody rebuilt it. The claim
       * is handed back instead, so the next press simply builds the cards.
       *
       * Back to `draft` rather than to `run.status` when the row was already
       * `generating`: that value is only ever seen here after a stale claim
       * was reclaimed, and restoring it would leave the run wedged.
       */
      if (error instanceof PdfBusyError) {
        await supabase
          .from('exam_result_runs')
          .update({ status: run.status === 'generating' ? 'draft' : run.status, error: null })
          .eq('id', run.id);
        revalidatePath(LIST_PATH);
        return fail(
          'Several documents are being prepared at once. ' +
            'Build these cards again in a moment — nothing has been lost.',
        );
      }

      /*
        ── Why the renderer gets its own sentence ────────────────────────────
        This branch used to say, of EVERY failure, "This is usually a report
        card design with markup the printer cannot render — open it in the
        designer and preview it", and then append the raw error.

        On a host where `@sparticuz/chromium` is not unpacked that produced,
        in the school's own results table:

            …open it in the designer and preview it. (The input directory
            "/var/task/node_modules/@sparticuz/chromium/bin" does not exist.
            Please provide the location of the brotli files.)

        A server path, a library name, and an accusation against a design that
        lays out perfectly well — sending somebody to hunt for a fault they
        cannot find, about a machine they do not have. `PdfRendererError` is
        that case, named at the point it happens.
      */
      const reason =
        error instanceof PdfRendererError
          ? 'The report card printer is not available on this server. ' +
            'Nothing is wrong with the design or the marks — tell whoever ' +
            'looks after the site, and build these cards again afterwards.'
          : 'The cards could not be laid out. This is usually a report card ' +
            'design with markup the printer cannot render — open it in the ' +
            'designer and preview it.';

      /*
        The detail goes to the error log, which is what 0345 is for, and not
        into a column a clerk reads. `recordError` is best-effort: a run that
        failed must still be written down as failed.
      */
      await reportActionFailure(error, { action: 'generateResultRun' });

      await supabase.from('exam_result_runs').update(keepStage(reason)).eq('id', run.id);
      revalidatePath(LIST_PATH);
      return fail(reason);
    }

    const path = `${session.schoolId}/${crypto.randomUUID()}.pdf`;
    const stored = await supabase.storage.from(RUN_BUCKET).upload(path, bytes, {
      contentType: 'application/pdf',
      upsert: false,
    });

    if (stored.error) {
      /*
        The storage provider's own words again — a bucket name, a policy name,
        sometimes a URL — written onto the run and printed in the table. Same
        rule as the renderer above: the sentence is the school's, the detail is
        the log's.
      */
      await reportActionFailure(stored.error, { action: 'generateResultRun.store' });
      const reason =
        'The cards were built but could not be saved. Nothing is wrong with ' +
        'the design or the marks — build them again, and tell whoever looks ' +
        'after the site if it keeps happening.';
      await supabase.from('exam_result_runs').update(keepStage(reason)).eq('id', run.id);
      revalidatePath(LIST_PATH);
      return fail(reason);
    }

    const { error: saveError } = await supabase
      .from('exam_result_runs')
      .update({
        // A run that had already published keeps saying so: rebuilding the
        // cards after a corrected mark does not un-tell the families.
        status: run.status === 'published' ? 'published' : 'ready',
        file_path: path,
        file_name: safeName(`${built.cards.title}.pdf`),
        file_size: bytes.byteLength,
        card_count: built.cards.count,
        roll_count: built.cards.roll,
        template_id: built.cards.templateId,
        generated_at: new Date().toISOString(),
        generated_by: session.userId,
        error: null,
      })
      .eq('id', run.id);

    if (saveError) {
      // The bytes are orphaned rather than left pointed at by a row that failed
      // to record them — a file nothing references is tidier than a row that
      // lies about having one.
      await supabase.storage.from(RUN_BUCKET).remove([path]);
      return failed(saveError, { action: 'generateResultRun' });
    }

    // Only now is the old file expendable. Best effort: a bucket that refuses
    // the delete leaves a stale object, which costs storage and nothing else.
    if (previous && previous !== path) {
      await supabase.storage.from(RUN_BUCKET).remove([previous]);
    }

    await recordAudit({
      action: 'update',
      entityType: 'exam_result_run',
      entityId: run.id,
      summary: `Built ${built.cards.count} report card${built.cards.count === 1 ? '' : 's'} of ${built.cards.roll} on the roll`,
    });

    revalidatePath(LIST_PATH);
    return ok({ count: built.cards.count, roll: built.cards.roll });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'generateResultRun' });
  }
}

/* -------------------------------------------------------------------------- */
/* Publishing                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Release what was built.
 *
 * ── Why a run must be generated first ─────────────────────────────────────
 * The whole point of the two presses is that somebody has SEEN the cards. A
 * publish that skipped generation would restore the old one-press release with
 * extra steps, and the school would be back to finding out what a parent sees
 * by asking a parent.
 *
 * ── Why the window arrives with the press ─────────────────────────────────
 * It used to be asked for at creation and stored on the row, so publishing had
 * nothing to say about when: a school that created a run in October and
 * released it in December released it on October's answer. The dialog behind
 * this press asks for the window at the moment the decision is made, and an
 * empty start means NOW — which is what pressing Publish means in a school
 * office. The dates are written to the run first so the row, the publication
 * and the parent portal are all reading one answer.
 *
 * 0140 already honours a future release: the publication is written, and
 * `exam_result_published()` keeps answering false until the clock passes it. So
 * a dated run needs nothing to fire on the day — it is simply true from then.
 *
 * ── Why the marks are counted here as well ────────────────────────────────
 * `buildRunCards` already refuses a class with no marks, so a `ready` run has
 * printable cards behind it BY HISTORY — it had marks on the day it was built.
 * That is not the same as having them now: marks are deletable, a run that
 * published in October can be re-read in December, and the one thing a school
 * must never do is release a card over its own name with nothing on it. So the
 * count is taken against the database at the moment of release, and the
 * refusal says which class and which assessment rather than "build first".
 */
export async function publishResultRun(
  input: unknown,
): Promise<ActionResult<{ scheduled: boolean; releaseAt: string | null }>> {
  try {
    /*
      0578: the `exams:approve` grant is no longer the only door. A school may
      let a class teacher release their OWN class, so the page grant required
      here is the module's edit grant — which a class teacher holds — and the
      act itself is authorised per run by `exam_may_publish()` below, once the
      run's class and section are known. The office is unaffected: that same
      function lets `exams:approve` and administrators through for any class.
    */
    await requirePage('exams', 'edit');

    /*
      The year lock. `requirePage` consults `isYearLockedPage` only when the
      mode is `edit`, and this action is gated on `approve` — so the check that
      makes a closed year read-only never ran here. The screen already behaves
      as though it had (`canEditNow` folds the year in, so the buttons are
      disabled), which is why nothing surfaced: the hole is reachable by calling
      the action, not by using the page.
    */
    const lockedYear = await getAcademicYear();
    if (lockedYear.isHistorical) return fail(readOnlyMessage(lockedYear));
    const parsed = publishResultRunSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: run } = await supabase
      .from('exam_result_runs')
      .select(
        'id, exam_id, class_id, section_id, status, card_count, template_id, file_path',
      )
      .eq('id', parsed.data.run_id)
      .maybeSingle();

    if (!run) return fail('That run no longer exists.');

    // 0578: whose class this is decides whether this person may release it.
    const refusal = await publishRefusal(run.class_id, run.section_id);
    if (refusal) return fail(refusal);

    if (run.status === 'generating') {
      return fail('The cards are still being built. Wait for them before releasing anything.');
    }
    if (run.status !== 'ready') {
      return fail(
        run.status === 'published'
          ? 'These results are already released.'
          : 'Build the cards first — releasing a run nobody has looked at is the thing this screen exists to prevent.',
      );
    }
    if (!run.file_path) return fail('This run has no cards behind it. Build them first.');

    /*
      ── Nothing keyed, nothing released ───────────────────────────────────
      Both mark tables, because an assessment can be keyed entirely in one of
      them: a written paper lands in `exam_marks`, while a subject whose entry
      mode is `grade` or `rating` never gets a row there at all and lives only
      in `exam_activity_marks` — the blind spot `publish-targets.ts` records at
      length. A row marked absent counts: that IS an entry, and it prints as
      one.

      ── Why the class and not the section ─────────────────────────────────
      `exam_marks.section_id` is the SUBJECT MAP's section, not the child's, so
      a whole-class paper leaves it null for every child in 6B. Narrowing on it
      would refuse a section whose marks are all keyed. The section is covered
      by the second half of the test instead: `card_count` is what the last
      build actually laid out for THIS run, and `buildRunCards` refuses to
      produce a file when no child in it had a mark. So the pair reads "this
      assessment has marks for this class" and "this run printed somebody".

      `head: true` so neither count fetches a row, and the second runs only
      when the first found nothing.
    */
    const keyedIn = async (table: 'exam_marks' | 'exam_activity_marks') => {
      const { count } = await supabase
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq('exam_id', run.exam_id)
        .eq('class_id', run.class_id);
      return count ?? 0;
    };

    const keyed = (await keyedIn('exam_marks')) || (await keyedIn('exam_activity_marks'));

    if (!keyed || run.card_count < 1) {
      return fail(
        'No marks have been entered for this class in this assessment, so there is ' +
          'nothing to release. Key the marks, regenerate the cards, and publish then.',
      );
    }

    /*
      The window the press asked for, written down before the publication is
      made. 0140 reads `p_release_at` to decide whether the card is live or
      merely dated, and the run's own two columns are what the list and the
      "Edit the release window" dialog read — so they must not be left saying
      what was guessed at creation time.
    */
    const releaseFrom = parsed.data.release_from ?? null;
    const releaseUntil = parsed.data.release_until ?? null;

    const { error: windowError } = await supabase
      .from('exam_result_runs')
      .update({ release_from: releaseFrom, release_until: releaseUntil })
      .eq('id', run.id);

    if (windowError) return failed(windowError, { action: 'publishResultRun.window' });

    const { data: publicationId, error } = await supabase.rpc('exam_publish', {
      p_exam_id: run.exam_id,
      p_class_id: run.class_id,
      p_section_id: run.section_id,
      p_publish: true,
      p_reason: null,
      p_template_id: run.template_id,
      p_release_at: releaseFrom,
      // 0572. Before it, the closing date was written on the run, printed on
      // the row as "Closed — Ended 31 Jan", and read by nothing: the portal
      // went on serving the card for ever. The screen was telling the office
      // the opposite of what the database was telling the families.
      p_release_until: releaseUntil,
    });

    // The sentence `exam_publish` raises is written for a person — "marks are
    // still open on this assessment" — and is lost unless it is read off the
    // error rather than replaced with a generic failure.
    if (error) return failed(error, { action: 'publishResultRun' });

    const scheduled = Boolean(releaseFrom && Date.parse(releaseFrom) > Date.now());

    const { error: saveError } = await supabase
      .from('exam_result_runs')
      .update({
        status: 'published',
        publication_id: publicationId,
        published_at: new Date().toISOString(),
      })
      .eq('id', run.id);

    if (saveError) return failed(saveError, { action: 'publishResultRun' });

    await recordAudit({
      action: 'publish',
      entityType: 'exam_result_run',
      entityId: run.id,
      summary: scheduled
        ? `Results scheduled for release on ${new Date(releaseFrom!).toLocaleString()}`
        : 'Results released to the parent portal',
    });

    revalidatePath(LIST_PATH);
    revalidatePath(`/exams/${run.exam_id}/publish`);
    return ok({ scheduled, releaseAt: releaseFrom });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'publishResultRun' });
  }
}

/**
 * Take it back.
 *
 * The row and its PDF stay: what the school released is a fact, and a history
 * that erases itself when somebody changes their mind is not one. Only the
 * visibility is reversed, by the same function that granted it. Withdrawing
 * also frees the class-section, so a corrected run can be started.
 */
export async function withdrawResultRun(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    // 0578, as in `publishResultRun` — authorised per run, below. Taking a
    // card back is the same act as putting it out, so it asks the same question.
    await requirePage('exams', 'edit');

    /*
      The year lock. `requirePage` consults `isYearLockedPage` only when the
      mode is `edit`, and this action is gated on `approve` — so the check that
      makes a closed year read-only never ran here. The screen already behaves
      as though it had (`canEditNow` folds the year in, so the buttons are
      disabled), which is why nothing surfaced: the hole is reachable by calling
      the action, not by using the page.
    */
    const lockedYear = await getAcademicYear();
    if (lockedYear.isHistorical) return fail(readOnlyMessage(lockedYear));
    const parsed = withdrawResultRunSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: run } = await supabase
      .from('exam_result_runs')
      .select('id, exam_id, class_id, section_id, status')
      .eq('id', parsed.data.run_id)
      .maybeSingle();

    if (!run) return fail('That run no longer exists.');

    // 0578: taking a card back asks the same question as putting it out.
    const refusal = await publishRefusal(run.class_id, run.section_id);
    if (refusal) return fail(refusal);

    if (run.status === 'withdrawn') return fail('This run has already been withdrawn.');

    // Only a run that actually released anything has a publication to reverse.
    // A draft or a built-but-unreleased run is withdrawn on this side alone.
    if (run.status === 'published') {
      const { error } = await supabase.rpc('exam_publish', {
        p_exam_id: run.exam_id,
        p_class_id: run.class_id,
        p_section_id: run.section_id,
        p_publish: false,
        p_reason: parsed.data.reason,
        p_template_id: null,
        p_release_at: null,
      });
      if (error) return failed(error, { action: 'withdrawResultRun' });
    }

    const { error: saveError } = await supabase
      .from('exam_result_runs')
      .update({ status: 'withdrawn', error: parsed.data.reason })
      .eq('id', run.id);

    if (saveError) return failed(saveError, { action: 'withdrawResultRun' });

    await recordAudit({
      action: 'unpublish',
      entityType: 'exam_result_run',
      entityId: run.id,
      summary: `Run withdrawn${parsed.data.reason ? `: ${parsed.data.reason}` : ''}`,
    });

    revalidatePath(LIST_PATH);
    revalidatePath(`/exams/${run.exam_id}/publish`);
    return ok({ id: run.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'withdrawResultRun' });
  }
}

/**
 * Cancel a release — the families stop seeing the cards, the office keeps them.
 *
 * ── How this differs from withdrawing ─────────────────────────────────────
 * Withdrawing closes the run for good: it becomes history, and the class is
 * freed for a NEW run. That is the right press when the cards themselves were
 * wrong. Very often they were not — the office released 6B a week early, or
 * to the wrong window — and what it wants is "as if we had not pressed
 * Publish yet": the same built cards, back on the worklist, publishable again.
 *
 * So the visibility is reversed by the same function that granted it, and
 * everything the release wrote onto the run is reset — the window, the moment
 * it went out, the publication it points at (which is also where "told the
 * families" is read from). The cards on file are untouched, so the row lands
 * on Built and the next Publish asks for a fresh window.
 *
 * The publication row itself stays, marked unpublished, with the reason: the
 * parent portal reads its status, and the audit trail keeps both presses.
 */
export async function unpublishResultRun(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    // Same door as publishing and withdrawing — see `publishResultRun`.
    await requirePage('exams', 'edit');

    const lockedYear = await getAcademicYear();
    if (lockedYear.isHistorical) return fail(readOnlyMessage(lockedYear));

    const parsed = withdrawResultRunSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: run } = await supabase
      .from('exam_result_runs')
      .select('id, exam_id, class_id, section_id, status, file_path')
      .eq('id', parsed.data.run_id)
      .maybeSingle();

    if (!run) return fail('That run no longer exists.');

    const refusal = await publishRefusal(run.class_id, run.section_id);
    if (refusal) return fail(refusal);

    if (run.status !== 'published') {
      return fail('These results are not published, so there is nothing to take back from parents.');
    }

    const { error } = await supabase.rpc('exam_publish', {
      p_exam_id: run.exam_id,
      p_class_id: run.class_id,
      p_section_id: run.section_id,
      p_publish: false,
      p_reason: parsed.data.reason,
      p_template_id: null,
      p_release_at: null,
    });
    if (error) return failed(error, { action: 'unpublishResultRun' });

    /*
      Back to Built when the file is still there — which it always is for a
      published run, since `exam_result_runs_generated_has_file` refuses a
      published row without one. The fallback to draft only covers a row that
      somehow lost it, where Built would break that same constraint.
    */
    const { error: saveError } = await supabase
      .from('exam_result_runs')
      .update({
        status: run.file_path ? 'ready' : 'draft',
        published_at: null,
        publication_id: null,
        release_from: null,
        release_until: null,
        error: null,
      })
      .eq('id', run.id);

    if (saveError) return failed(saveError, { action: 'unpublishResultRun' });

    await recordAudit({
      action: 'unpublish',
      entityType: 'exam_result_run',
      entityId: run.id,
      summary: `Release cancelled — hidden from parents, cards kept${
        parsed.data.reason ? `: ${parsed.data.reason}` : ''
      }`,
    });

    revalidatePath(LIST_PATH);
    revalidatePath(`/exams/${run.exam_id}/publish`);
    return ok({ id: run.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'unpublishResultRun' });
  }
}

/**
 * Change the window on a run that has not gone out yet.
 *
 * Refused once published, because the publication already carries the release
 * moment and 0140 will not move a release that has passed. A school changing
 * its mind after releasing withdraws and starts again, which is the honest
 * sequence — the families who already looked cannot be un-shown.
 */
export async function rescheduleResultRun(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = rescheduleResultRunSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: run } = await supabase
      .from('exam_result_runs')
      .select('id, status')
      .eq('id', parsed.data.run_id)
      .maybeSingle();

    if (!run) return fail('That run no longer exists.');
    if (run.status === 'published') {
      return fail(
        'These results are already released. Withdraw them first if the date needs to change.',
      );
    }
    if (run.status === 'withdrawn') return fail('This run has been withdrawn.');

    const { error } = await supabase
      .from('exam_result_runs')
      .update({
        release_from: parsed.data.release_from,
        release_until: parsed.data.release_until,
      })
      .eq('id', run.id);

    if (error) return failed(error, { action: 'rescheduleResultRun' });

    revalidatePath(LIST_PATH);
    return ok({ id: run.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'rescheduleResultRun' });
  }
}

/**
 * Remove a run that never went anywhere.
 *
 * Only a draft or a failed build. Anything that was released is withdrawn
 * instead — deleting it would erase the record that a school once told four
 * hundred families something, which is the one thing a history must keep.
 */
export async function discardResultRun(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = resultRunIdSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: run } = await supabase
      .from('exam_result_runs')
      .select('id, status, file_path, published_at')
      .eq('id', parsed.data.run_id)
      .maybeSingle();

    if (!run) return fail('That run no longer exists.');
    if (run.published_at) {
      return fail('This run has been released. Withdraw it instead — the record stays either way.');
    }
    if (run.status === 'generating') {
      return fail('The cards are being built. Wait for that to finish.');
    }

    if (run.file_path) await supabase.storage.from(RUN_BUCKET).remove([run.file_path]);

    const { error } = await supabase.from('exam_result_runs').delete().eq('id', run.id);
    if (error) return failed(error, { action: 'discardResultRun' });

    revalidatePath(LIST_PATH);
    return ok({ id: run.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'discardResultRun' });
  }
}
