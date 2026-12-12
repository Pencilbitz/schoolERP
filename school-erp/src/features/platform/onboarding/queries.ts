import 'server-only';

import { cache } from 'react';

import { createAdminClient } from '@/lib/supabase/server';
import {
  annualValue,
  APPLICATION_DOCUMENT_LABELS,
  PURCHASE_ORDER_DOCUMENT_LABELS,
  type ApplicationDetail,
  type ApplicationFilters,
  type ApplicationRow,
  type ApplicationStatus,
  type BillingCycle,
  type OnboardingStep,
  type OnboardingSummary,
  type PurchaseOrderDetail,
  type PurchaseOrderRow,
  type PurchaseOrderStatus,
  type StoredDocument,
} from '@/features/platform/onboarding/types';
import type {
  PlatformPurchaseOrderRow,
  SchoolApplicationRow,
} from '@/types/database';

/**
 * Reads for the onboarding module.
 *
 * Every one goes through `createAdminClient`: these are platform tables, the
 * operator is a super admin, and the rows exist before any tenant does — so
 * there is no `current_school_id()` to scope them by and RLS has nothing to
 * narrow. The grant is checked by `requireModule` in the page above.
 */

/**
 * The one thing a record is waiting for.
 *
 * Derived in ONE place (here) and carried on the row, because this is the
 * sequence the whole module is about and three screens re-deriving it from four
 * nullable columns is three chances to disagree about whether a school may go
 * live.
 */
function resolveStep(
  status: ApplicationStatus,
  po: { status: PurchaseOrderStatus; schoolId: string | null } | null,
  schoolId: string | null,
): OnboardingStep {
  if (status === 'rejected' || status === 'withdrawn') return 'rejected';
  if (status === 'draft') return 'complete_details';
  if (status === 'submitted') return 'await_application_approval';

  // Approved or provisioned: the order decides.
  if (!po) return 'raise_purchase_order';
  if (po.status === 'draft' || po.status === 'submitted') {
    return po.status === 'draft' ? 'raise_purchase_order' : 'await_purchase_order_approval';
  }
  if (po.status === 'rejected') return 'raise_purchase_order';
  if (po.status === 'closed' || po.status === 'cancelled') return 'closed';
  // Approved. Either it has a code already, or making one is the next move.
  return po.schoolId ?? schoolId ? 'live' : 'create_tenant';
}

/**
 * The order that speaks for an application.
 *
 * An application can carry several over its life — a rejected first attempt, a
 * closed contract, the live one. The one that matters is the newest that is not
 * dead paper; failing that, simply the newest, so a rejected order still shows
 * its reason rather than vanishing.
 */
