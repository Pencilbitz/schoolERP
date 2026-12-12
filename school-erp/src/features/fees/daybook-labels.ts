/**
 * How the day book names a payment mode.
 *
 * ── Why this is not `MODE_LABELS` from `collection-rules` ───────────────────
 * That map names every mode the counter can take, at the length a settings
 * screen can afford — "Online transfer", "Bank challan", "Demand draft". The
 * day book prints a mode on every row of a six-column table that is read while
 * counting a drawer, and the shorter word is what fits.
 *
 * ── Why every mode is named, and the type says so ──────────────────────────
 * It used to hold four — cash, online, cheque, card — and everything else fell
 * through to the stored value. That is a sound fallback for a mode nobody has
 * heard of and a poor one for five the counter takes every day: a demand draft
 * printed as "dd", a UPI payment as "qr", and the mode split under the day's
 * totals listed "dd / challan / qr / other / wallet" in lowercase beside
 * "Cash" and "Cheque" — on the screen an accountant reads while counting a
 * drawer, which is the screen least able to afford looking half-finished.
 *
 * Typed as `Record<PaymentMode, string>` rather than `Record<string, string>`
 * so the next mode added to the union is a compile error here, instead of a
 * lowercase database value appearing on a register months later. The type is
 * imported for its shape only — `collection-rules` is reachable from both
 * sides, but nothing of its VALUE may cross into a server component.
 *
 * ── Why it is its own module ───────────────────────────────────────────────
 * It is read by the page (which builds the CSV) and by the table beside it
 * (which is a client component). A constant exported from a `'use client'`
 * module arrives at a server component as a client REFERENCE rather than as the
 * object, so the two cannot share it by importing from each other — and
 * `daybook-data.ts` is `server-only`, so the client cannot reach into there.
 * A plain module with no directive is the one place both may read.
 */
import type { PaymentMode } from '@/types/database';

export const MODE_LABEL: Record<PaymentMode, string> = {
  cash: 'Cash',
  online: 'Online',
  cheque: 'Cheque',
  card: 'Card',
  dd: 'Demand draft',
  challan: 'Challan',
  // "UPI" first: it is the word on the parent's phone and on the reference
  // number beside it. "QR" alone names the thing that was scanned, not the
  // rail the money came down.
  qr: 'UPI / QR',
  other: 'Other',
  // Not "Wallet". Read in a mode column beside "Cash", a bare noun reads as
  // something the parent handed over — and the point of this row is that they
  // handed over nothing today.
  wallet: 'From wallet',
};
