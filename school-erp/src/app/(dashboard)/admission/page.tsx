import { BarChart3, Settings2 } from '@/components/icon-set';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { getAcademicYear } from '@/lib/academic-year';
import { canEdit, canExport, canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';
import { ADMISSION_STAGES, entryStagesFor } from '@/features/admission/constants';
import {
  getEnquiryDocumentStatus,
  getEnquiryFeeStatus,
  getEvaluationResults,
  getSiblingMatches,
} from '@/features/admission/queries';
import { portalBase } from '@/features/admission/portal/paths';
import { channelReadiness, unsendableReason } from '@/lib/messaging/send';
import { AdmissionPipeline, type EnquiryListItem } from './admission-pipeline';
import type { PortalStatus } from './stage-stepper';

export const metadata: Metadata = { title: 'Admission' };

export default async function AdmissionPage() {
  const session = await requirePage('admissions');
  const year = await getAcademicYear();
  const supabase = await createClient();
  const ctx = { role: session.role, permissions: session.permissions };

  const selectedSessionId = year.selected?.id ?? null;

  let query = supabase
    .from('admission_enquiries')
    .select(
      'id, enquiry_no, application_no, admission_no, student_name, parent_name, phone, email, class_applied, section, source, status, outcome, follow_up_date, academic_session_id, student_id, submitted_online, created_at',
    )
    .order('created_at', { ascending: false });

  if (selectedSessionId) query = query.eq('academic_session_id', selectedSessionId);

  const [{ data: enquiries }, { data: followups }, { data: settings }, { data: admissionSessions }, { data: templates }] =
    await Promise.all([
      query,
      supabase
        .from('admission_enquiry_followups')
        .select('enquiry_id, next_followup_date')
        .not('next_followup_date', 'is', null),
      supabase
        .from('admission_settings')
        .select('portal_enabled, portal_closes_on, skipped_stages, entry_stages, direct_entry_enabled')
        .eq('school_id', session.schoolId)
        .maybeSingle(),
      // Mirrors the lateral join inside `portal_config`: the session the public
      // form files into is the most recent one flagged for admissions, which is
      // routinely next year rather than the one currently on screen.
      supabase
        .from('academic_sessions')
        .select('name, start_date')
        .eq('admission_enabled', true)
        .order('start_date', { ascending: false, nullsFirst: false })
        .limit(1),
      /*
       * The school's ADMISSION forms, and only those.
       *
       * This read had no `kind` filter, so it returned all twelve kinds — fee
       * receipts, transfer certificates, ID cards, report cards. Every one of
       * them was offered as something to print for an admission record, and
       * `renderAdmissionDocument` would have merged an applicant onto a report
       * card and produced it. It went unnoticed while the choice was buried in
       * a dialog's dropdown; the selection bar now names each form on the
       * surface, where a list of the wrong ones is unmissable.
       */
      supabase
        .from('document_templates')
        .select('id, name, stage, page_size')
        .eq('kind', 'admission')
        .eq('is_active', true)
        .order('name'),
    ]);

  // Latest planned follow-up per enquiry, used by the "due" filter and chip.
  const nextFollowup = new Map<string, string>();
  for (const row of followups ?? []) {
    if (!row.next_followup_date) continue;
    const current = nextFollowup.get(row.enquiry_id);
    if (!current || row.next_followup_date > current) {
      nextFollowup.set(row.enquiry_id, row.next_followup_date);
    }
  }

  // Read after the list rather than beside it: it is keyed on the ids that
  // query returns, and a school with the setting off answers in one round trip
  // that finds nothing.
  const enquiryIds = (enquiries ?? []).map((row) => row.id);
  const [siblings, evaluations, fees, documents, readiness] = await Promise.all([
    getSiblingMatches(enquiryIds),
    // Only the records whose class has papers come back, so the column is empty
    // for a school that does not run an entrance test rather than full of
    // dashes claiming everybody scored nothing.
    getEvaluationResults(enquiryIds),
    // Three queries for the whole page rather than two per row (0233).
    getEnquiryFeeStatus(
      (enquiries ?? []).map((row) => ({ id: row.id, class_applied: row.class_applied })),
      selectedSessionId,
    ),
    // Two more for the papers, so "who is still short of a transfer
    // certificate" is answered in the list rather than by opening forty
    // records. Empty for a school that requires none, which removes the column.
    getEnquiryDocumentStatus(
      (enquiries ?? []).map((row) => ({
        id: row.id,
        class_applied: row.class_applied,
        status: row.status,
      })),
    ),
    // Whether pressing Send will do anything, and -- when it will not -- why.
    // The booleans are the only rich thing that crosses to the browser; the
    // reason is a finished sentence, naming no provider, host or key. Read once
    // rather than twice: `configuredChannels` is derived from this same call.
    channelReadiness(session.schoolId),
  ]);

  /*
   * Booleans for the screen, a sentence for when there are none.
   *
   * Both come off the one read above. The dialog used to state a cause it had
   * no way to know -- "all switched off for this school" -- to a school that
   * had never registered a gateway at all.
   */
  const channels = {
    sms: readiness.sms === 'on',
    email: readiness.email === 'on',
    whatsapp: readiness.whatsapp === 'on',
  };
  const channelsUnavailable = unsendableReason(readiness, ['sms', 'email', 'whatsapp']);

  const today = schoolToday();

  /**
   * The public address of this school's admission form.
   *
   * Built from the host THIS request arrived on, following the exam result
   * links: a school on its own domain must be shown its own domain, not
   * whatever a config file was last set to.
   *
   * The coded form — `/admission-login/DEMO01` — rather than the bare one.
   * `loadPortalConfig` resolves the school from the subdomain first and falls
   * back to the code in the path, so the bare address only works for a school
   * that already has a subdomain, and the coded one works everywhere including
   * localhost. An address printed on a banner has to be the one that always
   * resolves, not the shorter one that resolves on some deployments.
   */
  const requestHeaders = await headers();
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host');
  // Only the proxy knows the scheme in production; in development there is no
  // proxy and no TLS, and an `https://localhost:3001` link is a dead one on the
  // screen of the person most likely to click it.
  const proto =
    requestHeaders.get('x-forwarded-proto') ??
    (host && /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? 'http' : 'https');
  const portalUrl =
    host && session.school?.code
      ? `${proto}://${host}${portalBase(session.school.code)}`
      : null;

  const portal: PortalStatus = {
    enabled: settings?.portal_enabled ?? false,
    sessionName: admissionSessions?.[0]?.name ?? null,
    closesOn: settings?.portal_closes_on ?? null,
    expired: Boolean(settings?.portal_closes_on && settings.portal_closes_on < today),
    url: portalUrl,
    schoolName: session.school?.name ?? 'school',
  };

  return (
    <>
      <PageHeader
        /*
         * Named for the thing it is, and named the same everywhere.
         *
         * The sidebar row, the back arrow above this header and the module menu
         * all say "Admission Desk"; this heading said "Manage Admission" and
         * the line under it said "Monitor and manage the admission process
         * seamlessly", which is a sentence about software rather than about
         * this school's season. A clerk arriving from the sidebar had to work
         * out that the two names were one screen.
         */
        title="Admission Desk"
        description={`Every enquiry and application taken for ${
          year.selected?.name ?? 'this session'
        }, and the step each one has reached. Choose a step to work on just that list.`}
        actions={
          <div className="flex items-center gap-2">
            {/* The way back to the settings this screen runs on. It was
                reachable only from the sidebar and from a link buried in the
                online-form notice below, both of which are read as navigation
                rather than as "this desk is configured over there". */}
            {canEdit(ctx, 'admissions') && (
              <Button asChild variant="outline" size="sm">
                <Link href="/settings/admission-setup">
                  <Settings2 className="size-4" /> Setup
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" size="sm">
              <Link href="/admission/reports">
                <BarChart3 className="size-4" /> Reports
              </Link>
            </Button>
          </div>
        }
      />

      <AdmissionPipeline
        enquiries={(enquiries ?? []) as EnquiryListItem[]}
        // Resolved here, not in the component: reading the clock during a
        // render is impure, and `schoolToday()` is already in scope above.
        today={today}
        // The stages this school actually runs. Derived from the pipeline order
        // rather than from the stored list, so the order is the pipeline's and
        // the omissions are the school's.
        activeStages={ADMISSION_STAGES.filter(
          (stage) => !(settings?.skipped_stages ?? []).includes(stage),
        )}
        // Where this school starts records (0082). The same intersection the
        // database does when it decides whether to accept the insert, so the
        // toolbar cannot offer a starting point the save would refuse.
        entryStages={entryStagesFor(settings)}
        /*
         * Whether this school has ever been through admission setup.
         *
         * The row is written by the setup screens and by nothing else, so its
         * absence is the one honest "nobody has configured this yet" signal on
         * the page — and it is already read above for the stages and the
         * portal, so asking costs nothing.
         *
         * It changes what the empty list says. "Capture a walk-in enquiry to
         * start the pipeline" is the right advice for a school in a quiet week
         * and the wrong advice for one on its first day: there is no session
         * accepting admissions and no open class, so the form it sends them to
         * has an empty class list and the enquiry they type cannot be applied
         * for anything.
         */
        configured={Boolean(settings)}
        nextFollowup={Object.fromEntries(nextFollowup)}
        // Found by the matcher, not typed by anybody (0228). Shown as a badge
        // on the row and as a cut of the list, so a family already here is
        // known before the record is opened.
        siblings={siblings}
        // The entrance-test verdict, computed by the database from the marks,
        // the papers and the class's rule (0232) — the same row the candidate's
        // own Evaluation tab is judged by.
        evaluations={evaluations}
        // What each applicant owes against the fees configured for their class,
        // and what has actually been collected (0233).
        fees={fees}
        // How far each applicant is through the papers their class must hand
        // in — done or pending, said in the list itself.
        documents={documents}
        templates={templates ?? []}
        portal={portal}
        // Which of SMS, email and WhatsApp this school has switched on. The
        // message button is offered only where one of them is.
        channels={channels}
        channelsUnavailable={channelsUnavailable}
        // For `{{school}}` in the message preview, so what the office reads
        // before sending is what the family receives.
        schoolName={session.school?.name ?? 'your school'}
        // The year lock is part of this one: a closed year is readable and
        // printable, and nothing in the selection bar may change it.
        canEdit={await canEditNow(session, 'admissions')}
        canPrint={canPrint(ctx, 'admissions')}
        canExport={canExport(ctx, 'admissions')}
        canConfigure={canEdit(ctx, 'admissions')}
        // The composer is the communication module's screen and answers to its
        // permission, not to this one. Asked here so the pipeline does not
        // offer a button whose destination redirects the user straight back.
        // Not year-locked either: a closed admission year can still be written
        // to families about.
        canCompose={canEdit(ctx, 'communication')}
      />
    </>
  );
}
