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
 * The letter a school starts from — a bonafide certificate.
 *
 * ── Why a bonafide and not something more general ───────────────────────────
 * "Letter" is a kind, not a document; a school issues a dozen of them and no
 * single blank shape fits all. But one is asked for far more than the rest: a
 * bonafide, for a passport office, a bank, a scholarship or a bus pass. It is
 * also the one whose wording a school is least free to invent, because the body
 * reading it expects a settled sentence. So the starter is a real bonafide the
 * school can issue as it stands, and rename and rewrite into a character
 * certificate or a study certificate in about a minute.
 *
 * ── Which tokens are here, and which deliberately are not ───────────────────
 * Every token below is answered by `studentMergeValues`, so a letter printed
 * straight from this starter comes out complete. Two are not, on purpose:
 * `$!{purpose}` and `$!{conduct}`. Nothing in the record can answer either — a
 * bonafide is issued FOR something, and that something is different every time
 * — so the preview offers them as boxes and the clerk types one line. That is
 * the correct behaviour for a line only a person knows, and it is why the
 * printed letter never carries a blank where a reason should be.
 *
 * `$!{signatory_name}` is absent for the opposite reason. It resolves only on
 * the transfer certificate path, which reads it from the fee settings; on a
 * letter it would be an unanswered token, which means a box asking the clerk to
 * retype the principal's name on every single issue. The block says "Principal"
 * and a school that wants a name typed in edits it once, in the designer.
 */
export const LETTER_STARTER = {
  name: 'Bonafide Certificate',
  html: `<div style="${PAGE}">
${letterhead()}

${documentTitle('Bonafide Certificate')}

${spread(
  ['<strong>Certificate No.:</strong> $!{letter_no}', '<strong>Date:</strong> $!{date}'],
  'font-size:11px;margin-bottom:14px',
)}

<p style="margin:0 0 12px">
  This is to certify that <strong>$!{student_name}</strong>, son/daughter of
  <strong>$!{father_name}</strong> and <strong>$!{mother_name}</strong>, bearing admission
  number <strong>$!{admission_no}</strong>, is a bonafide student of this school and is
  studying in class <strong>$!{class} $!{section}</strong> during the academic session
  <strong>$!{academic_year}</strong>.
</p>

<table style="${FACT_TABLE}">
  ${fact('Date of birth (in figures)', '$!{dob}')}
  ${fact('Date of admission', '$!{admission_date}')}
  ${fact('Nationality', '$!{nationality}')}
  ${fact('General conduct', '$!{conduct}')}
  ${fact('Issued for the purpose of', '$!{purpose}')}
</table>

${signature({ name: '', role: 'Principal' }, ['Prepared by'])}

${footnote(
  'This certificate is issued on the request of the parent or guardian and is valid only ' +
    'for the purpose stated above. Any erasure or alteration renders it invalid.',
)}
</div>`,
};
