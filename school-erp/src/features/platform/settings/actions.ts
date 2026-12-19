'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  addOrderServiceSchema,
  createServiceRateSchema,
  previewUsageSchema,
  removeOrderServiceSchema,
  updateOrderServiceSchema,
  updatePlatformSettingsSchema,
  updateServiceRateSchema,
} from '@/features/platform/settings/schema';
import { isWithdrawnMetric, type ServiceUsage } from '@/features/platform/settings/types';

/**
 * Platform settings and rate-card mutations.
 *
 * ── Why these are the highest-leverage writes in the console ──────────────
 * `billing_settings` is a single row that every invoice the platform will ever
 * raise reads. One field on it — `home_state_code` — decides CGST+SGST versus
 * IGST, and it was NULL for the product's entire life because nothing could
 * write it. So this file is not "a settings form"; it is the thing that makes
 * the tax on every invoice correct or incorrect, and it re-checks the
 * operator's grant on every call because a hidden button is a courtesy, not a
 * control.
 *
 * ── Reading a refusal ─────────────────────────────────────────────────────
 * `failed()` runs the Postgres error through `describeError`, keeping the
 * sentence a RAISE EXCEPTION wrote and stripping its `EO_…:` tag. The freeze
 * trigger on an approved order's services (0620 §3) explains itself in one
 * sentence; without `failed()` the operator would get "Something went wrong"
 * instead of being told to close the order and raise a new one.
 */

function revalidateSettings(purchaseOrderId?: string) {
  revalidatePath('/master/settings');
  /*
    Billing and the order screens read the rate card too: the invoice
    preview's tax, the order's service lines and the "generate now" estimate
    all resolve through it, so a rate changed here is stale on three other
    screens until they are invalidated as well.
  */
  revalidatePath('/master/billing');
  revalidatePath('/master/onboarding/purchase-orders');
  if (purchaseOrderId) {
    revalidatePath(`/master/onboarding/purchase-orders/${purchaseOrderId}`);
  }
}

