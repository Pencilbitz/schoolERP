'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

// Aliased: each of these files already has a local `failed` counter or
// list, and a module import of that name would be shadowed inside the very
// function that reports — `failed(error)` would call a number.
import {
  fail,
  failed as failedWith,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { publishRefusal } from '@/features/exams/entry-scope';
import { requirePage } from '@/lib/auth/session';
import { pushBell } from '@/features/notifications/ring';
import { createClient } from '@/lib/supabase/server';
import { notifyResultsSchema, publishResultsSchema } from '@/features/exams/marks-schema';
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
  loadGradeKey,
  loadReportCards,
  loadReportTemplate,
  reportCardValues,
  templateWantsTerms,
  templateWantsAssessments,
  templateWantsAttendance,
  type ReportCard,
  type ReportTemplate,
} from '@/features/exams/report-card-print';
import { parseGeneralSettings } from '@/features/fees/fee-policy';
import { renderTemplate } from '@/features/templates/merge';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { sendEmail, sendSms } from '@/lib/messaging/send';
import { inFeeYear } from '@/features/fees/year-scope';

/**
 * Releasing a result to the family, telling them about it, and taking it back —
 * §6.
 *
 * ── Why the precondition lives in the database ────────────────────────────
 * `exam_publish` (0110, extended by 0140) refuses to release an exam whose
 * marks are still open, and refuses a release time in the past. This action
 * does not repeat either check: one place decides, and the messages it raises
 * are already written for a person.
 *
 * ── Why publishing is behind `approve` ────────────────────────────────────
 * It is the act of telling a parent. §6 puts a sign-off in front of it, and the
 * grant that already means "may sign something off" in this product is
 * `approve`.
 */

/* -------------------------------------------------------------------------- */
/* Publishing                                                                 */
/* -------------------------------------------------------------------------- */

export async function publishResults(
  input: unknown,
): Promise<ActionResult<{ id: string; published: boolean; scheduled: boolean }>> {
  try {
    /* 0578: the page grant is the module's edit grant now, and the ACT is
       authorised per class-section below — see `publishResultRun` for why. */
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
    const parsed = publishResultsSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    // Whose class this is decides whether this person may release it (0578).
    const refusal = await publishRefusal(parsed.data.class_id, parsed.data.section_id ?? null);
    if (refusal) return fail(refusal);

    const supabase = await createClient();

    /**
     * Which design is going out — §5.1.
     *
     * Resolved here and stamped on the publication, rather than left to be
     * re-resolved every time a family opens the portal. A school edits its
     * templates; a card a parent saw in April must not become a different
     * document in May because somebody mapped a new design to the class. This
     * also gives "which card did we release" an answer, which it did not have:
     * `template_id` has been on the table since 0110 and nothing ever wrote it.
     */
    let templateId = parsed.data.template_id;
    if (parsed.data.publish && !templateId) {
      const resolved = await loadReportTemplate(parsed.data.exam_id, parsed.data.class_id);
      templateId = resolved?.id ?? null;
    }

    const { data, error } = await supabase.rpc('exam_publish', {
      p_exam_id: parsed.data.exam_id,
      p_class_id: parsed.data.class_id,
      p_section_id: parsed.data.section_id,
      p_publish: parsed.data.publish,
      p_reason: parsed.data.reason,
      p_template_id: templateId,
      p_release_at: parsed.data.release_at,
    });

    if (error) return failedWith(error, { action: 'publishResults' });

    const scheduled = Boolean(
      parsed.data.publish &&
        parsed.data.release_at &&
        Date.parse(parsed.data.release_at) > Date.now(),
    );

    await recordAudit({
      action: parsed.data.publish ? 'publish' : 'unpublish',
      entityType: 'exam_publication',
      entityId: parsed.data.exam_id,
      summary: parsed.data.publish
        ? scheduled
          ? `Results scheduled for release on ${new Date(parsed.data.release_at!).toLocaleString()}`
          : 'Results released to the parent portal'
        : `Results withdrawn${parsed.data.reason ? `: ${parsed.data.reason}` : ''}`,
    });

    revalidatePath(`/exams/${parsed.data.exam_id}/publish`);
    revalidatePath(`/exams/${parsed.data.exam_id}`);
    return ok({ id: data, published: parsed.data.publish, scheduled });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'publishResults' });
  }
}

