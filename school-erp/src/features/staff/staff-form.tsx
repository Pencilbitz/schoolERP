'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  FileUp,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Save,
  Trash2,
  UploadCloud,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useForm, type FieldErrors, type Path } from 'react-hook-form';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { AutoNumberField, type NumberingMode } from '@/components/shared/auto-number-field';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextField, type Option } from '@/components/shared/form-fields';
import { checkCustomFields } from '@/features/custom-fields/check-on-submit';
import { checkRequiredFields } from '@/features/custom-fields/check-required';
import { FormPanel, FormSectionNav, type FormSection } from '@/components/shared/form-shell';
import { LayoutFieldGroup } from '@/features/custom-fields/layout-fields';
import type { ResolvedField, ResolvedGroup } from '@/features/custom-fields/layout';
import { GENDER_OPTIONS } from '@/features/students/fields';
import {
  addStaffDocument,
  createStaff,
  deleteStaff,
  peekNextEmployeeNo,
  removeStaffDocument,
  updateStaff,
} from '@/features/staff/actions';
import { staffSchema, type StaffInput } from '@/features/staff/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate, fullName } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { StoredFileLink } from '@/lib/storage/stored-file-link';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { CustomFieldForForm, StaffRow } from '@/types/database';

/**
 * What this form counts as a required field.
 *
 * Nothing local any more — `resolveLayout` forces `required` on for the name,
 * the department and the access role. Same change, same reasoning, as the
 * student form: see `ALWAYS_REQUIRED_FIELDS`.
 */
function isRequired(field: ResolvedField): boolean {
  return field.required;
}

/**
 * The sections carrying a message, in the school's own arrangement.
 *
 * Errors are keyed by storage path — `details.pan_number`, `custom_fields.<id>`
 * or a bare column — and none of those says which section the field was
 * arranged onto. Only the layout knows, so the walk goes the other way: over
 * the layout, asking the error bag about each field.
 */
function groupsWithErrors(layout: ResolvedGroup[], errors: FieldErrors<StaffInput>): Set<string> {
  const invalid = new Set<string>();

  for (const group of layout) {
    for (const field of group.fields) {
      const bag =
        field.source === 'detail'
          ? (errors.details as Record<string, unknown> | undefined)
          : field.source === 'custom'
            ? (errors.custom_fields as Record<string, unknown> | undefined)
            : (errors as Record<string, unknown>);

      if (bag?.[field.key]) invalid.add(group.key);
    }
  }

  return invalid;
}

interface StaffFormProps {
  staff: StaffRow | null;
  departments: { id: string; name: string }[];
  designations: { id: string; name: string; department_id: string }[];
  roles: { id: string; name: string }[];
  staffOptions: { id: string; first_name: string; last_name: string | null }[];
  customFields: CustomFieldForForm[];
  /** How this school has arranged the staff record. See the student form. */
  layout: ResolvedGroup[];
  canEdit: boolean;
}

