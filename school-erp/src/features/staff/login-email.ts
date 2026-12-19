/**
 * The staff-login credential emails.
 *
 * ── Why the username is not assumed to be a phone number ───────────────────
 * Unlike a parent, a staff member's username is commonly their EMPLOYEE ID —
 * the string already printed on their card. The message therefore names the
 * username rather than saying "your mobile number", which would be a lie on
 * every school that keys staff on the employee id.
 *
 * ── Why a login and a reset are two messages ───────────────────────────────
 * They mean different things. A first password is an invitation; a reset says
 * the one they wrote down has stopped working and that somebody should contact
 * the office if they did not ask for it.
 */

/** What the message was for. Read in `message_log.purpose`. */
export const STAFF_LOGIN_PURPOSE = 'staff.login';
export const STAFF_RESET_PURPOSE = 'staff.password_reset';

export function staffLoginEmailSubject(schoolName: string): string {
  return `Your ${schoolName} staff login`;
}

export function staffResetEmailSubject(schoolName: string): string {
  return `Your ${schoolName} staff password has been reset`;
}

export function staffLoginEmailBody(
  schoolName: string,
  schoolCode: string,
  staffName: string,
  username: string,
  password: string,
  role: string | null,
  /** The sign-in page, when the caller knows it. */
  link?: string,
): string {
  const post = role ? `\nYou have been set up as: ${role}.\n` : '\n';

  return (
    `Dear ${staffName},\n\n` +
    `${schoolName} has created a staff account for you.\n${post}\n` +
    `School code: ${schoolCode}\n` +
    `Username: ${username}\n` +
    `Password: ${password}\n` +
    (link ? `Sign in at: ${link}\n` : '') +
    `\n` +
    `Please sign in and change the password. Do not share this message.\n`
  );
}

export function staffResetEmailBody(
  schoolName: string,
  schoolCode: string,
  staffName: string,
  username: string,
  password: string,
  role: string | null,
  /** The sign-in page, when the caller knows it. */
  link?: string,
): string {
  const post = role ? `\nYour role is unchanged: ${role}.\n` : '\n';

  return (
    `Dear ${staffName},\n\n` +
    `The password for your ${schoolName} staff account has been reset by the school.\n${post}\n` +
    `School code: ${schoolCode}\n` +
    `Username: ${username}\n` +
    `New password: ${password}\n` +
    (link ? `Sign in at: ${link}\n` : '') +
    `\n` +
    `Any password you were using before has stopped working. Please sign in and change this one.\n` +
    `If you did not ask for a reset, contact the office.\n`
  );
}