/* -------------------------------------------------------------------------- */
/* §6's notification                                                          */
/* -------------------------------------------------------------------------- */

interface Recipient {
  student_id: string;
  student_name: string;
  admission_no: string | null;
  guardian_name: string | null;
  phone: string | null;
  email: string | null;
  profile_id: string | null;
  released: boolean;
}

/**
 * Tell the families that a result is out.
 *
 * ── Why this is a second act and not part of publishing ───────────────────
 * Four hundred messages take time and cost money, and a school that releases at
 * four o'clock may want to tell people in the morning. More to the point, a run
 * that half-failed must be repeatable without re-releasing anything.
 *
 * ── Why the recipient list comes from the database ────────────────────────
 * `exam_publication_recipients` (0140) is tenant-scoped and permission-gated in
 * the same statement that selects the rows, and it prefers the guardian record
 * over the number copied onto the child. Building the audience here by hand is
 * how the communication sweeper nearly read every tenant's children.
 *
 * ── Why a failure to send does not fail the call ──────────────────────────
 * `lib/messaging` never throws by design: the school has released the results
 * either way, and rolling that back because a gateway was down would be the
 * application choosing the less useful of two truths. Every message lands in
 * `message_log`, the run lands in `exam_notifications`, and the counts come
 * back so the screen can say what happened.
 */
export async function notifyResults(
  input: unknown,
): Promise<
  ActionResult<{
    sent: number;
    skipped: number;
    failed: number;
    families: number;
    queued: boolean;
  }>
