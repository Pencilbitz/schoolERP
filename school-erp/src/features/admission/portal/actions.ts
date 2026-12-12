'use server';

import { createHash } from 'node:crypto';
import { headers } from 'next/headers';

import { fail, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { loadPortalConfig, loadPortalSchool } from '@/features/admission/portal/config';
import {
  buildPortalDocument,
  type PortalDocument,
} from '@/features/admission/portal/document';
import {
  portalApplicationSchema,
  portalContinueSchema,
  portalStatusSchema,
} from '@/features/admission/portal/schema';
import type {
  PortalApplicationSummary,
  PortalEnquiryFormRow,
  PortalJourney,
} from '@/types/database';

/**
 * The two things a stranger may do.
 *
 * Both actions take the school's *code* — or nothing, and read the host —
 * rather than a school id, and resolve it here. That is the whole point: a
 * school id in a payload is a number the browser chose, and accepting one would
 * let anybody post an application into any tenant. Resolved server-side it can
 * only ever name a school that has published a form.
 *
 * Neither action reports a database error to the caller verbatim. The RPCs
 * raise sentences meant to be read — "That class is not open for admission" —
 * and those are passed through; anything else becomes a generic failure,
 * because a stranger should not be able to map the schema by malforming input.
 */

/** Messages the database raises that are safe and useful to show a parent. */
const SAFE_PREFIXES = [
  'Enter ',
  'That class is not open',
  'This admission form is not accepting',
  'Too many applications',
];

function publicMessage(raw: string | undefined): string {
  const message = (raw ?? '').trim();
  return SAFE_PREFIXES.some((prefix) => message.startsWith(prefix))
    ? message
    : 'Your application could not be submitted. Please check the details and try again.';
}

/**
 * A salted hash of the submitting address.
 *
 * Salted with the school id so the same household applying to two schools does
 * not produce a value that links the two, and hashed because rate limiting
 * needs only equality — a raw address is personal data this system has no
 * reason to hold. Computed here rather than in the browser, which could send
 * anything it liked.
 */
async function addressHash(schoolId: string): Promise<string | null> {
  const list = await headers();
  const forwarded = list.get('x-forwarded-for')?.split(',')[0]?.trim();
  const address = forwarded || list.get('x-real-ip') || null;
  if (!address) return null;

  return createHash('sha256').update(`${schoolId}:${address}`).digest('hex');
}

/** What a parent leaves the form holding. */
export interface SubmittedApplication {
  reference: string;
  duplicate: boolean;
  /**
   * Whether the school looks at an enquiry before the family may go on (0248).
   *
   * Decided in the database and carried back rather than read here: it is a
   * school's setting, the acknowledgement screen is the one place a parent is
   * told what happens next, and a page that guesses would tell some families to
   * carry on and others to wait — with no way to know which.
   */
  requiresApproval: boolean;
}

export async function submitApplication(
  input: unknown,
  code?: string,
): Promise<ActionResult<SubmittedApplication>> {
  const parsed = portalApplicationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const config = await loadPortalConfig(code);
  if (!config) {
    return fail('This admission form is not accepting applications at the moment.');
  }

  // Checked here as well as in the database. The database's refusal is the one
  // that protects the data; this one gives the parent a sentence that names the
  // class they picked instead of a generic rejection.
  if (!config.classes.some((entry) => entry.name === parsed.data.class_applied)) {
    return fail(`${parsed.data.class_applied} is not open for admission.`);
  }

  const supabase = await createClient();
  // `portal_submit_enquiry` directly. It used to be `portal_apply`, which
  // wrapped it to mint an applicant passcode as well; there are no applicant
  // passcodes any more, so the wrapper had nothing left to add and went with
  // them. A family tracks the application from the reference below and their
  // mobile number, and gets a real login when they become a school parent.
  const { data, error } = await supabase.rpc('portal_submit_enquiry', {
    p_school_id: config.schoolId,
    p_payload: parsed.data,
    p_ip_hash: await addressHash(config.schoolId),
  });

  if (error) return fail(publicMessage(error.message));

  const result = data as
    | { reference?: string; duplicate?: boolean; requires_approval?: boolean }
    | null;

  if (!result?.reference) {
    return fail('Your application could not be submitted. Please try again.');
  }

  return ok({
    reference: result.reference,
    duplicate: Boolean(result.duplicate),
    requiresApproval: Boolean(result.requires_approval),
  });
}

/**
 * "Where has my application got to?", answered from a phone number.
 *
 * This used to demand the reference number as well, and the pair was stronger.
 * It went because of who is on the other end: a parent who applied three weeks
 * ago on a borrowed phone has the number the school would ring and has lost the
 * slip with the reference on it — so the stricter form sent them back to the
 * phone call the portal exists to remove. The trade, and the three things that
 * bound it, are written out in migration 0247.
 *
 * The school is resolved through `loadPortalSchool` rather than
 * `loadPortalConfig`: an application outlives the window the form was open in,
 * and a parent chasing a June application in July must not be told the school
 * does not exist.
 *
 * A refusal comes back as data rather than as an exception — the database logs
 * every attempt for its rate limit, and a raise would roll that row back.
 */
export async function lookupApplications(
  input: unknown,
  code?: string,
): Promise<ActionResult<PortalApplicationSummary[]>> {
  const parsed = portalStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not available at the moment.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('portal_applications_by_phone', {
    p_school_id: school.schoolId,
    p_phone: parsed.data.phone,
    p_ip_hash: await addressHash(school.schoolId),
  });

  if (error) return fail('We could not check that number. Please try again shortly.');
  if (!data?.ok) {
    return fail(data?.message ?? 'We could not check that number. Please try again shortly.');
  }

  return ok(data.applications ?? []);
}

/**
 * The answers already given, so a parent finishing the form does not retype
 * them.
 *
 * Reference AND phone, unlike the lookup above. Reading a stage off a list and
 * opening a specific record to edit it are different acts, and only the first
 * was loosened — the reference comes from the lookup the parent has just done,
 * so they never type it.
 */
export async function loadApplication(
  reference: string,
  phone: string,
  code?: string,
): Promise<ActionResult<PortalEnquiryFormRow>> {
  const parsed = portalStatusSchema.safeParse({ phone });
  if (!parsed.success) return invalid(parsed.error);

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not available at the moment.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('portal_enquiry_form', {
    p_school_id: school.schoolId,
    p_phone: parsed.data.phone,
    p_reference: reference,
  });

  if (error || !data) {
    return fail('We could not open that application. Please call the school office.');
  }

  return ok(data);
}

/**
 * Which of the two parent-facing forms a write came from (0498).
 *
 * The database refuses a save for an unanswered required box, and it may only
 * refuse for a box that was ON THE FORM THE PARENT WAS LOOKING AT. Only the
 * browser knows which of the two it drew, so it says:
 *
 *   `portal`        the public form's own second step — the sections the school
 *                   moved to Step 2 under Settings -> Form fields.
 *   `application`   the full admission form, the office's own arrangement,
 *                   rendered for the family since 0250.
 *
 * It is not authorisation and is not treated as any. Which columns, which
 * `details` keys and which custom answers may be written is decided by the
 * server alone and is the same either way; this only picks the set of
 * requirements the parent was actually shown.
 */
export type PortalFormKey = 'portal' | 'application';

/** Sentences `portal_update_enquiry` raises that are safe and useful to show. */
const SAFE_UPDATE_PREFIXES = [
  'Please answer',
  'No application matches',
  'The school is already working',
  'This admission form is not accepting',
  // The age trigger names the class and the window it wants.
  'A child applying',
];

/**
 * Finishing an application that is already in.
 *
 * The class, the student's name and the phone are not in the payload at all —
 * the database refuses them, and a form that offers a box it will ignore is
 * worse than one that does not offer it. Everything else is optional, and a key
 * that is absent leaves the stored value alone, so a parent who opens two of
 * five steps saves those two rather than blanking the rest.
 */
export async function continueApplication(
  input: unknown,
  code?: string,
  form: PortalFormKey = 'application',
): Promise<ActionResult<{ reference: string }>> {
  const parsed = portalContinueSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not accepting changes at the moment.');

  const { reference, phone, ...answers } = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('portal_update_enquiry', {
    p_school_id: school.schoolId,
    p_phone: phone,
    p_reference: reference,
    p_payload: answers,
    p_form: form,
  });

  if (error) {
    const message = (error.message ?? '').trim();
    return fail(
      SAFE_UPDATE_PREFIXES.some((prefix) => message.startsWith(prefix))
        ? message
        : 'Your details could not be saved. Please check them and try again.',
    );
  }

  return ok({ reference });
}

/* -------------------------------------------------------------------------- */
/* The journey: the application, after it has been submitted (0248)            */
/* -------------------------------------------------------------------------- */

/**
 * The parent's own page — stage, approval gate, fee and documents — in one
 * call.
 *
 * One round trip rather than four. A page that renders the stage, then the fee
 * a moment later, then the document list after that, reads on a phone as a page
 * that is broken.
 */
export async function loadJourney(
  reference: string,
  phone: string,
  code?: string,
): Promise<ActionResult<PortalJourney>> {
  const parsed = portalStatusSchema.safeParse({ phone });
  if (!parsed.success) return invalid(parsed.error);

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not available at the moment.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('portal_journey', {
    p_school_id: school.schoolId,
    p_phone: parsed.data.phone,
    p_reference: reference,
  });

  if (error || !data) {
    return fail('We could not open that application. Please call the school office.');
  }

  return ok(data);
}

/**
 * Submitting the second half of the form.
 *
 * The gate is the database's — `portal_submit_application` refuses while the
 * school still has the enquiry under review, and its refusal is a sentence
 * written to be read by the person who will read it, so it is passed through.
 */
export async function submitApplicationStep(
  input: unknown,
  code?: string,
  form: PortalFormKey = 'application',
): Promise<ActionResult<{ reference: string; advanced: boolean }>> {
  const parsed = portalContinueSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not accepting submissions at the moment.');

  const { reference, phone, ...answers } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('portal_submit_application', {
    p_school_id: school.schoolId,
    p_phone: phone,
    p_reference: reference,
    p_payload: answers,
    p_form: form,
  });

  if (error) {
    const message = (error.message ?? '').trim();
    return fail(
      [...SAFE_UPDATE_PREFIXES, 'The school is still reviewing'].some((prefix) =>
        message.startsWith(prefix),
      )
        ? message
        : 'Your application could not be submitted. Please check the details and try again.',
    );
  }

  return ok({ reference, advanced: Boolean(data?.advanced) });
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                   */
/* -------------------------------------------------------------------------- */

/** Ten megabytes — a photograph of a certificate, not a video of one. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * What a phone camera and a scanner produce, and nothing that executes.
 *
 * Checked here as well as by the bucket. The bucket's list is the one that
 * holds; this one exists so a parent who picked the wrong file is told which
 * kinds are accepted rather than being handed a storage error.
 */
const ALLOWED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf',
]);