/** Blank strings from a form are absent values, not empty ones. */
function nullIfBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export async function updatePlatformSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = updatePlatformSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('settings', 'edit');
  } catch {
    return fail('You do not have permission to change platform settings.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const { error } = await admin
    .from('billing_settings')
    .update({
      seller_legal_name: v.sellerLegalName,
      seller_gstin: nullIfBlank(v.sellerGstin),
      seller_pan: nullIfBlank(v.sellerPan),
      seller_address_line1: nullIfBlank(v.sellerAddressLine1),
      seller_address_line2: nullIfBlank(v.sellerAddressLine2),
      seller_city: nullIfBlank(v.sellerCity),
      seller_state: nullIfBlank(v.sellerState),
      seller_postal_code: nullIfBlank(v.sellerPostalCode),
      seller_email: nullIfBlank(v.sellerEmail),
      seller_phone: nullIfBlank(v.sellerPhone),
      seller_website: nullIfBlank(v.sellerWebsite),
      gst_enabled: v.gstEnabled,
      gst_rate: v.gstRate,
      home_state_code: nullIfBlank(v.homeStateCode),
      hsn_sac: v.hsnSac,
      invoice_prefix: v.invoicePrefix,
      payment_terms_days: v.paymentTermsDays,
      auto_issue: v.autoIssue,
      meter_usage: v.meterUsage,
      upi_vpa: nullIfBlank(v.upiVpa),
      upi_payee_name: nullIfBlank(v.upiPayeeName),
      bank_name: nullIfBlank(v.bankName),
      bank_account_name: nullIfBlank(v.bankAccountName),
      bank_account_number: nullIfBlank(v.bankAccountNumber),
      bank_ifsc: nullIfBlank(v.bankIfsc),
      bank_branch: nullIfBlank(v.bankBranch),
      invoice_terms: nullIfBlank(v.invoiceTerms),
      invoice_notes: nullIfBlank(v.invoiceNotes),
    })
    .eq('id', true);

  if (error) return failed(error, { action: 'updatePlatformSettings', table: 'billing_settings' });

  revalidateSettings();
  return ok(null);
}

/* -------------------------------------------------------------------------- */
/* The rate card                                                               */
/* -------------------------------------------------------------------------- */

export async function updateServiceRate(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateServiceRateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('settings', 'edit');
  } catch {
    return fail('You do not have permission to change the rate card.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  // A withdrawn service may be edited and switched off, never switched on.
  if (v.isActive || v.billByDefault) {
    const { data: current } = await admin
      .from('platform_service_rates')
      .select('usage_metric, is_active, bill_by_default')
      .eq('id', v.id)
      .maybeSingle();
    if (
      current &&
      isWithdrawnMetric(current.usage_metric) &&
      ((v.isActive && !current.is_active) || (v.billByDefault && !current.bill_by_default))
    ) {
      return fail('This service is no longer offered, so it cannot be switched on or billed by default.');
    }
  }

  const { error } = await admin
    .from('platform_service_rates')
    .update({
      name: v.name,
      description: nullIfBlank(v.description),
      default_rate: v.defaultRate,
      included_free: v.includedFree,
      /*
        Null, not zero, when the field is cleared. They mean opposite things:
        null is "tax this at the platform rate" and 0 is "this supply is not
        taxed". Coalescing one into the other would silently zero-rate a
        service an operator only meant to stop overriding.
      */
      gst_rate: v.gstRate ?? null,
      hsn_sac: nullIfBlank(v.hsnSac),
      unit_label: v.unitLabel,
      is_active: v.isActive,
      bill_by_default: v.billByDefault,
    })
    .eq('id', v.id);

  if (error) return failed(error, { action: 'updateServiceRate', table: 'platform_service_rates' });

  revalidateSettings();
  return ok(null);
}

export async function createServiceRate(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createServiceRateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('settings', 'edit');
  } catch {
    return fail('You do not have permission to add a service.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const { data: last } = await admin
    .from('platform_service_rates')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await admin
    .from('platform_service_rates')
    .insert({
      code: v.code,
      name: v.name,
      description: nullIfBlank(v.description),
      kind: v.kind,
      usage_metric: v.kind === 'usage' ? (v.usageMetric ?? null) : null,
      unit_label: v.unitLabel,
      default_rate: v.defaultRate,
      included_free: v.includedFree,
      gst_rate: v.gstRate ?? null,
      hsn_sac: nullIfBlank(v.hsnSac),
      is_active: v.isActive,
      bill_by_default: v.billByDefault,
      sort_order: (last?.sort_order ?? 100) + 10,
    })
    .select('id')
    .single();

  if (error) return failed(error, { action: 'createServiceRate', table: 'platform_service_rates' });

  revalidateSettings();
  return ok({ id: data.id });
}

/* -------------------------------------------------------------------------- */
/* Services on one purchase order                                              */
/* -------------------------------------------------------------------------- */

/**
 * Sell a service on an order.
 *
 * On a DRAFT order this is ordinary editing. On an APPROVED one it is an
 * addendum: the trigger in 0620 §3 permits the insert and stamps
 * `is_addendum`, so the order screen shows it as something agreed later rather
 * than as original terms. Re-pricing an existing line and removing one are
 * both refused there, and the refusal arrives here as a sentence.
 */
export async function addOrderService(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = addOrderServiceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to change a purchase order.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const { data: offered } = await admin
    .from('platform_service_rates')
    .select('usage_metric')
    .eq('code', v.serviceCode)
    .maybeSingle();
  if (isWithdrawnMetric(offered?.usage_metric)) {
    return fail('This service is no longer offered, so it cannot be added to an order.');
  }

  const { data, error } = await admin
    .from('platform_purchase_order_services')
    .insert({
      purchase_order_id: v.purchaseOrderId,
      service_code: v.serviceCode,
      rate: v.rate,
      included_free: v.includedFree ?? 0,
      gst_rate: v.gstRate ?? null,
      hsn_sac: nullIfBlank(v.hsnSac),
      notes: nullIfBlank(v.notes),
    })
    .select('id')
    .single();

  if (error) return failed(error, { action: 'addOrderService', table: 'platform_purchase_order_services' });

  revalidateSettings(v.purchaseOrderId);
  return ok({ id: data.id });
}

export async function updateOrderService(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateOrderServiceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to change a purchase order.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  const { data: row } = await admin
    .from('platform_purchase_order_services')
    .select('purchase_order_id')
    .eq('id', v.id)
    .maybeSingle();

  const { error } = await admin
    .from('platform_purchase_order_services')
    .update({
      rate: v.rate,
      included_free: v.includedFree ?? 0,
      gst_rate: v.gstRate ?? null,
      hsn_sac: nullIfBlank(v.hsnSac),
      notes: nullIfBlank(v.notes),
    })
    .eq('id', v.id);

  if (error) return failed(error, { action: 'updateOrderService', table: 'platform_purchase_order_services' });

  revalidateSettings(row?.purchase_order_id);
  return ok(null);
}

export async function removeOrderService(input: unknown): Promise<ActionResult<null>> {
  const parsed = removeOrderServiceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to change a purchase order.');
  }

  const admin = createAdminClient();

  const { data: row } = await admin
    .from('platform_purchase_order_services')
    .select('purchase_order_id')
    .eq('id', parsed.data.id)
    .maybeSingle();

  const { error } = await admin
    .from('platform_purchase_order_services')
    .delete()
    .eq('id', parsed.data.id);

  if (error) return failed(error, { action: 'removeOrderService', table: 'platform_purchase_order_services' });

  revalidateSettings(row?.purchase_order_id);
  return ok(null);
}

/**
 * What would this order be billed for usage, if an invoice were cut now?
 *
 * Reads the same function the generator reads, so the number on the screen is
 * the number on the invoice. Answering "why is this ₹226" before the invoice
 * exists is most of what an operator wants from this module.
 */
export async function previewOrderUsage(
  input: unknown,
): Promise<ActionResult<{ usage: ServiceUsage[] }>> {
  const parsed = previewUsageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'view');
  } catch {
    return fail('You do not have permission to read this order.');
  }

  const admin = createAdminClient();

  const { data: order } = await admin
    .from('platform_purchase_orders')
    .select('school_id')
    .eq('id', parsed.data.purchaseOrderId)
    .maybeSingle();

  if (!order?.school_id) {
    return fail('This order has no school yet, so there is nothing to meter.');
  }

  const { data, error } = await admin.rpc('platform_service_usage', {
    p_school: order.school_id,
    p_from: parsed.data.from,
    p_to: parsed.data.to,
  });

  if (error) return failed(error, { action: 'previewOrderUsage', table: 'message_log' });

  return ok({
    usage: (data ?? []).map((r) => ({ metric: r.metric, quantity: Number(r.quantity ?? 0) })),
  });
}