> {
  try {
    // 0578 — as in `publishResults`; telling the families is part of the
    // same act, so it asks the same question of the same class-section.
    const session = await requirePage('exams', 'edit');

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
    const parsed = notifyResultsSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { exam_id: examId, class_id: classId, section_id: sectionId } = parsed.data;

    const refusal = await publishRefusal(classId, sectionId ?? null);
    if (refusal) return fail(refusal);

    const supabase = await createClient();

    let lookup = supabase
      .from('exam_publications')
      .select('id, status, notified_at, release_at, template_id')
      .eq('exam_id', examId)
      .eq('class_id', classId);
    lookup = sectionId ? lookup.eq('section_id', sectionId) : lookup.is('section_id', null);

    const { data: publication } = await lookup.maybeSingle();

    if (!publication || publication.status !== 'published') {
      return fail('Release the results before telling anyone about them.');
    }
    if (publication.notified_at && !parsed.data.resend) {
      return fail('These families have already been told. Choose "send again" to repeat it.');
    }

    const { data: recipientRows, error: recipientError } = await supabase.rpc(
      'exam_publication_recipients',
      { p_exam_id: examId, p_class_id: classId, p_section_id: sectionId },
    );
    if (recipientError) return failedWith(recipientError, { action: 'notifyResults' });

    const recipients = (recipientRows ?? []) as Recipient[];
    if (recipients.length === 0) return fail('Nobody is on this roll.');

    /**
     * A scheduled release has recipients but no released cards yet. Sending
     * "your result is ready" to a family who will find nothing there is worse
     * than sending nothing, so it is refused with the date rather than being
     * allowed to go out early.
     */
    const releasable = recipients.filter((row) => row.released);
    if (releasable.length === 0) {
      return fail(
        publication.release_at
          ? `These results become visible on ${new Date(publication.release_at).toLocaleString()}. ` +
            'Schedule the message for then, or release now.'
          : 'None of these results are visible to families yet.',
      );
    }

    /**
     * Queue rather than send.
     *
     * The row is the whole instruction — channels, whether the marks go with
     * it, who asked — so the sweeper needs nothing but this table to do the
     * send at the appointed minute.
     */
    if (parsed.data.schedule_for) {
      const { error: queueError } = await supabase.from('exam_notifications').insert({
        school_id: session.schoolId,
        publication_id: publication.id,
        channels: parsed.data.channels,
        include_marks: parsed.data.include_marks,
        attach_card: parsed.data.attach_card,
        status: 'queued',
        scheduled_for: parsed.data.schedule_for,
        families: releasable.length,
        requested_by: session.userId,
      });
      if (queueError) return failedWith(queueError, { action: 'recipients' });

      await recordAudit({
        action: 'publish',
        entityType: 'exam_publication',
        entityId: examId,
        summary:
          `Result message queued for ${releasable.length} ${releasable.length === 1 ? 'family' : 'families'} on ` +
          `${new Date(parsed.data.schedule_for).toLocaleString()} via ${parsed.data.channels.join(', ')}`,
      });

      revalidatePath(`/exams/${examId}/publish`);
      return ok({ sent: 0, skipped: 0, failed: 0, families: releasable.length, queued: true });
    }

    const outcome = await deliver(examId, classId, sectionId, releasable, {
      channels: parsed.data.channels,
      includeMarks: parsed.data.include_marks,
      attachCard: parsed.data.attach_card,
      templateId: publication.template_id,
      schoolId: session.schoolId,
      actorId: session.userId,
    });

    await supabase.from('exam_notifications').insert({
      school_id: session.schoolId,
      publication_id: publication.id,
      channels: parsed.data.channels,
      include_marks: parsed.data.include_marks,
      attach_card: parsed.data.attach_card,
      status: 'sent',
      families: releasable.length,
      sent_count: outcome.sent,
      failed_count: outcome.failed,
      skipped_count: outcome.skipped,
      requested_by: session.userId,
      completed_at: new Date().toISOString(),
    });

    await supabase
      .from('exam_publications')
      .update({ notified_at: new Date().toISOString() })
      .eq('id', publication.id);

    await recordAudit({
      action: 'publish',
      entityType: 'exam_publication',
      entityId: examId,
      summary:
        `Told ${releasable.length} ${releasable.length === 1 ? 'family' : 'families'} via ${parsed.data.channels.join(', ')}` +
        `${parsed.data.include_marks ? ' with marks' : ''}` +
        ` — ${outcome.sent} message${outcome.sent === 1 ? '' : 's'} sent, ${outcome.failed} failed, ${outcome.skipped} skipped`,
    });

    revalidatePath(`/exams/${examId}/publish`);
    return ok({ ...outcome, families: releasable.length, queued: false });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'recipients' });
  }
}

/* -------------------------------------------------------------------------- */
/* The send itself                                                            */
/* -------------------------------------------------------------------------- */

/**
 * One family at a time, over whichever channels were chosen.
 *
 * ── Why the card is rendered per child and never per class ────────────────
 * This is the whole of "a parent gets their own child's card and nobody
 * else's". The class is loaded once because rank needs the group anyway, and
 * then exactly one card is merged into exactly one message. There is no code
 * path here that puts two children in one mail, which is the property that
 * matters more than any check that could be added around one.
 */
/**
 * The design a publication was RELEASED on, read by id.
 *
 * Deliberately not filtered by `is_active`: the stamp is the record of what a
 * family was shown, and a school deactivating the design afterwards must not
 * silently re-design the message. A blank one is refused, because an empty
 * document over the school's name is worse than falling back to the resolver.
 */
async function loadStampedTemplate(templateId: string): Promise<ReportTemplate | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('document_templates')
    .select(
      'id, name, page_size, html, term_id, exam_id, show_marks, show_grade, show_rank, show_result',
    )
    .eq('id', templateId)
    .eq('kind', 'report_card')
    .maybeSingle();

  return data && data.html.trim().length > 0 ? (data as ReportTemplate) : null;
}

