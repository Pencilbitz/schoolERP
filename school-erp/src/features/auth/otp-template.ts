/**
 * The one-time-code messages, and the DLT templates behind them.
 *
 * A PLAIN module for the same reason `@/features/staff/sms-template` is: the
 * integrations screen shows a school the exact text to register with its
 * carrier, and that screen is a client component. Importing a `server-only`
 * module into it is a build error, and retyping the sentence there is how the
 * published text and the sent text drift apart.
 *
 * -- Why the SMS is chosen by PORTAL, not by purpose (2026-12-02) -------------
 * A carrier matches a transactional SMS against the registered body character
 * for character outside the variables, and Spring Edge refuses a body that
 * matches nothing with `Invalid Template Match`. The two templates approved on
 * the platform's EDORBQ header are one per PORTAL — "SchoolRadar Staff Portal"
 * and "SchoolRadar Parent Portal" — and there is no separate reset template. So
 * a sign-in code and a password reset code go out in the same words, and what
 * decides the words is whether the account is a parent's or a member of staff.
 *
 * That gives up something the earlier pair had: "somebody is resetting your
 * password" and "somebody is signing in as you" were two different alarms.
 * Register a reset template and give it its own body here to get it back. Until
 * then a reset that cannot be sent is worse than one that says "log in".
 *
 * -- What the body may and may not say ----------------------------------------
 * No name, no username, no school-specific detail beyond the school's own name.
 * These go to a number somebody typed into a public screen, and until the code
 * comes back nobody has proved they own that number. A message that greeted the
 * recipient by name would confirm to a stranger who the number belongs to,
 * which is a fact this application should not hand out for the price of a form
 * submission. That is why the template's "Dear {#var#}" is filled with the
 * PORTAL's word ("Parent", "Staff"), never a name.
 */

export type AuthCodePurpose = 'password_reset' | 'sign_in';

/** Which approved template a code goes out under. */
export type AuthCodePortal = 'staff' | 'parent';

/**
 * The text approved on the DLT portal, verbatim — `{#var#}` is the greeting,
 * the code, and the school's name, in that order.
 *
 * "valid for 60 minutes" is FIXED text in the registration, which is why
 * `RESET_CODE_TTL_MINUTES` is 60: the message must not promise a lifetime the
 * code does not have. Change one and the other has to be re-registered.
 */
export const STAFF_OTP_SMS_DLT_TEMPLATE =
  'Dear {#var#} Your OTP to log in to SchoolRadar Staff Portal is {#var#}. ' +
  'Do not share it with anyone. This OTP is valid for 60 minutes. ' +
  'Sent From {#var#} Powered By Eduorbiq Tech';

export const PARENT_OTP_SMS_DLT_TEMPLATE =
  'Dear {#var#} Your OTP to log in to SchoolRadar Parent Portal is {#var#}. ' +
  'Do not share it with anyone. This OTP is valid for 60 minutes. ' +
  'Sent From {#var#} Powered By Eduorbiq Tech';

/** What the message was for. Read in `message_log.purpose`. */
export const PASSWORD_RESET_PURPOSE = 'auth.password_reset_code';
export const SIGN_IN_PURPOSE = 'auth.sign_in_code';

export const AUTH_CODE_PURPOSE: Record<AuthCodePurpose, string> = {
  password_reset: PASSWORD_RESET_PURPOSE,
  sign_in: SIGN_IN_PURPOSE,
};

/**
 * Where a registered DLT id lives, under `config.dlt_templates` — the
 * platform's own for these messages (0492), or a school's if it overrode. The
 * key follows the BODY, so it is per portal like the body is. No dots in the
 * keys: react-hook-form reads one as a path separator, so `dlt_templates.auth.
 * staff` would bind a field that does not exist and save nothing.
 *
 * Spring Edge carries no template id at all and matches on the body, so on the
 * live account these are never read; they matter to a Kaleyra account.
 */
