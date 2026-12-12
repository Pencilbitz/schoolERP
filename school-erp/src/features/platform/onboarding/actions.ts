'use server';

import { randomUUID } from 'node:crypto';

import { revalidatePath } from 'next/cache';

import { describeError, fail, failed, invalid, ok, refusal, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import { subdomainFromCode } from '@/lib/tenant-host';
import { addTenantDomain } from '@/lib/vercel-domains';
import { ensureStaffRecordForProfile } from '@/features/staff/provision';
import { RESERVED_SUBDOMAINS } from '@/features/platform/tenants/schema';
import {
  applicationIdSchema,
  attachApplicationDocumentSchema,
  attachPurchaseOrderDocumentSchema,
  createApplicationSchema,
  createPurchaseOrderSchema,
  documentIdSchema,
  generatePoInvoicesSchema,
  MAX_DOCUMENT_BYTES,
  provisionFromApplicationSchema,
  purchaseOrderIdSchema,
  reviewApplicationSchema,
  reviewInvoiceSchema,
  reviewPurchaseOrderSchema,
  updateApplicationSchema,
  updatePurchaseOrderSchema,
} from '@/features/platform/onboarding/schema';
import { cycleCharge, CYCLES_PER_YEAR, type BillingCycle } from '@/features/platform/onboarding/types';

/**
 * The onboarding sequence, as server actions.
 *
 * ── Where the rules actually live ─────────────────────────────────────────
 * Not here. Every decision in this file — is this application complete, may a
 * purchase order be raised against it, may this school code be created, may
 * this invoice be issued — is enforced by a SECURITY DEFINER function in
 * migration 0588, and these actions call it. That is deliberate: the same rules
 * have to hold for a row written by a script, a backfill or a future API, and a
 * guard that lives in a React server action holds for exactly one caller.
 *
 * What this layer adds is the half the database cannot do: checking the
 * operator's grant, creating the `auth.users` row (which cannot join a database
 * transaction), and turning a refusal into a sentence on a screen.
 *
 * ── Reading the refusal ───────────────────────────────────────────────────
 * `failed()` runs the Postgres error through `describeError`, which keeps the
 * sentence a RAISE EXCEPTION wrote and strips its `EO_…:` tag. Without that the
 * operator gets "Something went wrong" for a refusal the database explained
 * perfectly well.
 */

function revalidateOnboarding(applicationId?: string, purchaseOrderId?: string) {
  revalidatePath('/master/onboarding');
  revalidatePath('/master/onboarding/purchase-orders');
  revalidatePath('/master/tenants');
  revalidatePath('/master/billing');
  if (applicationId) revalidatePath(`/master/onboarding/${applicationId}`);
  if (purchaseOrderId) revalidatePath(`/master/onboarding/purchase-orders/${purchaseOrderId}`);
}

/** Blank strings from a form are absent values, not empty ones. */
function nullIfBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

type ApplicationFields = ReturnType<typeof createApplicationSchema.parse>;

function applicationColumns(input: ApplicationFields) {
  return {
    school_name: input.schoolName,
    proposed_code: nullIfBlank(input.proposedCode),
    board: nullIfBlank(input.board),
    subdomain: nullIfBlank(input.subdomain),
    address_line1: nullIfBlank(input.addressLine1),
    address_line2: nullIfBlank(input.addressLine2),
    city: nullIfBlank(input.city),
    state: nullIfBlank(input.state),
    state_code: nullIfBlank(input.stateCode),
    postal_code: nullIfBlank(input.postalCode),
    principal_name: nullIfBlank(input.principalName),
    contact_name: nullIfBlank(input.contactName),
    contact_designation: nullIfBlank(input.contactDesignation),
    contact_email: nullIfBlank(input.contactEmail),
    contact_phone: nullIfBlank(input.contactPhone),
    website: nullIfBlank(input.website),
    legal_name: nullIfBlank(input.legalName),
    gstin: nullIfBlank(input.gstin),
    pan: nullIfBlank(input.pan),
    billing_email: nullIfBlank(input.billingEmail),
    expected_students: input.expectedStudents ?? null,
    expected_staff: input.expectedStaff ?? null,
    academic_year: nullIfBlank(input.academicYear),
    plan_id: nullIfBlank(input.planId),
    notes: nullIfBlank(input.notes),
  };
}

/* -------------------------------------------------------------------------- */
/* The application                                                            */
/* -------------------------------------------------------------------------- */

export async function createApplication(
  input: unknown,
): Promise<ActionResult<{ applicationId: string }>> {
  const parsed = createApplicationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('tenants', 'create');
  } catch {
    return fail('You do not have permission to start a school application.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from('school_applications')
    .insert({ ...applicationColumns(parsed.data), status: 'draft', created_by: operator.operatorId })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') {
      return fail(`The code “${parsed.data.proposedCode}” is already proposed on another application.`, {
        proposedCode: ['Already proposed elsewhere.'],
      });
    }
    return failed(error, { action: 'createApplication', table: 'school_applications' });
  }

  revalidateOnboarding();
  return ok({ applicationId: data.id });
}

