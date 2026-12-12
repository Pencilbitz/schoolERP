/**
 * Fee Approvals — who has to sign, and who may not sign their own.
 *
 * ── Why this is its own bag and not more switches on General ────────────────
 * The other three tabs answer "what does the counter do". These answer "who is
 * allowed to decide", which is a different question asked by a different person
 * — a bursar sets the counter's rules, a principal sets who may forgive money.
 * Mixing them put "a refund needs a second person" three cards below "pad the
 * admission number to eight digits", and the two have nothing to do with each
 * other.
 *
 * ── The rule this file is written under, same as `fee-policy.ts` ────────────
 * Every setting here binds on the server. Not one is a toggle that records a
 * preference nobody reads. A permission screen whose switches do not bind is
 * the worst kind of settings screen: it tells a school its money is controlled
 * when it is not, and the first time that matters is an audit.
 *
 * Each field below names the action that enforces it.
 */

export interface ApprovalSettings {
  /**
   * A concession assigned to a student waits for a second signature.
   *
   * Enforced in `assignConcession`: on, the row is written `pending` and
   * discounts nothing until somebody with the `approve` grant decides. Off, it
   * is written `approved` at the moment it is assigned, signed by whoever
   * assigned it, and the bill moves immediately.
   *
   * Defaults ON, which is how concessions have always behaved.
   */
  concession_approval: boolean;

  /**
   * A one-off discount raised at the counter waits for a second signature
   * (0334).
   *
   * Its own switch rather than riding on `concession_approval`, because the two
   * are different acts with different risk. A catalogue concession has been
   * written down, argued over and priced by the school before anybody assigns
   * it — the assignment says only "this child qualifies". An adhoc discount has
   * no scheme behind it at all: the amount, the heads and the reason are all
   * being decided at the window, by the person taking the money, with a parent
   * across the counter. A school may reasonably wave the first through and
   * still want to see every one of the second.
   *
   * Defaults to whatever `concession_approval` is set to, so a school that has
   * already made that decision is not asked again — and to ON when neither has
   * been set, which is the safe reading of an unsaved policy.
   */
  adhoc_concession_approval: boolean;

  /**
   * A fee or late-fee write-off waits for a second signature.
   *
   * Enforced in `requestWaiver`, the same way. The ceiling — you cannot write
   * off more than still stands on the line — is checked when the request is
   * made whichever way this is set, so turning approval off does not turn the
   * arithmetic off with it.
   *
   * ── One consequence worth knowing ─────────────────────────────────────────
   * The database's "one open request per line" guard is a partial unique index
   * on `status = 'pending'`, so with approval off a line may carry several
   * write-offs rather than one. That is not a hole: each is checked against the
   * live due, and the student fee card has already subtracted the approved ones
   * — so three write-offs of ₹100 on a ₹250 line stop at ₹250, not ₹300. It
   * means partial write-offs become possible, which is the behaviour a school
   * that turned the queue off is asking for.
   *
   * Defaults ON.
   */
  waiver_approval: boolean;

  /**
   * Giving money back waits for a second signature.
   *
   * Enforced in `raiseRefund`: on, the refund is written `pending` and the dues
   * do not reopen until somebody decides, because a family whose balance moved
   * the instant a clerk typed a form would be told they owe money the school
   * has not yet agreed to return. Off, it is recorded approved immediately and
   * the trail records who raised it.
   *
   * ── Why this reads from two places ────────────────────────────────────────
   * It shipped on the Global tab, under `options.global.refund_approval`, and
   * schools have saved it there. Moving the switch cannot move what they saved,
   * so the parser prefers the new key and falls back to the old one, and
   * `saveApprovalSettings` writes both. A school that never opens this tab
   * keeps exactly the setting it chose.
   */
  refund_approval: boolean;

  /**
   * Striking a receipt needs the `approve` grant, not merely `edit`.
   *
   * Enforced in `cancelFeeReceipt`. Cancelling is the one act at the counter
   * that makes money the school said it received stop existing, and until this
   * switch it needed no more authority than correcting a spelling. Off — which
   * is how this shipped — any clerk who may collect may also cancel.
   *
   * Defaults OFF, because turning it on for every existing school would stop
   * clerks mid-morning at a counter that worked yesterday.
   */
  cancel_approval: boolean;

