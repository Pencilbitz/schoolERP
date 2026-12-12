'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  generateInvoicesSchema,
  issueCreditNoteSchema,
  logDunningSchema,
  recordPaymentSchema,
  voidInvoiceSchema,
  writeOffInvoiceSchema,
} from '@/features/platform/billing/schema';
import type { PaymentMethod } from '@/features/platform/billing/types';

/**
 * Billing mutations for the platform console.
 *
 * Three invariants, straight out of migration 0582:
 *
 *  1. **Issued invoices are immutable.** Nothing here edits an issued invoice's
 *     money or number — the database trigger would reject it. Status, payment
 *     and void columns move; totals never do. A correction is a credit note.
 *  2. **Status is derived, not set by hand.** Recording a payment calls
 *     `billing_recalc_invoice`, which decides paid / partially-paid / overdue
 *     from the payments themselves, so the ledger can never disagree with the
 *     screen.
 *  3. **The generator is idempotent.** `generate_due_invoices` can be run as
 *     often as anyone likes; a period already billed is skipped.
 */

function revalidateBilling(invoiceId?: string) {
  revalidatePath('/master/billing');
  revalidatePath('/master/billing/credit-notes');
  revalidatePath('/master/billing/dunning');
  revalidatePath('/master/subscriptions');
  if (invoiceId) revalidatePath(`/master/billing/invoices/${invoiceId}`);
}

/**
 * Generate every school's due invoices from its SUBSCRIPTION — retired by 0588.
 *
 * This billed the plan's list price off `school_subscriptions`. Since 0588
 * every invoice traces to an approved purchase order and is priced per active
 * student, and its generator (`generate_po_invoices`) has taken over the
 * nightly cron. Running both would bill the same service period twice: the
 * partial unique index only catches a collision when the two happen to agree on
 * a period start, which monthly-from-the-1st and monthly-from-the-14th do not.
 *
 * Kept as a refusal rather than deleted, because a server action is
 * addressable by anything that already holds its id — a stale tab, a replayed
 * request — and removing the export turns those into an unexplained 500
 * instead of a sentence. The database function itself survives untouched: it is
 * the only record of how the legacy invoices in the ledger were arrived at.
 */
export async function generateDueInvoices(input: unknown = {}): Promise<ActionResult<{ created: number }>> {
  const parsed = generateInvoicesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await requireModule('billing', 'create');

  return fail(
    'Invoices come from approved purchase orders now, priced per active student. Use “Generate due invoices” on the billing list, or the button on the order itself.',
  );
}

/** Record a gateway or offline payment against an invoice. */
export async function recordPayment(input: unknown): Promise<ActionResult<null>> {
  const parsed = recordPaymentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await requireModule('billing', 'edit');
  const admin = createAdminClient();

  const { data: inv, error: readError } = await admin
    .from('billing_invoices')
    .select('id, billing_account_id, school_id, status, balance, currency')
    .eq('id', parsed.data.invoiceId)
    .maybeSingle();
  if (readError) return failed(readError, { action: 'recordPayment', table: 'billing_invoices' });
  if (!inv) return fail('That invoice no longer exists.');
  if (inv.status === 'draft') return fail('Issue the invoice before recording a payment.');
  if (inv.status === 'void') return fail('A void invoice cannot take a payment.');

  const receivedAt = parsed.data.receivedOn
    ? new Date(`${parsed.data.receivedOn}T12:00:00`).toISOString()
    : new Date().toISOString();

  const { error } = await admin.from('billing_payments').insert({
    invoice_id: inv.id,
    billing_account_id: inv.billing_account_id,
    school_id: inv.school_id,
    amount: parsed.data.amount,
    currency: inv.currency ?? 'INR',
    method: parsed.data.method as PaymentMethod,
    status: 'succeeded',
    reference: parsed.data.reference || null,
    received_at: receivedAt,
  });
  if (error) return failed(error, { action: 'recordPayment', table: 'billing_payments' });

  // The after-insert trigger already recomputed status; this is belt-and-braces
  // for a world where the trigger is ever dropped.
  await admin.rpc('billing_recalc_invoice', { p_invoice: inv.id });

  revalidateBilling(inv.id);
  return ok(null);
}

/** Void an invoice — only while it carries no payment. */
export async function voidInvoice(input: unknown): Promise<ActionResult<null>> {
  const parsed = voidInvoiceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await requireModule('billing', 'edit');
  const admin = createAdminClient();

  const { data: inv } = await admin
    .from('billing_invoices')
    .select('id, status, amount_paid')
    .eq('id', parsed.data.invoiceId)
    .maybeSingle();
  if (!inv) return fail('That invoice no longer exists.');
  if (Number(inv.amount_paid) > 0) return fail('A paid invoice cannot be voided — issue a credit note.');
  if (inv.status === 'void') return fail('That invoice is already void.');

  const { error } = await admin
    .from('billing_invoices')
    .update({ status: 'void', voided_at: new Date().toISOString(), void_reason: parsed.data.reason })
    .eq('id', inv.id);
  if (error) return failed(error, { action: 'voidInvoice', table: 'billing_invoices' });

  revalidateBilling(inv.id);
  return ok(null);
}

