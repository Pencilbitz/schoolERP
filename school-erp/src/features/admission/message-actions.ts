'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { isMailable } from '@/features/communication/audience';
import { renderEmailHtml, renderPlainText } from '@/features/communication/markup';
import { templateChannels } from '@/features/communication/schema';
import { channelReadiness, unsendableReason } from '@/lib/messaging/send';
import { sendEmail } from '@/lib/messaging/send';
import { ADMISSION_STAGE_LABELS } from '@/features/admission/constants';
import {
  ADMISSION_MESSAGE_CHANNELS,
  ADMISSION_MESSAGE_PURPOSE,
  admissionMessageSchema,
  personaliseAdmission,
  type AdmissionMessageChannel,
  type AdmissionMessageOutcome,
} from '@/features/admission/message-schema';
import type { AdmissionStage } from '@/types/database';

/**
 * Telling a selection of applicants something.
 *
 * ── Why this is not a link to the message composer ─────────────────────────
 * The composer addresses a GROUP: every applicant at evaluation, everyone in
 * Grade 5. What the admission office does forty times a season is address the
 * eleven records it has just finished reading — "your interview is on Tuesday",
 * "we still need the transfer certificate". Those eleven are a selection, not a
 * segment, and there is no filter that names them. Making the office rebuild
 * that selection in another screen, by hand, from a picker, is how a feature
 * ends up unused and a clerk ends up on the telephone.
 *
 * ── What it shares with the composer, and why ──────────────────────────────
 * Everything below the compose box. The same `lib/messaging` transports, so a
 * school configures a gateway once; the same `message_log` rows, so "was this
 * family told" is one query and not two; and a `communications` row per send, so a message sent from the admission hub
 * appears in the delivery history beside every other campaign rather than
 * vanishing into a log nobody thinks to read.
 *
 * ── Why nothing here throws ───────────────────────────────────────────────
 * `lib/messaging`'s rule, inherited: a batch of forty where the ninth number is
 * malformed must send the other thirty-nine. Every attempt returns an outcome,
 * every outcome is written to the log against the applicant it was for, and the
 * caller is told the split — including, by name, everyone no channel could
 * reach.
 */

/** What the send needs to know about each selected record. */
interface Addressee {
  id: string;
  student_name: string;
  parent_name: string | null;
  phone: string | null;
  email: string | null;
  class_applied: string | null;
  enquiry_no: string | null;
  application_no: string | null;
  status: AdmissionStage;
}

