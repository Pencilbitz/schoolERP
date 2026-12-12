import 'server-only';

/**
 * What a family is told when a result comes out — §6's notification.
 *
 * ── Why the text lives in its own module ──────────────────────────────────
 * The same reasoning as `features/fees/sms-template.ts`: an Indian SMS has to
 * match a template registered with DLT, word for word, or the gateway refuses
 * it. If the sent text and the published text are composed in two places they
 * WILL drift, and the failure is a silent rejection at the carrier — a school
 * that believes it told four hundred families and told none. One module
 * composes it; the settings screen and the sender both read this.
 *
 * ── Why the marks are opt-in and not the default ──────────────────────────
 * An SMS is not a private channel and a phone is not always the parent's, so
 * the plain message says a result is ready and where to see it, and the result
 * itself stays behind the portal login that 0110 exists to draw.
 *
 * A school may still decide otherwise, and many do: a parent with no smartphone
 * gets nothing useful from a link. So the marks-carrying forms are here as
 * well, chosen per send and recorded on the run (0140), rather than being a
 * setting somebody flips once and nobody remembers.
 *
 * The two SMS bodies are registered under DIFFERENT DLT template keys, because
 * they are different templates in the eyes of the carrier. Sending the
 * marks-carrying text under the plain template's key is the failure this whole
 * module exists to prevent: accepted by the app, rejected at the carrier,
 * counted as sent.
 */

export const RESULT_PURPOSE = 'exam_result_published';

/**
 * The two DLT keys, and the text to register for each, live in
 * `@/features/exams/sms-template` — a plain module, because the master console
 * prints that text and this one is `server-only`. Re-exported here so the
 * publish paths keep reading their key beside the body it belongs to.
 */
export {
  RESULT_MARKS_TEMPLATE_KEY,
  RESULT_TEMPLATE_KEY,
} from '@/features/exams/sms-template';

/**
 * The figures a message may carry — whatever `my_child_result_summary` and the
 * card agree on, which is `exam_results_all` in both cases.
 */
export interface ResultFigures {
  total: number | null;
  outOf: number | null;
  percent: number | null;
  grade: string | null;
  resultStatus: string | null;
  rank: number | null;
  rankOf: number | null;
  lines: { subject: string; max: number | null; obtained: number | null; absent: boolean }[];
}

/** One decimal, or an em dash — never "null" in front of a parent. */
function num(value: number | null | undefined): string {
  return value === null || value === undefined || Number.isNaN(value)
    ? '\u2014'
    : String(Math.round(value * 100) / 100);
}

export function resultSms(schoolName: string, studentName: string, examName: string): string {
  return (
    `Dear Parent, the ${examName} result for ${studentName} has been published. ` +
    `Please log in to the parent portal to view the report card. - ${schoolName}`
  );
}

/**
 * The same news, with the numbers in it.
 *
 * Deliberately one sentence and one shape: a DLT template is matched on its
 * fixed words, so everything that is not a variable has to be identical every
 * time. The grade and the verdict are folded into the same clause rather than
 * appended conditionally, because a body that sometimes has an extra sentence
 * is two templates and will be registered as one.
 */
export function resultMarksSms(
  schoolName: string,
  studentName: string,
  examName: string,
  figures: ResultFigures,
): string {
  return (
    `Dear Parent, ${studentName} scored ${num(figures.total)}/${num(figures.outOf)} ` +
    `(${num(figures.percent)} percent), grade ${figures.grade ?? 'NA'}, ` +
    `result ${figures.resultStatus ?? 'NA'} in ${examName}. ` +
    `Log in to the parent portal for the full report card. - ${schoolName}`
  );
}

export function resultEmailSubject(examName: string, studentName: string): string {
  return `${examName} result for ${studentName}`;
}