function leadOrder<T extends { status: PurchaseOrderStatus; createdAt: string }>(orders: T[]): T | null {
  if (orders.length === 0) return null;
  const live = orders.filter((o) => o.status === 'approved' || o.status === 'submitted' || o.status === 'draft');
  const pool = live.length > 0 ? live : orders;
  return [...pool].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

function toOrderRow(
  po: PlatformPurchaseOrderRow,
  extras: {
    applicationReference: string | null;
    schoolName: string;
    schoolCode: string | null;
    planName: string | null;
    documentCount: number;
    invoiceCount: number;
    invoicedTotal: number;
  },
): PurchaseOrderRow {
  return {
    id: po.id,
    poNumber: po.po_number ?? null,
    applicationId: po.application_id,
    applicationReference: extras.applicationReference,
    schoolId: po.school_id ?? null,
    schoolName: extras.schoolName,
    schoolCode: extras.schoolCode,
    status: po.status,
    planName: extras.planName,
    currency: po.currency ?? 'INR',
    ratePerStudent: Number(po.rate_per_student ?? 0),
    minimumStudents: Number(po.minimum_students ?? 0),
    billingCycle: (po.billing_cycle as BillingCycle) ?? 'monthly',
    firstInvoiceOn: po.first_invoice_on,
    contractStart: po.contract_start ?? null,
    contractEnd: po.contract_end ?? null,
    paymentTermsDays: Number(po.payment_terms_days ?? 15),
    estimatedStudents: po.estimated_students ?? null,
    estimatedValue: po.estimated_value === null ? null : Number(po.estimated_value),
    documentCount: extras.documentCount,
    submittedAt: po.submitted_at ?? null,
    approvedAt: po.approved_at ?? null,
    rejectionReason: po.rejection_reason ?? null,
    createdAt: po.created_at,
    invoiceCount: extras.invoiceCount,
    invoicedTotal: extras.invoicedTotal,
  };
}

/** Every application, newest first, with the order and tenant hanging off it. */
export const listApplications = cache(async (): Promise<ApplicationRow[]> => {
  const admin = createAdminClient();

  const [{ data: apps }, { data: orders }, { data: schools }, { data: plans }, { data: docs }] =
    await Promise.all([
      admin.from('school_applications').select('*').order('created_at', { ascending: false }),
      admin.from('platform_purchase_orders').select('*'),
      admin.from('schools').select('id, name, code'),
      admin.from('subscription_plans').select('id, name'),
      admin.from('school_application_documents').select('application_id'),
    ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));
  const planById = new Map((plans ?? []).map((p) => [p.id, p.name]));

  const docCount = new Map<string, number>();
  for (const d of docs ?? []) {
    docCount.set(d.application_id, (docCount.get(d.application_id) ?? 0) + 1);
  }

  const ordersByApp = new Map<string, PlatformPurchaseOrderRow[]>();
  for (const po of (orders ?? []) as PlatformPurchaseOrderRow[]) {
    const list = ordersByApp.get(po.application_id);
    if (list) list.push(po);
    else ordersByApp.set(po.application_id, [po]);
  }

  return ((apps ?? []) as SchoolApplicationRow[]).map((app): ApplicationRow => {
    const appOrders = (ordersByApp.get(app.id) ?? []).map((po) => ({
      id: po.id,
      number: po.po_number,
      status: po.status,
      schoolId: po.school_id,
      createdAt: po.created_at,
    }));
    const lead = leadOrder(appOrders);
    const school = app.school_id ? schoolById.get(app.school_id) : null;

    return {
      id: app.id,
      reference: app.reference ?? null,
      status: app.status,
      schoolName: app.school_name,
      proposedCode: app.proposed_code ?? null,
      board: app.board ?? null,
      city: app.city ?? null,
      state: app.state ?? null,
      contactName: app.contact_name ?? null,
      contactEmail: app.contact_email ?? null,
      contactPhone: app.contact_phone ?? null,
      expectedStudents: app.expected_students ?? null,
      planName: app.plan_id ? (planById.get(app.plan_id) ?? null) : null,
      documentCount: docCount.get(app.id) ?? 0,
      schoolId: app.school_id ?? null,
      schoolCode: school?.code ?? null,
      purchaseOrderId: lead?.id ?? null,
      purchaseOrderNumber: lead?.number ?? null,
      purchaseOrderStatus: lead?.status ?? null,
      submittedAt: app.submitted_at ?? null,
      reviewedAt: app.reviewed_at ?? null,
      createdAt: app.created_at,
      nextStep: resolveStep(
        app.status,
        lead ? { status: lead.status, schoolId: lead.schoolId } : null,
        app.school_id ?? null,
      ),
    };
  });
});

/** The stat strip, and the two queues an operator opens this module to clear. */
export function summariseOnboarding(rows: ApplicationRow[], orders: PurchaseOrderRow[]): OnboardingSummary {
  const contractedArr = orders
    .filter((o) => o.status === 'approved')
    .reduce((sum, o) => sum + annualValue(o, o.estimatedStudents), 0);

  return {
    total: rows.length,
    drafts: rows.filter((r) => r.nextStep === 'complete_details').length,
    awaitingApplicationApproval: rows.filter((r) => r.nextStep === 'await_application_approval').length,
    awaitingPurchaseOrderApproval: rows.filter((r) => r.nextStep === 'await_purchase_order_approval').length,
    readyToProvision: rows.filter((r) => r.nextStep === 'create_tenant').length,
    live: rows.filter((r) => r.nextStep === 'live').length,
    rejected: rows.filter((r) => r.nextStep === 'rejected').length,
    contractedArr,
  };
}

/** Pure and testable, like the billing list's filter it is modelled on. */
export function filterApplications(rows: ApplicationRow[], filters: ApplicationFilters): ApplicationRow[] {
  let out = rows;

  const q = filters.q?.trim().toLowerCase();
  if (q) {
    out = out.filter((r) =>
      [r.schoolName, r.reference, r.proposedCode, r.schoolCode, r.city, r.contactName, r.contactEmail, r.purchaseOrderNumber]
        .some((field) => field?.toLowerCase().includes(q)),
    );
  }
  if (filters.status && filters.status !== 'all') {
    out = out.filter((r) => r.status === filters.status);
  }
  if (filters.step && filters.step !== 'all') {
    out = out.filter((r) => r.nextStep === filters.step);
  }

  switch (filters.sort) {
    case 'school':
      return [...out].sort((a, b) => a.schoolName.localeCompare(b.schoolName));
    case 'students':
      return [...out].sort((a, b) => (b.expectedStudents ?? 0) - (a.expectedStudents ?? 0));
    case 'oldest':
      return [...out].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    default:
      return out;
  }
}

/** The names behind `submitted_by` and friends, in one read. */
async function namesFor(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return new Map();
  const admin = createAdminClient();
  const { data } = await admin.from('profiles').select('id, full_name, email').in('id', wanted);
  return new Map((data ?? []).map((p) => [p.id, p.full_name ?? p.email ?? 'Unknown']));
}

function toDocument(
  row: {
    id: string;
    kind: string;
    label: string;
    storage_path: string;
    mime_type: string | null;
    size_bytes: number | null;
    uploaded_at: string;
    uploaded_by: string | null;
  },
  labels: Record<string, string>,
  names: Map<string, string>,
): StoredDocument {
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: labels[row.kind] ?? 'Document',
    label: row.label,
    storagePath: row.storage_path,
    mimeType: row.mime_type ?? null,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    uploadedAt: row.uploaded_at,
    uploadedByName: row.uploaded_by ? (names.get(row.uploaded_by) ?? null) : null,
  };
}