export function StaffForm({
  staff,
  departments,
  designations,
  roles,
  staffOptions,
  customFields,
  layout,
  canEdit,
}: StaffFormProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState(layout[0]?.key ?? 'core');
  const formRef = useRef<HTMLFormElement>(null);

  /**
   * Switch sections and go back to the top of the new one.
   *
   * Only for the footer buttons. Somebody pressing Next has just read to the
   * bottom of a tall section, and leaving them at that scroll position drops
   * them into the middle of the next one.
   */
  function moveToSection(key: string) {
    setTab(key);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const form = useForm<StaffInput>({
    resolver: zodResolver(staffSchema),
    defaultValues: {
      employee_no: staff?.employee_no ?? '',
      first_name: staff?.first_name ?? '',
      last_name: staff?.last_name ?? '',
      gender: staff?.gender ?? '',
      dob: staff?.dob ?? '',
      email: staff?.email ?? '',
      phone: staff?.phone ?? '',
      department_id: staff?.department_id ?? '',
      designation_id: staff?.designation_id ?? '',
      reporting_head_id: staff?.reporting_head_id ?? '',
      role_id: staff?.role_id ?? '',
      date_of_joining: staff?.date_of_joining ?? '',
      status: staff?.status ?? 'active',
      details: (staff?.details ?? {}) as StaffInput['details'],
      custom_fields: (staff?.custom_fields ?? {}) as StaffInput['custom_fields'],
    },
  });

  /**
   * The id this school's employee register would give the next person.
   *
   * Only while adding, for the same reason the student form only offers an
   * admission number while adding: an existing record's id is a fact about
   * somebody who already has one, and a form that offered to replace it would
   * be offering to renumber them. See 0505 for why this can be offered at all.
   */
  const numberable = !staff && canEdit;
  const [series, setSeries] = useState<string | null | undefined>(
    numberable ? undefined : null,
  );
  const [numbering, setNumbering] = useState<NumberingMode>('auto');

  useEffect(() => {
    if (!numberable) return;
    let cancelled = false;

    void peekNextEmployeeNo().then((result) => {
      if (cancelled) return;
      const next = result.ok ? result.data : '';
      setSeries(next || null);

      if (!next) {
        setNumbering('manual');
        return;
      }
      if (numbering === 'auto') {
        form.setValue('employee_no', next, { shouldValidate: true });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [numberable, numbering, form]);

  const departmentId = form.watch('department_id');

  // Designations belong to a department, so the list narrows as one is picked.
  const designationOptions = useMemo<Option[]>(
    () =>
      designations
        .filter((d) => !departmentId || d.department_id === departmentId)
        .map((d) => ({ label: d.name, value: d.id })),
    [designations, departmentId],
  );

  // A staff member cannot report to themselves, so they are the one name
  // missing from their own picker.
  const reportingHeadOptions = useMemo<Option[]>(
    () =>
      staffOptions
        .filter((s) => s.id !== staff?.id)
        .map((s) => ({ label: fullName(s.first_name, s.last_name), value: s.id })),
    [staffOptions, staff?.id],
  );

  /**
   * The column inputs, keyed so the layout can place them. `designation_id`
   * narrows to the chosen department and `role_id` carries its own explanation,
   * so these are built here rather than derived from a type name.
   */
  const columnFields = useMemo(
    () =>
      new Map<string, ResolvedField>(
        layout
          .flatMap((group) => group.fields)
          .filter((field) => field.source === 'column')
          .map((field) => [field.key, field]),
      ),
    [layout],
  );

  const col = (key: string, fallback: string) => ({
    control: form.control,
    name: key as Path<StaffInput>,
    label: columnFields.get(key)?.label ?? fallback,
    required: columnFields.get(key)?.required ?? false,
    disabled: !canEdit,
  });

  const slots: Record<string, ReactNode> = {
    first_name: <TextField {...col('first_name', 'First name')} required />,
    last_name: <TextField {...col('last_name', 'Last name')} />,
    gender: (
      <SelectField {...col('gender', 'Gender')} options={GENDER_OPTIONS} allowClear clearLabel="Not set" />
    ),
    dob: <TextField {...col('dob', 'Date of birth')} type="date" />,
    phone: <TextField {...col('phone', 'Mobile')} type="tel" />,
    email: <TextField {...col('email', 'Work email')} type="email" />,
    employee_no: numberable ? (
      <AutoNumberField
        control={form.control}
        name="employee_no"
        label={columnFields.get('employee_no')?.label ?? 'Employee ID'}
        register="employee register"
        series={series}
        mode={numbering}
        disabled={!canEdit}
        required={columnFields.get('employee_no')?.required ?? false}
        onModeChange={(next) => {
          setNumbering(next);
          if (next === 'auto' && series) {
            form.setValue('employee_no', series, { shouldValidate: true });
          }
        }}
      />
    ) : (
      <TextField {...col('employee_no', 'Employee ID')} description="Unique within the school." />
    ),
    /*
     * No "Unassigned" on the department or the access role any more — both are
     * required of every school now, and a clear option on a required select is
     * a way to un-answer it. See the same note on the student form's class.
     *
     * A school with no departments is named the screen rather than shown an
     * empty dropdown: it is one list, made once, and every staff record after it
     * depends on it.
     */
    department_id: (
      <SelectField
        {...col('department_id', 'Department')}
        options={departments.map((entry) => ({ label: entry.name, value: entry.id }))}
        description={
          departments.length === 0
            ? 'No departments are set up yet — add them under Settings → Departments before adding staff.'
            : 'Decides their ID card design, who approves their leave, and where they appear in the directory.'
        }
      />
    ),
    designation_id: (
      <SelectField
        {...col('designation_id', 'Designation')}
        options={designationOptions}
        allowClear
        clearLabel="Unassigned"
        disabled={!canEdit || designationOptions.length === 0}
        description={
          departmentId && designationOptions.length === 0
            ? 'This department has no designations yet.'
            : undefined
        }
      />
    ),
    date_of_joining: <TextField {...col('date_of_joining', 'Date of joining')} type="date" />,
    reporting_head_id: (
      <SelectField
        {...col('reporting_head_id', 'Reporting head')}
        options={reportingHeadOptions}
        allowClear
        clearLabel="Unassigned"
        description="Who this employee's leave requests are sent to for approval."
      />
    ),
    role_id: (
      <SelectField
        {...col('role_id', 'Access role')}
        options={roles.map((entry) => ({ label: entry.name, value: entry.id }))}
        description={
          roles.length === 0
            ? 'No access roles are set up yet — add them under Settings → Roles.'
            : 'What their login may reach. Applied when the account is created.'
        }
      />
    ),
    status: (
      <SelectField
        {...col('status', 'Status')}
        options={[
          { label: 'Active', value: 'active' },
          { label: 'Inactive', value: 'inactive' },
        ]}
      />
    ),
  };

  const activeTab =
    layout.some((group) => group.key === tab) || tab === 'documents'
      ? tab
      : (layout[0]?.key ?? '');

  function tabHolding(source: string, key: string) {
    return layout.find((group) =>
      group.fields.some((field) => field.source === source && field.key === key),
    )?.key;
  }

  /**
   * What the rail draws: every section, how many fields it holds, how many of
   * them this school insists on, and whether it is carrying a message.
   *
   * Documents are files, not fields — they have nothing to arrange, so they sit
   * outside the layout rather than inside it, and only exist once the record
   * does. They still get a rail row: a section you cannot see from the map is a
   * section nobody visits.
   */
  const { errors } = form.formState;

  const sections = useMemo<Required<Pick<FormSection, 'key' | 'title' | 'count' | 'required' | 'invalid'>>[]>(() => {
    const invalid = groupsWithErrors(layout, errors);

    const list = layout.map((group) => ({
      key: group.key,
      title: group.title,
      count: group.fields.length,
      required: group.fields.filter(isRequired).length,
      invalid: invalid.has(group.key),
    }));

    if (staff) {
      list.push({
        key: 'documents',
        title: 'Documents',
        count: staff.documents.length,
        required: 0,
        invalid: false,
      });
    }

    return list;
  }, [layout, errors, staff]);

  const requiredTotal = sections.reduce((sum, section) => sum + section.required, 0);
  const requiredSections = sections.filter((section) => section.required > 0).length;

  /**
   * Where to look when the resolver refuses.
   *
   * `staffSchema` runs before `onSubmit` does, so none of the section-switching
   * in there happens for a schema failure — and its complaints land on fields
   * that may be sections away: the name on the first, a malformed IFSC on the
   * fifth. Without this the reader gets a red box on whichever section they
   * happened to be looking at, or on none at all.
   */
  function onInvalid(failures: FieldErrors<StaffInput>) {
    const invalid = groupsWithErrors(layout, failures);
    const first = layout.find((group) => invalid.has(group.key));
    if (first) setTab(first.key);
  }

  function onSubmit(values: StaffInput) {
    // The school's own rules, checked before the round trip. A failure here is
    // on a tab that may not be open, so open it — a Save button that quietly
    // does nothing is the worst version of a required field.
    if (!checkCustomFields(form, customFields)) {
      const failed = Object.keys(form.formState.errors.custom_fields ?? {})[0];
      const target = failed ? tabHolding('custom', failed) : undefined;
      if (target) setTab(target);
      return;
    }

    const missing = checkRequiredFields(form, layout);
    if (!missing.ok) {
      const target =
        missing.firstSource && missing.firstKey
          ? tabHolding(missing.firstSource, missing.firstKey)
          : undefined;
      if (target) setTab(target);
      return;
    }

    startTransition(async () => {
      const result = staff
        ? await updateStaff(staff.id, values)
        : await createStaff(
            // The box holds a preview under Automatic. Blank is what lets the
            // register issue the id inside the insert. See 0505.
            numbering === 'auto' && series ? { ...values, employee_no: '' } : values,
          );
      const data = handleActionResult(form, result, {
        successMessage: staff ? 'Staff record saved.' : 'Staff member added.',
      });
      if (!data) return;

      if (staff) router.refresh();
      else router.push(`/staff/${(data as { id: string }).id}`);
    });
  }

  return (
    <Form {...form}>
      <form
        ref={formRef}
        onSubmit={form.handleSubmit(onSubmit, onInvalid)}
        // `scroll-mt-20`, not `scroll-mt-6`: the app header is `sticky top-0`
        // and `h-14`, so scrolling this element flush to the top of the
        // viewport parks its first rows behind it.
        className="scroll-mt-20 space-y-5"
        noValidate
      >
        <Tabs value={activeTab} onValueChange={setTab}>
          {/*
            Two columns from `xl`, one below it — the arrangement the student
            record already uses, and for the same reason: a staff record is
            seven sections, which is past the width a tab strip can hold without
            becoming a scrolling row where the section you want is off the side
            and the one you are on may be too.

            The rail is `sticky` below the 3.5rem app header, with its own
            scrollbar for a school that has added sections of its own.
          */}
          <div className="grid gap-5 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start">
            <div className="min-w-0 xl:sticky xl:top-[4.5rem] xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:overscroll-contain">
              <FormSectionNav sections={sections} />
            </div>

            <div className="min-w-0">
              {layout.map((group, index) => (
                <TabsContent key={group.key} value={group.key}>
                  <FormPanel
                    index={index}
                    total={sections.length}
                    title={group.title}
                    description={group.description}
                    // A one-section layout has nowhere to go, and `footer` is
                    // truthy even when the component inside it renders null —
                    // which would leave an empty bordered strip under the
                    // fields. So the decision is made here, not in there.
                    footer={
                      sections.length > 1 ? (
                        <SectionFooter
                          previous={sections[index - 1]}
                          next={sections[index + 1]}
                          onMove={moveToSection}
                        />
                      ) : undefined
                    }
                  >
                    <div className="space-y-6">
                      <LayoutFieldGroup
                        control={form.control}
                        group={group}
                        slots={slots}
                        disabled={!canEdit}
                        // The panel header has already printed the section
                        // title. The same words twice, four lines apart, read
                        // as a rendering fault rather than as emphasis.
                        heading={false}
                      />

                      {group.key === layout[0]?.key && staff?.login_enabled && (
                        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-success/40 bg-success/5 px-4 py-3 text-sm">
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success/15 text-success-strong">
                            <KeyRound className="size-4" aria-hidden />
                          </span>
                          <span className="min-w-0">
                            Signs in with the username <strong>{staff.username}</strong>.
                          </span>
                          <Badge variant="outline" className="ml-auto border-success/40 text-success-strong">
                            Login active
                          </Badge>
                        </div>
                      )}
                    </div>
                  </FormPanel>
                </TabsContent>
              ))}

              {staff && (
                <TabsContent value="documents">
                  <FormPanel
                    index={layout.length}
                    total={sections.length}
                    title="Documents"
                    description="Certificates, ID proofs and contracts held against this record."
                    footer={
                      <SectionFooter
                        previous={sections[layout.length - 1]}
                        next={undefined}
                        onMove={moveToSection}
                      />
                    }
                  >
                    <StaffDocuments staff={staff} canEdit={canEdit} />
                  </FormPanel>
                </TabsContent>
              )}
            </div>
          </div>
        </Tabs>

        {/*
         * Stuck to the bottom of the viewport, because a staff section can be
         * taller than the screen and Save was at the end of it. On a form whose
         * sections are one click apart, saving is not a step you arrive at — it
         * is a thing you do from wherever you happen to be.
         *
         * `bottom` comes from `--app-dock-inset` rather than being zero: a
         * school using the dock navigation has a `fixed` bar across the foot of
         * the window, and a plain `bottom-0` would put Save underneath it.
         */}
        <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
          {/* Hidden on a phone, where the bar has room for the buttons and
              nothing else. The asterisks on the rail say the same thing. */}
          <div className="mr-auto hidden items-center gap-3 sm:flex">
            {staff && <Badge variant="outline">Added {staff.created_at.slice(0, 10)}</Badge>}

            {canEdit && requiredTotal > 0 && (
              <p className="text-xs text-muted-foreground">
                <span className="text-destructive" aria-hidden>
                  *
                </span>{' '}
                {requiredTotal} required field{requiredTotal === 1 ? '' : 's'} across{' '}
                {requiredSections} section{requiredSections === 1 ? '' : 's'}.
              </p>
            )}
          </div>

          <Button type="button" variant="outline" asChild>
            <Link href="/staff">Cancel</Link>
          </Button>

          {staff && canEdit && (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="ghost" className="text-destructive">
                  <Trash2 className="size-4" aria-hidden />
                  Delete
                </Button>
              }
              title="Delete this staff member?"
              description="Their record and uploaded documents are removed. Any login they hold is not deleted, so deactivate it under Users."
              confirmLabel="Delete staff"
              destructive
              onConfirm={async () => {
                if (toastResult(await deleteStaff(staff.id), 'Staff deleted.') !== undefined) {
                  router.push('/staff');
                }
              }}
            />
          )}

          {canEdit && (
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              {staff ? 'Save changes' : 'Add staff'}
            </Button>
          )}
        </div>
      </form>
    </Form>
  );
}

/**
 * The strip under a section's fields: the way to the one before and the one
 * after.
 *
 * Both slots are always occupied — an empty span holds the first section's
 * missing Back button — so Next does not slide to the left edge on section one
 * and back to the right on section two. A control that moves is a control you
 * have to look for.
 */
function SectionFooter({
  previous,
  next,
  onMove,
}: {
  previous?: { key: string; title: string };
  next?: { key: string; title: string };
  onMove: (key: string) => void;
}) {
  if (!previous && !next) return null;

  return (
    <div className="flex items-center justify-between gap-2">
      {previous ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="max-w-[45%] gap-1 text-muted-foreground hover:text-foreground"
          onClick={() => onMove(previous.key)}
        >
          <ChevronLeft className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{previous.title}</span>
        </Button>
      ) : (
        <span aria-hidden />
      )}

      {next ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="max-w-[55%] gap-1 font-medium"
          onClick={() => onMove(next.key)}
        >
          <span className="truncate">Next: {next.title}</span>
          <ChevronRight className="size-4 shrink-0" aria-hidden />
        </Button>
      ) : (
        <span aria-hidden />
      )}
    </div>
  );
}

const MAX_DOC_BYTES = 10 * 1024 * 1024;

/**
 * The tone a filename is drawn in, read off its extension.
 *
 * A list of eleven attachments is eleven identical grey rows, and the one the
 * reader wants — the signed contract among ten scanned certificates — is found
 * by reading every name. A PDF that is always rose and a photograph that is
 * always violet is found by looking.
 */
function documentTone(name: string): { chip: string; icon: ReactNode; kind: string } {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';

  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extension)) {
    return {
      chip: 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
      icon: <ImageIcon className="size-4" aria-hidden />,
      kind: 'Image',
    };
  }

  if (['doc', 'docx'].includes(extension)) {
    return {
      chip: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
      icon: <FileText className="size-4" aria-hidden />,
      kind: 'Document',
    };
  }

  if (extension === 'pdf') {
    return {
      chip: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
      icon: <FileText className="size-4" aria-hidden />,
      kind: 'PDF',
    };
  }

  return {
    chip: 'bg-muted text-muted-foreground',
    icon: <FileText className="size-4" aria-hidden />,
    kind: extension ? extension.toUpperCase() : 'File',
  };
}

