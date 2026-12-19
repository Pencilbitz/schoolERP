/**
 * The one-time-code messages.
 *
 * A PLAIN module, with no `server-only`, so the words a code goes out in can be
 * read by a script and printed on a screen without retyping them.
 *
 * Every code is mailed (2026-12-18), to the address on the person's own
 * record — see `@/lib/auth/code-recipient`.
 *
 * -- What the body may and may not say ----------------------------------------
 * The code, its lifetime and the school's name. No person's name and no
 * username: a code can be asked for from a public screen by somebody who has
 * proved nothing yet, and the subject line and preview are what a shared family
 * inbox shows to everyone who opens it.
 */

export type AuthCodePurpose = 'password_reset' | 'sign_in';

/** Which side of the school a code is for: the Parent or the Staff Portal. */
export type AuthCodePortal = 'staff' | 'parent';

/** What the message was for. Read in `message_log.purpose`. */
export const PASSWORD_RESET_PURPOSE = 'auth.password_reset_code';
export const SIGN_IN_PURPOSE = 'auth.sign_in_code';

export const AUTH_CODE_PURPOSE: Record<AuthCodePurpose, string> = {
  password_reset: PASSWORD_RESET_PURPOSE,
  sign_in: SIGN_IN_PURPOSE,
};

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
 * It says what to do: open `/activate`, type the username, number or address,
 * and the code. It names the school and no person.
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
    `${schoolName} has created a VisionBitz login for you.\n\n` +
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
