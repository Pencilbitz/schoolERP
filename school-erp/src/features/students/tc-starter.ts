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
 * The transfer certificate a school starts from.
 *
 * Same rules as every other starter in this product: every style is inline,
 * because `<style>` is a forbidden tag and a stylesheet would be stripped by the
 * first Save; and every token used is one the issue path actually answers.
 *
 * ── Why the layout is this plain ────────────────────────────────────────────
 * A TC is filed by the next school and occasionally by a board. It is read for
 * facts — name, parentage, dates, class reached, conduct, whether anything is
 * owed — and a design that makes those hard to find is a design that gets
 * queried. So it is a table of facts with a signature block, which is what the
 * paper version has always been.
 *
 * ── What changed, and why the old copies are wrong ──────────────────────────
 * The serial line and the signature block were `display:flex` with
 * `justify-content:space-between`. The sanitiser has no `justify-content` on
 * its allow-list, so it dropped it on the way into the database and the two
 * rows printed jammed against the left margin. Both are `spread()` now — a
 * full-width table with aligned cells, which survives the round trip. Any
 * certificate saved before this fix still holds the flex version; it has to be
 * re-adopted from the starter, not just re-rendered.
 */
export const TC_STARTER = {
  name: 'Transfer Certificate',
  html: `<div style="${PAGE}">
${letterhead()}

${documentTitle('Transfer Certificate')}

${spread(
  [
    '<strong>T.C. No.:</strong> $!{tc_no}',
    '<strong>Admission No.:</strong> $!{admission_no}',
    '<strong>Date of issue:</strong> $!{issue_date}',
  ],
  'font-size:11px;margin-bottom:12px',
)}

<table style="${FACT_TABLE}">
  ${fact('Name of the student', '$!{student_name}')}
  ${fact('Father&rsquo;s name', '$!{father_name}')}
  ${fact('Mother&rsquo;s name', '$!{mother_name}')}
  ${fact('Date of birth (in figures)', '$!{dob}')}
  ${fact('Nationality', '$!{nationality}')}
  ${fact('Date of admission', '$!{admission_date}')}
  ${fact('Class in which admitted', '$!{admission_class}')}
  ${fact('Class in which studying when leaving', '$!{class} $!{section}')}
  ${fact('Academic session', '$!{academic_year}')}
  ${fact('Date on which the student left', '$!{leaving_date}')}
  ${fact('Reason for leaving', '$!{leaving_reason}')}
  ${fact('Whether all dues have been paid', '$!{dues_status}')}
  ${fact('General conduct', '$!{conduct}')}
</table>

${signature({ name: '$!{signatory_name}', role: '$!{signatory_role}' })}

${footnote(
  'This certificate is issued at the request of the parent or guardian. Any erasure or ' +
    'alteration renders it invalid. Issued on $!{issue_date}.',
)}
</div>`,
};