function StaffDocuments({ staff, canEdit }: { staff: StaffRow; canEdit: boolean }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);

  async function upload(file: File) {
    if (file.size > MAX_DOC_BYTES) {
      toast.error('Files must be under 10 MB.');
      return;
    }

    setUploading(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'pdf';
      const path = `${staff.school_id}/${staff.id}/${Date.now()}.${extension}`;

      const { error } = await supabase.storage.from('staff-docs').upload(path, file);
      if (error) {
        toast.error(error.message);
        return;
      }

      toastResult(
        await addStaffDocument({
          staffId: staff.id,
          name: file.name,
          file_url: path,   // the path, not a URL — see 0394
          type: file.type,
        }),
        'Document uploaded.',
      );
      router.refresh();
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        /* A drop target as well as a button. Somebody attaching a scan has the
           file in a window beside this one, and the shortest route from there
           to here is a drag — the button is for everyone else. */
        <div
          className={cn(
            'flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors',
            dragging
              ? 'border-primary bg-primary/5'
              : 'border-border bg-surface/50 hover:border-primary/40',
          )}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files?.[0];
            if (file) upload(file);
          }}
        >
          <Input
            ref={inputRef}
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload(file);
            }}
          />

          <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary-strong">
            <UploadCloud className="size-5" aria-hidden />
          </span>

          <p className="text-sm font-medium">Drop a file here, or choose one</p>
          <p className="text-xs text-muted-foreground">
            PDF, image or Word document. Up to 10 MB.
          </p>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-1"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
          >
            {uploading ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <FileUp className="size-4" aria-hidden />
            )}
            {uploading ? 'Uploading…' : 'Upload document'}
          </Button>
        </div>
      )}

      {staff.documents.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Nothing attached yet. Qualification certificates, ID proofs and contracts belong here.
        </p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Attached
            </h4>
            <Badge variant="outline" className="tabular-nums">
              {staff.documents.length} file{staff.documents.length === 1 ? '' : 's'}
            </Badge>
          </div>

          <ul className="grid gap-2 sm:grid-cols-2">
            {staff.documents.map((document) => {
              const tone = documentTone(document.name);

              return (
                <li
                  key={document.file_url}
                  className="flex items-center gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-surface/60"
                >
                  <span
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-lg',
                      tone.chip,
                    )}
                    aria-hidden
                  >
                    {tone.icon}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{document.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {tone.kind}
                      {document.uploaded_at
                        ? ` · ${formatDate(document.uploaded_at.slice(0, 10))}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <StoredFileLink
                      bucket="staff-docs"
                      path={document.file_url}
                      variant="ghost"
                    >
                      View
                    </StoredFileLink>
                    {canEdit && (
                      <ConfirmDialog
                        trigger={
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8 text-destructive"
                            aria-label={`Remove ${document.name}`}
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        }
                        title={`Remove “${document.name}”?`}
                        description="It is detached from this record."
                        confirmLabel="Remove"
                        destructive
                        onConfirm={async () => {
                          toastResult(
                            await removeStaffDocument(staff.id, document.file_url),
                            'Document removed.',
                          );
                          router.refresh();
                        }}
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
