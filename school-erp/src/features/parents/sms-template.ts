/**
 * The parent-portal credential message, and the DLT template behind it.
 *
 * A PLAIN module for the same reason `@/features/admission/sms-template` is:
 * The Integrations tab shows a school the exact text to register with its
 * carrier, and that screen is a client component. Importing a `server-only`
 * module into it is a build error, and retyping the sentence there is how the
 * published text and the sent text drift apart.
 *
 * ── Why the school code is in the body ─────────────────────────────────────
 * Three things are needed to sign in — the school code, the username and the
 * password — and a message carrying two of them generates a phone call. The
 * code is short and stable, so it costs one variable and saves the call.
 *
 * ── Why the username is the parent's own mobile number ─────────────────────
 * It is the string the family already knows by heart, it is already unique
 * inside a school, and it is what the office asks for on the phone. An
 * admission number identifies a CHILD, which is precisely the wrong identifier
 * for a login that spans three of them.
 */

/**
 * Paste this into the DLT portal. The id it returns goes in Integrations.
 *
 * ── Draft wording (2026-12-03) ─────────────────────────────────────────────
 * Name, username, password and the sign-in link, as the school asked for. The
 * exact text will be replaced by the template the school registers; when it
 * arrives, change THIS constant and `parentLoginSms` below together — the
 * carrier matches the body character for character outside the variables.
 */
export const PARENT_LOGIN_SMS_DLT_TEMPLATE =
  'Dear {#var#}, your {#var#} parent portal login is ready. Username: {#var#} Password: {#var#} ' +
  'Sign in at {#var#} and change it. Do not share this message.';

/** What the message was for. Read in `message_log.purpose`. */
export const PARENT_LOGIN_PURPOSE = 'parent.login';

/**
 * Where the school's registered DLT id is stored, under
 * `school_integrations.config.dlt_templates`. No dot in the key: react-hook-form
 * reads one as a path separator, so `dlt_templates.parent.login` would bind a
 * field that does not exist and save nothing.
 */
export const PARENT_LOGIN_TEMPLATE_KEY = 'parent_login';

export interface CredentialSmsFields {
  /** The person's name as the school has it. */
  name: string;
  schoolCode: string;
  username: string;
  password: string;
  /** Where to sign in — the school's own login page. */
  link: string;
}

export function parentLoginSms(fields: CredentialSmsFields): string {
  return (
    `Dear ${fields.name}, your ${fields.schoolCode} parent portal login is ready. ` +
    `Username: ${fields.username} Password: ${fields.password} ` +
    `Sign in at ${fields.link} and change it. Do not share this message.`
  );
}

/**
 * The password RESET message, and why it is a second registration.
 *
 * ── Why not reuse the login template ───────────────────────────────────────
 * A carrier matches a transactional SMS against the registered body character
 * for character outside the variables. "your school portal login for X is Y"
 * and "your password has been reset" share no fixed words, so one registration
 * cannot cover both — sending a reset under the login id is accepted by the
 * gateway, dropped by the carrier, and logged as `sent`. That is the exact
 * failure `SmsRegistration` was introduced to make unspellable, so the reset
 * gets its own id.
 *
 * ── Why the wording differs beyond the shape ───────────────────────────────
 * Because the message means something different. A first password is an
 * invitation; a reset says the one the family wrote down has stopped working —
 * and if they did not ask for it, somebody should be telephoning the school.
 * A parent who receives the invitation text twice has no way to tell those
 * apart.
 */
export const PARENT_RESET_SMS_DLT_TEMPLATE =
  'Dear {#var#}, the password for your {#var#} parent portal login {#var#} has been reset. ' +
  'New password: {#var#} Sign in at {#var#} and change it. If you did not ask for this, call the school.';

/** What the message was for. Read in `message_log.purpose`. */
export const PARENT_RESET_PURPOSE = 'parent.password_reset';

/** Where the school's registered DLT id lives. No dot — see the login key. */
export const PARENT_RESET_TEMPLATE_KEY = 'parent_password_reset';

export function parentResetSms(fields: CredentialSmsFields): string {
  return (
    `Dear ${fields.name}, the password for your ${fields.schoolCode} parent portal login ` +
    `${fields.username} has been reset. New password: ${fields.password} ` +
    `Sign in at ${fields.link} and change it. If you did not ask for this, call the school.`
  );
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
  const children =
    childNames.length > 0
      ? `\nIt covers ${childNames.length === 1 ? 'your child' : 'your children'}: ${childNames.join(', ')}.\n`
      : '\n';

  return (
    `Dear ${parentName},\n\n` +
    `The password for your ${schoolName} parent portal account has been reset by the school.\n${children}\n` +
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
  const children =
    childNames.length > 0
      ? `\nIt covers ${childNames.length === 1 ? 'your child' : 'your children'}: ${childNames.join(', ')}.\n`
      : '\n';

  return (
    `Dear ${parentName},\n\n` +
    `${schoolName} has created a parent portal account for you.\n${children}\n` +
    `School code: ${schoolCode}\n` +
    `Username: ${username}\n` +
    `Password: ${password}\n` +
    (link ? `Sign in at: ${link}\n` : '') +
    `\n` +
    `Please sign in and change the password. Do not share this message.\n`
  );
}