/**
 * Edit an application that has not yet been decided.
 *
 * A SUBMITTED application is editable on purpose: the approver's first move is
 * often "fix the GSTIN and resubmit", and forcing a withdraw-and-rekey to
 * correct a typo is how a queue stops being used. An APPROVED one is not —
 * the details are what was approved, and a purchase order has been priced
 * against the roll on it.
 */
export async function updateApplication(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateApplicationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'edit');
  } catch {
    return fail('You do not have permission to edit a school application.');
  }

  const admin = createAdminClient();
  const { applicationId, ...fields } = parsed.data;

  const { data: current } = await admin
    .from('school_applications')
    .select('status')
    .eq('id', applicationId)
    .maybeSingle();
  if (!current) return fail('That application no longer exists.');
  if (!['draft', 'submitted', 'rejected'].includes(current.status)) {
    return fail('An approved application cannot be edited — its details are what was approved.');
  }

  const { error } = await admin
    .from('school_applications')
    .update(applicationColumns(fields as ApplicationFields))
    .eq('id', applicationId);

  if (error) {
    if (error.code === '23505') {
      return fail('That school code is already proposed on another application.', {
        proposedCode: ['Already proposed elsewhere.'],
      });
    }
    return failed(error, { action: 'updateApplication', table: 'school_applications' });
  }

  revalidateOnboarding(applicationId);
  return ok(null);
}

/** Send it for approval. The completeness check is the database's. */
export async function submitApplication(
  input: unknown,
): Promise<ActionResult<{ reference: string }>> {
  const parsed = applicationIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('tenants', 'edit');
  } catch {
    return fail('You do not have permission to submit a school application.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('submit_school_application', {
    p_application: parsed.data.applicationId,
    p_actor: operator.operatorId,
  });
  if (error) return failed(error, { action: 'submitApplication' });

  revalidateOnboarding(parsed.data.applicationId);
  return ok({ reference: String(data) });
}

/**
 * Approve or reject it.
 *
 * Gated on `tenants.approve`, which the matrix gives to the owner and the
 * platform admin and to nobody else — so the person who keys an application is
 * not automatically the person who waves it through.
 */
export async function reviewApplication(input: unknown): Promise<ActionResult<null>> {
  const parsed = reviewApplicationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('tenants', 'approve');
  } catch {
    return fail('You do not have permission to approve a school application.');
  }

  const admin = createAdminClient();
  const { error } = await admin.rpc('review_school_application', {
    p_application: parsed.data.applicationId,
    p_approve: parsed.data.approve,
    p_note: nullIfBlank(parsed.data.note),
    p_actor: operator.operatorId,
  });
  if (error) return failed(error, { action: 'reviewApplication' });

  revalidateOnboarding(parsed.data.applicationId);
  return ok(null);
}

/** Withdraw an application that is not going anywhere. */
export async function withdrawApplication(input: unknown): Promise<ActionResult<null>> {
  const parsed = applicationIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'edit');
  } catch {
    return fail('You do not have permission to withdraw a school application.');
  }

  const admin = createAdminClient();
  const { data: current } = await admin
    .from('school_applications')
    .select('status, school_id')
    .eq('id', parsed.data.applicationId)
    .maybeSingle();
  if (!current) return fail('That application no longer exists.');
  if (current.school_id) {
    return fail('This application already has a live school behind it — close its purchase order instead.');
  }

  const { error } = await admin
    .from('school_applications')
    .update({ status: 'withdrawn' })
    .eq('id', parsed.data.applicationId);
  if (error) return failed(error, { action: 'withdrawApplication', table: 'school_applications' });

  revalidateOnboarding(parsed.data.applicationId);
  return ok(null);
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                  */
/* -------------------------------------------------------------------------- */

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot > name.length - 8 ? name.slice(dot).toLowerCase() : '';
}

