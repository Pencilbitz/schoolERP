import {
  PAGE,
  documentTitle,
  fact,
  FACT_TABLE,
  footnote,
  letterhead,
  signature,
  spread,
} from '@/features/templates/starter-chrome';

/**
 * The three letters a school hands somebody who is leaving.
 *
 * ── Why a starter and not an empty designer ─────────────────────────────────
 * The exits register could always say "issue a relieving letter" and send the
 * clerk to Staff → Letters, where — on every school that had not spent an hour
 * in CKEditor first — the picker was empty. A resignation is the one moment in
 * an employment where the paper is not optional: a teacher joining another
 * school on Monday is asked for a relieving letter on Friday, and "design one
 * yourself" is not an answer anybody can act on at the counter.
 *
 * So the three are written here, in the wording an Indian school actually
 * issues, and created into `document_templates` by one button. They are the
 * school's own designs the moment they exist — renamed, reworded and re-laid
 * out in the designer like any other.
 *
 * ── Why three and not one ───────────────────────────────────────────────────
 * They are issued on three different days, by three different rules, and a
 * school that has only one of them ends up bending it into the other two:
 *
 *   Acceptance    the day the head agrees. The person is still on the staff,
 *                 still teaching, still paid. It confirms the last working day
 *                 and nothing else — issuing it early is safe.
 *   Relieving     the day they actually go. It says the school has no further
 *                 claim on them, which is precisely what the next employer is
 *                 reading it for, so it cannot be issued before the exit is in
 *                 the `relieved` state.
 *   Experience    a service record: joined, left, what they did. Asked for
 *                 years later, by people who no longer remember the school.
 *
 * ── The tokens, and which are deliberately unanswered ───────────────────────
 * Everything here resolves from the staff record, the school profile or the
 * exit row itself (see `exit-letter.ts`) — `$!{last_working_day}`,
 * `$!{service_period}` and `$!{exit_reason}` come off the resignation, which is
 * the whole reason these designs are issued from the exits register rather than
 * the general letters screen.
 *
 * `$!{conduct}` is the exception, on all three, and it stays unanswered on
 * purpose. Nothing in an ERP knows whether somebody's conduct was satisfactory,
 * good or excellent; the preview turns it into a box sitting on that line and a
 * human types one word. A letter that guessed would be a letter the school
 * cannot stand behind.
 *
 * Nothing below emits a CSS property `sanitizeTemplateHtml` would strip — see
 * `starter-chrome` for why that constraint is load-bearing rather than style.
 */

export interface StaffExitStarter {
  /** The template name, and what the picker on the exits register shows. */
  name: string;
  /** One line saying when in the exit this one is issued. */
  blurb: string;
  /**
   * The earliest state it makes sense on.
   *
   * `approved` letters can also be issued after the fact; a relieving letter
   * before somebody has been relieved is a letter about a day that has not
   * happened, so the register withholds it rather than printing a blank date.
   */
  from: 'approved' | 'relieved';
  html: string;
}

/** The header block all three share: number on the left, date on the right. */
const numberAndDate = spread(
  ['<strong>Ref. No.:</strong> $!{letter_no}', '<strong>Date:</strong> $!{date}'],
  'font-size:11px;margin-bottom:14px',
);

const acceptance: StaffExitStarter = {
  name: 'Acceptance of Resignation',
  blurb: 'Issued when the resignation is approved, confirming the last working day.',
  from: 'approved',
  html: `<div style="${PAGE}">
${letterhead()}

${documentTitle('Acceptance of Resignation')}

${numberAndDate}

<p style="margin:0 0 10px"><strong>To,</strong><br>
$!{staff_name}<br>
$!{designation} — $!{department}<br>
Employee No.: $!{employee_no}</p>

<p style="margin:0 0 12px">Dear $!{first_name},</p>

<p style="margin:0 0 12px">
  This is to acknowledge receipt of your letter of resignation dated
  <strong>$!{resignation_date}</strong> from the post of <strong>$!{designation}</strong>.
  The management has considered your request and hereby accepts your resignation with effect
  from the close of working hours on <strong>$!{last_working_day}</strong>.
</p>

<p style="margin:0 0 12px">
  You are requested to complete the handover of all charge, records, keys and school property
  in your custody, and to settle any outstanding dues, on or before your last working day.
  Your relieving letter, experience certificate and final settlement will be issued after the
  handover is complete.
</p>

<table style="${FACT_TABLE}">
  ${fact('Date of joining', '$!{date_of_joining}')}
  ${fact('Last working day', '$!{last_working_day}')}
  ${fact('Reason recorded', '$!{exit_reason}')}
  ${fact('Conduct during service', '$!{conduct}')}
</table>

<p style="margin:14px 0 0">
  The school records its appreciation of your service and wishes you well in your future
  endeavours.
</p>

${signature({ name: '', role: 'Principal' }, ['Prepared by'])}

${footnote(
  'This letter confirms the acceptance of a resignation only. It is not a relieving letter ' +
    'and does not certify that the employee has been relieved of their duties.',
)}
</div>`,
};

