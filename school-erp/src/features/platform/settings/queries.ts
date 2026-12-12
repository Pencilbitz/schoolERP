import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import type {
  OrderService,
  PlatformSettings,
  ServiceRate,
  ServiceUsage,
} from '@/features/platform/settings/types';

/**
 * Reads for the platform settings module.
 *
 * The admin client throughout: `billing_settings` and `platform_service_rates`
 * are super-admin-only by RLS, and every caller has already passed
 * `requireModule('settings', …)`. The row is a singleton (`id boolean primary
 * key default true`), so there is never more than one to find.
 */

const FALLBACK: PlatformSettings = {
  sellerLegalName: 'EduOrbiq Technologies',
  sellerGstin: null,
  sellerPan: null,
  sellerAddressLine1: null,
  sellerAddressLine2: null,
  sellerCity: null,
  sellerState: null,
  sellerPostalCode: null,
  sellerEmail: null,
  sellerPhone: null,
  sellerWebsite: null,
  gstEnabled: true,
  gstRate: 18,
  homeStateCode: null,
  hsnSac: '998314',
  currency: 'INR',
  invoicePrefix: 'INV',
  paymentTermsDays: 15,
  autoIssue: true,
  meterUsage: true,
  upiVpa: null,
  upiPayeeName: null,
  bankName: null,
  bankAccountName: null,
  bankAccountNumber: null,
  bankIfsc: null,
  bankBranch: null,
  invoiceTerms: null,
  invoiceNotes: null,
  updatedAt: null,
};

export async function getPlatformSettings(): Promise<PlatformSettings> {
  const admin = createAdminClient();
  const { data } = await admin.from('billing_settings').select('*').maybeSingle();
  if (!data) return FALLBACK;

  return {
    sellerLegalName: data.seller_legal_name ?? FALLBACK.sellerLegalName,
    sellerGstin: data.seller_gstin,
    sellerPan: data.seller_pan,
    sellerAddressLine1: data.seller_address_line1,
    sellerAddressLine2: data.seller_address_line2,
    sellerCity: data.seller_city,
    sellerState: data.seller_state,
    sellerPostalCode: data.seller_postal_code,
    sellerEmail: data.seller_email,
    sellerPhone: data.seller_phone,
    sellerWebsite: data.seller_website,
    gstEnabled: data.gst_enabled,
    gstRate: Number(data.gst_rate ?? 18),
    homeStateCode: data.home_state_code,
    hsnSac: data.hsn_sac ?? FALLBACK.hsnSac,
    currency: data.currency ?? 'INR',
    invoicePrefix: data.invoice_prefix ?? 'INV',
    paymentTermsDays: data.payment_terms_days ?? 15,
    autoIssue: data.auto_issue,
    meterUsage: data.meter_usage ?? true,
    upiVpa: data.upi_vpa,
    upiPayeeName: data.upi_payee_name,
    bankName: data.bank_name,
    bankAccountName: data.bank_account_name,
    bankAccountNumber: data.bank_account_number,
    bankIfsc: data.bank_ifsc,
    bankBranch: data.bank_branch,
    invoiceTerms: data.invoice_terms,
    invoiceNotes: data.invoice_notes,
    updatedAt: data.updated_at,
  };
}

/**
 * The rate card, with how many orders buy each line.
 *
 * The count is what makes a rate safe to change: a service nobody has bought
 * can be re-priced freely, while one on 40 orders affects nothing already
 * signed (those carry their own copy) but changes every order raised next. The
 * screen says which it is rather than leaving the operator to guess.
 */