/**
 * Attach a scan to an application or an order.
 *
 * The object is named with a uuid, never with the uploaded filename: a name
 * from the operator's desktop can carry a path separator, a leading dot or a
 * hundred characters of Hindi, and the readable label is a column anyway.
 *
 * Upload first, row second. The other order leaves a row pointing at bytes that
 * never arrived — a document the approver is told exists and cannot open. This
 * order can leave an orphaned object, which costs a few kilobytes and is
 * invisible; it is the cheaper of the two failures.
 */
async function attachDocument(
  formData: FormData,
  target: { kind: 'application'; id: string } | { kind: 'purchase_order'; id: string },
  docKind: string,
  label: string,
  operatorId: string,
): Promise<ActionResult<null>> {
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return fail('Choose a file to upload.');
  if (file.size > MAX_DOCUMENT_BYTES) {
    return fail('That file is larger than 25 MB. Please upload a smaller copy.');
  }

  const admin = createAdminClient();
  const folder = target.kind === 'application' ? 'applications' : 'purchase-orders';
  const path = `${folder}/${target.id}/${randomUUID()}${extensionOf(file.name)}`;

  const { error: uploadError } = await admin.storage
    .from('platform-docs')
    .upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
  if (uploadError) return failed(uploadError, { action: 'attachDocument' });

  const row = {
    kind: docKind,
    label,
    storage_path: path,
    mime_type: file.type || null,
    size_bytes: file.size,
    uploaded_by: operatorId,
  };

  const { error } =
    target.kind === 'application'
      ? await admin.from('school_application_documents').insert({ ...row, application_id: target.id })
      : await admin.from('platform_purchase_order_documents').insert({ ...row, purchase_order_id: target.id });

  if (error) {
    // Put the bucket back: nobody should be told a document is attached when
    // the row that names it failed to write.
    await admin.storage.from('platform-docs').remove([path]);
    return failed(error, { action: 'attachDocument' });
  }

  return ok(null);
}

export async function attachApplicationDocument(formData: FormData): Promise<ActionResult<null>> {
  const parsed = attachApplicationDocumentSchema.safeParse({
    applicationId: String(formData.get('applicationId') ?? ''),
    kind: String(formData.get('kind') ?? 'other'),
    label: String(formData.get('label') ?? ''),
  });
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('tenants', 'edit');
  } catch {
    return fail('You do not have permission to attach documents to an application.');
  }

  const result = await attachDocument(
    formData,
    { kind: 'application', id: parsed.data.applicationId },
    parsed.data.kind,
    parsed.data.label,
    operator.operatorId,
  );
  if (result.ok) revalidateOnboarding(parsed.data.applicationId);
  return result;
}

export async function attachPurchaseOrderDocument(formData: FormData): Promise<ActionResult<null>> {
  const parsed = attachPurchaseOrderDocumentSchema.safeParse({
    purchaseOrderId: String(formData.get('purchaseOrderId') ?? ''),
    kind: String(formData.get('kind') ?? 'other'),
    label: String(formData.get('label') ?? ''),
  });
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to attach documents to a purchase order.');
  }

  const result = await attachDocument(
    formData,
    { kind: 'purchase_order', id: parsed.data.purchaseOrderId },
    parsed.data.kind,
    parsed.data.label,
    operator.operatorId,
  );
  if (result.ok) revalidateOnboarding(undefined, parsed.data.purchaseOrderId);
  return result;
}

/** A ten-minute link to a private object, minted on demand. */
export async function getDocumentLink(input: unknown): Promise<ActionResult<{ url: string }>> {
  const parsed = documentIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'view');
  } catch {
    return fail('You do not have permission to open this document.');
  }

  const admin = createAdminClient();
  const [{ data: appDoc }, { data: poDoc }] = await Promise.all([
    admin.from('school_application_documents').select('storage_path').eq('id', parsed.data.documentId).maybeSingle(),
    admin
      .from('platform_purchase_order_documents')
      .select('storage_path')
      .eq('id', parsed.data.documentId)
      .maybeSingle(),
  ]);

  const path = appDoc?.storage_path ?? poDoc?.storage_path;
  if (!path) return fail('That document no longer exists.');

  const { data, error } = await admin.storage.from('platform-docs').createSignedUrl(path, 600);
  if (error || !data?.signedUrl) return failed(error, { action: 'getDocumentLink' });

  return ok({ url: data.signedUrl });
}