export const STAFF_OTP_TEMPLATE_KEY = 'staff_login_otp';
export const PARENT_OTP_TEMPLATE_KEY = 'parent_login_otp';

export function authCodeTemplateKey(portal: AuthCodePortal): string {
  return portal === 'parent' ? PARENT_OTP_TEMPLATE_KEY : STAFF_OTP_TEMPLATE_KEY;
}

/* -------------------------------------------------------------------------- */
/* SMS                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * A DLT variable holds at most thirty characters, and a body whose variable
 * runs past that does not match its template — Spring Edge refuses it. The
 * school's name is the one variable here that can be long ("St. Xavier's
 * Higher Secondary School" is 37), so it is cut at the last whole word that
 * fits rather than mid-word.
 */
const DLT_VARIABLE_MAX = 30;

export function dltVariable(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= DLT_VARIABLE_MAX) return clean;
  const cut = clean.slice(0, DLT_VARIABLE_MAX);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim();
}

/**
 * The code, in the words approved for this portal.
 *
 * The lifetime is not a parameter: "valid for 60 minutes" is fixed text in the
 * registration. See `STAFF_OTP_SMS_DLT_TEMPLATE`.
 */
export function authCodeSms(portal: AuthCodePortal, code: string, schoolName: string): string {
  const greeting = portal === 'parent' ? 'Parent,' : 'Staff,';
  const where = portal === 'parent' ? 'Parent Portal' : 'Staff Portal';
  return (
    `Dear ${greeting} Your OTP to log in to SchoolRadar ${where} is ${code}. ` +
    'Do not share it with anyone. This OTP is valid for 60 minutes. ' +
    `Sent From ${dltVariable(schoolName)} Powered By Eduorbiq Tech`
  );
}

/* -------------------------------------------------------------------------- */
/* Email                                                                      */
/* -------------------------------------------------------------------------- */

export function authCodeEmailSubject(purpose: AuthCodePurpose, code: string): string {
  // The code in the subject line, because that is the half a phone shows in the
  // notification — somebody signing in on a laptop should not have to open the
  // mail at all.
  return purpose === 'sign_in'
    ? `${code} is your sign-in code`
    : `${code} is your password reset code`;
}

/**
 * The email that comes with a NEW login (2026-12-02).
 *
 * Unlike the SMS this is free text, so it can say what to do: open `/activate`,
 * type the username, number or address, and the code. It names the school and
 * no person, for the same reason the SMS does.
 */
export function activationEmailSubject(code: string, schoolName: string): string {
  return `${code} is your ${schoolName} OTP to set your password`;
}

export function activationEmailBody(
  code: string,
  schoolName: string,
  address: string,
  activateUrl: string,
  minutes: number,
): string {
  return (
    `${schoolName} has created a SchoolRadar login for you.\n\n` +
    `Your OTP is: ${code}\n\n` +
    `To choose your password, open ${activateUrl}, enter ${address} (or your username or ` +
    `mobile number) and this OTP. It expires in ${minutes} minutes and can be used once.\n\n` +
    `Do not give this code to anyone, including anyone claiming to be from the school.\n`
  );
}

export function authCodeEmailBody(
  purpose: AuthCodePurpose,
  code: string,
  schoolName: string,
  minutes: number,
): string {
  const opening =
    purpose === 'sign_in'
      ? `Somebody asked for a code to sign in to your ${schoolName} account.`
      : `Somebody asked to reset the password for your ${schoolName} account.`;

  const reassurance =
    purpose === 'sign_in'
      ? 'If this was not you, no action is needed — nobody can sign in without this code.'
      : 'If this was not you, no action is needed — your password has not changed.';

  return (
    `${opening}\n\n` +
    `Your code is: ${code}\n\n` +
    `Type it on the page you started from. It expires in ${minutes} minutes and can be used once.\n\n` +
    `${reassurance} ` +
    `Do not give this code to anyone, including anyone claiming to be from the school.\n`
  );
}
