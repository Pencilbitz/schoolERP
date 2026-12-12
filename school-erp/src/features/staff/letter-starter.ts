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
 * The staff letter a school starts from — a service certificate.
 *
 * ── Why a service certificate, when three staff letters already exist ───────
 * `exit-letter-starters.ts` ships an acceptance, a relieving letter and an
 * experience certificate, and every one of the three is about somebody LEAVING:
 * they are created from the exits register, and they read `$!{last_working_day}`
 * and `$!{service_period}` off the resignation row. On the general Staff →
 * Letters screen there is no resignation behind them, so those tokens have
 * nothing to resolve against and the preview turns each one into a box asking a
 * clerk to type a date the register already knows — which is exactly the
 * disagreement the exit path was built to prevent.
 *
 * What that left uncovered is the letter an office is asked for most, and the
 * only one about somebody who is STILL IN POST: a bank wants proof of
 * employment for a loan, a passport office wants it for an application, a
 * landlord wants it for a lease. There was no starter for that at all, which is
 * why every school on this product has zero `staff_letter` designs and the
 * screen opens on an empty state.
 *
 * It is the staffroom's bonafide, and it is deliberately shaped like the
 * children's: same letterhead, same fact table, same two questions.
 *
 * ── Which tokens are here, and which deliberately are not ───────────────────
 * Every token below is answered by `staffMergeValues`, so a certificate printed
 * straight from this starter comes out complete. Two are not, on purpose:
 * `$!{conduct}` and `$!{purpose}`. Nothing on a staff record can answer either
 * — conduct is a judgement, and a certificate is issued FOR something that is
 * different every time — so the preview puts a box on each of those two lines
 * and a person types one line. Same pair, for the same reason, as the students'
 * bonafide.
 *
 * Nothing from the `details` bag is used. `$!{qualification}`, `$!{experience}`
 * and the rest resolve to an empty string on a school that has not filled them
 * in, and the merge reads empty as unanswered — so each would become a further
 * box. Two boxes is a question; six is a form.
 *
 * ── The rule every starter obeys ────────────────────────────────────────────
 * `sanitizeTemplateHtml` runs on save AND on render and silently drops any CSS
 * property off its allow-list, so every declaration here comes through
 * `starter-chrome`, which emits only properties that survive the round trip.
 * `scripts/ci/certificate-starters.ts` is the gate that keeps it true.
 */
export const STAFF_LETTER_STARTER = {
  name: 'Service Certificate',
  html: `<div style="${PAGE}">
${letterhead()}

${documentTitle('Service Certificate')}

${spread(
  ['<strong>Certificate No.:</strong> $!{letter_no}', '<strong>Date:</strong> $!{date}'],
  'font-size:11px;margin-bottom:14px',
)}

<p style="margin:0 0 12px">
  This is to certify that <strong>$!{staff_name}</strong>, bearing employee number
  <strong>$!{employee_no}</strong>, is a bonafide member of the staff of this institution
  and has been serving as <strong>$!{designation}</strong> in the
  <strong>$!{department}</strong> department since
  <strong>$!{date_of_joining}</strong>.
</p>

<table style="${FACT_TABLE}">
  ${fact('Employee number', '$!{employee_no}')}
  ${fact('Designation', '$!{designation}')}
  ${fact('Department', '$!{department}')}
  ${fact('Date of joining', '$!{date_of_joining}')}
  ${fact('General conduct', '$!{conduct}')}
  ${fact('Issued for the purpose of', '$!{purpose}')}
</table>

<p style="margin:12px 0 0">
  Their services with this institution are, as on the date of this certificate,
  continuing and in good standing.
</p>

${signature({ name: '', role: 'Principal' }, ['Prepared by'])}

${footnote(
  'This certificate is issued on the request of the member of staff named above, ' +
    'reflects the school’s records as on the date of issue, and is valid only for the ' +
    'purpose stated. Any erasure or alteration renders it invalid.',
)}
</div>`,
};