export async function removeDocument(input: unknown): Promise<ActionResult<null>> {
  const parsed = documentIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'edit');
  } catch {
    return fail('You do not have permission to remove this document.');
  }

  const admin = createAdminClient();
  const { data: appDoc } = await admin
    .from('school_application_documents')
    .select('id, application_id, storage_path')
    .eq('id', parsed.data.documentId)
    .maybeSingle();

  if (appDoc) {
    const { data: app } = await admin
      .from('school_applications')
      .select('status')
      .eq('id', appDoc.application_id)
      .maybeSingle();
    if (app && !['draft', 'submitted', 'rejected'].includes(app.status)) {
      return fail('An approved application’s documents are part of the record and cannot be removed.');
    }
    const { error } = await admin.from('school_application_documents').delete().eq('id', appDoc.id);
    if (error) return failed(error, { action: 'removeDocument' });
    await admin.storage.from('platform-docs').remove([appDoc.storage_path]);
    revalidateOnboarding(appDoc.application_id);
    return ok(null);
  }

  const { data: poDoc } = await admin
    .from('platform_purchase_order_documents')
    .select('id, purchase_order_id, storage_path')
    .eq('id', parsed.data.documentId)
    .maybeSingle();
  if (!poDoc) return fail('That document no longer exists.');

  const { data: po } = await admin
    .from('platform_purchase_orders')
    .select('status')
    .eq('id', poDoc.purchase_order_id)
    .maybeSingle();
  if (po && !['draft', 'submitted', 'rejected'].includes(po.status)) {
    return fail('An approved purchase order’s documents are part of the record and cannot be removed.');
  }

  const { error } = await admin.from('platform_purchase_order_documents').delete().eq('id', poDoc.id);
  if (error) return failed(error, { action: 'removeDocument' });
  await admin.storage.from('platform-docs').remove([poDoc.storage_path]);
  revalidateOnboarding(undefined, poDoc.purchase_order_id);
  return ok(null);
}

/* -------------------------------------------------------------------------- */
/* The purchase order                                                         */
/* -------------------------------------------------------------------------- */

type OrderFields = Omit<ReturnType<typeof createPurchaseOrderSchema.parse>, 'applicationId'>;

/**
 * What the order is expected to be worth.
 *
 * Indicative, and stored as such: the real figure is whatever the roll turns
 * out to be, invoice by invoice. It is computed from the estimated roll (or the
 * minimum, if no estimate was given) over the contract term, or over a year if
 * the term is open-ended — which is the number a finance review actually asks
 * for when it says "how big is this account".
 */
function estimateValue(fields: OrderFields): number {
  const roll = fields.estimatedStudents ?? fields.minimumStudents ?? 0;
  const { amount } = cycleCharge(fields.ratePerStudent, fields.minimumStudents ?? 0, roll);

  const cycle = fields.billingCycle as BillingCycle;
  if (!fields.contractStart || !fields.contractEnd) {
    return Math.round(amount * CYCLES_PER_YEAR[cycle] * 100) / 100;
  }

  const start = new Date(`${fields.contractStart}T00:00:00Z`);
  const end = new Date(`${fields.contractEnd}T00:00:00Z`);
  const months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth()) + 1;
  const monthsPerCycle = cycle === 'monthly' ? 1 : cycle === 'half_yearly' ? 6 : 12;
  const cycles = Math.max(1, Math.ceil(months / monthsPerCycle));
  return Math.round(amount * cycles * 100) / 100;
}

function orderColumns(fields: OrderFields) {
  return {
    plan_id: nullIfBlank(fields.planId),
    rate_per_student: fields.ratePerStudent,
    minimum_students: fields.minimumStudents ?? 0,
    billing_cycle: fields.billingCycle,
    first_invoice_on: fields.firstInvoiceOn,
    contract_start: nullIfBlank(fields.contractStart),
    contract_end: nullIfBlank(fields.contractEnd),
    payment_terms_days: fields.paymentTermsDays ?? 15,
    estimated_students: fields.estimatedStudents ?? null,
    estimated_value: estimateValue(fields),
    terms: nullIfBlank(fields.terms),
    notes: nullIfBlank(fields.notes),
  };
}