export const getApplication = cache(async (id: string): Promise<ApplicationDetail | null> => {
  const admin = createAdminClient();

  const { data: app } = await admin.from('school_applications').select('*').eq('id', id).maybeSingle();
  if (!app) return null;
  const application = app as SchoolApplicationRow;

  const [{ data: docs }, { data: orders }, { data: school }, { data: plan }] = await Promise.all([
    admin
      .from('school_application_documents')
      .select('*')
      .eq('application_id', id)
      .order('uploaded_at', { ascending: false }),
    admin
      .from('platform_purchase_orders')
      .select('*')
      .eq('application_id', id)
      .order('created_at', { ascending: false }),
    application.school_id
      ? admin.from('schools').select('id, name, code').eq('id', application.school_id).maybeSingle()
      : Promise.resolve({ data: null }),
    application.plan_id
      ? admin.from('subscription_plans').select('id, name').eq('id', application.plan_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const orderRows = (orders ?? []) as PlatformPurchaseOrderRow[];
  const orderIds = orderRows.map((o) => o.id);

  const [{ data: orderDocs }, { data: orderInvoices }, names] = await Promise.all([
    orderIds.length
      ? admin.from('platform_purchase_order_documents').select('purchase_order_id').in('purchase_order_id', orderIds)
      : Promise.resolve({ data: [] as { purchase_order_id: string }[] }),
    orderIds.length
      ? admin
          .from('billing_invoices')
          .select('purchase_order_id, total, status')
          .in('purchase_order_id', orderIds)
      : Promise.resolve({ data: [] as { purchase_order_id: string | null; total: number; status: string }[] }),
    namesFor([
      application.submitted_by,
      application.reviewed_by,
      ...(docs ?? []).map((d) => d.uploaded_by),
    ]),
  ]);

  const orderDocCount = new Map<string, number>();
  for (const d of orderDocs ?? []) {
    orderDocCount.set(d.purchase_order_id, (orderDocCount.get(d.purchase_order_id) ?? 0) + 1);
  }
  const invoiceStats = new Map<string, { count: number; total: number }>();
  for (const inv of orderInvoices ?? []) {
    if (!inv.purchase_order_id) continue;
    // A withdrawn or void invoice is not a billing record; counting it would
    // overstate what the order has actually produced.
    if (inv.status === 'rejected' || inv.status === 'void') continue;
    const stat = invoiceStats.get(inv.purchase_order_id) ?? { count: 0, total: 0 };
    stat.count += 1;
    stat.total += Number(inv.total ?? 0);
    invoiceStats.set(inv.purchase_order_id, stat);
  }

  const purchaseOrders = orderRows.map((po) =>
    toOrderRow(po, {
      applicationReference: application.reference ?? null,
      schoolName: school?.name ?? application.school_name,
      schoolCode: school?.code ?? null,
      planName: plan?.name ?? null,
      documentCount: orderDocCount.get(po.id) ?? 0,
      invoiceCount: invoiceStats.get(po.id)?.count ?? 0,
      invoicedTotal: invoiceStats.get(po.id)?.total ?? 0,
    }),
  );

  const lead = leadOrder(purchaseOrders);

  return {
    id: application.id,
    reference: application.reference ?? null,
    status: application.status,
    schoolName: application.school_name,
    proposedCode: application.proposed_code ?? null,
    board: application.board ?? null,
    city: application.city ?? null,
    state: application.state ?? null,
    contactName: application.contact_name ?? null,
    contactEmail: application.contact_email ?? null,
    contactPhone: application.contact_phone ?? null,
    expectedStudents: application.expected_students ?? null,
    planName: plan?.name ?? null,
    documentCount: (docs ?? []).length,
    schoolId: application.school_id ?? null,
    schoolCode: school?.code ?? null,
    purchaseOrderId: lead?.id ?? null,
    purchaseOrderNumber: lead?.poNumber ?? null,
    purchaseOrderStatus: lead?.status ?? null,
    submittedAt: application.submitted_at ?? null,
    reviewedAt: application.reviewed_at ?? null,
    createdAt: application.created_at,
    nextStep: resolveStep(
      application.status,
      lead ? { status: lead.status, schoolId: lead.schoolId } : null,
      application.school_id ?? null,
    ),

    subdomain: application.subdomain ?? null,
    boards: application.boards ?? [],
    addressLine1: application.address_line1 ?? null,
    addressLine2: application.address_line2 ?? null,
    stateCode: application.state_code ?? null,
    postalCode: application.postal_code ?? null,
    country: application.country ?? 'IN',
    principalName: application.principal_name ?? null,
    contactDesignation: application.contact_designation ?? null,
    website: application.website ?? null,
    legalName: application.legal_name ?? null,
    gstin: application.gstin ?? null,
    pan: application.pan ?? null,
    billingEmail: application.billing_email ?? null,
    expectedStaff: application.expected_staff ?? null,
    academicYear: application.academic_year ?? null,
    planId: application.plan_id ?? null,
    notes: application.notes ?? null,
    reviewNote: application.review_note ?? null,
    submittedByName: application.submitted_by ? (names.get(application.submitted_by) ?? null) : null,
    reviewedByName: application.reviewed_by ? (names.get(application.reviewed_by) ?? null) : null,
    provisionedAt: application.provisioned_at ?? null,
    documents: (docs ?? []).map((d) => toDocument(d, APPLICATION_DOCUMENT_LABELS, names)),
    purchaseOrders,
  };
});

/** Every purchase order, newest first. */
export const listPurchaseOrders = cache(async (): Promise<PurchaseOrderRow[]> => {
  const admin = createAdminClient();

  const [{ data: orders }, { data: apps }, { data: schools }, { data: plans }, { data: docs }, { data: invoices }] =
    await Promise.all([
      admin.from('platform_purchase_orders').select('*').order('created_at', { ascending: false }),
      admin.from('school_applications').select('id, reference, school_name'),
      admin.from('schools').select('id, name, code'),
      admin.from('subscription_plans').select('id, name'),
      admin.from('platform_purchase_order_documents').select('purchase_order_id'),
      admin.from('billing_invoices').select('purchase_order_id, total, status'),
    ]);

  const appById = new Map((apps ?? []).map((a) => [a.id, a]));
  const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));
  const planById = new Map((plans ?? []).map((p) => [p.id, p.name]));

  const docCount = new Map<string, number>();
  for (const d of docs ?? []) {
    docCount.set(d.purchase_order_id, (docCount.get(d.purchase_order_id) ?? 0) + 1);
  }
  const invoiceStats = new Map<string, { count: number; total: number }>();
  for (const inv of invoices ?? []) {
    if (!inv.purchase_order_id || inv.status === 'rejected' || inv.status === 'void') continue;
    const stat = invoiceStats.get(inv.purchase_order_id) ?? { count: 0, total: 0 };
    stat.count += 1;
    stat.total += Number(inv.total ?? 0);
    invoiceStats.set(inv.purchase_order_id, stat);
  }

  return ((orders ?? []) as PlatformPurchaseOrderRow[]).map((po) => {
    const app = appById.get(po.application_id);
    const school = po.school_id ? schoolById.get(po.school_id) : null;
    return toOrderRow(po, {
      applicationReference: app?.reference ?? null,
      schoolName: school?.name ?? app?.school_name ?? 'Unknown school',
      schoolCode: school?.code ?? null,
      planName: po.plan_id ? (planById.get(po.plan_id) ?? null) : null,
      documentCount: docCount.get(po.id) ?? 0,
      invoiceCount: invoiceStats.get(po.id)?.count ?? 0,
      invoicedTotal: invoiceStats.get(po.id)?.total ?? 0,
    });
  });
});

export const getPurchaseOrder = cache(async (id: string): Promise<PurchaseOrderDetail | null> => {
  const admin = createAdminClient();

  const { data: row } = await admin.from('platform_purchase_orders').select('*').eq('id', id).maybeSingle();
  if (!row) return null;
  const po = row as PlatformPurchaseOrderRow;

  const [{ data: app }, { data: docs }, { data: invoices }, { data: plan }] = await Promise.all([
    admin
      .from('school_applications')
      .select('id, reference, school_name, expected_students')
      .eq('id', po.application_id)
      .maybeSingle(),
    admin
      .from('platform_purchase_order_documents')
      .select('*')
      .eq('purchase_order_id', id)
      .order('uploaded_at', { ascending: false }),
    admin.from('billing_invoices').select('total, status').eq('purchase_order_id', id),
    po.plan_id
      ? admin.from('subscription_plans').select('id, name').eq('id', po.plan_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const [{ data: school }, { count: activeStudents }, names] = await Promise.all([
    po.school_id
      ? admin.from('schools').select('id, name, code').eq('id', po.school_id).maybeSingle()
      : Promise.resolve({ data: null }),
    po.school_id
      ? admin
          .from('students')
          .select('id', { count: 'exact', head: true })
          .eq('school_id', po.school_id)
          .eq('status', 'active')
      : Promise.resolve({ count: null }),
    namesFor([po.submitted_by, po.approved_by, ...(docs ?? []).map((d) => d.uploaded_by)]),
  ]);

  const live = (invoices ?? []).filter((i) => i.status !== 'rejected' && i.status !== 'void');

  const base = toOrderRow(po, {
    applicationReference: app?.reference ?? null,
    schoolName: school?.name ?? app?.school_name ?? 'Unknown school',
    schoolCode: school?.code ?? null,
    planName: plan?.name ?? null,
    documentCount: (docs ?? []).length,
    invoiceCount: live.length,
    invoicedTotal: live.reduce((sum, i) => sum + Number(i.total ?? 0), 0),
  });

  return {
    ...base,
    planId: po.plan_id ?? null,
    terms: po.terms ?? null,
    notes: po.notes ?? null,
    submittedByName: po.submitted_by ? (names.get(po.submitted_by) ?? null) : null,
    approvedByName: po.approved_by ? (names.get(po.approved_by) ?? null) : null,
    documents: (docs ?? []).map((d) => toDocument(d, PURCHASE_ORDER_DOCUMENT_LABELS, names)),
    activeStudents: activeStudents ?? null,
    partnerId: po.partner_id ?? null,
    commissionKind: po.commission_kind ?? null,
    commissionValue: po.commission_value === null ? null : Number(po.commission_value),
    commissionPeriods: po.commission_periods ?? null,
    commissionNote: po.commission_note ?? null,
  };
});

/**
 * A short-lived link to a stored document.
 *
 * The bucket is private and its RLS lets only a super admin read it, so a bare
 * path is useless to the browser. Ten minutes is long enough to open a scan and
 * short enough that a link pasted into a chat is dead before it is read.
 */
export async function signDocumentUrl(storagePath: string): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin.storage.from('platform-docs').createSignedUrl(storagePath, 600);
  return data?.signedUrl ?? null;
}

/** How many invoices are sitting in the approval queue — drawn as a badge. */
export const countInvoicesAwaitingApproval = cache(async (): Promise<number> => {
  const admin = createAdminClient();
  const { count } = await admin
    .from('billing_invoices')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending_approval');
  return count ?? 0;
});