export async function listServiceRates(): Promise<ServiceRate[]> {
  const admin = createAdminClient();

  const [{ data: rates }, { data: bought }] = await Promise.all([
    admin
      .from('platform_service_rates')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('code', { ascending: true }),
    admin.from('platform_purchase_order_services').select('service_code'),
  ]);

  const counts = new Map<string, number>();
  for (const row of bought ?? []) {
    counts.set(row.service_code, (counts.get(row.service_code) ?? 0) + 1);
  }

  return (rates ?? []).map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    kind: r.kind,
    usageMetric: r.usage_metric,
    unitLabel: r.unit_label,
    defaultRate: Number(r.default_rate ?? 0),
    includedFree: r.included_free ?? 0,
    gstRate: r.gst_rate === null ? null : Number(r.gst_rate),
    hsnSac: r.hsn_sac,
    isActive: r.is_active,
    billByDefault: r.bill_by_default,
    sortOrder: r.sort_order,
    orderCount: counts.get(r.code) ?? 0,
  }));
}

/**
 * The services one purchase order bought, with their terms resolved.
 *
 * Resolution (order override → catalogue → platform fallback) is done by
 * `platform_po_service_terms` in SQL rather than here, so the screen and the
 * generator cannot disagree about what a blank override means. The raw rows
 * are read alongside it only for the two things the resolver does not return:
 * the row id, so a line can be edited, and `is_addendum`, so a service added
 * after approval is shown as one.
 */
export async function listOrderServices(purchaseOrderId: string): Promise<OrderService[]> {
  const admin = createAdminClient();

  const [{ data: terms }, { data: rows }] = await Promise.all([
    admin.rpc('platform_po_service_terms', { p_purchase_order: purchaseOrderId }),
    admin
      .from('platform_purchase_order_services')
      .select('id, service_code, notes, is_addendum, agreed_at')
      .eq('purchase_order_id', purchaseOrderId),
  ]);

  const byCode = new Map((rows ?? []).map((r) => [r.service_code, r]));

  return (terms ?? []).flatMap((t) => {
    const row = byCode.get(t.code);
    if (!row) return [];
    return [
      {
        id: row.id,
        serviceCode: t.code,
        name: t.name,
        kind: t.kind,
        usageMetric: t.usage_metric,
        unitLabel: t.unit_label,
        rate: Number(t.rate ?? 0),
        includedFree: Number(t.included_free ?? 0),
        gstRate: Number(t.gst_rate ?? 0),
        hsnSac: t.hsn_sac,
        notes: row.notes,
        isAddendum: row.is_addendum,
        agreedAt: row.agreed_at,
      },
    ];
  });
}

/**
 * What a school actually sent in a window — the same figures the generator
 * would bill, from the same function, so a preview and an invoice agree.
 */
export async function getServiceUsage(
  schoolId: string,
  from: string,
  to: string,
): Promise<ServiceUsage[]> {
  const admin = createAdminClient();
  const { data } = await admin.rpc('platform_service_usage', {
    p_school: schoolId,
    p_from: from,
    p_to: to,
  });
  return (data ?? []).map((r) => ({ metric: r.metric, quantity: Number(r.quantity ?? 0) }));
}

/**
 * Orders that are approved and sell no metered service.
 *
 * Surfaced on the settings screen because it is the one state that looks like
 * the feature is broken when it is working correctly: 0620 deliberately does
 * NOT backfill usage services onto live orders — charging a school for
 * messages it has already sent, because a migration decided it had bought SMS,
 * is not a thing a migration may do — so those orders bill only the
 * subscription until a person adds the service.
 */
export async function countOrdersWithoutMeteredService(): Promise<number> {
  const admin = createAdminClient();

  const [{ data: orders }, { data: bought }, { data: rates }] = await Promise.all([
    admin.from('platform_purchase_orders').select('id').eq('status', 'approved'),
    admin.from('platform_purchase_order_services').select('purchase_order_id, service_code'),
    admin.from('platform_service_rates').select('code').eq('kind', 'usage'),
  ]);

  const metered = new Set((rates ?? []).map((r) => r.code));
  const hasMeter = new Set(
    (bought ?? []).filter((b) => metered.has(b.service_code)).map((b) => b.purchase_order_id),
  );

  return (orders ?? []).filter((o) => !hasMeter.has(o.id)).length;
}