export async function createPurchaseOrder(
  input: unknown,
): Promise<ActionResult<{ purchaseOrderId: string }>> {
  const parsed = createPurchaseOrderSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('subscriptions', 'create');
  } catch {
    return fail('You do not have permission to raise a purchase order.');
  }

  const { applicationId, ...fields } = parsed.data;
  const admin = createAdminClient();

  const { data, error } = await admin
    .from('platform_purchase_orders')
    .insert({
      application_id: applicationId,
      status: 'draft',
      created_by: operator.operatorId,
      ...orderColumns(fields),
    })
    .select('id')
    .single();

  // The "application must be approved" refusal arrives here, from the trigger.
  if (error) return failed(error, { action: 'createPurchaseOrder', table: 'platform_purchase_orders' });

  /*
    Copy the rate card onto the new order (0620 §8).

    Deliberately NOT fatal. The order is already saved and correct without its
    service lines — it sells seats, which is the whole of what an order sold
    before 0620 — and the operator can add any service on the order screen. So
    a failure here must not turn a saved order into an error message that sends
    somebody back to re-key the form, which is how the same order gets raised
    twice. The services that could not be copied are visible by their absence,
    on a screen that says in as many words when an order sells nothing metered.
  */
  await admin.rpc('platform_po_seed_services', { p_purchase_order: data.id });

  revalidateOnboarding(applicationId, data.id);
  return ok({ purchaseOrderId: data.id });
}

/** Re-price a draft. An approved order is frozen by the database. */
export async function updatePurchaseOrder(input: unknown): Promise<ActionResult<null>> {
  const parsed = updatePurchaseOrderSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to edit a purchase order.');
  }

  const { purchaseOrderId, ...fields } = parsed.data;
  const admin = createAdminClient();

  const { data: current } = await admin
    .from('platform_purchase_orders')
    .select('status')
    .eq('id', purchaseOrderId)
    .maybeSingle();
  if (!current) return fail('That purchase order no longer exists.');
  if (!['draft', 'submitted', 'rejected'].includes(current.status)) {
    return fail('An approved purchase order cannot be re-priced — close it and raise a new one.');
  }

  const { error } = await admin
    .from('platform_purchase_orders')
    .update(orderColumns(fields as OrderFields))
    .eq('id', purchaseOrderId);
  if (error) return failed(error, { action: 'updatePurchaseOrder', table: 'platform_purchase_orders' });

  revalidateOnboarding(undefined, purchaseOrderId);
  return ok(null);
}

export async function submitPurchaseOrder(input: unknown): Promise<ActionResult<null>> {
  const parsed = purchaseOrderIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('subscriptions', 'edit');
  } catch {
    return fail('You do not have permission to submit a purchase order.');
  }

  const admin = createAdminClient();

  const { data: po } = await admin
    .from('platform_purchase_orders')
    .select('id, status, rate_per_student')
    .eq('id', parsed.data.purchaseOrderId)
    .maybeSingle();
  if (!po) return fail('That purchase order no longer exists.');
  if (!['draft', 'rejected'].includes(po.status)) {
    return fail('This purchase order has already been submitted.');
  }
  if (Number(po.rate_per_student) <= 0) {
    return fail('Set a rate per student before submitting — it is what the invoices are built from.');
  }

  // A signed order is the point of the step: approving one with nothing
  // attached is approving a conversation.
  const { count } = await admin
    .from('platform_purchase_order_documents')
    .select('id', { count: 'exact', head: true })
    .eq('purchase_order_id', po.id);
  if ((count ?? 0) === 0) {
    return fail('Attach the signed purchase order or agreement before submitting it for approval.');
  }

  const { error } = await admin
    .from('platform_purchase_orders')
    .update({
      status: 'submitted',
      submitted_by: operator.operatorId,
      submitted_at: new Date().toISOString(),
      rejected_at: null,
      rejection_reason: null,
    })
    .eq('id', po.id);
  if (error) return failed(error, { action: 'submitPurchaseOrder', table: 'platform_purchase_orders' });

  revalidateOnboarding(undefined, po.id);
  return ok(null);
}

