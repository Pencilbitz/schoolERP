import type { CredentialSmsFields } from '@/features/parents/sms-template';

/**
 * The staff-login credential messages, and the DLT templates behind them.
 *
 * A PLAIN module for the same reason `@/features/parents/sms-template` is:
 * the integrations screen shows a school the exact text to register with its
 * carrier, and that screen is a client component. Importing a `server-only`
 * module into it is a build error, and retyping the sentence there is how the
 * published text and the sent text drift apart.
 *
 * ── Why staff need their own registration, not the parent one ──────────────
 * A carrier matches a transactional SMS against the registered body character
 * for character outside the variables. "Dear Parent" is a fixed word, and a
 * message that opens by calling a teacher somebody's parent would be both
 * wrong and — because the rest of the sentence differs too — refused. So this
 * is a second pair of registrations, not a reuse of the first.
 *
 * ── Why the username is not assumed to be a phone number ───────────────────
 * Unlike a parent, a staff member's username is commonly their EMPLOYEE ID —
 * the string already printed on their card. The message therefore names the
 * username rather than saying "your mobile number", which would be a lie on
 * every school that keys staff on the employee id.
 */

/** Paste this into the DLT portal. The id it returns goes in Integrations. */
export const STAFF_LOGIN_SMS_DLT_TEMPLATE =
  'Dear {#var#}, your {#var#} staff login is ready. Username: {#var#} Password: {#var#} ' +
  'Sign in at {#var#} and change it. Do not share this message.';

/**
 * The reset is its OWN registration.
 *
 * It shares no fixed words with the message above, so one id cannot cover both:
 * sending a reset under the login id is accepted by the gateway, dropped by the
 * carrier, and logged as `sent`. And it means something different — a first
 * password is an invitation, a reset says the one they wrote down has stopped
 * working and that somebody should call the office if they did not ask for it.
 */
export const STAFF_RESET_SMS_DLT_TEMPLATE =
  'Dear {#var#}, the password for your {#var#} staff login {#var#} has been reset. ' +
  'New password: {#var#} Sign in at {#var#} and change it. If you did not ask for this, contact the office.';

/** What the message was for. Read in `message_log.purpose`. */
export const STAFF_LOGIN_PURPOSE = 'staff.login';
export const STAFF_RESET_PURPOSE = 'staff.password_reset';

/**
 * Where the school's registered DLT ids live, under
 * `school_integrations.config.dlt_templates`. No dots in the keys:
 * react-hook-form reads one as a path separator, so `dlt_templates.staff.login`
 * would bind a field that does not exist and save nothing.
 */
export const STAFF_LOGIN_TEMPLATE_KEY = 'staff_login';
export const STAFF_RESET_TEMPLATE_KEY = 'staff_password_reset';

export function staffLoginSms(fields: CredentialSmsFields): string {
  return (
    `Dear ${fields.name}, your ${fields.schoolCode} staff login is ready. ` +
    `Username: ${fields.username} Password: ${fields.password} ` +
    `Sign in at ${fields.link} and change it. Do not share this message.`
  );
}

export function staffResetSms(fields: CredentialSmsFields): string {
  return (
    `Dear ${fields.name}, the password for your ${fields.schoolCode} staff login ` +
    `${fields.username} has been reset. New password: ${fields.password} ` +
    `Sign in at ${fields.link} and change it. If you did not ask for this, contact the office.`
  );
}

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
