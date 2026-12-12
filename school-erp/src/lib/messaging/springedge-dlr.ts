import 'server-only';

import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

import { SITE_URL } from '@/lib/seo';

/**
 * Spring Edge delivery reports (2026-12-02).
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * A send reply only says Spring Edge TOOK the message (`AWAITED-DLR`). Whether a
 * phone received it arrives later, as a delivery report. Until this file, no
 * report was ever read, so `message_log` said `sent` for ever, and the account
 * screen said "OTP sent", while every message on the new EDORBQ header was
 * coming back `FAILED` a second later (ids 133541807-1 … 133542107-1). The
 * person waiting for the code could see the failure. The school could not.
 *
 * ── How it works ────────────────────────────────────────────────────────────
 * Each send carries a `label` and a `callbackurl` (Spring Edge's documented
 * pair: "With callbackurl and label set, we call your URL with GET when the
 * delivery report arrives"), and `/api/messaging/springedge-dlr` records what
 * it is told.
 *
 * ── Why the label is signed ────────────────────────────────────────────────
 * The callback is a public GET with no signature of Spring Edge's own. Unproven,
 * it would let anybody mark any message failed by guessing ids, which are
 * sequential. So the label we choose IS the proof: a random nonce and an HMAC
 * of it under a key derived from the server secret. Only this server can mint
 * one, and Spring Edge hands it back unchanged. A forged report is answered 403.
 *
 * The key is derived from the same secret as the reset-code pepper (see
 * `@/lib/auth/reset-code`), under its own HKDF label, so no new environment
 * variable has to be set for this to work and holding one key reveals nothing
 * about the other.
 */

const CALLBACK_PATH = '/api/messaging/springedge-dlr';

function key(): Buffer | null {
  const secret = process.env.AUTH_VAULT_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  return Buffer.from(hkdfSync('sha256', secret, 'school-erp-springedge-dlr', 'v1', 32));
}

function sign(nonce: string, secret: Buffer): string {
  return createHmac('sha256', secret).update(nonce).digest('hex').slice(0, 32);
}

/** `<16 hex>-<32 hex>`: letters, digits and `-`, as the label field allows. */
function mintLabel(secret: Buffer): string {
  const nonce = randomBytes(8).toString('hex');
  return `${nonce}-${sign(nonce, secret)}`;
}

/**
 * The two fields to add to a send, or null when reports are switched off.
 *
 * One label PER NUMBER: the docs ask for "one per number, separated by commas"
 * when `to` carries several.
 *
 * Off when there is no secret to sign with, or when `SPRINGEDGE_DLR=off`, an
 * escape hatch should Spring Edge ever start refusing the fields. `post` in
 * `springedge.ts` also retries without them on a label or callback refusal, so
 * a report can never cost a message.
 */
export function deliveryReportFields(
  recipients: number,
): { label: string; callbackurl: string } | null {
  if (process.env.SPRINGEDGE_DLR?.trim().toLowerCase() === 'off') return null;
  const secret = key();
  if (!secret || recipients < 1) return null;

  return {
    label: Array.from({ length: recipients }, () => mintLabel(secret)).join(','),
    callbackurl: `${SITE_URL}${CALLBACK_PATH}`,
  };
}

/** Did this server mint the label a report came back with? */
export function verifyDeliveryLabel(label: string | null | undefined): boolean {
  const secret = key();
  if (!secret || !label) return false;

  const match = /^([0-9a-f]{16})-([0-9a-f]{32})$/.exec(label.trim());
  if (!match) return false;

  const expected = Buffer.from(sign(match[1], secret), 'utf8');
  const given = Buffer.from(match[2], 'utf8');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export type DeliveryOutcome =
  | { kind: 'delivered' }
  /** Nothing final yet, or a status this file does not know. Recorded as nothing. */
  | { kind: 'pending' }
  | { kind: 'failed'; detail: string };

/**
 * Spring Edge's documented statuses, as what they mean for `message_log`.
 *
 * `EXPIRED-DLR` ("no delivery report within 48 hours") is NOT a failure: the
 * message may well have arrived and only the report was lost. Calling it failed
 * would tell a school to resend something the parent already has.
 */
const FAILURES: Record<string, string> = {
  UNDELIV: 'the mobile operator could not deliver it',
  FAILED: 'the mobile operator did not deliver it',
  EXPIRED: 'the phone was unreachable for too long',
  REJECTD: 'refused by the mobile operator',
  DNDNUMB: 'the number is on DND',
  'INVLD-NUM': 'invalid number',
};

/**
 * Whatever else the report says about WHY, if it says anything (0633).
 *
 * Spring Edge documents `status`, `messageid`, `recipient` and `label` and
 * nothing more, and every report seen so far carried only those. Operators'
 * own reports carry an error code and Spring Edge may one day pass it along;
 * when it does, these are the names it would plausibly arrive under, and the
 * school is far better served by "errorcode=006" than by nothing. Read
 * defensively: short, and stripped to characters that cannot carry markup.
 */
const REASON_FIELDS = [
  'errorcode', 'error_code', 'errcode', 'err', 'error', 'reason',
  'description', 'desc', 'statusdesc', 'status_desc', 'dlrdesc',
] as const;

export function operatorReason(params: URLSearchParams): string | null {
  const said = REASON_FIELDS.flatMap((name) => {
    const value = params.get(name)?.replace(/[^\w\s.:/-]/g, '').trim().slice(0, 80);
    return value ? [`${name}=${value}`] : [];
  });
  return said.length ? said.join(', ') : null;
}

export function deliveryOutcome(
  status: string | null | undefined,
  /** `operatorReason(...)`, when the report carried one. */
  reason?: string | null,
): DeliveryOutcome {
  const code = (status ?? '').trim().toUpperCase();
  if (code === 'DELIVRD') return { kind: 'delivered' };

  const meaning = FAILURES[code];
  if (meaning) {
    return {
      kind: 'failed',
      detail:
        `Not delivered: Spring Edge reported ${code} (${meaning}).` +
        (reason ? ` Operator said: ${reason}.` : ''),
    };
  }

  return { kind: 'pending' };
}
