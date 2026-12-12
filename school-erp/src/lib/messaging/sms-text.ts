/**
 * The text an SMS actually goes out with.
 *
 * ── Why the rupee sign is spelt out ─────────────────────────────────────────
 * Amounts are formatted once, for every channel, as `₹12,500.00`, and on a
 * screen or in an email that is right. In an SMS it is expensive: `₹` is not in
 * the GSM alphabet, so one of them turns the whole message into UCS-2, which
 * carries 70 characters a part instead of 160. A fee reminder that fits one
 * part in plain text cost two or three credits, for one character.
 *
 * `Rs.` is how Indian banks and schools write it in an SMS, and the amount sits
 * inside a DLT variable, so the registered template is the same either way.
 * Done here, at the one door every SMS passes, rather than in each wording, so
 * a new alert with an amount cannot bring the Unicode bill back.
 */
export function smsText(body: string): string {
  return body.replace(/₹\s*/g, 'Rs. ');
}
