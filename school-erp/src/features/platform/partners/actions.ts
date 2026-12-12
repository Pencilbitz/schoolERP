'use server';

import { revalidatePath } from 'next/cache';

import { describeError, fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  accrueSchema,
  buildPayoutSchema,
  cancelPayoutSchema,
  commissionTermsSchema,
  payPayoutSchema,
  payoutIdSchema,
  savePartnerSchema,
} from '@/features/platform/partners/schema';

/**
 * The channel-partner module, as server actions.
 *
 * The arithmetic is not here. Accruing an earning, gathering a month into a
 * payout and marking one paid are all SECURITY DEFINER functions in migration
 * 0603 — so a backfill, a cron sweep and this console all produce the same
 * numbers and refuse the same things. What this file adds is the operator's
 * grant, the form's shape, and turning a refusal into a sentence.
 */

function revalidatePartners(partnerId?: string) {
  revalidatePath('/master/partners');
  revalidatePath('/master/partners/payouts');
  if (partnerId) revalidatePath(`/master/partners/${partnerId}`);
}

function nullIfBlank(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * The partner's code, minted here rather than by a sequence.
 *
 * A gapless series would need its own counter table and a lock; a partner code
 * is a label on a screen, not a tax document, so "the highest one so far, plus
 * one" is enough — and the unique index on `code` is what actually guarantees
 * two partners never share one. A collision from two operators saving at the
 * same instant comes back as a 23505 and is reported, not silently resolved.
 */
async function nextPartnerCode(admin: ReturnType<typeof createAdminClient>): Promise<string> {
  const { data } = await admin
    .from('platform_partners')
    .select('code')
    .like('code', 'CP%')
    .order('code', { ascending: false })
    .limit(1);

  const last = data?.[0]?.code ?? 'CP0000';
  const next = Number(last.replace(/\D/g, '')) + 1;
  return `CP${String(next).padStart(4, '0')}`;
}

export async function savePartner(input: unknown): Promise<ActionResult<{ partnerId: string }>> {
  const operator = await requireModule('partners', 'view');
  const parsed = savePartnerSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const data = parsed.data;
  const admin = createAdminClient();

  const columns = {
    name: data.name,
    kind: data.kind,
    status: data.status,
    contact_name: nullIfBlank(data.contactName),
    email: nullIfBlank(data.email),
    phone: nullIfBlank(data.phone),
    address: nullIfBlank(data.address),
    city: nullIfBlank(data.city),
    state_code: nullIfBlank(data.stateCode),
    pan: nullIfBlank(data.pan)?.toUpperCase() ?? null,
    gstin: nullIfBlank(data.gstin)?.toUpperCase() ?? null,
    bank_account_name: nullIfBlank(data.bankAccountName),
    bank_account_number: nullIfBlank(data.bankAccountNumber),
    bank_ifsc: nullIfBlank(data.bankIfsc)?.toUpperCase() ?? null,
    tds_percent: data.tdsPercent,
    default_commission_kind: data.defaultCommissionKind,
    default_commission_value: data.defaultCommissionValue,
    signed_on: nullIfBlank(data.signedOn),
    notes: nullIfBlank(data.notes),
  };

  if (data.partnerId) {
    if (!(await can(operator, 'edit'))) return fail('You do not have permission to change a partner.');
    const { error } = await admin
      .from('platform_partners')
      .update(columns)
      .eq('id', data.partnerId);
    if (error) return failed(error, { action: 'savePartner', table: 'platform_partners' });
    revalidatePartners(data.partnerId);
    return ok({ partnerId: data.partnerId });
  }

  if (!(await can(operator, 'create'))) return fail('You do not have permission to add a partner.');

  const { data: created, error } = await admin
    .from('platform_partners')
    .insert({ ...columns, code: await nextPartnerCode(admin), created_by: operator.operatorId })
    .select('id')
    .single();
  if (error) return failed(error, { action: 'savePartner', table: 'platform_partners' });

  revalidatePartners(created.id);
  return ok({ partnerId: created.id });
}

/** Tag a purchase order with the partner who brought it, and their share. */
export async function setCommissionTerms(input: unknown): Promise<ActionResult<{ ok: true }>> {
  const operator = await requireModule('partners', 'view');
  if (!(await can(operator, 'edit'))) {
    return fail('You do not have permission to change a commission.');
  }

  const parsed = commissionTermsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;

  const admin = createAdminClient();
  const partnerId = nullIfBlank(data.partnerId);

  const { error } = await admin
    .from('platform_purchase_orders')
    .update({
      partner_id: partnerId,
      // Clearing the partner clears the terms with it, or the order keeps a
      // share nobody is owed and the table's own check constraint disagrees.
      commission_kind: partnerId ? (nullIfBlank(data.commissionKind) as never) : null,
      commission_value: partnerId ? (data.commissionValue ?? 0) : null,
      commission_periods: partnerId ? (data.commissionPeriods ?? null) : null,
      commission_note: partnerId ? nullIfBlank(data.commissionNote) : null,
    })
    .eq('id', data.purchaseOrderId);

  if (error) return failed(error, { action: 'setCommissionTerms', table: 'platform_purchase_orders' });

  revalidatePartners(partnerId ?? undefined);
  revalidatePath('/master/onboarding/purchase-orders');
  revalidatePath(`/master/onboarding/purchase-orders/${data.purchaseOrderId}`);
  return ok({ ok: true });
}

/** Read every issued invoice and owe the partner what it earned them. */
export async function accrueCommissions(input: unknown): Promise<ActionResult<{ created: number }>> {
  const operator = await requireModule('partners', 'view');
  if (!(await can(operator, 'create'))) {
    return fail('You do not have permission to work out commissions.');
  }

  const parsed = accrueSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid(parsed.error);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('accrue_partner_commissions', {
    p_as_of: parsed.data.asOf ?? new Date().toISOString().slice(0, 10),
    p_partner: parsed.data.partnerId ?? null,
    p_school: null,
  });

  if (error) return failed(error, { action: 'accrueCommissions', table: 'platform_partner_commissions' });

  revalidatePartners(parsed.data.partnerId);
  return ok({ created: Number(data ?? 0) });
}

/** Gather one partner's earnings for a month onto a draft payout. */
export async function buildPayout(input: unknown): Promise<ActionResult<{ payoutId: string }>> {
  const operator = await requireModule('partners', 'view');
  if (!(await can(operator, 'create'))) {
    return fail('You do not have permission to prepare a payout.');
  }

  const parsed = buildPayoutSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('build_partner_payout', {
    p_partner: parsed.data.partnerId,
    p_month: parsed.data.month,
  });

  // The function raises EO_PAYOUT_CLOSED when the month is already approved;
  // `describeError` keeps that sentence, so the operator reads the reason.
  if (error) return fail(describeError(error));

  revalidatePartners(parsed.data.partnerId);
  return ok({ payoutId: String(data) });
}

export async function approvePayout(input: unknown): Promise<ActionResult<{ reference: string }>> {
  const operator = await requireModule('partners', 'view');
  if (!(await can(operator, 'approve'))) {
    return fail('You do not have permission to approve a payout.');
  }

  const parsed = payoutIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const admin = createAdminClient();

  const { data: payout, error: readError } = await admin
    .from('platform_partner_payouts')
    .select('id, status, partner_id, gross_amount, reference')
    .eq('id', parsed.data.payoutId)
    .single();
  if (readError) return failed(readError, { action: 'approvePayout', table: 'platform_partner_payouts' });

  if (payout.status !== 'draft') {
    return fail('Only a payout still being prepared can be approved.');
  }
  if (Number(payout.gross_amount) <= 0) {
    return fail('There is nothing on this payout to approve.');
  }

  // The number is minted at APPROVAL, like an invoice's: a draft that is never
  // approved must not consume one, or the series has holes nobody can explain.
  const { data: reference, error: refError } = await admin.rpc('next_partner_payout_reference', {
    p_on: new Date().toISOString().slice(0, 10),
  });
  if (refError) return failed(refError, { action: 'approvePayout', table: 'platform_partner_payouts' });

  const { error } = await admin
    .from('platform_partner_payouts')
    .update({
      status: 'approved',
      reference: payout.reference ?? String(reference),
      approved_by: operator.operatorId,
      approved_at: new Date().toISOString(),
    })
    .eq('id', parsed.data.payoutId);
  if (error) return failed(error, { action: 'approvePayout', table: 'platform_partner_payouts' });

  revalidatePartners(payout.partner_id);
  return ok({ reference: payout.reference ?? String(reference) });
}

export async function markPayoutPaid(input: unknown): Promise<ActionResult<{ ok: true }>> {
  const operator = await requireModule('partners', 'view');
  if (!(await can(operator, 'approve'))) {
    return fail('You do not have permission to record a payout as paid.');
  }

  const parsed = payPayoutSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const admin = createAdminClient();
  const { error } = await admin.rpc('mark_partner_payout_paid', {
    p_payout: parsed.data.payoutId,
    p_paid_on: parsed.data.paidOn,
    p_method: parsed.data.method,
    p_reference: nullIfBlank(parsed.data.reference),
  });
  if (error) return fail(describeError(error));

  revalidatePartners();
  return ok({ ok: true });
}

export async function cancelPayout(input: unknown): Promise<ActionResult<{ ok: true }>> {
  const operator = await requireModule('partners', 'view');
  if (!(await can(operator, 'approve'))) {
    return fail('You do not have permission to cancel a payout.');
  }

  const parsed = cancelPayoutSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const admin = createAdminClient();

  const { data: payout } = await admin
    .from('platform_partner_payouts')
    .select('status, partner_id')
    .eq('id', parsed.data.payoutId)
    .single();

  if (payout?.status === 'paid') {
    return fail('This payout has been paid. Cancelling it would unsettle money that has left.');
  }

  const { error } = await admin
    .from('platform_partner_payouts')
    .update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancel_reason: parsed.data.reason,
    })
    .eq('id', parsed.data.payoutId);
  if (error) return failed(error, { action: 'cancelPayout', table: 'platform_partner_payouts' });

  // The earnings go back in the pool rather than dying with the payout: the
  // work was done and the next month's run should pick them up again.
  const { error: releaseError } = await admin
    .from('platform_partner_commissions')
    .update({ payout_id: null, status: 'accrued' })
    .eq('payout_id', parsed.data.payoutId)
    .neq('status', 'cancelled');
  if (releaseError) {
    return failed(releaseError, { action: 'cancelPayout', table: 'platform_partner_commissions' });
  }

  revalidatePartners(payout?.partner_id);
  return ok({ ok: true });
}

/* -------------------------------------------------------------------------- */

type Operator = Awaited<ReturnType<typeof requireModule>>;

/**
 * The action grants, checked against the matrix rather than against the role.
 *
 * `requireModule('partners', 'view')` has already refused anybody who cannot
 * open the module at all; this is the second gate — the one that separates
 * reading the board from approving money on it.
 */
async function can(operator: Operator, action: 'create' | 'edit' | 'approve'): Promise<boolean> {
  const { can: check } = await import('@/features/platform/permissions');
  return check({ role: operator.role }, 'partners', action);
}
