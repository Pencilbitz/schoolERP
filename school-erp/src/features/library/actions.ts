'use server';

import { revalidatePath, updateTag } from 'next/cache';

import { createCrudActions } from '@/lib/actions/crud';
import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  refusal,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { canApprove } from '@/lib/auth/permissions';
import { getSession, requirePage } from '@/lib/auth/session';
import { libraryCacheTag } from '@/features/library/portal-cache';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { LIBRARY_PATHS } from '@/features/library/paths';
import {
  libraryAuthorSchema,
  libraryBookCopySchema,
  libraryBookSchema,
  libraryBookTypeSchema,
  libraryBarcodeSettingsSchema,
  libraryCategorySchema,
  libraryDigitalResourceSchema,
  libraryFineCollectSchema,
  libraryNotificationSettingsSchema,
  libraryFineSettingsSchema,
  libraryFineWaiverDecisionSchema,
  libraryFineWaiverRequestSchema,
  libraryIssueInputSchema,
  libraryIssueRulesSchema,
  libraryLanguageSchema,
  libraryLocationSchema,
  libraryMemberSchema,
  libraryMembershipTypeSchema,
  libraryMemberUpdateSchema,
  libraryPublisherSchema,
  libraryPurchaseOrderSchema,
  libraryPurchaseRequestDecisionSchema,
  libraryPurchaseRequestSchema,
  libraryReceiveGrnSchema,
  libraryRenewInputSchema,
  libraryReportDamagedSchema,
  libraryReportLostSchema,
  libraryReservationInputSchema,
  libraryResolveLostDamagedSchema,
  libraryReturnInputSchema,
  librarySchema,
  libraryStockVerificationCancelSchema,
  libraryStockVerificationDecisionSchema,
  libraryStockVerificationScanSchema,
  libraryStockVerificationStartSchema,
  libraryTransferCopiesSchema,
} from '@/features/library/schema';
import type {
  LibraryBookAuthorRole,
  LibraryBookCondition,
  LibraryBookCopyStatus,
  LibraryStockVerificationScanResult,
} from '@/types/database';
import type { z } from 'zod';

/**
 * Master-data CRUD, in the shape every module's flat masters use: validate,
 * re-check the edit grant, stamp `school_id` from the session, translate a
 * duplicate/foreign-key error into a sentence, revalidate. See
 * `src/lib/actions/crud.ts` and the `bank_accounts` template in fees.
 */
function crud<TSchema extends z.ZodType>(
  table: Parameters<typeof createCrudActions>[0]['table'],
  schema: TSchema,
  label: string,
) {
  return createCrudActions({
    table,
    page: 'library',
    schema,
    revalidate: LIBRARY_PATHS,
    label,
    archivable: true,
  });
}

/* -------------------------------------------------------------------------- */
/* Membership Type                                                            */
/* -------------------------------------------------------------------------- */

const membershipTypeCrud = crud('library_membership_types', libraryMembershipTypeSchema, 'membership type');
/**
 * Clear the portal's cached shelf for this school.
 *
 * `/parent/library` and `/my/library` read the catalogue and the digital
 * resources from a shared per-school cache (0466-era Session Q work — see
 * `features/library/portal-cache.ts`), so without this a librarian catalogues a
 * book, sees it on their own screen, and every family keeps the old shelf until
 * the ninety-second TTL runs out. That is the class of bug reported as
 * "sometimes the library is wrong" and never reproduced.
 *
 * `updateTag`, not `revalidateTag`: the latter keeps SERVING the stale copy
 * while it refreshes, so the librarian who just added the book would reload and
 * still not see it. `updateTag` expires the entry and the next read waits for
 * fresh data — read-your-own-writes. It may only be called from a Server
 * Action, which every caller here is. (Single-argument `revalidateTag` is
 * deprecated in 16 and would type-error.)
 *
 * The school comes from the session rather than a parameter, for the reason
 * `features/calendar/actions.ts` gives: threading a school id through every
 * call site is a chance to pass the wrong one.
 */
const refreshLibraryShelf = async () => {
  const session = await getSession();
  if (session) updateTag(libraryCacheTag(session.schoolId));
};

