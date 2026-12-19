/**
 * The parent-portal credential emails.
 *
 * ── Why the school code is in the body ─────────────────────────────────────
 * Three things are needed to sign in — the school code, the username and the
 * password — and a message carrying two of them generates a phone call. The
 * code is short and stable, so it costs one line and saves the call.
 *
 * ── Why the children are named ─────────────────────────────────────────────
 * A parent who opens a message about a login that does not mention their own
 * child assumes it is a scam.
 *
 * ── Why a login and a reset are two messages ───────────────────────────────
 * A first password is an invitation; a reset says the one the family wrote
 * down has stopped working — and if they did not ask for it, somebody should
 * be telephoning the school. A parent who receives the invitation twice has no
 * way to tell those apart.
 */

/** What the message was for. Read in `message_log.purpose`. */
export const PARENT_LOGIN_PURPOSE = 'parent.login';
export const PARENT_RESET_PURPOSE = 'parent.password_reset';

function childrenLine(childNames: string[]): string {
  return childNames.length > 0
    ? `\nIt covers ${childNames.length === 1 ? 'your child' : 'your children'}: ${childNames.join(', ')}.\n`
    : '\n';
}

export function parentResetEmailSubject(schoolName: string): string {
  return `Your ${schoolName} parent portal password has been reset`;
}

export function parentResetEmailBody(
  schoolName: string,
  schoolCode: string,
  parentName: string,
  username: string,
  password: string,
  childNames: string[],
  /** The sign-in page, when the caller knows it. */
  link?: string,
): string {
  return (
    `Dear ${parentName},\n\n` +
    `The password for your ${schoolName} parent portal account has been reset by the school.\n${childrenLine(childNames)}\n` +
    `School code: ${schoolCode}\n` +
    `Username: ${username}\n` +
    `New password: ${password}\n` +
    (link ? `Sign in at: ${link}\n` : '') +
    `\n` +
    `Any password you were using before has stopped working. Please sign in and change this one.\n` +
    `If you did not ask for a reset, contact the school office.\n`
  );
}

export function parentLoginEmailSubject(schoolName: string): string {
  return `Your ${schoolName} parent portal login`;
}

export function parentLoginEmailBody(
  schoolName: string,
  schoolCode: string,
  parentName: string,
  username: string,
  password: string,
  childNames: string[],
  /** The sign-in page, when the caller knows it. */
  link?: string,
): string {
  return (
    `Dear ${parentName},\n\n` +
    `${schoolName} has created a parent portal account for you.\n${childrenLine(childNames)}\n` +
    `School code: ${schoolCode}\n` +
    `Username: ${username}\n` +
    `Password: ${password}\n` +
    (link ? `Sign in at: ${link}\n` : '') +
    `\n` +
    `Please sign in and change the password. Do not share this message.\n`
  );
}