async function deliver(
  examId: string,
  classId: string,
  sectionId: string | null,
  recipients: Recipient[],
  options: {
    channels: ('sms' | 'email' | 'app')[];
    includeMarks: boolean;
    attachCard: boolean;
    templateId: string | null;
    schoolId: string;
    actorId: string;
  },
): Promise<{ sent: number; skipped: number; failed: number }> {
  const supabase = await createClient();

  const [{ data: exam }, { data: school }] = await Promise.all([
    supabase
      .from('exams')
      .select('name, academic_session_id')
      .eq('id', examId)
      .maybeSingle(),
    supabase
      .from('schools')
      .select('name, address, phone, email, board, logo_url, website')
      .limit(1)
      .maybeSingle(),
  ]);

  const examName = exam?.name ?? 'examination';
  const schoolName = school?.name ?? 'School';

  // The portal link is built from the request this action arrived on, because a
  // school on its own domain must get its own domain in the mail — not whatever
  // a config file was last set to.
  const requestHeaders = await headers();
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host');
  const proto = requestHeaders.get('x-forwarded-proto') ?? 'https';
  const portalUrl = host ? `${proto}://${host}` : null;

  /** Only paid for when the message actually carries the numbers. */
  const needsFigures = options.includeMarks || options.attachCard;
  /*
    The design is resolved BEFORE the figures, not after, because whether the
    card charts the year decides how much of the year has to be read. It was
    the other way round until a card could chart one.
  */
  /*
    The design STAMPED on the publication wins, and is only resolved afresh
    when the publication carries no stamp.

    Publishing records which card was released (`exam_publications.template_id`)
    precisely so a mapping change cannot retrospectively re-design a card a
    family has already been shown — and the portal and the queued sweep both
    honour it. This path re-resolved instead, so the one message that tells a
    family the card is out could carry a DIFFERENT design from the card behind
    the link in it. An inactive or blanked stamp still falls through to the
    resolver, because a card that cannot be rendered is worse than a newer one.
  */
  const stamped = options.attachCard && options.templateId
    ? await loadStampedTemplate(options.templateId)
    : null;
  const template = options.attachCard ? (stamped ?? (await loadReportTemplate(examId, classId))) : null;
  const cards = needsFigures
    ? await loadReportCards(examId, classId, sectionId, {
        withTerms: templateWantsTerms(template?.html),
        withAssessments: templateWantsAssessments(template?.html),
        withAttendance: templateWantsAttendance(template?.html),
      })
    : [];
  const byStudent = new Map<string, ReportCard>(cards.map((card) => [card.studentId, card]));

  let cardHtml: ((card: ReportCard) => string) | null = null;
  if (options.attachCard) {
    // A school that asked for the card and has designed none gets the plain
    // message rather than an empty document over its own name.
    if (template) {
      const [{ data: academicSession }, { data: settings }, gradeKey] = await Promise.all([
        supabase
          .from('academic_sessions')
          .select('name')
          .eq('id', exam?.academic_session_id ?? '')
          .maybeSingle(),
        inFeeYear(supabase.from('fee_settings').select('options'), exam?.academic_session_id ?? null).maybeSingle(),
        loadGradeKey(),
      ]);
      const general = parseGeneralSettings(settings?.options);
      const clean = sanitizeTemplateHtml(template.html);
      const context = {
        schoolName,
        schoolAddress: school?.address ?? '',
        schoolPhone: school?.phone ?? '',
        /* The letterhead the queued sweep already fills in. Without these the
           same card printed blank crest, blank board and blank contact on the
           immediate send and complete on the scheduled one. */
        schoolEmail: school?.email ?? '',
        schoolBoard: school?.board ?? '',
        schoolLogo: school?.logo_url ?? '',
        schoolWebsite: school?.website ?? '',
        examName,
        /* Exam-scoped rubric codes resolve against this; omitting it printed
           them blank on this path alone. */
        examId,
        sessionName: academicSession?.name ?? '',
        signatoryName: general.signatory_name,
        signatoryRole: general.signatory_role,
        gradeKey,
        showMarks: template.show_marks ?? true,
        showGrade: template.show_grade ?? true,
        showRank: template.show_rank ?? true,
        showResult: template.show_result ?? true,
      };
      cardHtml = (card) => {
        const merged = reportCardValues(card, context);
        return renderTemplate(clean, merged.values, merged.lines, merged.groups);
      };
    }
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const person of recipients) {
    const card = byStudent.get(person.student_id);
    const figures: ResultFigures | null =
      needsFigures && card
        ? {
            total: card.total,
            outOf: card.outOf,
            percent: card.percent,
            grade: card.grade,
            resultStatus: card.resultStatus,
            rank: card.rank,
            rankOf: card.rankOf,
            lines: card.lines.map((line) => ({
              subject: line.subject,
              max: line.max,
              obtained: line.obtained,
              absent: line.absent,
            })),
          }
        : null;

    const target = {
      schoolId: options.schoolId,
      actorId: options.actorId,
      purpose: RESULT_PURPOSE,
      entityType: 'students',
      entityId: person.student_id,
    };

    if (options.channels.includes('sms')) {
      // The guardian's number first: it is the one a school dials, and a
      // child's own phone is often the child's.
      const withMarks = options.includeMarks && figures;
      const outcome = await sendSms(
        target,
        person.phone,
        withMarks
          ? resultMarksSms(schoolName, person.student_name, examName, figures)
          : resultSms(schoolName, person.student_name, examName),
        { key: withMarks ? RESULT_MARKS_TEMPLATE_KEY : RESULT_TEMPLATE_KEY },
      );
      count(outcome.status);
    }

    if (options.channels.includes('email')) {
      const body = resultEmailBody(
        schoolName,
        person.student_name,
        examName,
        portalUrl,
        options.includeMarks ? figures : null,
      );
      // The card, when it was asked for and could be rendered, IS the mail —
      // the design the school released, with this one child's marks in it.
      const html = cardHtml && card ? cardHtml(card) : body.html;
      const outcome = await sendEmail(
        target,
        person.email,
        resultEmailSubject(examName, person.student_name),
        html,
        body.plain,
      );
      count(outcome.status);
    }

    if (options.channels.includes('app')) {
      // Costs nothing and cannot be undelivered, which is why it is the one
      // channel on by default. A family with no login yet simply has no
      // profile to notify, and that is a skip rather than a failure.
      if (!person.profile_id) {
        skipped += 1;
      } else {
        const title = `${examName} result published`;
        const body =
          options.includeMarks && figures
            ? `${person.student_name}: ${figures.total ?? '—'} of ${figures.outOf ?? '—'}` +
              `${figures.grade ? `, grade ${figures.grade}` : ''}`
            : `The report card for ${person.student_name} is ready to view.`;
        const { error } = await supabase.rpc('notify_users', {
          p_user_ids: [person.profile_id],
          p_title: title,
          p_body: body,
          p_kind: 'success',
          p_category: 'exams',
          p_link: '/my/results',
          p_entity_type: 'students',
          p_entity_id: person.student_id,
        });
        if (error) failed += 1;
        else {
          sent += 1;
          // The bell row alone never reached a closed app.
          pushBell({
            schoolId: options.schoolId,
            profileIds: [person.profile_id],
            title,
            body,
            category: 'exams',
            link: '/my/results',
            entityType: 'students',
            entityId: person.student_id,
          });
        }
      }
    }
  }

  function count(status: string) {
    if (status === 'sent') sent += 1;
    else if (status === 'failed') failed += 1;
    else skipped += 1;
  }

  return { sent, skipped, failed };
}