/**
 * Approve or reject the commercials.
 *
 * Approving mints the PO number and is the gate the whole module exists for:
 * from this moment the school code may be created, and the generator will cut
 * an invoice for every service period from `first_invoice_on` onwards.
 */
export async function reviewPurchaseOrder(
  input: unknown,
): Promise<ActionResult<{ poNumber: string | null }>> {
  const parsed = reviewPurchaseOrderSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('subscriptions', 'approve');
  } catch {
    return fail('You do not have permission to approve a purchase order.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('review_purchase_order', {
    p_po: parsed.data.purchaseOrderId,
    p_approve: parsed.data.approve,
    p_note: nullIfBlank(parsed.data.note),
    p_actor: operator.operatorId,
  });
  if (error) return failed(error, { action: 'reviewPurchaseOrder' });

  revalidateOnboarding(undefined, parsed.data.purchaseOrderId);
  return ok({ poNumber: data ? String(data) : null });
}

/**
 * Close an order — and switch off the school code tagged to it.
 *
 * The two halves are one decision: an order is the authority to bill, and a
 * school nobody is billing should not still be serving logins. Issued invoices
 * are left standing, because closing a contract does not forgive a debt.
 *
 * There is no re-open. Continuing with the customer means a new order, and the
 * database's one-code-per-order index means that order will carry a new code.
 */
export async function closePurchaseOrder(input: unknown): Promise<ActionResult<null>> {
  const parsed = reviewPurchaseOrderSchema
    .safeParse({ ...(input as object), approve: false });
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('subscriptions', 'approve');
  } catch {
    return fail('You do not have permission to close a purchase order.');
  }

  const cancel = Boolean((input as { cancel?: boolean }).cancel);
  const admin = createAdminClient();

  const { error } = await admin.rpc('close_purchase_order', {
    p_po: parsed.data.purchaseOrderId,
    p_cancel: cancel,
    p_reason: nullIfBlank(parsed.data.note),
    p_actor: operator.operatorId,
  });
  if (error) return failed(error, { action: 'closePurchaseOrder' });

  revalidateOnboarding(undefined, parsed.data.purchaseOrderId);
  return ok(null);
}

/* -------------------------------------------------------------------------- */
/* The gate: creating the school code                                         */
/* -------------------------------------------------------------------------- */

/**
 * Create the tenant, from paperwork that has been approved twice.
 *
 * ── What makes this different from the old "New tenant" form ──────────────
 * Nothing about the school is typed here. The name, address, board, GSTIN,
 * place of supply and billing contact were keyed on the application, checked by
 * one person and approved by another; retyping any of it at this point would be
 * a chance to disagree with what was approved. The form asks for two things
 * only: the code (confirmed, because it becomes permanent here) and the
 * administrator's login — and the password is asked for NOW rather than stored
 * on the application, because a password that sat in a table for three weeks
 * waiting for a signature is a password that has leaked.
 *
 * ── The gate ──────────────────────────────────────────────────────────────
 * `assert_application_provisionable` is the first call, not a check inside the
 * form. It raises a sentence naming which of the two approvals is missing, and
 * returns the order the new code will be tagged to.
 *
 * ── Why the compensation is manual ────────────────────────────────────────
 * `auth.users` cannot join our transaction. Any failure after the auth user is
 * created tears the whole tenant back down, rather than leaving a school nobody
 * can sign in to — the same reasoning, and the same order, as the tenants
 * module's own provisioning.
 */
