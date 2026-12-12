/*
 * The pure half of `sms-sender.ts`, with no database import, so the unit
 * suite can load it without a Supabase environment.
 */

/**
 * Which header a school's SMS goes out as, and so whose templates fit it (0638).
 *
 * ── Why the templates follow the header ─────────────────────────────────────
 * Under DLT a template is registered against a HEADER. The company registers
 * its wording once on its default header (EDORBQ), and that wording carries for
 * every school sending under EDORBQ. Sent under a school's own header the same
 * words are refused: Spring Edge answers "Invalid Template Match", and other
 * gateways accept the message and let the carrier drop it. So the common
 * templates are offered only where `onCompanyHeader` is true. A school with
 * its own header sends from its own templates.
 *
 * ── The order is `smsSenderId`'s in `send.ts` ───────────────────────────────
 * The school's own header from its profile wins. Without one, a school on the
 * shared account sends as the company default, and a school with its own
 * gateway account sends as the header on that account. If this disagreed with
 * the send path, the composer would offer wording the send path then sends
 * under a different header.
 */
export type SmsSenderPlan = {
  /** The company default header, set on Master → Integrations. Null if unset. */
  companyHeader: string | null;
  /** The header the school states on its own profile. Null means "use the company's". */
  ownHeader: string | null;
  /** The school has a gateway account of its own, not the shared one. */
  ownAccount: boolean;
  /** What its SMS actually goes out as. Null: it cannot send SMS at all. */
  header: string | null;
  /** It sends on the company header, so the common templates fit. */
  onCompanyHeader: boolean;
};

export function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The decision, given the facts. Pure, so the unit suite can hold it to the
 * same order the send path uses.
 */
export function resolveSmsSender(input: {
  companyHeader: string | null;
  ownHeader: string | null;
  /** The `sender_id` on the school's own gateway row, when it has one. */
  ownAccountHeader: string | null;
  ownAccount: boolean;
}): SmsSenderPlan {
  const companyHeader = clean(input.companyHeader);
  const ownHeader = clean(input.ownHeader);

  if (input.ownAccount) {
    return {
      companyHeader,
      ownHeader,
      ownAccount: true,
      header: ownHeader ?? clean(input.ownAccountHeader),
      // The company header is registered on the company's account, not this
      // school's, so none of its wording can carry here.
      onCompanyHeader: false,
    };
  }

  const header = ownHeader ?? companyHeader;
  return {
    companyHeader,
    ownHeader,
    ownAccount: false,
    header,
    // A school that typed the company header into its own profile is still
    // sending on it. Headers are compared case-blind because DLT headers are
    // upper case and a profile field is not.
    onCompanyHeader:
      companyHeader !== null && header !== null && header.toUpperCase() === companyHeader.toUpperCase(),
  };
}