export async function createLibraryMembershipType(input: unknown) {
  return membershipTypeCrud.create(input);
}
export async function updateLibraryMembershipType(id: string, input: unknown) {
  return membershipTypeCrud.update(id, input);
}
export async function archiveLibraryMembershipType(id: string) {
  return membershipTypeCrud.archive(id);
}
export async function restoreLibraryMembershipType(id: string) {
  return membershipTypeCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Book Category                                                              */
/* -------------------------------------------------------------------------- */

const categoryCrud = crud('library_categories', libraryCategorySchema, 'category');
export async function createLibraryCategory(input: unknown) {
  return categoryCrud.create(input);
}
export async function updateLibraryCategory(id: string, input: unknown) {
  return categoryCrud.update(id, input);
}
export async function archiveLibraryCategory(id: string) {
  return categoryCrud.archive(id);
}
export async function restoreLibraryCategory(id: string) {
  return categoryCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Book Type                                                                  */
/* -------------------------------------------------------------------------- */

const bookTypeCrud = crud('library_book_types', libraryBookTypeSchema, 'book type');
export async function createLibraryBookType(input: unknown) {
  return bookTypeCrud.create(input);
}
export async function updateLibraryBookType(id: string, input: unknown) {
  return bookTypeCrud.update(id, input);
}
export async function archiveLibraryBookType(id: string) {
  return bookTypeCrud.archive(id);
}
export async function restoreLibraryBookType(id: string) {
  return bookTypeCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Author                                                                     */
/* -------------------------------------------------------------------------- */

const authorCrud = crud('library_authors', libraryAuthorSchema, 'author');
export async function createLibraryAuthor(input: unknown) {
  return authorCrud.create(input);
}
export async function updateLibraryAuthor(id: string, input: unknown) {
  return authorCrud.update(id, input);
}
export async function archiveLibraryAuthor(id: string) {
  return authorCrud.archive(id);
}
export async function restoreLibraryAuthor(id: string) {
  return authorCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Publisher                                                                  */
/* -------------------------------------------------------------------------- */

const publisherCrud = crud('library_publishers', libraryPublisherSchema, 'publisher');
export async function createLibraryPublisher(input: unknown) {
  return publisherCrud.create(input);
}
export async function updateLibraryPublisher(id: string, input: unknown) {
  return publisherCrud.update(id, input);
}
export async function archiveLibraryPublisher(id: string) {
  return publisherCrud.archive(id);
}
export async function restoreLibraryPublisher(id: string) {
  return publisherCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Language                                                                   */
/* -------------------------------------------------------------------------- */

const languageCrud = crud('library_languages', libraryLanguageSchema, 'language');
export async function createLibraryLanguage(input: unknown) {
  return languageCrud.create(input);
}
export async function updateLibraryLanguage(id: string, input: unknown) {
  return languageCrud.update(id, input);
}
export async function archiveLibraryLanguage(id: string) {
  return languageCrud.archive(id);
}
export async function restoreLibraryLanguage(id: string) {
  return languageCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Library                                                                    */
/*                                                                            */
/* A school may run more than one — see 0206. A plain `crud()` list, like     */
/* every other master, rather than the singleton upsert this used to be.     */
/* -------------------------------------------------------------------------- */

const libraryCrud = crud('libraries', librarySchema, 'library');
export async function createLibrary(input: unknown) {
  return libraryCrud.create(input);
}
export async function updateLibrary(id: string, input: unknown) {
  return libraryCrud.update(id, input);
}
export async function archiveLibrary(id: string) {
  return libraryCrud.archive(id);
}
export async function restoreLibrary(id: string) {
  return libraryCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Location                                                                   */
/* -------------------------------------------------------------------------- */

const locationCrud = crud('library_locations', libraryLocationSchema, 'location');
export async function createLibraryLocation(input: unknown) {
  return locationCrud.create(input);
}
export async function updateLibraryLocation(id: string, input: unknown) {
  return locationCrud.update(id, input);
}
export async function archiveLibraryLocation(id: string) {
  return locationCrud.archive(id);
}
export async function restoreLibraryLocation(id: string) {
  return locationCrud.restore(id);
}

/* -------------------------------------------------------------------------- */
/* Book Master                                                                */
/*                                                                            */
/* Hand-written rather than `crud()`: authors and subjects are child mappings */
/* saved alongside the book row, the same shape `saveFeeType` uses for a fee  */
/* type's class map — upsert the parent, then replace the child rows.        */
/* Archive/restore have no nested writes, so they still come from `crud()`.   */
/* -------------------------------------------------------------------------- */

const bookCrud = crud('library_books', libraryBookSchema, 'book');

function bookColumns(values: z.infer<typeof libraryBookSchema>) {
  return {
    title: values.title,
    subtitle: values.subtitle || null,
    short_title: values.short_title || null,
    book_type_id: values.book_type_id,
    category_id: values.category_id,
    status: values.status,
    isbn_10: values.isbn_10 || null,
    isbn_13: values.isbn_13 || null,
    issn: values.issn || null,
    series_name: values.series_name || null,
    series_number: values.series_number || null,
    volume_number: values.volume_number || null,
    edition: values.edition || null,
    edition_number: values.edition_number || null,
    publication_year: values.publication_year ?? null,
    publication_date: values.publication_date || null,
    description: values.description || null,
    keywords: values.keywords || null,
    publisher_id: values.publisher_id || null,
    primary_language_id: values.primary_language_id,
    language_type: values.language_type,
    genre: values.genre || null,
    call_number: values.call_number || null,
    classification_number: values.classification_number || null,
    class_id: values.class_id || null,
    board: values.board || null,
    curriculum: values.curriculum || null,
    number_of_pages: values.number_of_pages ?? null,
    binding_type: values.binding_type || null,
    cover_type: values.cover_type || null,
    cover_image_url: values.cover_image_url || null,
    can_issue: values.can_issue,
    can_renew: values.can_renew,
    can_reserve: values.can_reserve,
    reference_only: values.reference_only,
    librarian_remarks: values.librarian_remarks || null,
    // 0219 depth
    doi: values.doi || null,
    part_number: values.part_number || null,
    table_of_contents: values.table_of_contents || null,
    collection: values.collection || null,
    dewey_decimal: values.dewey_decimal || null,
    lc_number: values.lc_number || null,
    section_id: values.section_id || null,
    academic_year: values.academic_year || null,
    reprint_number: values.reprint_number || null,
    reprint_year: values.reprint_year ?? null,
    copyright_year: values.copyright_year ?? null,
    original_publication_year: values.original_publication_year ?? null,
    publication_place: values.publication_place || null,
    additional_language_ids: values.additional_language_ids ?? [],
    height_cm: values.height_cm ?? null,
    width_cm: values.width_cm ?? null,
    thickness_cm: values.thickness_cm ?? null,
    weight_g: values.weight_g ?? null,
    paper_type: values.paper_type || null,
    illustrations_included: values.illustrations_included ?? null,
    maps_included: values.maps_included ?? null,
    index_included: values.index_included ?? null,
    bibliography_included: values.bibliography_included ?? null,
    acquisition_type: values.acquisition_type ?? null,
    vendor_id: values.vendor_id || null,
    invoice_number: values.invoice_number || null,
    purchase_date: values.purchase_date || null,
    unit_price: values.unit_price ?? null,
    discount: values.discount ?? null,
    tax: values.tax ?? null,
    funding_source: values.funding_source || null,
    donor: values.donor || null,
    donation_date: values.donation_date || null,
    donation_value: values.donation_value ?? null,
    attachments: (values.attachments ?? []).map((a) => ({
      kind: a.kind,
      path: a.path,
      name: a.name,
      size: a.size ?? null,
      type: a.type ?? null,
    })),
    digital_available: values.digital_available,
    ebook_url: values.ebook_url || null,
    preview_url: values.preview_url || null,
    digital_access_type: values.digital_access_type || null,
    license_info: values.license_info || null,
    digital_expiry_date: values.digital_expiry_date || null,
    max_loan_days: values.max_loan_days ?? null,
    special_fine_note: values.special_fine_note || null,
    member_restrictions_note: values.member_restrictions_note || null,
    internal_remarks: values.internal_remarks || null,
    special_instructions: values.special_instructions || null,
    source: values.source || null,
    replacement_info: values.replacement_info || null,
    notes: values.notes || null,
  };
}

/** Replace a book's author and subject mappings wholesale — delete then reinsert. */
async function syncBookMappings(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  bookId: string,
  authors: { author_id: string; role: LibraryBookAuthorRole }[],
  subjectIds: string[],
) {
  await supabase.from('library_book_authors').delete().eq('book_id', bookId);
  if (authors.length > 0) {
    const { error } = await supabase.from('library_book_authors').insert(
      authors.map((a, index) => ({
        school_id: schoolId,
        book_id: bookId,
        author_id: a.author_id,
        role: a.role,
        sort_order: index,
      })),
    );
    if (error) return error;
  }

  await supabase.from('library_book_subjects').delete().eq('book_id', bookId);
  if (subjectIds.length > 0) {
    const { error } = await supabase.from('library_book_subjects').insert(
      subjectIds.map((subjectId) => ({ school_id: schoolId, book_id: bookId, subject_id: subjectId })),
    );
    if (error) return error;
  }
  return null;
}

/**
 * Duplicate check for Add Book (brief §29). The form calls this before submit
 * when an ISBN is present, and shows "View existing / Add copy / New edition"
 * if there is a match on ISBN + edition + publisher.
 */
export async function checkLibraryBookDuplicates(input: {
  isbn_13?: string | null;
  isbn_10?: string | null;
  edition?: string | null;
  publisher_id?: string | null;
}): Promise<ActionResult<{ duplicates: { id: string; title: string; edition: string | null; book_code: string | null }[] }>> {
  try {
    await requirePage('library', 'view');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('library_find_duplicate_books', {
      p_isbn_13: input.isbn_13 || null,
      p_isbn_10: input.isbn_10 || null,
      p_edition: input.edition || null,
      p_publisher_id: input.publisher_id || null,
    });
    if (error) return failed(error, { action: 'checkLibraryBookDuplicates' });
    return ok({
      duplicates: (data ?? []).map((d) => ({
        id: d.id,
        title: d.title,
        edition: d.edition,
        book_code: d.book_code,
      })),
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'checkLibraryBookDuplicates' });
  }
}

export async function createLibraryBook(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryBookSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    const { data, error } = await supabase
      .from('library_books')
      .insert({ ...bookColumns(values), school_id: session.schoolId })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'createLibraryBook' });
    if (!data) return fail('The book could not be created.');

    const mappingError = await syncBookMappings(
      supabase,
      session.schoolId,
      data.id,
      values.authors,
      values.subject_ids ?? [],
    );
    if (mappingError) return failed(mappingError, { action: 'createLibraryBook' });

    await recordAudit({
      action: 'create',
      entityType: 'library_books',
      entityId: data.id,
      entityLabel: values.title,
      after: bookColumns(values),
      summary: `Catalogued "${values.title}"`,
    });

    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createLibraryBook' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function updateLibraryBook(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryBookSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    const { data: before } = await supabase
      .from('library_books')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase.from('library_books').update(bookColumns(values)).eq('id', id);
    if (error) return failed(error, { action: 'updateLibraryBook' });

    const mappingError = await syncBookMappings(
      supabase,
      session.schoolId,
      id,
      values.authors,
      values.subject_ids ?? [],
    );
    if (mappingError) return failed(mappingError, { action: 'updateLibraryBook' });

    await recordAudit({
      action: 'update',
      entityType: 'library_books',
      entityId: id,
      entityLabel: values.title,
      before: before ?? null,
      after: { ...(before ?? {}), ...bookColumns(values) },
      summary: `Updated "${values.title}"`,
    });

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateLibraryBook' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
    revalidatePath(`/library/books/${id}`);
  }
}

export async function archiveLibraryBook(id: string) {
  const result = await bookCrud.archive(id);
  if (result.ok) {
    await recordAudit({ action: 'delete', entityType: 'library_books', entityId: id, summary: 'Book archived' });
  }
  return result;
}
export async function restoreLibraryBook(id: string) {
  const result = await bookCrud.restore(id);
  if (result.ok) {
    await recordAudit({ action: 'restore', entityType: 'library_books', entityId: id, summary: 'Book restored' });
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Book Copy                                                                  */
/*                                                                            */
/* No archive: retiring a copy is `status = 'withdrawn'`, set through a plain */
/* update, not a separate action — the status already says what happened.    */
/* -------------------------------------------------------------------------- */

function copyCrud(bookId: string) {
  return createCrudActions({
    table: 'library_book_copies',
    page: 'library',
    schema: libraryBookCopySchema,
    revalidate: [...LIBRARY_PATHS, `/library/books/${bookId}`],
    label: 'copy',
    archivable: false,
  });
}

export async function createLibraryBookCopy(
  bookId: string,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryBookCopySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('library_book_copies')
      .insert({
        ...parsed.data,
        location_id: parsed.data.location_id || null,
        acquisition_date: parsed.data.acquisition_date || null,
        remarks: parsed.data.remarks || null,
        school_id: session.schoolId,
        book_id: bookId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'createLibraryBookCopy' });
    if (!data) return fail('The copy could not be created.');
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createLibraryBookCopy' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
    revalidatePath(`/library/books/${bookId}`);
  }
}

export async function updateLibraryBookCopy(bookId: string, id: string, input: unknown) {
  return copyCrud(bookId).update(id, input);
}

/* -------------------------------------------------------------------------- */
/* Member                                                                     */
/*                                                                            */
/* `member_type`/`member_id` are set once, at creation, and never edited —    */
/* the membership belongs to a specific student or staff row for its whole   */
/* life. Hand-written rather than `crud()` because the update schema is      */
/* deliberately narrower than the create one.                                */
/* -------------------------------------------------------------------------- */

export async function createLibraryMember(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryMemberSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    const { data, error } = await supabase
      .from('library_members')
      .insert({
        school_id: session.schoolId,
        member_type: values.member_type,
        member_id: values.member_id,
        membership_type_id: values.membership_type_id,
        status: values.status,
        issued_at: values.issued_at || new Date().toISOString().slice(0, 10),
        blocked_reason: values.status === 'blocked' ? values.blocked_reason || null : null,
      })
      .select('id')
      .single();

    if (error) {
      return refusal(error,
        error.code === '23505'
          ? 'This person is already a library member.'
          : describeError(error),
        { action: 'createLibraryMember' },
      );
    }
    if (!data) return fail('The member could not be added.');
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createLibraryMember' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function updateLibraryMember(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryMemberUpdateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('library', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    const { data: before } = await supabase
      .from('library_members')
      .select('status, membership_type_id, blocked_reason')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase
      .from('library_members')
      .update({
        membership_type_id: values.membership_type_id,
        status: values.status,
        issued_at: values.issued_at || new Date().toISOString().slice(0, 10),
        blocked_reason: values.status === 'blocked' ? values.blocked_reason || null : null,
      })
      .eq('id', id);

    if (error) return failed(error, { action: 'updateLibraryMember' });

    if (before && before.status !== values.status) {
      await recordAudit({
        action: 'update',
        entityType: 'library_members',
        entityId: id,
        before: { status: before.status },
        after: { status: values.status, blocked_reason: values.blocked_reason ?? null },
        summary: `Member status: ${before.status} → ${values.status}`,
      });
    }
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateLibraryMember' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
    revalidatePath(`/library/members/${id}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Fine Settings, Issue Rules — one row per school, shared across every      */
/* library the school runs (a deliberate decision — see 0206's header).      */
/*                                                                            */
/* Hand-written rather than `crud()`: each is an upsert keyed on `school_id`  */
/* rather than a list with an id the client already knows, matching          */
/* `updateSchoolProfile`'s shape for a singleton record.                     */
/* -------------------------------------------------------------------------- */

export async function saveLibraryFineSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryFineSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    const { error } = await supabase.from('library_fine_settings').upsert(
      {
        school_id: session.schoolId,
        fine_type: values.fine_type ?? 'per_day',
        grace_period_days: values.grace_period_days ?? 0,
        fine_per_day: values.fine_per_day ?? 0,
        maximum_fine: values.maximum_fine ?? null,
        lost_book_fine_type: values.lost_book_fine_type ?? 'replacement_cost',
        lost_book_fixed_amount: values.lost_book_fixed_amount ?? null,
        damaged_book_fine_type: values.damaged_book_fine_type ?? 'replacement_cost',
        damaged_book_fixed_amount: values.damaged_book_fixed_amount ?? null,
        status: values.status ?? 'active',
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'saveLibraryFineSettings' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveLibraryFineSettings' });
  } finally {
    revalidatePath('/settings/library/fine-settings');
  }
}

export async function saveLibraryIssueRules(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryIssueRulesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    const { error } = await supabase.from('library_issue_rules').upsert(
      {
        school_id: session.schoolId,
        default_max_books: values.default_max_books ?? 2,
        default_loan_period_days: values.default_loan_period_days ?? 14,
        renewal_allowed: values.renewal_allowed ?? true,
        max_renewal_count: values.max_renewal_count ?? 1,
        reservation_allowed: values.reservation_allowed ?? true,
        overdue_restriction: values.overdue_restriction ?? true,
        pending_fine_restriction: values.pending_fine_restriction ?? true,
        reference_only_restriction: values.reference_only_restriction ?? true,
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'saveLibraryIssueRules' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveLibraryIssueRules' });
  } finally {
    revalidatePath('/settings/library/issue-rules');
  }
}

/* -------------------------------------------------------------------------- */
/* Circulation — Issue, Return, Renewal, Reservation                         */
/*                                                                            */
/* Every mutation here goes through a database RPC (0209), never a raw       */
/* insert — the rule checks (max books, overdue, blocked, reservation holds) */
/* have to run against the current row under a lock, not against whatever a  */
/* client last fetched. See the migration header for why.                   */
/* -------------------------------------------------------------------------- */

const CODE_PATTERN = /^[A-Za-z0-9-]+$/;

export interface ScannedCopy {
  copy_id: string;
  book_id: string;
  book_title: string;
  book_code: string | null;
  status: LibraryBookCopyStatus;
  condition: LibraryBookCondition;
  accession_number: string | null;
  barcode: string | null;
}

/** Resolves a scanned/typed barcode or accession number to a copy, for Issue and Return. */
export async function findLibraryCopyByCode(code: string): Promise<ActionResult<ScannedCopy>> {
  const trimmed = code.trim();
  if (!trimmed) return fail('Scan or type a barcode or accession number.');
  if (!CODE_PATTERN.test(trimmed)) return fail('No copy found with that barcode or accession number.');

  try {
    const session = await requirePage('library');
    const supabase = await createClient();

    const { data: copy } = await supabase
      .from('library_book_copies')
      .select('id, book_id, status, condition, accession_number, barcode')
      .eq('school_id', session.schoolId)
      .or(`barcode.eq.${trimmed},accession_number.eq.${trimmed}`)
      .maybeSingle();

    if (!copy) return fail('No copy found with that barcode or accession number.');

    const { data: book } = await supabase
      .from('library_books')
      .select('title, book_code')
      .eq('id', copy.book_id)
      .maybeSingle();

    return ok({
      copy_id: copy.id,
      book_id: copy.book_id,
      book_title: book?.title ?? 'Unknown title',
      book_code: book?.book_code ?? null,
      status: copy.status,
      condition: copy.condition,
      accession_number: copy.accession_number,
      barcode: copy.barcode,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'findLibraryCopyByCode' });
  }
}

export interface ActiveLoan {
  loan_id: string;
  book_title: string;
  member_name: string;
  due_date: string;
  is_overdue: boolean;
  overdue_days: number;
}

/** The open loan for a copy, for the Return screen — a copy resolves to at most one. */
export async function findActiveLoanForCopy(copyId: string): Promise<ActionResult<ActiveLoan>> {
  try {
    const session = await requirePage('library');
    const supabase = await createClient();

    const { data: loan } = await supabase
      .from('vw_library_loans')
      .select('id, book_title, member_name, due_date, is_overdue, overdue_days')
      .eq('school_id', session.schoolId)
      .eq('copy_id', copyId)
      .eq('status', 'issued')
      .maybeSingle();

    if (!loan) return fail('This copy is not currently issued.');

    return ok({
      loan_id: loan.id,
      book_title: loan.book_title,
      member_name: loan.member_name ?? 'Unknown member',
      due_date: loan.due_date,
      is_overdue: loan.is_overdue,
      overdue_days: loan.overdue_days,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'findActiveLoanForCopy' });
  }
}

export interface ScannedMember {
  member_id: string;
  display_name: string;
  member_type: string;
  membership_type_name: string;
  status: string;
  current_books: number;
  max_books: number;
  overdue_count: number;
}

/** Resolves a scanned/typed admission or employee number to a member, for Issue. */
export async function findLibraryMemberByIdentifier(identifier: string): Promise<ActionResult<ScannedMember>> {
  const trimmed = identifier.trim();
  if (!trimmed) return fail('Scan or type a member ID.');
  if (!CODE_PATTERN.test(trimmed)) return fail('No library member found with that ID.');

  try {
    const session = await requirePage('library');
    const supabase = await createClient();

    const { data: member } = await supabase
      .from('vw_library_members')
      .select('*')
      .eq('school_id', session.schoolId)
      .eq('identifier', trimmed)
      .maybeSingle();

    if (!member) return fail('No library member found with that ID.');

    const [{ data: mtype }, { count: currentBooks }, { count: overdueCount }] = await Promise.all([
      supabase
        .from('library_membership_types')
        .select('max_books')
        .eq('id', member.membership_type_id)
        .maybeSingle(),
      supabase
        .from('library_loans')
        .select('id', { count: 'exact', head: true })
        .eq('member_id', member.id)
        .eq('status', 'issued'),
      supabase
        .from('library_loans')
        .select('id', { count: 'exact', head: true })
        .eq('member_id', member.id)
        .eq('status', 'issued')
        .lt('due_date', new Date().toISOString().slice(0, 10)),
    ]);

    return ok({
      member_id: member.id,
      display_name: member.display_name ?? 'Unknown',
      member_type: member.member_type,
      membership_type_name: member.membership_type_name,
      status: member.status,
      current_books: currentBooks ?? 0,
      max_books: mtype?.max_books ?? 0,
      overdue_count: overdueCount ?? 0,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'findLibraryMemberByIdentifier' });
  }
}

/**
 * Tell the borrower — the child, or the employee — that a loan moved.
 *
 * ── Why the loan is read back rather than described from the input ────────
 * The circulation RPCs decide everything worth saying: which copy of which
 * title, and the due date computed from the member's own issue rules. The
 * caller knows a copy id. Announcing a due date worked out here would be a
 * second implementation of the loan policy, and the first time the two
 * disagreed a child would be told a date the fine engine does not honour.
 *
 * A member who is neither a student nor an employee — a visiting member — is
 * named as nobody, and the alert records that it sent nothing.
 */
async function tellBorrower(
  supabase: Awaited<ReturnType<typeof createClient>>,
  loanId: string,
  event: 'library.book_issued' | 'library.book_returned',
): Promise<void> {
  const { data: loan } = await supabase
    .from('vw_library_loans')
    .select('id, member_id, member_name, member_type, book_title, due_date')
    .eq('id', loanId)
    .maybeSingle();

  if (!loan) return;

  const { data: member } = await supabase
    .from('library_members')
    .select('member_type, member_id')
    .eq('id', loan.member_id)
    .maybeSingle();

  const isStudent = member?.member_type === 'student';
  const isStaff = member?.member_type === 'staff';

  notifyAlert(event, {
    studentIds: isStudent && member?.member_id ? [member.member_id] : undefined,
    staffIds: isStaff && member?.member_id ? [member.member_id] : undefined,
    entity: { type: 'library_loans', id: loan.id },
    link: '/library/circulation',
    vars: {
      member_name: loan.member_name ?? '',
      book_title: loan.book_title ?? '',
      due_date: loan.due_date ?? '',
      date: new Date().toLocaleDateString('en-IN'),
    },
  });
}

export async function issueLibraryBook(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryIssueInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_issue_book', {
      p_school_id: session.schoolId,
      p_copy_id: parsed.data.copy_id,
      p_member_id: parsed.data.member_id,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'issueLibraryBook' });

    await tellBorrower(supabase, data, 'library.book_issued');

    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'issueLibraryBook' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function returnLibraryBook(
  input: unknown,
): Promise<ActionResult<{ id: string; fineOutstanding: number }>> {
  const parsed = libraryReturnInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_return_book', {
      p_school_id: session.schoolId,
      p_copy_id: parsed.data.copy_id,
      p_condition: parsed.data.condition,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'returnLibraryBook' });

    // Real now that the loan is returned (0210) — read back for the confirmation toast.
    const { data: loan } = await supabase
      .from('vw_library_loans')
      .select('fine_outstanding')
      .eq('id', data)
      .maybeSingle();

    await tellBorrower(supabase, data, 'library.book_returned');

    return ok({ id: data, fineOutstanding: loan?.fine_outstanding ?? 0 });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'returnLibraryBook' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function renewLibraryLoan(input: unknown): Promise<ActionResult<{ dueDate: string }>> {
  const parsed = libraryRenewInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_renew_loan', {
      p_school_id: session.schoolId,
      p_loan_id: parsed.data.loan_id,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'renewLibraryLoan' });
    return ok({ dueDate: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'renewLibraryLoan' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function createLibraryReservation(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryReservationInputSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_create_reservation', {
      p_school_id: session.schoolId,
      p_book_id: parsed.data.book_id,
      p_member_id: parsed.data.member_id,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'createLibraryReservation' });
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createLibraryReservation' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
    revalidatePath(`/library/books/${parsed.data.book_id}`);
  }
}

export async function cancelLibraryReservation(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('library', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('library_reservations')
      .update({ status: 'cancelled' })
      .eq('id', id)
      .in('status', ['active', 'available']);

    if (error) return failed(error, { action: 'cancelLibraryReservation' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'cancelLibraryReservation' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

/* -------------------------------------------------------------------------- */
/* Fines — Collection, Waiver request/decision                               */
/*                                                                            */
/* A fine is never stored as a balance (0210) — it is computed live by      */
/* vw_library_loans from library_fine_settings + the loan's own dates. Only */
/* payments and waiver decisions are written, as immutable ledger rows. A    */
/* fine can only be collected or waived once the loan is RETURNED — an open  */
/* loan's fine_outstanding is always 0 (see the view), so these actions      */
/* naturally refuse to do anything on one.                                  */
/* -------------------------------------------------------------------------- */

export async function collectLibraryFine(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryFineCollectSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_collect_fine', {
      p_school_id: session.schoolId,
      p_loan_id: parsed.data.loan_id,
      p_amount: parsed.data.amount,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'collectLibraryFine' });

    const { data: loan } = await supabase
      .from('library_loans')
      .select('member_id')
      .eq('id', parsed.data.loan_id)
      .maybeSingle();
    if (loan?.member_id) revalidatePath(`/library/members/${loan.member_id}`);

    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'collectLibraryFine' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function requestLibraryFineWaiver(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryFineWaiverRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data: loan } = await supabase
      .from('vw_library_loans')
      .select('id, member_id, status, fine_outstanding')
      .eq('school_id', session.schoolId)
      .eq('id', parsed.data.loan_id)
      .maybeSingle();

    if (!loan) return fail('That loan could not be found.');
    // 'lost' joins 'returned' here (0214) — a lost-book charge is waivable
    // through the same request/decide flow as an overdue fine.
    if (!['returned', 'lost'].includes(loan.status) || loan.fine_outstanding <= 0) {
      return fail('There is no outstanding fine on that loan to waive.');
    }
    if (parsed.data.amount > loan.fine_outstanding) {
      return fail(`Only ${loan.fine_outstanding} is outstanding on that loan — a waiver cannot exceed it.`);
    }

    const { data, error } = await supabase
      .from('library_fine_waivers')
      .insert({
        school_id: session.schoolId,
        loan_id: parsed.data.loan_id,
        member_id: loan.member_id,
        amount: parsed.data.amount,
        reason: parsed.data.reason,
        requested_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      return refusal(error,
        error.code === '23505'
          ? 'A waiver is already awaiting a decision on this loan.'
          : describeError(error),
        { action: 'requestLibraryFineWaiver' },
      );
    }

    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'requestLibraryFineWaiver' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

/**
 * Approve or refuse a fine waiver.
 *
 * Gated on `approve`, not merely `edit` — checked explicitly, the same idiom
 * `decideWaiver` uses for fees (`fees/actions.ts`), rather than through
 * `requirePage`'s `mode` param, which is really about the year-lock, not an
 * approval gate. The outstanding amount is re-read here rather than trusted
 * from the request, since it may have moved (a partial payment, another
 * waiver) since the request was raised.
 */
export async function decideLibraryFineWaiver(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryFineWaiverDecisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library');
    if (!canApprove({ role: session.role, permissions: session.permissions }, 'library')) {
      return fail('You do not have permission to decide a fine waiver.');
    }

    const supabase = await createClient();

    const { data: waiver } = await supabase
      .from('library_fine_waivers')
      .select('id, status, loan_id, amount, member_id')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!waiver) return fail('That waiver no longer exists.');
    if (waiver.status !== 'pending') return fail('That waiver has already been decided.');

    if (parsed.data.decision === 'approved') {
      const { data: loan } = await supabase
        .from('vw_library_loans')
        .select('fine_outstanding')
        .eq('id', waiver.loan_id)
        .maybeSingle();

      if (!loan || waiver.amount > loan.fine_outstanding) {
        return fail(
          `Only ${loan?.fine_outstanding ?? 0} still stands on that loan — this request was for ${waiver.amount} and cannot be approved as it stands.`,
        );
      }
    }

    const { error } = await supabase
      .from('library_fine_waivers')
      .update({
        status: parsed.data.decision,
        decision_remark: parsed.data.remark,
        decided_by: session.userId,
      })
      .eq('id', parsed.data.id)
      .eq('status', 'pending');

    if (error) return failed(error, { action: 'decideLibraryFineWaiver' });

    await recordAudit({
      action: 'approve',
      entityType: 'library_fine_waivers',
      entityId: parsed.data.id,
      after: { status: parsed.data.decision, amount: waiver.amount },
      summary: `Fine waiver ${parsed.data.decision} (${waiver.amount}) — ${parsed.data.remark}`,
    });

    revalidatePath(`/library/members/${waiver.member_id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'decideLibraryFineWaiver' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

/* -------------------------------------------------------------------------- */
/* Acquisition — Purchase Request, Purchase Order, Receiving                 */
/*                                                                            */
/* Not built on inventory's own procurement stack — every inventory          */
/* purchasing table hardcodes `item_id references inventory_items`, so there */
/* was nothing generic to extend. This is its own linear pipeline, keyed to  */
/* library_books, following the same "one RPC inserts header + every line"   */
/* discipline circulation (0209) already uses.                              */
/* -------------------------------------------------------------------------- */

export async function createLibraryPurchaseRequest(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryPurchaseRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_create_purchase_request', {
      p_school_id: session.schoolId,
      p_library_id: parsed.data.library_id,
      p_requested_by: session.userId,
      p_notes: parsed.data.notes || null,
      p_items: parsed.data.items,
    });

    if (error) return failed(error, { action: 'createLibraryPurchaseRequest' });
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createLibraryPurchaseRequest' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

/**
 * Approve or refuse a purchase request.
 *
 * Gated on `approve`, checked explicitly — the same idiom
 * `decideLibraryFineWaiver` (L5) and inventory's own `decidePurchaseRequest`
 * use: a plain update, no DB trigger, since there is no generic
 * amount-freezing concern here the way a waiver has.
 */
export async function decideLibraryPurchaseRequest(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryPurchaseRequestDecisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library');
    if (!canApprove({ role: session.role, permissions: session.permissions }, 'library')) {
      return fail('You do not have permission to decide a purchase request.');
    }

    const supabase = await createClient();

    const { error } = await supabase
      .from('library_purchase_requests')
      .update({
        status: parsed.data.decision,
        decision_remark: parsed.data.remark,
        decided_by: session.userId,
        decided_at: new Date().toISOString(),
      })
      .eq('id', parsed.data.id)
      .eq('status', 'pending');

    if (error) return failed(error, { action: 'decideLibraryPurchaseRequest' });

    await recordAudit({
      action: 'approve',
      entityType: 'library_purchase_requests',
      entityId: parsed.data.id,
      after: { status: parsed.data.decision },
      summary: `Purchase request ${parsed.data.decision}`,
    });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'decideLibraryPurchaseRequest' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function createLibraryPurchaseOrder(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryPurchaseOrderSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_create_purchase_order', {
      p_school_id: session.schoolId,
      p_library_id: parsed.data.library_id,
      p_supplier_id: parsed.data.supplier_id,
      p_request_id: parsed.data.request_id || null,
      p_expected_delivery_date: parsed.data.expected_delivery_date || null,
      p_notes: parsed.data.notes || null,
      p_created_by: session.userId,
      p_items: parsed.data.items,
    });

    if (error) return failed(error, { action: 'createLibraryPurchaseOrder' });
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createLibraryPurchaseOrder' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

/** A single-column mutation with one guard — the same shape `cancelLibraryReservation` (L4) uses, not an RPC. */
export async function cancelLibraryPurchaseOrder(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data: items } = await supabase
      .from('library_purchase_order_items')
      .select('received_quantity')
      .eq('purchase_order_id', id);

    if ((items ?? []).some((item) => item.received_quantity > 0)) {
      return fail('This order has already received some books — it can no longer be cancelled.');
    }

    const { error } = await supabase
      .from('library_purchase_orders')
      .update({ status: 'cancelled' })
      .eq('id', id)
      .eq('school_id', session.schoolId)
      .in('status', ['ordered', 'partially_received']);

    if (error) return failed(error, { action: 'cancelLibraryPurchaseOrder' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'cancelLibraryPurchaseOrder' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function receiveLibraryGrn(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryReceiveGrnSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_receive_grn', {
      p_school_id: session.schoolId,
      p_po_id: parsed.data.po_id,
      p_supplier_challan_number: parsed.data.supplier_challan_number || null,
      p_notes: parsed.data.notes || null,
      p_performed_by: session.userId,
      p_items: parsed.data.items,
    });

    if (error) return failed(error, { action: 'receiveLibraryGrn' });
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'receiveLibraryGrn' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
    revalidatePath(`/library/purchase-orders/${parsed.data.po_id}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Lost/Damaged + Copy Transfer (L9, 0214)                                   */
/*                                                                            */
/* Report Lost/Damaged and Resolve go through RPCs for the same reason       */
/* circulation does (0209): a charge, a status flip and a ledger row have to */
/* land together under a lock. The charge itself is then collected through   */
/* the ordinary Fine Collection actions above (collectLibraryFine,           */
/* requestLibraryFineWaiver, decideLibraryFineWaiver) — nothing new there.   */
/* -------------------------------------------------------------------------- */

export async function reportLibraryLost(
  input: unknown,
): Promise<ActionResult<{ loanId: string; fineOutstanding: number }>> {
  const parsed = libraryReportLostSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_report_lost', {
      p_school_id: session.schoolId,
      p_loan_id: parsed.data.loan_id,
      p_amount: parsed.data.amount ?? null,
      p_notes: parsed.data.notes || null,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'reportLibraryLost' });

    const { data: loan } = await supabase
      .from('vw_library_loans')
      .select('fine_outstanding, member_id, copy_id')
      .eq('id', data)
      .maybeSingle();

    await recordAudit({
      action: 'update',
      entityType: 'library_book_copies',
      entityId: loan?.copy_id ?? null,
      after: { status: 'lost' },
      summary: `Copy reported lost${parsed.data.notes ? ` — ${parsed.data.notes}` : ''}`,
    });

    if (loan?.member_id) revalidatePath(`/library/members/${loan.member_id}`);
    return ok({ loanId: data, fineOutstanding: loan?.fine_outstanding ?? 0 });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reportLibraryLost' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function reportLibraryDamaged(
  input: unknown,
): Promise<ActionResult<{ transactionId: string; amount: number; memberId: string | null }>> {
  const parsed = libraryReportDamagedSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_report_damaged', {
      p_school_id: session.schoolId,
      p_copy_id: parsed.data.copy_id,
      p_loan_id: parsed.data.loan_id ?? null,
      p_amount: parsed.data.amount ?? null,
      p_notes: parsed.data.notes || null,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'reportLibraryDamaged' });

    await recordAudit({
      action: 'update',
      entityType: 'library_book_copies',
      entityId: parsed.data.copy_id,
      after: { status: 'damaged', charge: data.amount },
      summary: `Copy reported damaged${parsed.data.notes ? ` — ${parsed.data.notes}` : ''}`,
    });

    if (data.member_id) revalidatePath(`/library/members/${data.member_id}`);
    return ok({ transactionId: data.transaction_id, amount: data.amount, memberId: data.member_id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reportLibraryDamaged' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

/** Copies currently sitting at status='lost'/'damaged', awaiting Replace or Write off. */
export interface UnresolvedLostDamagedCopy {
  id: string;
  book_id: string;
  book_title: string;
  status: LibraryBookCopyStatus;
  accession_number: string | null;
  barcode: string | null;
}

export async function listUnresolvedLostDamagedCopies(): Promise<ActionResult<UnresolvedLostDamagedCopy[]>> {
  try {
    const session = await requirePage('library');
    const supabase = await createClient();

    const { data: copies, error } = await supabase
      .from('library_book_copies')
      .select('id, book_id, status, accession_number, barcode')
      .eq('school_id', session.schoolId)
      .in('status', ['lost', 'damaged'])
      .order('updated_at', { ascending: false });

    if (error) return failed(error, { action: 'listUnresolvedLostDamagedCopies' });
    if (!copies || copies.length === 0) return ok([]);

    const { data: books } = await supabase
      .from('library_books')
      .select('id, title')
      .in('id', [...new Set(copies.map((c) => c.book_id))]);
    const titleById = new Map((books ?? []).map((b) => [b.id, b.title]));

    return ok(
      copies.map((row) => ({
        id: row.id,
        book_id: row.book_id,
        book_title: titleById.get(row.book_id) ?? 'Unknown title',
        status: row.status,
        accession_number: row.accession_number,
        barcode: row.barcode,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listUnresolvedLostDamagedCopies' });
  }
}

export async function resolveLibraryLostDamagedCopy(
  input: unknown,
): Promise<ActionResult<{ copyId: string }>> {
  const parsed = libraryResolveLostDamagedSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_resolve_lost_damaged_copy', {
      p_school_id: session.schoolId,
      p_copy_id: parsed.data.copy_id,
      p_action: parsed.data.action,
      p_notes: parsed.data.notes || null,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'resolveLibraryLostDamagedCopy' });

    await recordAudit({
      action: 'update',
      entityType: 'library_book_copies',
      entityId: parsed.data.copy_id,
      after: { resolution: parsed.data.action },
      summary: `Lost/damaged copy resolved: ${parsed.data.action}`,
    });
    return ok({ copyId: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'resolveLibraryLostDamagedCopy' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
  }
}

export async function transferLibraryCopies(input: unknown): Promise<ActionResult<{ moved: number }>> {
  const parsed = libraryTransferCopiesSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_transfer_copies', {
      p_school_id: session.schoolId,
      p_copy_ids: parsed.data.copy_ids,
      p_library_id: parsed.data.library_id || null,
      p_location_id: parsed.data.location_id || null,
      p_notes: parsed.data.notes || null,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'transferLibraryCopies' });

    await recordAudit({
      action: 'update',
      entityType: 'library_book_copies',
      after: { library_id: parsed.data.library_id, location_id: parsed.data.location_id },
      summary: `${data} cop${data === 1 ? 'y' : 'ies'} transferred`,
    });
    return ok({ moved: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'transferLibraryCopies' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
    revalidatePath('/library/transfers');
  }
}

/* -------------------------------------------------------------------------- */
/* Stock Verification (L10, 0215)                                            */
/*                                                                            */
/* Mirrors circulation's own discipline (0209): scanning is cheap and has no  */
/* side effects beyond the log; Complete freezes the discrepancy set exactly  */
/* once; only Decide (approve) ever touches a copy, one pass over what was    */
/* frozen, gated on the `approve` grant the same way a fine waiver is.        */
/* -------------------------------------------------------------------------- */

export async function startLibraryStockVerification(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryStockVerificationStartSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_start_stock_verification_session', {
      p_school_id: session.schoolId,
      p_library_id: parsed.data.library_id,
      p_location_id: parsed.data.location_id || null,
      p_notes: parsed.data.notes || null,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'startLibraryStockVerification' });
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'startLibraryStockVerification' });
  } finally {
    revalidatePath('/library/stock-verification');
  }
}

export async function scanLibraryStockVerification(
  input: unknown,
): Promise<ActionResult<{ result: LibraryStockVerificationScanResult }>> {
  const parsed = libraryStockVerificationScanSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_scan_stock_verification', {
      p_session_id: parsed.data.session_id,
      p_school_id: session.schoolId,
      p_code: parsed.data.code,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'scanLibraryStockVerification' });
    return ok({ result: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'scanLibraryStockVerification' });
  }
}

export async function completeLibraryStockVerificationScan(
  sessionId: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('library_complete_stock_verification_scan', {
      p_session_id: sessionId,
      p_school_id: session.schoolId,
      p_performed_by: session.userId,
    });

    if (error) return failed(error, { action: 'completeLibraryStockVerificationScan' });
    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'completeLibraryStockVerificationScan' });
  } finally {
    revalidatePath(`/library/stock-verification/${sessionId}`);
    revalidatePath('/library/stock-verification');
  }
}

/**
 * Approve or reject a completed session. Gated on `approve`, the same idiom
 * `decideLibraryFineWaiver`/`decideLibraryPurchaseRequest` use — this is the
 * one action in the whole increment that can actually change a copy.
 */
export async function decideLibraryStockVerification(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryStockVerificationDecisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library');
    if (!canApprove({ role: session.role, permissions: session.permissions }, 'library')) {
      return fail('You do not have permission to decide a stock verification session.');
    }

    const supabase = await createClient();
    const { error } = await supabase.rpc('library_decide_stock_verification', {
      p_session_id: parsed.data.session_id,
      p_school_id: session.schoolId,
      p_decision: parsed.data.decision,
      p_performed_by: session.userId,
      p_remark: parsed.data.remark || null,
    });

    if (error) return failed(error, { action: 'decideLibraryStockVerification' });

    await recordAudit({
      action: 'approve',
      entityType: 'library_stock_verification_sessions',
      entityId: parsed.data.session_id,
      after: { decision: parsed.data.decision },
      summary: `Stock verification ${parsed.data.decision}${parsed.data.remark ? ` — ${parsed.data.remark}` : ''}`,
    });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'decideLibraryStockVerification' });
  } finally {
    for (const path of LIBRARY_PATHS) revalidatePath(path);
    await refreshLibraryShelf();
    revalidatePath(`/library/stock-verification/${parsed.data.session_id}`);
    revalidatePath('/library/stock-verification');
  }
}

export async function cancelLibraryStockVerificationSession(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryStockVerificationCancelSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('library_cancel_stock_verification_session', {
      p_session_id: parsed.data.session_id,
      p_school_id: session.schoolId,
      p_performed_by: session.userId,
      p_reason: parsed.data.reason,
    });

    if (error) return failed(error, { action: 'cancelLibraryStockVerificationSession' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'cancelLibraryStockVerificationSession' });
  } finally {
    revalidatePath(`/library/stock-verification/${parsed.data.session_id}`);
    revalidatePath('/library/stock-verification');
  }
}

/* -------------------------------------------------------------------------- */
/* Digital Library (L12b)                                                     */
/* -------------------------------------------------------------------------- */

const digitalResourceCrud = crud(
  'library_digital_resources',
  libraryDigitalResourceSchema,
  'digital resource',
);
export async function createLibraryDigitalResource(input: unknown) {
  return digitalResourceCrud.create(input);
}
export async function updateLibraryDigitalResource(id: string, input: unknown) {
  return digitalResourceCrud.update(id, input);
}
export async function archiveLibraryDigitalResource(id: string) {
  return digitalResourceCrud.archive(id);
}
export async function restoreLibraryDigitalResource(id: string) {
  return digitalResourceCrud.restore(id);
}

/**
 * A short-lived link to open a digital resource from the staff screen.
 *
 * An external-link resource returns its URL as-is; a file-backed one gets a
 * signed URL minted through the caller's own client, so the `library-digital`
 * object policy (0218) still decides whether they may have it.
 */
export async function libraryDigitalResourceLink(
  resourceId: string,
): Promise<ActionResult<{ url: string }>> {
  try {
    await requirePage('library', 'view');
    const supabase = await createClient();

    const { data: resource, error } = await supabase
      .from('library_digital_resources')
      .select('file_path, external_url')
      .eq('id', resourceId)
      .maybeSingle();

    if (error) return failed(error, { action: 'libraryDigitalResourceLink' });
    if (!resource) return fail('That resource could not be found.');

    if (resource.external_url) return ok({ url: resource.external_url });
    if (!resource.file_path) return fail('This resource has no file or link.');

    const { data: signed, error: signError } = await supabase.storage
      .from('library-digital')
      .createSignedUrl(resource.file_path, 3600);

    if (signError || !signed?.signedUrl) {
      return fail(signError ? signError.message : 'Could not create a link.');
    }
    return ok({ url: signed.signedUrl });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'libraryDigitalResourceLink' });
  }
}

/* -------------------------------------------------------------------------- */
/* Barcode Settings (§4.12) and Notification Settings (§22) — one row per     */
/* school, upserted, the same shape saveLibraryFineSettings uses.            */
/* -------------------------------------------------------------------------- */

export async function saveLibraryBarcodeSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryBarcodeSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();
    const { error } = await supabase
      .from('library_barcode_settings')
      .upsert({ school_id: session.schoolId, ...parsed.data }, { onConflict: 'school_id' });
    if (error) return failed(error, { action: 'saveLibraryBarcodeSettings' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveLibraryBarcodeSettings' });
  } finally {
    revalidatePath('/settings/library/barcode-settings');
    revalidatePath('/library/barcodes');
  }
}

export async function saveLibraryNotificationSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = libraryNotificationSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('library', 'edit');
    const supabase = await createClient();
    const { error } = await supabase
      .from('library_notification_settings')
      .upsert({ school_id: session.schoolId, ...parsed.data }, { onConflict: 'school_id' });
    if (error) return failed(error, { action: 'saveLibraryNotificationSettings' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveLibraryNotificationSettings' });
  } finally {
    revalidatePath('/settings/library/notifications');
  }
}