export async function provisionFromApplication(
  input: unknown,
): Promise<ActionResult<{ tenantId: string; adminId: string }>> {
  const parsed = provisionFromApplicationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('tenants', 'create');
  } catch {
    return fail('You do not have permission to create a school code.');
  }

  const { applicationId, schoolCode, subdomain, adminName, adminEmail, adminPassword } = parsed.data;
  const admin = createAdminClient();

  // 1. The gate. Refuses with the sentence naming the missing approval.
  const { data: purchaseOrderId, error: gateError } = await admin.rpc(
    'assert_application_provisionable',
    { p_application: applicationId },
  );
  if (gateError) return failed(gateError, { action: 'provisionFromApplication' });

  const { data: app } = await admin
    .from('school_applications')
    .select('*')
    .eq('id', applicationId)
    .maybeSingle();
  if (!app) return fail('That application no longer exists.');

  if (subdomain && (RESERVED_SUBDOMAINS as readonly string[]).includes(subdomain)) {
    return fail('That subdomain is reserved.', { subdomain: ['That subdomain is reserved.'] });
  }

  const { data: order } = await admin
    .from('platform_purchase_orders')
    .select('*')
    .eq('id', String(purchaseOrderId))
    .maybeSingle();
  if (!order) return fail('The approved purchase order could not be read.');

  // 2. The school itself, built from the approved application.
  const addressParts = [app.address_line1, app.address_line2, app.city, app.state, app.postal_code]
    .filter(Boolean)
    .join(', ');

  // Blank means "use the code": GREENWOOD lives at greenwood.<domain>.
  const host = subdomain || app.subdomain || subdomainFromCode(schoolCode);

  const { data: school, error: schoolError } = await admin
    .from('schools')
    .insert({
      name: app.school_name,
      code: schoolCode,
      board: app.board || null,
      subdomain: host || null,
      address: addressParts || null,
      phone: app.contact_phone || null,
      email: app.contact_email || null,
      website: app.website || null,
      academic_year: app.academic_year || null,
    })
    .select('id')
    .single();

  if (schoolError) {
    if (schoolError.code === '23505') {
      return fail(`The school code “${schoolCode}” or that subdomain is already taken.`, {
        schoolCode: ['Already in use.'],
      });
    }
    return failed(schoolError, { action: 'provisionFromApplication', table: 'schools' });
  }

  const teardown = async (authUserId?: string) => {
    if (authUserId) await admin.auth.admin.deleteUser(authUserId);
    await admin.from('schools').delete().eq('id', school.id);
  };

  // 3. The administrator's login.
  const { data: created, error: authError } = await admin.auth.admin.createUser({
    email: adminEmail,
    password: adminPassword,
    email_confirm: true,
    user_metadata: { full_name: adminName, role: 'admin' },
  });

  if (authError || !created.user) {
    await teardown();
    return refusal(
      authError,
      authError?.message.toLowerCase().includes('already')
        ? 'An account with that email already exists.'
        : describeError(authError),
      { action: 'provisionFromApplication' },
    );
  }

  const { data: adminRole } = await admin
    .from('roles')
    .select('id')
    .eq('school_id', school.id)
    .eq('name', 'Administrator')
    .maybeSingle();

  const { error: profileError } = await admin.from('profiles').upsert({
    id: created.user.id,
    email: adminEmail,
    full_name: adminName,
    role: 'admin',
    role_id: adminRole?.id ?? null,
    school_id: school.id,
    is_active: true,
  });
  if (profileError) {
    await teardown(created.user.id);
    return failed(profileError, { action: 'provisionFromApplication', table: 'profiles' });
  }

  // 4. Tie the code to the paperwork. Inside the compensation window on
  //    purpose: a tenant that exists but is not tagged to its order would bill
  //    nobody, and would be invisible to every screen in this module.
  const { error: linkError } = await admin.rpc('complete_application_provisioning', {
    p_application: applicationId,
    p_school: school.id,
    p_purchase_order: String(purchaseOrderId),
  });
  if (linkError) {
    await teardown(created.user.id);
    return failed(linkError, { action: 'provisionFromApplication' });
  }

  // 5. The payer identity, from the approved application rather than from the
  //    school row: the name on an invoice is the trust that signed, which is
  //    routinely not the name on the school gate.
  const { error: accountError } = await admin.from('billing_accounts').insert({
    school_id: school.id,
    legal_name: app.legal_name || app.school_name,
    gstin: app.gstin || null,
    pan: app.pan || null,
    state_code: app.state_code || null,
    billing_email: app.billing_email || app.contact_email || null,
    address_line1: app.address_line1 || null,
    address_line2: app.address_line2 || null,
    city: app.city || null,
    postal_code: app.postal_code || null,
    currency: order.currency ?? 'INR',
    payment_terms_days: order.payment_terms_days ?? 15,
  });
  if (accountError && accountError.code !== '23505') {
    console.error(`[onboarding] ${schoolCode}: billing account not created — ${accountError.message}`);
  }

  /*
   * 6. The subscription row the TENANT's own screens read.
   *
   * Billing is driven by the purchase order now, not by this row — the
   * generator never looks at it. It exists because `/settings/subscription`
   * and the console's subscription list both read it, and a live school with
   * no row there reads as "never subscribed". `amount` is the cycle charge at
   * the roll the order was sized against, which is what those screens mean by
   * "what you pay each cycle".
   */
  const sizingRoll = order.estimated_students ?? order.minimum_students ?? 0;
  const { amount } = cycleCharge(
    Number(order.rate_per_student ?? 0),
    Number(order.minimum_students ?? 0),
    Number(sizingRoll),
  );
  const { error: subError } = await admin.from('school_subscriptions').upsert(
    {
      school_id: school.id,
      plan_id: order.plan_id ?? app.plan_id ?? null,
      status: 'active',
      billing_cycle: order.billing_cycle ?? 'monthly',
      started_on: order.first_invoice_on,
      amount,
      notes: `Billed under purchase order ${order.po_number ?? '(unnumbered)'}.`,
    },
    { onConflict: 'school_id' },
  );
  if (subError) {
    console.error(`[onboarding] ${schoolCode}: subscription row not created — ${subError.message}`);
  }

  // 7. A login without a staff row is a person the school's own staff list
  //    cannot see. Outside the compensation: the tenant is usable without it,
  //    and "Add staff" can repair it by hand.
  const staffed = await ensureStaffRecordForProfile(admin, {
    schoolId: school.id,
    profileId: created.user.id,
    fullName: adminName,
    email: adminEmail,
    roleId: adminRole?.id ?? null,
    designation: 'Administrator',
  });
  if (!staffed.ok) {
    console.error(
      `[onboarding] ${schoolCode}: the administrator has a login but no staff record — ${staffed.error}`,
    );
  }

  // 8. Put the host on the Vercel project so the address actually answers.
  //    Outside the compensation: the school works from its code without it,
  //    and the Domains screen can register it again.
  if (host) {
    const registered = await addTenantDomain(host);
    if (registered.status === 'failed') {
      console.error(
        `[onboarding] ${schoolCode}: ${host} not added to Vercel — ${registered.error}`,
      );
    }
  }

  revalidateOnboarding(applicationId, String(purchaseOrderId));
  return ok({ tenantId: school.id, adminId: created.user.id });
}