export function resultEmailBody(
  schoolName: string,
  studentName: string,
  examName: string,
  portalUrl: string | null,
  /** Given, the mail carries the marks as well as the news. */
  figures?: ResultFigures | null,
): { plain: string; html: string } {
  const link = portalUrl ? `${portalUrl.replace(/\/$/, '')}/my/results` : null;

  if (figures) return withFigures(schoolName, studentName, examName, link, figures);

  const plain = [
    'Dear Parent,',
    '',
    `The ${examName} result for ${studentName} has been published.`,
    link
      ? `You can see the report card here: ${link}`
      : 'You can see the report card by logging in to the parent portal.',
    '',
    schoolName,
  ].join('\n');

  const html = [
    '<p>Dear Parent,</p>',
    `<p>The <strong>${escapeHtml(examName)}</strong> result for `,
    `<strong>${escapeHtml(studentName)}</strong> has been published.</p>`,
    link
      ? `<p><a href="${escapeHtml(link)}">View the report card</a></p>`
      : '<p>You can see the report card by logging in to the parent portal.</p>',
    `<p>${escapeHtml(schoolName)}</p>`,
  ].join('');

  return { plain, html };
}

/**
 * The marks-carrying mail.
 *
 * A table rather than a sentence, because a parent reads down a report card
 * and a run-on list of nine subjects is unreadable on a phone. Absent papers
 * print AB rather than 0 — the same decision the card makes, for the same
 * reason: a paper nobody sat is not a paper failed.
 */
function withFigures(
  schoolName: string,
  studentName: string,
  examName: string,
  link: string | null,
  figures: ResultFigures,
): { plain: string; html: string } {
  const shown = (line: ResultFigures['lines'][number]) =>
    line.absent ? 'AB' : num(line.obtained);

  const plain = [
    'Dear Parent,',
    '',
    `${examName} result for ${studentName}:`,
    '',
    ...figures.lines.map(
      (line) => `  ${line.subject}: ${shown(line)} / ${num(line.max)}`,
    ),
    '',
    `Total: ${num(figures.total)} / ${num(figures.outOf)}  (${num(figures.percent)} percent)`,
    `Grade: ${figures.grade ?? '-'}    Result: ${figures.resultStatus ?? '-'}`,
    figures.rank ? `Rank: ${figures.rank} of ${figures.rankOf}` : '',
    '',
    link ? `Full report card: ${link}` : 'The full report card is in the parent portal.',
    '',
    schoolName,
  ]
    .filter((row) => row !== '')
    .join('\n');

  const cell = 'padding:6px 8px;border:1px solid #ddd';
  const html = [
    '<p>Dear Parent,</p>',
    `<p>${escapeHtml(examName)} result for <strong>${escapeHtml(studentName)}</strong>:</p>`,
    '<table style="border-collapse:collapse;font-size:14px">',
    `<tr><th style="${cell};text-align:left;background:#f5f5f5">Subject</th>`,
    `<th style="${cell};text-align:right;background:#f5f5f5">Marks</th>`,
    `<th style="${cell};text-align:right;background:#f5f5f5">Out of</th></tr>`,
    ...figures.lines.map(
      (line) =>
        `<tr><td style="${cell}">${escapeHtml(line.subject)}</td>` +
        `<td style="${cell};text-align:right">${escapeHtml(shown(line))}</td>` +
        `<td style="${cell};text-align:right">${escapeHtml(num(line.max))}</td></tr>`,
    ),
    `<tr><td style="${cell};font-weight:bold">Total</td>`,
    `<td style="${cell};text-align:right;font-weight:bold">${escapeHtml(num(figures.total))}</td>`,
    `<td style="${cell};text-align:right;font-weight:bold">${escapeHtml(num(figures.outOf))}</td></tr>`,
    '</table>',
    `<p>Percentage <strong>${escapeHtml(num(figures.percent))}</strong>`,
    figures.grade ? ` &middot; Grade <strong>${escapeHtml(figures.grade)}</strong>` : '',
    figures.resultStatus ? ` &middot; ${escapeHtml(figures.resultStatus)}` : '',
    figures.rank ? ` &middot; Rank ${figures.rank} of ${figures.rankOf}` : '',
    '</p>',
    link ? `<p><a href="${escapeHtml(link)}">View the full report card</a></p>` : '',
    `<p>${escapeHtml(schoolName)}</p>`,
  ].join('');

  return { plain, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