  /**
   * Striking a receipt WAITS for a second signature (0280).
   *
   * Not the same setting as `cancel_approval`, and the difference is the whole
   * point of both. `cancel_approval` says who may strike a receipt — hold the
   * approve grant, or you are refused. This says striking one is a REQUEST:
   * the clerk asks, the receipt stays standing, the dues do not reopen, and
   * somebody decides.
   *
   * Enforced in `cancelFeeReceipt`. On, the act writes a row in
   * `fee_cancellation_requests` and returns "asked, not done"; the receipt is
   * struck by `decideCancellationRequest` on approval, through the same code
   * path a direct cancellation takes. Off — which is how this shipped — the
   * receipt is struck where it stands.
   *
   * ── Why a bounce ignores this ─────────────────────────────────────────────
   * A returned cheque is not a decision the school makes, it is a fact the bank
   * reports. Queueing it would leave the school claiming to hold money that has
   * already gone back. `bounceReceipt` strikes immediately whatever this says.
   *
   * Defaults OFF, for `cancel_approval`'s reason: turning it on for every
   * existing school would stop clerks mid-morning at a counter that worked
   * yesterday.
   */
  cancel_queue: boolean;

  /**
   * Nobody decides their own request.
   *
   * Enforced in `decideConcession`, `decideWaiver`, `decideRefund` and
   * `decideCancellationRequest`. Refunds have always refused it; this extends
   * the same rule to concessions, write-offs and cancellations, which is what a
   * school means when it says an act needs approval — one person proposing and
   * approving is one signature wearing two hats.
   *
   * Defaults ON. A school small enough that one person genuinely is both the
   * clerk and the authority turns it off, and that is a decision somebody made
   * rather than a gap nobody noticed.
   */
  four_eyes: boolean;
}

export const DEFAULT_APPROVALS: ApprovalSettings = {
  concession_approval: true,
  adhoc_concession_approval: true,
  waiver_approval: true,
  refund_approval: true,
  cancel_approval: false,
  cancel_queue: false,
  four_eyes: true,
};

/**
 * Read the approval settings, tolerating anything.
 *
 * Same contract as `parseCollectionRules`: `fee_settings.options` is one shared
 * jsonb column, and a row written before this feature existed, half-restored
 * from a backup, or hand-edited, must still produce a usable policy.
 */
export function parseApprovalSettings(options: unknown): ApprovalSettings {
  const outer = options && typeof options === 'object' ? (options as Record<string, unknown>) : {};

  const pick = (key: string): Record<string, unknown> => {
    const inner = outer[key];
    return inner && typeof inner === 'object' ? (inner as Record<string, unknown>) : {};
  };

  const raw = pick('approvals');
  const legacy = pick('global');

  const flag = (key: string, fallback: boolean) =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fallback;

  const concession = flag('concession_approval', DEFAULT_APPROVALS.concession_approval);

  return {
    concession_approval: concession,
    // Falls back to the catalogue switch, not to the constant: a school that
    // turned concession approval off made a decision about discounts, and
    // silently queueing the counter's would look like the setting had been
    // ignored. Explicitly set, this wins — which is the point of it existing.
    adhoc_concession_approval: flag('adhoc_concession_approval', concession),
    waiver_approval: flag('waiver_approval', DEFAULT_APPROVALS.waiver_approval),
    // The new key wins; the Global tab's old one is the fallback. See the note
    // on the field.
    refund_approval: flag(
      'refund_approval',
      typeof legacy.refund_approval === 'boolean'
        ? (legacy.refund_approval as boolean)
        : DEFAULT_APPROVALS.refund_approval,
    ),
    cancel_approval: flag('cancel_approval', DEFAULT_APPROVALS.cancel_approval),
    cancel_queue: flag('cancel_queue', DEFAULT_APPROVALS.cancel_queue),
    four_eyes: flag('four_eyes', DEFAULT_APPROVALS.four_eyes),
  };
}

/**
 * The sentence a decision screen shows when somebody meets their own request.
 *
 * One string rather than three, because the refund register, the concession
 * queue and the waiver queue all have to say the same thing and a school that
 * reads three different explanations of one rule assumes there are three rules.
 */
/**
 * The sentence for the configuration that cannot be resolved by waiting.
 *
 * Distinct from `OWN_REQUEST_REFUSAL`, and the difference is what the reader
 * should do next. Ordinarily "somebody else has to decide it" is a direction: a
 * colleague will pick it up. But when the band names the requester THEMSELVES
 * as the approver, no colleague can — the chain is signed in order and this
 * step belongs to a person the two-person rule forbids from signing it. Told
 * "somebody else has to decide it", they wait for somebody who does not exist.
 *
 * Both fixes are named because both are legitimate, and which is right depends
 * on how big the office is rather than on anything the software can work out.
 */
export const OWN_REQUEST_DEADLOCK =
  'You raised this, and the band names you as its approver, so nobody can sign it as things stand. Either name a second approver for this amount, or turn off the two-person rule. Both are under Settings → Fee Collection → Approvals.';

export const OWN_REQUEST_REFUSAL =
  'You raised this, so somebody else has to decide it. That is what the two-person rule under Settings → Fee Collection → Approvals is for.';
