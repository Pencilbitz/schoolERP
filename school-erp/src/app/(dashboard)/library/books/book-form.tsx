'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Plus, Trash2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, SwitchField, TextAreaField, TextField } from '@/components/shared/form-fields';
import {
  checkLibraryBookDuplicates,
  createLibraryBook,
  updateLibraryBook,
} from '@/features/library/actions';
import type { BookFormLookups } from '@/features/library/book-form-data';
import { BookAttachments } from './book-attachments';
import {
  LIBRARY_ACQUISITION_TYPES,
  LIBRARY_ACQUISITION_TYPE_LABELS,
  LIBRARY_BOOK_AUTHOR_ROLES,
  LIBRARY_BOOK_AUTHOR_ROLE_LABELS,
  LIBRARY_LANGUAGE_TYPES,
  LIBRARY_LANGUAGE_TYPE_LABELS,
  libraryBookSchema,
  RECORD_STATUSES,
  RECORD_STATUS_LABELS,
  type LibraryBookInput,
} from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { classChoices } from '@/lib/class-choices';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type {
  LibraryBookAttachment,
  LibraryBookAuthorRow,
  LibraryBookRow,
  LibraryBookSubjectRow,
} from '@/types/database';

type DuplicateBook = { id: string; title: string; edition: string | null; book_code: string | null };