/** Write off an unrecoverable balance, leaving the invoice on the record. */
export async function writeOffInvoice(input: unknown): Promise<ActionResult<null>> {
  const parsed = writeOffInvoiceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await requireModule('billing', 'edit');
  const admin = createAdminClient();

  const { data: inv } = await admin
    .from('billing_invoices')
    .select('id, status, balance')
    .eq('id', parsed.data.invoiceId)
    .maybeSingle();
  if (!inv) return fail('That invoice no longer exists.');
  if (Number(inv.balance) <= 0) return fail('Nothing is outstanding on that invoice.');
  if (inv.status === 'void') return fail('A void invoice cannot be written off.');

  const { error } = await admin
    .from('billing_invoices')
    .update({
      status: 'written_off',
      written_off_at: new Date().toISOString(),
      write_off_reason: parsed.data.reason,
    })
    .eq('id', inv.id);
  if (error) return failed(error, { action: 'writeOffInvoice', table: 'billing_invoices' });

  revalidateBilling(inv.id);
  return ok(null);
}

/**
 * Issue a credit note against an invoice.
 *
 * An issued invoice is immutable, so this is the ONLY way to correct one: the
 * note records a credit (with a reason code), numbered on its own gapless
 * `credit_note` series. Tax is not re-derived from a rate table — it is mirrored
 * from the invoice being corrected, so a credit against an IGST invoice carries
 * IGST at the same effective rate and the two documents reconcile. The credit is
 * a durable record here; applying it to a future invoice or refunding it to
 * source is the deferred half the billing page names in its own footer.
 */
export async function issueCreditNote(input: unknown): Promise<ActionResult<null>> {
  const parsed = issueCreditNoteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  await requireModule('billing', 'edit');
  const admin = createAdminClient();

  const { data: inv, error: readError } = await admin
    .from('billing_invoices')
    .select('id, billing_account_id, school_id, currency, status, subtotal, tax_total, period_start')
    .eq('id', parsed.data.invoiceId)
    .maybeSingle();
  if (readError) return failed(readError, { action: 'issueCreditNote', table: 'billing_invoices' });
  if (!inv) return fail('That invoice no longer exists.');
  if (inv.status === 'draft') return fail('Issue the invoice before crediting it.');

  const invoiceSubtotal = Number(inv.subtotal);
  if (parsed.data.amount > invoiceSubtotal) {
    return fail(`The credit cannot exceed the invoice's net of ₹${invoiceSubtotal.toFixed(2)}.`);
  }

  // Mirror the invoice's effective tax rate rather than re-deriving it.
  const effectiveRate = invoiceSubtotal > 0 ? Number(inv.tax_total) / invoiceSubtotal : 0;
  const taxTotal = Math.round(parsed.data.amount * effectiveRate * 100) / 100;
  const total = parsed.data.amount + taxTotal;

  const { data: number, error: numberError } = await admin.rpc('billing_next_number', {
    p_kind: 'credit_note',
    p_fy: null,
  });
  if (numberError) return failed(numberError, { action: 'issueCreditNote' });

  const { error } = await admin.from('billing_credit_notes').insert({
    number,
    kind: 'credit',
    invoice_id: inv.id,
    billing_account_id: inv.billing_account_id,
    school_id: inv.school_id,
    reason_code: parsed.data.reasonCode,
    reason: parsed.data.reason || null,
    currency: inv.currency ?? 'INR',
    subtotal: parsed.data.amount,
    tax_total: taxTotal,
    total,
    status: 'issued',
    issued_at: new Date().toISOString(),
  });
  if (error) return failed(error, { action: 'issueCreditNote', table: 'billing_credit_notes' });

  revalidateBilling(inv.id);
  return ok(null);
}

/**
 * Record a dunning chase against an overdue invoice, and act on it.
 *
 * Most stages are a note in the ledger — "emailed a reminder", "final notice
 * sent". Two do more, which is the point of a dunning schedule having a
 * suspension endpoint (BR-5): logging a `suspended` chase also locks the school
 * out (its `is_active` flag and its subscription status move together, the same
 * invariant the subscription actions hold); logging `written_off` also writes
 * the invoice off. The attempt row is written either way, so the timeline is
 * complete.
 */
export async function logDunningAttempt(input: unknown): Promise<ActionResult<null>> {
  const parsed = logDunningSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const operator = await requireModule('billing', 'edit');
  const admin = createAdminClient();

  const { data: inv, error: readError } = await admin
    .from('billing_invoices')
    .select('id, school_id, status, balance')
    .eq('id', parsed.data.invoiceId)
    .maybeSingle();
  if (readError) return failed(readError, { action: 'logDunningAttempt', table: 'billing_invoices' });
  if (!inv) return fail('That invoice no longer exists.');

  const { error } = await admin.from('billing_dunning_attempts').insert({
    invoice_id: inv.id,
    school_id: inv.school_id,
    stage: parsed.data.stage,
    channel: parsed.data.channel ?? null,
    note: parsed.data.note || null,
    acted_by: operator.operatorId,
  });
  if (error) return failed(error, { action: 'logDunningAttempt', table: 'billing_dunning_attempts' });

  // Suspension locks access; status and the school flag stay in step.
  if (parsed.data.stage === 'suspended' && inv.school_id) {
    await admin.from('schools').update({ is_active: false }).eq('id', inv.school_id);
    await admin
      .from('school_subscriptions')
      .update({ status: 'suspended' })
      .eq('school_id', inv.school_id);
  }

  // Writing off at the end of the funnel closes the invoice.
  if (parsed.data.stage === 'written_off' && Number(inv.balance) > 0 && inv.status !== 'void') {
    await admin
      .from('billing_invoices')
      .update({
        status: 'written_off',
        written_off_at: new Date().toISOString(),
        write_off_reason: parsed.data.note || 'Written off while chasing payment.',
      })
      .eq('id', inv.id);
  }

  revalidateBilling(inv.id);
  return ok(null);
}