/**
 * A document, uploaded by the family it belongs to.
 *
 * ── Why the file goes through the server ───────────────────────────────────
 * `storage.objects` has no way to know that this anonymous caller is the parent
 * of this application. Granting `anon` an insert into the bucket would give
 * every stranger on the internet a place to put files, so the file arrives here
 * instead: the reference and the phone are checked FIRST, against the database,
 * and only then is the object written with the service role.
 *
 * ── The path, and why it is not guessable ──────────────────────────────────
 * The bucket has been public-read since 0001 — a known gap the codebase already
 * names — so a URL that could be guessed would be a document that could be
 * read. The path carries a random segment, which makes the URL itself the
 * secret. That is weaker than a signed URL and stronger than a predictable
 * path; moving the whole bucket to private is a change to the office's own
 * document viewer and belongs with that screen rather than behind this one.
 *
 * ── What it never does ─────────────────────────────────────────────────────
 * It cannot mark a document collected. `portal_record_document` writes
 * `soft_copy` and only that: a photograph sent from a phone is not the office
 * having seen the original, and `require_documents` counts the office's word.
 */
export async function uploadApplicationDocument(
  formData: FormData,
  code?: string,
): Promise<ActionResult<{ name: string }>> {
  const reference = String(formData.get('reference') ?? '').trim();
  const phone = String(formData.get('phone') ?? '').trim();
  const documentId = String(formData.get('document_id') ?? '').trim();
  const file = formData.get('file');

  const parsed = portalStatusSchema.safeParse({ phone });
  if (!parsed.success) return invalid(parsed.error);
  if (!reference || !documentId) return fail('That upload was missing something. Please try again.');

  if (!(file instanceof File) || file.size === 0) {
    return fail('Choose a file to upload.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return fail('That file is too large. Please send one under 10 MB.');
  }
  if (!ALLOWED_TYPES.has(file.type)) {
    return fail('Please send a photograph or a PDF.');
  }

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not available at the moment.');

  // The pair is checked BEFORE anything is written. `portal_record_document`
  // checks it again on the way in — the cheap half of defence in depth is doing
  // it twice, and the expensive half is the one that goes missing.
  const opened = await loadApplication(reference, parsed.data.phone, code);
  if (!opened.ok) return opened;

  const admin = createAdminClient();
  const extension = (file.name.split('.').pop() ?? 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = [
    school.schoolId,
    'portal',
    reference.toLowerCase().replace(/[^a-z0-9-]/g, ''),
    `${crypto.randomUUID()}.${extension || 'pdf'}`,
  ].join('/');

  const stored = await admin.storage
    .from('admission-docs')
    .upload(path, file, { contentType: file.type, upsert: false });

  if (stored.error) {
    return fail('That file could not be uploaded. Please try again in a moment.');
  }

  // The stored PATH. `admission-docs` is private since 0394, so a public link
  // to a family's documents no longer resolves — and that it ever did was the
  // point of the change. The school's own screens sign it when they read it.
  const { data, error } = await admin.rpc('portal_record_document', {
    p_school_id: school.schoolId,
    p_phone: parsed.data.phone,
    p_reference: reference,
    p_document_id: documentId,
    p_file_url: path,
  });

  if (error) {
    // The row is what makes the file visible to the school, so a file with no
    // row is litter in the bucket rather than a document anybody will see.
    await admin.storage.from('admission-docs').remove([path]);

    const message = (error.message ?? '').trim();
    return fail(
      message.startsWith('That document is not on') || message.startsWith('The school is already')
        ? message
        : 'That document could not be saved. Please call the school office.',
    );
  }

  return ok({ name: data?.name ?? 'Document' });
}

/* -------------------------------------------------------------------------- */
/* The family's own copy of their form (0251)                                  */
/* -------------------------------------------------------------------------- */

/**
 * What the family may be offered, and which designs.
 *
 * `PortalPdfMode` itself lives in `./document` with the builder that honours
 * it — a `'use server'` module is an action boundary, and a type is not an
 * action. Nothing outside needed it from here.
 */
export interface PortalPrintable {
  mode: 'download' | 'preview';
  templates: { id: string; name: string; stage: string | null }[];
}

/**
 * Which designs this family may print, at the stage their record has reached.
 *
 * Answers null for a school that has the setting off, a portal that is off, and
 * a reference and phone that do not match — deliberately indistinguishable. A
 * stranger learning that a template exists, or that an application does, is
 * more than this needs to tell them.
 */
export async function loadPrintable(
  reference: string,
  phone: string,
  code?: string,
): Promise<ActionResult<PortalPrintable>> {
  const parsed = portalStatusSchema.safeParse({ phone });
  if (!parsed.success) return invalid(parsed.error);

  const school = await loadPortalSchool(code);
  if (!school) return fail('This admission form is not available at the moment.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('portal_printable', {
    p_school_id: school.schoolId,
    p_phone: parsed.data.phone,
    p_reference: reference,
  });

  if (error || !data) return fail('No form is available to print for this application.');

  return ok({ mode: data.mode, templates: data.templates ?? [] });
}

/**
 * The family's form, merged and ready to read on screen.
 *
 * The merge itself is `buildPortalDocument`, which the PDF route handler calls
 * as well — see the note there for why it is not in this file. What this adds
 * is nothing: it is the reading path, and reading is what a server action can
 * answer. Saving it is bytes, and bytes come back from
 * `/api/portal/admission/document`.
 *
 * `standalone` is true because this markup is going into a frame on the page
 * the parent is already looking at, where it has to draw its own sheet.
 */
export async function renderPortalDocument(
  reference: string,
  phone: string,
  templateId: string,
  code?: string,
): Promise<ActionResult<PortalDocument>> {
  return buildPortalDocument(reference, phone, templateId, code, true);
}