export function BookForm({
  book,
  bookAuthors,
  bookSubjects,
  lookups,
  canEdit,
  schoolId,
}: {
  book: LibraryBookRow | null;
  bookAuthors: LibraryBookAuthorRow[];
  bookSubjects: LibraryBookSubjectRow[];
  lookups: BookFormLookups;
  canEdit: boolean;
  schoolId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [duplicates, setDuplicates] = useState<DuplicateBook[] | null>(null);
  const [dupeAcknowledged, setDupeAcknowledged] = useState(false);

  const form = useForm<LibraryBookInput>({
    resolver: zodResolver(libraryBookSchema),
    values: {
      title: book?.title ?? '',
      subtitle: book?.subtitle ?? '',
      short_title: book?.short_title ?? '',
      book_type_id: book?.book_type_id ?? '',
      category_id: book?.category_id ?? '',
      status: book?.status ?? 'active',
      isbn_10: book?.isbn_10 ?? '',
      isbn_13: book?.isbn_13 ?? '',
      issn: book?.issn ?? '',
      series_name: book?.series_name ?? '',
      series_number: book?.series_number ?? '',
      volume_number: book?.volume_number ?? '',
      edition: book?.edition ?? '',
      edition_number: book?.edition_number ?? '',
      publication_year: book?.publication_year ?? null,
      publication_date: book?.publication_date ?? '',
      description: book?.description ?? '',
      keywords: book?.keywords ?? '',
      publisher_id: book?.publisher_id ?? null,
      primary_language_id: book?.primary_language_id ?? '',
      language_type: book?.language_type ?? 'original',
      genre: book?.genre ?? '',
      call_number: book?.call_number ?? '',
      classification_number: book?.classification_number ?? '',
      class_id: book?.class_id ?? null,
      board: book?.board ?? '',
      curriculum: book?.curriculum ?? '',
      number_of_pages: book?.number_of_pages ?? null,
      binding_type: book?.binding_type ?? '',
      cover_type: book?.cover_type ?? '',
      cover_image_url: book?.cover_image_url ?? '',
      can_issue: book?.can_issue ?? true,
      can_renew: book?.can_renew ?? true,
      can_reserve: book?.can_reserve ?? true,
      reference_only: book?.reference_only ?? false,
      librarian_remarks: book?.librarian_remarks ?? '',
      // depth
      doi: book?.doi ?? '',
      part_number: book?.part_number ?? '',
      table_of_contents: book?.table_of_contents ?? '',
      collection: book?.collection ?? '',
      dewey_decimal: book?.dewey_decimal ?? '',
      lc_number: book?.lc_number ?? '',
      section_id: book?.section_id ?? null,
      academic_year: book?.academic_year ?? '',
      reprint_number: book?.reprint_number ?? '',
      reprint_year: book?.reprint_year ?? null,
      copyright_year: book?.copyright_year ?? null,
      original_publication_year: book?.original_publication_year ?? null,
      publication_place: book?.publication_place ?? '',
      additional_language_ids: book?.additional_language_ids ?? [],
      height_cm: book?.height_cm ?? null,
      width_cm: book?.width_cm ?? null,
      thickness_cm: book?.thickness_cm ?? null,
      weight_g: book?.weight_g ?? null,
      paper_type: book?.paper_type ?? '',
      illustrations_included: book?.illustrations_included ?? false,
      maps_included: book?.maps_included ?? false,
      index_included: book?.index_included ?? false,
      bibliography_included: book?.bibliography_included ?? false,
      acquisition_type: book?.acquisition_type ?? null,
      vendor_id: book?.vendor_id ?? null,
      invoice_number: book?.invoice_number ?? '',
      purchase_date: book?.purchase_date ?? '',
      unit_price: book?.unit_price ?? null,
      discount: book?.discount ?? null,
      tax: book?.tax ?? null,
      funding_source: book?.funding_source ?? '',
      donor: book?.donor ?? '',
      donation_date: book?.donation_date ?? '',
      donation_value: book?.donation_value ?? null,
      attachments: (book?.attachments ?? []) as LibraryBookAttachment[],
      digital_available: book?.digital_available ?? false,
      ebook_url: book?.ebook_url ?? '',
      preview_url: book?.preview_url ?? '',
      digital_access_type: book?.digital_access_type ?? '',
      license_info: book?.license_info ?? '',
      digital_expiry_date: book?.digital_expiry_date ?? '',
      max_loan_days: book?.max_loan_days ?? null,
      special_fine_note: book?.special_fine_note ?? '',
      member_restrictions_note: book?.member_restrictions_note ?? '',
      internal_remarks: book?.internal_remarks ?? '',
      special_instructions: book?.special_instructions ?? '',
      source: book?.source ?? '',
      replacement_info: book?.replacement_info ?? '',
      notes: book?.notes ?? '',
      authors:
        bookAuthors.length > 0
          ? bookAuthors.map((a) => ({ author_id: a.author_id, role: a.role }))
          : [{ author_id: '', role: 'main_author' }],
      subject_ids: bookSubjects.map((s) => s.subject_id),
    },
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'authors' });

  async function submit(values: LibraryBookInput) {
    if (book) {
      const result = await updateLibraryBook(book.id, values);
      handleActionResult(form, result, { successMessage: 'Book saved.' });
      if (result.ok) {
        router.push(`/library/books/${book.id}`);
        router.refresh();
      }
      return;
    }

    const result = await createLibraryBook(values);
    handleActionResult(form, result, { successMessage: 'Book added.' });
    if (result.ok) {
      router.push(`/library/books/${result.data.id}`);
      router.refresh();
    }
  }

  function onSubmit(values: LibraryBookInput) {
    startTransition(async () => {
      // Duplicate check on a NEW book with an ISBN — brief §29.
      if (!book && !dupeAcknowledged && (values.isbn_13 || values.isbn_10)) {
        const check = await checkLibraryBookDuplicates({
          isbn_13: values.isbn_13 ?? null,
          isbn_10: values.isbn_10 ?? null,
          edition: values.edition ?? null,
          publisher_id: values.publisher_id ?? null,
        });
        if (check.ok && check.data.duplicates.length > 0) {
          setDuplicates(check.data.duplicates);
          return;
        }
      }
      await submit(values);
    });
  }

  const authorOptions = lookups.authors.map((a) => ({ value: a.id, label: a.name }));
  const roleOptions = LIBRARY_BOOK_AUTHOR_ROLES.map((r) => ({
    value: r,
    label: LIBRARY_BOOK_AUTHOR_ROLE_LABELS[r],
  }));
  const subjectIds = form.watch('subject_ids') ?? [];
  const addLangIds = form.watch('additional_language_ids') ?? [];
  const acquisitionType = form.watch('acquisition_type');
  const digitalAvailable = form.watch('digital_available');
  const selectedClassId = form.watch('class_id');
  const classOptions = useMemo(
    () =>
      classChoices(lookups.classes, {
        yearId: lookups.yearId,
        years: lookups.years,
        keep: [book?.class_id],
      }),
    [lookups.classes, lookups.yearId, lookups.years, book?.class_id],
  );
  const sectionOptions = useMemo(() => {
    if (selectedClassId) {
      return lookups.sections
        .filter((s) => s.class_id === selectedClassId)
        .map((s) => ({ value: s.id, label: s.name }));
    }
    // With no class picked, "A" alone could be any class's.
    const named = classOptions.flatMap((c) =>
      lookups.sections
        .filter((s) => s.class_id === c.id)
        .map((s) => ({ value: s.id, label: `${c.name} - ${s.name}` })),
    );
    // A section saved without its class may belong to another year. Keep it.
    const saved = lookups.sections.find((s) => s.id === book?.section_id);
    return saved && !named.some((option) => option.value === saved.id)
      ? [...named, { value: saved.id, label: saved.name }]
      : named;
  }, [lookups.sections, selectedClassId, classOptions, book?.section_id]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <Card>
          <CardHeader>
            <CardTitle>Basic information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <FieldGroup columns={3}>
              <TextField control={form.control} name="title" label="Title" required className="sm:col-span-2" disabled={!canEdit} />
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                options={RECORD_STATUSES.map((s) => ({ value: s, label: RECORD_STATUS_LABELS[s] }))}
                disabled={!canEdit}
              />
              <TextField control={form.control} name="subtitle" label="Subtitle" disabled={!canEdit} />
              <TextField control={form.control} name="short_title" label="Short title" disabled={!canEdit} />
              <SelectField
                control={form.control}
                name="book_type_id"
                label="Book type"
                required
                options={lookups.bookTypes.map((t) => ({ value: t.id, label: t.name }))}
                disabled={!canEdit}
              />
              <SelectField
                control={form.control}
                name="category_id"
                label="Category"
                required
                options={lookups.categories.map((c) => ({ value: c.id, label: c.name }))}
                disabled={!canEdit}
              />
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Authors</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {fields.map((field, index) => (
              <div key={field.id} className="flex flex-wrap items-end gap-3 rounded-lg border p-3">
                <SelectField
                  control={form.control}
                  name={`authors.${index}.author_id`}
                  label="Author"
                  options={authorOptions}
                  disabled={!canEdit}
                  className="min-w-48 flex-1"
                />
                <SelectField
                  control={form.control}
                  name={`authors.${index}.role`}
                  label="Role"
                  options={roleOptions}
                  disabled={!canEdit}
                  className="min-w-40"
                />
                {canEdit && fields.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-destructive"
                    onClick={() => remove(index)}
                    aria-label="Remove author"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
            ))}
            {canEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => append({ author_id: '', role: 'main_author' })}
              >
                <Plus className="size-4" aria-hidden />
                Add author
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Bibliographic details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <FieldGroup columns={3}>
              <TextField control={form.control} name="isbn_10" label="ISBN-10" disabled={!canEdit} />
              <TextField control={form.control} name="isbn_13" label="ISBN-13" disabled={!canEdit} />
              <TextField control={form.control} name="issn" label="ISSN" disabled={!canEdit} />
              <TextField control={form.control} name="doi" label="DOI" disabled={!canEdit} />
              <TextField control={form.control} name="series_name" label="Series name" disabled={!canEdit} />
              <TextField control={form.control} name="series_number" label="Series number" disabled={!canEdit} />
              <TextField control={form.control} name="volume_number" label="Volume number" disabled={!canEdit} />
              <TextField control={form.control} name="part_number" label="Part number" disabled={!canEdit} />
              <TextField control={form.control} name="edition" label="Edition" disabled={!canEdit} />
              <TextField control={form.control} name="edition_number" label="Edition number" disabled={!canEdit} />
              <TextField control={form.control} name="publication_year" label="Publication year" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="publication_date" label="Publication date" type="date" disabled={!canEdit} />
              <SelectField
                control={form.control}
                name="publisher_id"
                label="Publisher"
                options={lookups.publishers.map((p) => ({ value: p.id, label: p.name }))}
                allowClear
                clearLabel="Not set"
                disabled={!canEdit}
              />
            </FieldGroup>
            <TextAreaField control={form.control} name="description" label="Description" rows={3} disabled={!canEdit} />
            <TextAreaField control={form.control} name="table_of_contents" label="Table of contents" rows={3} disabled={!canEdit} />
            <TextField control={form.control} name="keywords" label="Keywords" description="Comma-separated." disabled={!canEdit} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Edition &amp; publication</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup columns={3}>
              <TextField control={form.control} name="reprint_number" label="Reprint number" disabled={!canEdit} />
              <TextField control={form.control} name="reprint_year" label="Reprint year" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="copyright_year" label="Copyright year" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="original_publication_year" label="Original pub. year" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="publication_place" label="Publication place" disabled={!canEdit} />
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Classification, language &amp; academic mapping</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <FieldGroup columns={3}>
              <SelectField
                control={form.control}
                name="primary_language_id"
                label="Primary language"
                required
                options={lookups.languages.map((l) => ({ value: l.id, label: l.name }))}
                disabled={!canEdit}
              />
              <SelectField
                control={form.control}
                name="language_type"
                label="Language type"
                options={LIBRARY_LANGUAGE_TYPES.map((t) => ({ value: t, label: LIBRARY_LANGUAGE_TYPE_LABELS[t] }))}
                disabled={!canEdit}
              />
              <TextField control={form.control} name="genre" label="Genre" disabled={!canEdit} />
              <TextField control={form.control} name="collection" label="Collection" disabled={!canEdit} />
              <TextField control={form.control} name="call_number" label="Call number" disabled={!canEdit} />
              <TextField control={form.control} name="classification_number" label="Classification number" disabled={!canEdit} />
              <TextField control={form.control} name="dewey_decimal" label="Dewey decimal" disabled={!canEdit} />
              <TextField control={form.control} name="lc_number" label="Library of Congress no." disabled={!canEdit} />
              <SelectField
                control={form.control}
                name="class_id"
                label="Class"
                options={classOptions.map((c) => ({ value: c.id, label: c.name }))}
                allowClear
                clearLabel="Not set"
                disabled={!canEdit}
              />
              <SelectField
                control={form.control}
                name="section_id"
                label="Section"
                options={sectionOptions}
                allowClear
                clearLabel="Not set"
                disabled={!canEdit || sectionOptions.length === 0}
              />
              <TextField control={form.control} name="academic_year" label="Academic year" placeholder="2026-27" disabled={!canEdit} />
              <TextField control={form.control} name="board" label="Board" placeholder="CBSE / ICSE / State" disabled={!canEdit} />
              <TextField control={form.control} name="curriculum" label="Curriculum" disabled={!canEdit} />
            </FieldGroup>

            {lookups.subjects.length > 0 && (
              <CheckboxChips
                label="Subjects"
                options={lookups.subjects}
                selected={subjectIds}
                disabled={!canEdit}
                onChange={(next) => form.setValue('subject_ids', next, { shouldDirty: true })}
              />
            )}

            {lookups.languages.length > 1 && (
              <CheckboxChips
                label="Extra languages"
                options={lookups.languages.filter((l) => l.id !== form.watch('primary_language_id'))}
                selected={addLangIds}
                disabled={!canEdit}
                onChange={(next) => form.setValue('additional_language_ids', next, { shouldDirty: true })}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Physical details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <FieldGroup columns={3}>
              <TextField control={form.control} name="number_of_pages" label="Number of pages" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="binding_type" label="Binding type" disabled={!canEdit} />
              <TextField control={form.control} name="cover_type" label="Cover type" disabled={!canEdit} />
              <TextField control={form.control} name="paper_type" label="Paper type" disabled={!canEdit} />
              <TextField control={form.control} name="height_cm" label="Height (cm)" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="width_cm" label="Width (cm)" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="thickness_cm" label="Thickness (cm)" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="weight_g" label="Weight (g)" type="number" disabled={!canEdit} />
            </FieldGroup>
            <FieldGroup columns={2}>
              <SwitchField control={form.control} name="illustrations_included" label="Illustrations included" disabled={!canEdit} />
              <SwitchField control={form.control} name="maps_included" label="Maps included" disabled={!canEdit} />
              <SwitchField control={form.control} name="index_included" label="Index included" disabled={!canEdit} />
              <SwitchField control={form.control} name="bibliography_included" label="Bibliography included" disabled={!canEdit} />
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Acquisition</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup columns={3}>
              <SelectField
                control={form.control}
                name="acquisition_type"
                label="Acquisition type"
                options={LIBRARY_ACQUISITION_TYPES.map((t) => ({ value: t, label: LIBRARY_ACQUISITION_TYPE_LABELS[t] }))}
                allowClear
                clearLabel="Not set"
                disabled={!canEdit}
              />
              <SelectField
                control={form.control}
                name="vendor_id"
                label="Vendor"
                options={lookups.suppliers.map((s) => ({ value: s.id, label: s.name }))}
                allowClear
                clearLabel="Not set"
                disabled={!canEdit}
              />
              <TextField control={form.control} name="invoice_number" label="Invoice number" disabled={!canEdit} />
              <TextField control={form.control} name="purchase_date" label="Purchase date" type="date" disabled={!canEdit} />
              <TextField control={form.control} name="unit_price" label="Unit price" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="discount" label="Discount" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="tax" label="Tax" type="number" disabled={!canEdit} />
              <TextField control={form.control} name="funding_source" label="Funding source" disabled={!canEdit} />
              {acquisitionType === 'donation' && (
                <>
                  <TextField control={form.control} name="donor" label="Donor" disabled={!canEdit} />
                  <TextField control={form.control} name="donation_date" label="Donation date" type="date" disabled={!canEdit} />
                  <TextField control={form.control} name="donation_value" label="Estimated value" type="number" disabled={!canEdit} />
                </>
              )}
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Cover &amp; attachments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <TextField control={form.control} name="cover_image_url" label="Cover image URL (external)" disabled={!canEdit} />
            <BookAttachments
              schoolId={schoolId}
              value={(form.watch('attachments') ?? []) as LibraryBookAttachment[]}
              disabled={!canEdit}
              onChange={(next) => form.setValue('attachments', next, { shouldDirty: true })}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Digital library</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <SwitchField
              control={form.control}
              name="digital_available"
              label="A digital copy is available"
              disabled={!canEdit}
            />
            {digitalAvailable && (
              <FieldGroup columns={2}>
                <TextField control={form.control} name="ebook_url" label="E-book URL" disabled={!canEdit} />
                <TextField control={form.control} name="preview_url" label="Preview URL" disabled={!canEdit} />
                <TextField control={form.control} name="digital_access_type" label="Access type" disabled={!canEdit} />
                <TextField control={form.control} name="digital_expiry_date" label="Access expiry" type="date" disabled={!canEdit} />
                <TextAreaField control={form.control} name="license_info" label="Licence information" rows={2} disabled={!canEdit} className="sm:col-span-2" />
              </FieldGroup>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Circulation rules</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            <FieldGroup columns={2}>
              <SwitchField control={form.control} name="can_issue" label="Can be issued" disabled={!canEdit} />
              <SwitchField control={form.control} name="can_renew" label="Can be renewed" disabled={!canEdit} />
              <SwitchField control={form.control} name="can_reserve" label="Can be reserved" disabled={!canEdit} />
              <SwitchField
                control={form.control}
                name="reference_only"
                label="Reference only"
                description="This book never leaves the library. It can be read here but not issued out."
                disabled={!canEdit}
              />
              <TextField control={form.control} name="max_loan_days" label="Max loan days (override)" type="number" disabled={!canEdit} />
            </FieldGroup>
            <TextAreaField control={form.control} name="special_fine_note" label="Special fine rule (note)" rows={2} disabled={!canEdit} />
            <TextAreaField control={form.control} name="member_restrictions_note" label="Member restrictions (note)" rows={2} disabled={!canEdit} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Additional information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <TextAreaField control={form.control} name="librarian_remarks" label="Librarian remarks" rows={2} disabled={!canEdit} />
            <TextAreaField control={form.control} name="internal_remarks" label="Internal remarks" rows={2} disabled={!canEdit} />
            <TextAreaField control={form.control} name="special_instructions" label="Special instructions" rows={2} disabled={!canEdit} />
            <FieldGroup columns={2}>
              <TextField control={form.control} name="source" label="Source" disabled={!canEdit} />
              <TextField control={form.control} name="replacement_info" label="Replacement information" disabled={!canEdit} />
            </FieldGroup>
            <TextAreaField control={form.control} name="notes" label="Notes" rows={2} disabled={!canEdit} />
          </CardContent>
        </Card>

        {canEdit && (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => router.push(book ? `/library/books/${book.id}` : '/library/books')}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {book ? 'Save changes' : 'Add book'}
            </Button>
          </div>
        )}
      </form>

      <Dialog open={duplicates !== null} onOpenChange={(open) => !open && setDuplicates(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>This may already be catalogued</DialogTitle>
            <DialogDescription>
              A book with the same ISBN, edition and publisher is already on the list. Open that book to add a copy. Continue here if this is a separate edition.
            </DialogDescription>
          </DialogHeader>
          <ul className="divide-y rounded-lg border">
            {(duplicates ?? []).map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{d.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[d.book_code, d.edition && `Edition ${d.edition}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/library/books/${d.id}`}>View / add copy</Link>
                </Button>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDuplicates(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setDupeAcknowledged(true);
                setDuplicates(null);
                startTransition(() => submit(form.getValues()));
              }}
            >
              Continue as new edition
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Form>
  );
}

function CheckboxChips({
  label,
  options,
  selected,
  disabled,
  onChange,
}: {
  label: string;
  options: { id: string; name: string }[];
  selected: string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  /**
   * Prefixes the per-option ids.
   *
   * Two of these render on the book form — Subjects and Additional languages —
   * and an id has to be unique across the whole document, not just within one
   * group.
   */
  const groupId = useId();

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-3">
        {options.map((option) => {
          const checked = selected.includes(option.id);
          /* The chip is a <div> and its name a SIBLING <label htmlFor>, not a
             <label> wrapping the box. Radix renders a Checkbox as a <button>, a
             button is a labelable element, and a <label> forwards activation to
             the control it wraps — so the box's click bubbles to the label, the
             label re-fires it at the box, and the two loop until the tab stops
             answering. */
          const optionId = `${groupId}-${option.id}`;
          return (
            <div
              key={option.id}
              className={cn(
                'flex items-center gap-2 rounded-md border px-3 py-2 text-sm',
                disabled && 'opacity-60',
              )}
            >
              <Checkbox
                id={optionId}
                checked={checked}
                disabled={disabled}
                onCheckedChange={(next) => {
                  const set = new Set(selected);
                  if (next) set.add(option.id);
                  else set.delete(option.id);
                  onChange(Array.from(set));
                }}
              />
              <label htmlFor={optionId} className={cn(!disabled && 'cursor-pointer')}>
                {option.name}
              </label>
            </div>
          );
        })}
      </div>
    </div>
  );
}