export async function messageEnquiries(
  input: unknown,
): Promise<ActionResult<AdmissionMessageOutcome>> {
  const parsed = admissionMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    /**
     * ── Why the admissions grant and not the communication one ────────────
     * The person doing this is the registrar working their own pipeline, and
     * requiring a second module's grant would mean every admission clerk is
     * also allowed to circulate a notice to the whole school. `edit` rather
     * than `view` because this leaves a permanent trace against the family —
     * and because it carries the year lock with it, so a closed season stays
     * closed.
     */
    const session = await requirePage('admissions', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    // Re-read through RLS as the caller rather than trusting the payload: a row
    // the caller cannot see is not in the result set, so it is neither messaged
    // nor described. Same rule as every other bulk action on this screen.
    const { data: rows } = await supabase
      .from('admission_enquiries')
      .select(
        'id, student_name, parent_name, phone, email, class_applied, enquiry_no, application_no, status',
      )
      .in('id', values.ids);

    const addressees = (rows ?? []) as Addressee[];
    const missing = values.ids.length - addressees.length;

    if (addressees.length === 0) {
      return fail('None of the selected records could be found.');
    }

    const schoolName = session.school?.name ?? 'your school';

    /**
     * The campaign row, written BEFORE the sending starts.
     *
     * Its id is what every `message_log` row points at, so a send that dies
     * halfway still leaves the rows it managed attached to something a person
     * can open. Written as a draft and settled at the end with what actually
     * happened — a row claiming `sent` before anything was attempted is the
     * exact dishonesty `deliver.ts` exists to prevent.
     */
    const { data: campaign, error: campaignError } = await supabase
      .from('communications')
      .insert({
        school_id: session.schoolId,
        title: values.subject ?? `Admission update · ${addressees.length} applicant(s)`,
        body: values.body,
        // NOT NULL and read by every list written before the segment model.
        // The first of the chosen channels, which is what `composeCommunication`
        // does with the same problem.
        channel: values.channels[0],
        audience: 'all',
        mode: 'normal',
        channels: values.channels,
        // The audience as CHOSEN. These applicants, by id — which is what the
        // composer's own "name them individually" produces, so the history
        // screen renders this campaign exactly like any other.
        segments: [
          {
            kind: 'applicants' as const,
            filters: [],
            roles: [],
            genders: [],
            ids: addressees.map((row) => row.id),
          },
        ],
        priority: 'normal',
        tag: 'admission',
        template_id: values.template_id,
        status: 'draft',
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (campaignError) return failed(campaignError, { action: 'addressees' });

    const tally: AdmissionMessageOutcome = {
      recipients: addressees.length,
      sent: 0,
      failed: 0,
      skipped: 0,
      perChannel: {},
      unreachable: [],
      missing,
    };

    for (const person of addressees) {
      const stageLabel = ADMISSION_STAGE_LABELS[person.status];
      const text = personaliseAdmission(values.body, person, stageLabel, schoolName);
      const subject = personaliseAdmission(
        values.subject ?? `A message from ${schoolName}`,
        person,
        stageLabel,
        schoolName,
      );

      /**
       * Which channels can actually carry to THIS person.
       *
       * Judged the same way the composer judges it, by the same predicate, so
       * an applicant the composer's reach cards count as unreachable is the one
       * this refuses to attempt. Sending to a blank address is a guaranteed
       * failed row in the log and a wasted call to the gateway.
       */
      const usable = values.channels.filter(() => isMailable(person.email));

      if (usable.length === 0) {
        tally.unreachable.push(person.student_name);
        tally.skipped += 1;
        continue;
      }

      const target = {
        schoolId: session.schoolId,
        actorId: session.userId,
        purpose: ADMISSION_MESSAGE_PURPOSE,
        // The log row hangs off the APPLICANT, not the campaign, so the record's
        // own Messages tab shows it. The campaign is recoverable from the
        // `communications` row above.
        entityType: 'admission_enquiries',
        entityId: person.id,
      };

      for (const channel of usable) {
        // The HTML renders the markers — a bulleted list arrives as a list —
        // and the plain-text part carries the same words with them stripped.
        const outcome = await sendEmail(
          target,
          person.email,
          subject,
          renderEmailHtml(text),
          renderPlainText(text),
        );

        if (outcome.status === 'sent') {
          tally.sent += 1;
          tally.perChannel[channel] = (tally.perChannel[channel] ?? 0) + 1;
        } else if (outcome.status === 'failed') {
          tally.failed += 1;
        } else {
          tally.skipped += 1;
        }
      }
    }

    await supabase
      .from('communications')
      .update({
        // Nothing carried at all is a setup gap worth surfacing as a failure;
        // one message through is a campaign that went out.
        status: tally.sent > 0 ? 'sent' : 'failed',
        sent_at: new Date().toISOString(),
        delivered_count: tally.sent,
        failed_count: tally.failed + tally.skipped,
        error:
          tally.sent > 0
            ? null
            : unsendableReason(await channelReadiness(session.schoolId), ['email']),
      })
      .eq('id', campaign.id);

    revalidatePath('/admission');
    revalidatePath('/communication');
    for (const person of addressees) revalidatePath(`/admission/${person.id}`);

    return ok(tally);
  } catch (error) {
    return failed(error, { action: 'addressees' });
  }
}

/**
 * The saved messages a school already writes, offered where an applicant is.
 *
 * Read here rather than on the page because the dialog is the only thing that
 * wants them, and a school with forty templates should not pay for that list on
 * every load of the pipeline. Only the channels an applicant can be reached on
 * — a notice template has nowhere to go from here.
 */
export interface AdmissionMessageTemplate {
  id: string;
  name: string;
  title: string;
  body: string;
  channels: AdmissionMessageChannel[];
}

export async function listApplicantTemplates(): Promise<
  ActionResult<AdmissionMessageTemplate[]>
> {
  try {
    await requirePage('admissions');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('communication_templates')
      .select('*')
      .eq('is_active', true)
      .order('sort_order')
      .order('name');

    if (error) return failed(error, { action: 'listApplicantTemplates' });
    return ok(
      data.flatMap(({ id, name, title, body, ...row }) => {
        const held: readonly string[] = templateChannels(row);
        const channels = ADMISSION_MESSAGE_CHANNELS.filter((channel) => held.includes(channel));
        return channels.length > 0 ? [{ id, name, title, body, channels }] : [];
      }),
    );
  } catch (error) {
    return failed(error, { action: 'listApplicantTemplates' });
  }
}
