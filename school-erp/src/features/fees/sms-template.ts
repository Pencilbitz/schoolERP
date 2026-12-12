import { formatCurrency, formatDate } from '@/lib/format';

/**
 * The fee reminder, and the DLT template a school must register for it.
 *
 * A PLAIN module for the same reason the admission one is: Settings →
 * Integrations shows a school the exact text to register, and it must show the
 * text this code actually sends. Importing a `server-only` module into that
 * client screen is a build error, and retyping the sentence there is how the
 * two drift apart.
 *
 * Indian carriers refuse a transactional SMS whose body does not match a
 * registered template, character for character outside the variables. That
 * registration takes weeks and is the school's to do, so the text is fixed and
 * published rather than composed per school. Any edit here invalidates every
 * school's registration — which is why the template and the sender live side by
 * side in one file.
 *
 * Three variables, all short. The school name is not one: a DLT variable is
 * capped at thirty characters, and the sender header already says who is
 * writing.
 */

/** Paste this into the DLT portal. The id it returns goes in Integrations. */
export const DUES_SMS_DLT_TEMPLATE =
  'Dear Parent, {#var#} is due for {#var#} as on {#var#}. ' +
  'Please pay at the school office. Ignore if already paid.';

/** What the message was for. Read in `message_log.purpose`. */
export const DUES_PURPOSE = 'fee.reminder';

/** Where the registered DLT id is stored. No dots — see the admission one. */
export const DUES_TEMPLATE_KEY = 'fee_dues';

/**
 * "Ignore if already paid" is not padding.
 *
 * A reminder is computed from what the office has recorded, and a family who
 * paid yesterday at the counter may not be recorded yet. Without that line the
 * school spends the morning on the phone explaining itself; with it, nobody who
 * has paid is being accused of anything.
 */
export function duesSms(outstanding: number, studentName: string, asOn: string): string {
  return (
    `Dear Parent, ${formatCurrency(outstanding)} is due for ${studentName} as on ${formatDate(asOn)}. ` +
    `Please pay at the school office. Ignore if already paid.`
  );
}

export function duesEmailSubject(studentName: string): string {
  return `Fee reminder for ${studentName}`;
}

/**
 * The same reminder as a line in the portal's bell.
 *
 * Written here rather than at the call site for the reason the whole module
 * exists: a parent who gets the SMS and then opens the portal must read the
 * same figure in the same words. It is not DLT-registered — nothing carries it
 * but this product's own database — so it may say the school's name and the
 * overdue split, which the thirty-character SMS variables cannot.
 */
export function duesNotification(
  studentName: string,
  outstanding: number,
  overdue: number,
  asOn: string,
): { title: string; body: string } {
  return {
    title: `Fee due for ${studentName}`,
    body:
      `${formatCurrency(outstanding)} is outstanding as on ${formatDate(asOn)}.` +
      (overdue > 0 ? ` ${formatCurrency(overdue)} of it is past its due date.` : '') +
      ' Ignore this if you have already paid.',
  };
}

/**
 * The same reminder as a message in the family's chat thread.
 *
 * Longer than the SMS and signed, because of where it lands: a thread with a
 * named member of staff, under that person's photograph, which the parent can
 * reply to. An unsigned "₹250 is due" arriving there reads as a machine posting
 * into a conversation — and the first thing the parent does is reply to it, so
 * the message has to belong to somebody who will answer.
 *
 * Not DLT-registered and not capped: nothing carries it but this product's own
 * database, so it may say the school's name and the overdue split.
 */
export function duesChat(
  schoolName: string,
  studentName: string,
  outstanding: number,
  overdue: number,
  asOn: string,
): string {
  return [
    `Fee reminder for ${studentName}: ${formatCurrency(outstanding)} is outstanding as on ${formatDate(asOn)}.`,
    overdue > 0 ? `${formatCurrency(overdue)} of it is past its due date.` : '',
    'You can pay at the school office, or reply here if something looks wrong. Please ignore this if you have already paid.',
    `— ${schoolName}`,
  ]
    .filter((line) => line !== '')
    .join('\n\n');
}

export function duesEmailBody(
  schoolName: string,
  studentName: string,
  className: string | null,
  outstanding: number,
  overdue: number,
  asOn: string,
): { plain: string; html: string } {
  const plain = [
    'Dear Parent,',
    '',
    `This is a reminder that ${formatCurrency(outstanding)} is outstanding for ${studentName}` +
      `${className ? ` (${className})` : ''} as on ${formatDate(asOn)}.`,
    overdue > 0 ? `Of that, ${formatCurrency(overdue)} is past its due date.` : '',
    '',
    'Please settle it at the school office. If you have already paid, please ignore this message.',
    '',
    `— ${schoolName}`,
  ]
    .filter((line) => line !== '')
    .join('\n');

  const html = `
<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:15px;color:#111;line-height:1.6">
  <p>Dear Parent,</p>
  <p>This is a reminder that <strong>${escapeHtml(formatCurrency(outstanding))}</strong> is
     outstanding for <strong>${escapeHtml(studentName)}</strong>${
       className ? ` (${escapeHtml(className)})` : ''
     } as on ${escapeHtml(formatDate(asOn))}.</p>
  ${
    overdue > 0
      ? `<p>Of that, <strong>${escapeHtml(formatCurrency(overdue))}</strong> is past its due date.</p>`
      : ''
  }
  <p>Please settle it at the school office. If you have already paid, please ignore this message.</p>
  <p style="color:#555">— ${escapeHtml(schoolName)}</p>
</div>`.trim();

  return { plain, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
