/**
 * What a `message_log` row may say about the message it records.
 *
 * A PLAIN module — no `server-only`, no imports — for the same reason
 * `secret-purposes.ts` is one: `send.ts` writes with it, and the unit suite has
 * to be able to import the exact functions that decide whether a login code is
 * legible in a table the whole office can read.
 *
 * ── What changed, and why (0633) ────────────────────────────────────────────
 * The log was asked three questions it could not answer: WHAT was sent, how
 * many SMS it COST, and — for a login code — what the message said at all.
 *
 *   1. The preview was the first 160 characters. A fee reminder longer than one
 *      SMS was cut mid-sentence, and an email row carried only its subject.
 *   2. Nothing recorded the SMS credits a message used. A gateway charges by the
 *      160-character part, not by the message: the platform's own OTP is about
 *      190 characters, so every OTP costs two credits while the log counted one.
 *   3. A row flagged secret (0491) had NO preview. That closed a real hole — a
 *      clerk reading the principal's reset code out of the log — and it left an
 *      administrator unable to say what an OTP message even said when somebody
 *      reported it never arrived. The code was never the useful part; the words
 *      around it were.
 *
 * So the secret body is now kept with the secret taken OUT of it, rather than
 * thrown away whole. `maskSecrets` is deliberately greedy: over-masking a
 * secret message costs a reader a word; under-masking it costs an account.
 */

/** The longest preview kept. Long enough for any SMS; an email's first screen. */
export const PREVIEW_LIMIT = 1000;

const MASK = '••••••';

/**
 * A preview of an ordinary message.
 *
 * Anything that looks like a passcode — a run of eight or more capitals and
 * digits — is still replaced, exactly as before: a body the caller forgot to
 * mark secret may carry one.
 */
export function logPreview(body: string): string {
  return body.replace(/\b[A-Z0-9]{8,}\b/g, '••••••••').slice(0, PREVIEW_LIMIT);
}

/**
 * Words that follow "password" in prose rather than introduce one.
 *
 * "Your password reset code is 123456" must not mask "reset" as if it were the
 * password — the code after it is masked by the digit rule anyway.
 */
const NOT_A_PASSWORD = new Set([
  'reset', 'for', 'to', 'of', 'has', 'have', 'was', 'will', 'link', 'and', 'the',
  'your', 'change', 'changed', 'expires', 'valid', 'here', 'below', 'again',
  'please', 'that', 'you', 'is',
]);

/**
 * A secret message with the secret taken out.
 *
 * What goes, in this order:
 *   * every link — a reset or activation link can carry its token in the path;
 *   * the word after "password", "passcode", "pwd" or "pin" (with or without
 *     "is", ":" or "="), unless it is ordinary prose — a password with no digit
 *     in it would otherwise survive the next rule;
 *   * every token of four or more characters with a digit in it — an OTP, a
 *     generated password like `mkqr4783`, a login number;
 *   * anything the ordinary preview masks.
 *
 * "valid for 60 minutes" survives (two digits), and so do the school's name and
 * the portal's — which is the whole point: the reader learns WHICH message went,
 * and nothing that would open an account.
 */
export function maskSecrets(body: string): string {
  return logPreview(
    body
      .replace(/\bhttps?:\/\/\S+/gi, '[link]')
      .replace(
        /\b(password|passcode|pwd|pin)\b(\s*(?:is|:|=|-)?\s*)([^\s.,;]+)/gi,
        (whole, word: string, gap: string, value: string) =>
          NOT_A_PASSWORD.has(value.toLowerCase()) ? whole : `${word}${gap}${MASK}`,
      )
      .replace(/[A-Za-z0-9@#$%^&*!_+=~-]*\d[A-Za-z0-9@#$%^&*!_+=~-]*/g, (token) =>
        token.length >= 4 ? MASK : token,
      ),
  );
}

/* -------------------------------------------------------------------------- */
/* SMS credits                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The GSM 03.38 alphabet: a message written only in these characters goes as
 * 7-bit text, 160 to a part. One character outside it — a curly quote, a rupee
 * sign, an en dash, any Indian script — sends the WHOLE message as UCS-2, 70 to
 * a part, which is why a stray "’" pasted from a word processor can double what
 * a fee reminder costs.
 */
const GSM_BASIC = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
    '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
);

/** Characters reached through the escape table: they cost two places each. */
const GSM_EXTENDED = new Set('^{}\\[~]|€\f');

/**
 * How many SMS credits this body uses — the number a gateway charges.
 *
 * One part holds 160 GSM characters or 70 UCS-2 ones. A longer message is sent
 * as a concatenated SMS, and every part then gives up room to the header that
 * stitches them back together: 153 and 67.
 *
 * This is the standard rule every Indian gateway bills by, Spring Edge
 * included. It is computed here, at send time, because afterwards it cannot be:
 * the log keeps a preview, not the body.
 */
export function smsCredits(body: string): number {
  if (body.length === 0) return 0;

  let gsmLength = 0;
  let unicode = false;

  for (const char of body) {
    if (GSM_BASIC.has(char)) gsmLength += 1;
    else if (GSM_EXTENDED.has(char)) gsmLength += 2;
    else {
      unicode = true;
      break;
    }
  }

  if (!unicode) return gsmLength <= 160 ? 1 : Math.ceil(gsmLength / 153);

  // UCS-2 counts UTF-16 code units, so an emoji takes two places — which is
  // exactly what `.length` measures.
  return body.length <= 70 ? 1 : Math.ceil(body.length / 67);
}