const relieving: StaffExitStarter = {
  name: 'Relieving Letter',
  blurb: 'Issued on the day they are relieved. This is the letter the next employer asks for.',
  from: 'relieved',
  html: `<div style="${PAGE}">
${letterhead()}

${documentTitle('Relieving Letter')}

${numberAndDate}

<p style="margin:0 0 12px">TO WHOMSOEVER IT MAY CONCERN</p>

<p style="margin:0 0 12px">
  This is to certify that <strong>$!{staff_name}</strong>, bearing employee number
  <strong>$!{employee_no}</strong>, was employed with this school as
  <strong>$!{designation}</strong> from <strong>$!{date_of_joining}</strong> to
  <strong>$!{last_working_day}</strong>.
</p>

<p style="margin:0 0 12px">
  Their resignation has been accepted and they have been relieved of all duties and
  responsibilities with effect from <strong>$!{relieved_on}</strong>. All charge, records and
  property belonging to the school have been handed over, and the school has no further claim
  on them in respect of their employment.
</p>

<table style="${FACT_TABLE}">
  ${fact('Date of joining', '$!{date_of_joining}')}
  ${fact('Last working day', '$!{last_working_day}')}
  ${fact('Relieved on', '$!{relieved_on}')}
  ${fact('Period of service', '$!{service_period}')}
  ${fact('Designation held', '$!{designation}')}
  ${fact('Department', '$!{department}')}
  ${fact('Conduct during service', '$!{conduct}')}
</table>

<p style="margin:14px 0 0">
  We thank them for their service to the school and wish them success in their future
  assignments.
</p>

${signature({ name: '', role: 'Principal' }, ['Prepared by'])}

${footnote(
  'Issued at the request of the employee named above. Any erasure or alteration renders ' +
    'this letter invalid.',
)}
</div>`,
};

const experience: StaffExitStarter = {
  name: 'Experience Certificate',
  blurb: 'The service record, which is asked for years later by people who never met them.',
  from: 'relieved',
  html: `<div style="${PAGE}">
${letterhead()}

${documentTitle('Experience Certificate')}

${numberAndDate}

<p style="margin:0 0 12px">TO WHOMSOEVER IT MAY CONCERN</p>

<p style="margin:0 0 12px">
  This is to certify that <strong>$!{staff_name}</strong>, son/daughter of
  <strong>$!{father_name}</strong>, served this school as <strong>$!{designation}</strong>
  for a period of <strong>$!{service_period}</strong>, from
  <strong>$!{date_of_joining}</strong> to <strong>$!{last_working_day}</strong>.
</p>

<table style="${FACT_TABLE}">
  ${fact('Employee number', '$!{employee_no}')}
  ${fact('Designation held', '$!{designation}')}
  ${fact('Department', '$!{department}')}
  ${fact('Qualification on record', '$!{qualification}')}
  ${fact('Period of service', '$!{service_period}')}
  ${fact('Conduct during service', '$!{conduct}')}
</table>

<p style="margin:14px 0 12px">
  During their tenure we found them to be sincere, punctual and diligent in the discharge of
  their duties. They left the school of their own accord and we have no hesitation in
  recommending them for any position they may seek.
</p>

${signature({ name: '', role: 'Principal' }, ['Prepared by'])}

${footnote(
  'This certificate reflects the school’s records as on the date of issue and is issued ' +
    'without prejudice.',
)}
</div>`,
};

/**
 * The three, in the order of the days they are issued on.
 *
 * The exits register creates all three in one press rather than offering a
 * choice of which sample to add: a school that has only the relieving letter
 * discovers it needs the other two on the morning it needs them.
 */
export const STAFF_EXIT_STARTERS: StaffExitStarter[] = [acceptance, relieving, experience];