/* -------------------------------------------------------------------------- */
/* Invoices                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Cut every invoice that is due, counting each school's real roll today.
 *
 * The same function pg_cron runs nightly. Exposed as a button because an
 * operator who has just approved an order wants to see the first invoice
 * without waiting until 02:20, and because a run that failed overnight has to
 * be repeatable — which it is: a period already billed is skipped.
 */
export async function generateInvoicesFromOrders(
  input: unknown = {},
): Promise<ActionResult<{ created: number }>> {
  const parsed = generatePoInvoicesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('billing', 'create');
  } catch {
    return fail('You do not have permission to generate invoices.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('generate_po_invoices', {
    p_as_of: parsed.data.asOf ?? new Date().toISOString().slice(0, 10),
    p_school: null,
    p_purchase_order: parsed.data.purchaseOrderId ?? null,
  });
  if (error) return failed(error, { action: 'generateInvoicesFromOrders' });

  revalidateOnboarding();
  return ok({ created: Number(data ?? 0) });
}

/**
 * Approve or reject a generated invoice.
 *
 * Approving is what ISSUES it: the number is minted, the due date starts, and
 * the school can see the document for the first time — until then RLS hides it
 * from the tenant entirely. Rejecting withdraws it with a reason and frees the
 * service period, so a corrected run can cut it again.
 */
export async function reviewInvoice(
  input: unknown,
): Promise<ActionResult<{ number: string | null }>> {
  const parsed = reviewInvoiceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('billing', 'approve');
  } catch {
    return fail('You do not have permission to approve an invoice.');
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('review_platform_invoice', {
    p_invoice: parsed.data.invoiceId,
    p_approve: parsed.data.approve,
    p_reason: nullIfBlank(parsed.data.reason),
    p_actor: operator.operatorId,
  });
  if (error) return failed(error, { action: 'reviewInvoice' });

  revalidatePath('/master/billing');
  revalidatePath(`/master/billing/invoices/${parsed.data.invoiceId}`);
  revalidateOnboarding();
  return ok({ number: data ? String(data) : null });
}
