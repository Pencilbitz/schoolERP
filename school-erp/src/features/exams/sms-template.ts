/**
 * The exam result messages, and the DLT templates behind them.
 *
 * A PLAIN module for the same reason `@/features/fees/sms-template` is: the
 * master console shows a school the exact text to register with its carrier,
 * and that screen is a client component. `result-message.ts` — which builds the
 * bodies and needs the marks — is `server-only`, so importing it there is a
 * build error, and retyping the sentence on the screen is how the published
 * text and the sent text drift apart.
 *
 * ── Why there are two of them ─────────────────────────────────────────────
 * A carrier matches a transactional SMS on its fixed words. "Your result is
 * out" and "you scored 412/500" share almost none of theirs, so they are two
 * registrations, not one with an optional clause — and the publish screen sends
 * under whichever body it actually used. Registering one and sending the other
 * is accepted by the gateway and dropped by the carrier, which is the failure
 * this whole split exists to prevent.
 *
 * ── The school name is a variable here, and that is a constraint ──────────
 * The fee reminder deliberately leaves the school out: a DLT variable is capped
 * at thirty characters and the sender header already says who is writing. These
 * two bodies sign off with the school's name, so it has to be a variable — and
 * a school whose name runs past thirty characters will have the registration
 * refused. Worth knowing before the weeks of waiting, which is why the console
 * says so rather than only printing the text.
 */

/** The DLT template the plain "your result is out" body is registered under. */
export const RESULT_TEMPLATE_KEY = 'exam_result_published';

/** The DLT template the marks-carrying body is registered under. Not the same. */
export const RESULT_MARKS_TEMPLATE_KEY = 'exam_result_marks';

/** Paste this into the DLT portal. The id it returns goes in the console. */
export const RESULT_SMS_DLT_TEMPLATE =
  'Dear Parent, the {#var#} result for {#var#} has been published. ' +
  'Please log in to the parent portal to view the report card. - {#var#}';

/** The same news with the numbers in it — a separate registration. */
export const RESULT_MARKS_SMS_DLT_TEMPLATE =
  'Dear Parent, {#var#} scored {#var#}/{#var#} ({#var#} percent), grade {#var#}, ' +
  'result {#var#} in {#var#}. Log in to the parent portal for the full report card. - {#var#}';
