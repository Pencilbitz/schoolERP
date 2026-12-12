'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronLeft, ChevronRight, Loader2, Lock, Save, Trash2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  useForm,
  type Control,
  type FieldErrors,
  type FieldValues,
  type Path,
} from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AutoNumberField, type NumberingMode } from '@/components/shared/auto-number-field';
import { Form } from '@/components/ui/form';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import {
  FieldGroup,
  SelectField,
  TextAreaField,
  TextField,
  type Option,
} from '@/components/shared/form-fields';
import { checkCustomFields } from '@/features/custom-fields/check-on-submit';
import { checkRequiredFields } from '@/features/custom-fields/check-required';
import { FormPanel, FormSectionNav } from '@/components/shared/form-shell';
import { LayoutFieldGroup, type FieldSubgroup } from '@/features/custom-fields/layout-fields';
import type { ResolvedField, ResolvedGroup } from '@/features/custom-fields/layout';
import {
  BLOOD_GROUP_OPTIONS,
  GENDER_OPTIONS,
  type DetailField,
} from '@/features/students/fields';
import {
  createStudent,
  deleteStudent,
  peekNextAdmissionNo,
  updateStudent,
} from '@/features/students/actions';
import { studentSchema, type StudentInput } from '@/features/students/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { CustomFieldForForm, StudentRow } from '@/types/database';

/**
 * The people a section is really about, read off the key each field is stored
 * under.
 *
 * Parents is forty inputs and it is two people's details laid end to end:
 * `father_*` then `mother_*`. Drawn as one grid they run together — a clerk
 * filling in a mother's mobile has nothing on screen confirming which of the
 * two columns of near-identical labels they are in.
 *
 * The same table the admission form uses, because it is the same section: the
 * record captured at admission carries straight over into the student row.
 *
 * Keyed by SECTION rather than applied to the whole form, because a prefix is
 * not evidence on its own — `mother_tongue` is a fact about the child, lives in
 * Personal, and must not end up under a MOTHER heading.
 */
const FIELD_SUBGROUPS: Record<string, { prefix: string; key: string; title: string }[]> = {
  parents: [
    { prefix: 'father_', key: 'father', title: 'Father' },
    { prefix: 'mother_', key: 'mother', title: 'Mother' },
  ],
};

function subgroupOf(
  field: { source: string; key: string },
  group: { key: string },
): FieldSubgroup | null {
  // Only the `details` bag is prefixed this way. A school's own field named
  // `father_uniform_size` is its own business and is not filed under Father.
  if (field.source !== 'detail') return null;
  const table = FIELD_SUBGROUPS[group.key];
  if (!table) return null;
  const match = table.find((entry) => field.key.startsWith(entry.prefix));
  return match ? { key: match.key, title: match.title } : null;
}

/**
 * What this form counts as a required field.
 *
 * Nothing local any more. `resolveLayout` forces `required` on for every field
 * in `ALWAYS_REQUIRED_FIELDS` — the name, the class and the section — so the
 * layout the server resolved already agrees with the asterisks the inputs wear.
 * The set that used to live here listed `first_name` alone and had to be kept in
 * step with `studentSchema` by hand, which is exactly how a count comes to
 * disagree with the form under it.
 */
function isRequired(field: ResolvedField): boolean {
  return field.required;
}

/**
 * The sections carrying a message, in the school's own arrangement.
 *
 * Errors are keyed by storage path — `details.father_mobile`,
 * `custom_fields.<id>`, or a bare column — and none of those says which tab the
 * field was arranged onto. Only the layout knows, so the walk goes the other
 * way: over the layout, asking the error bag about each field.
 */
function groupsWithErrors(
  layout: ResolvedGroup[],
  errors: FieldErrors<StudentInput>,
): Set<string> {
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

interface StudentFormProps {
  student: StudentRow | null;
  sessions: { id: string; name: string; is_active: boolean }[];
  classes: { id: string; name: string }[];
  sectionsByClass: Record<string, string[]>;
  /** The price lists a student can be charged from. */
  feeCategories: { id: string; name: string }[];
  customFields: CustomFieldForForm[];
  /**
   * How this school has arranged the student record: which fields it asks,
   * under which headings, in what order, and which it insists on. Resolved on
   * the server so the first paint is already the configured form rather than
   * the shipped one rearranging itself.
   */
  layout: ResolvedGroup[];
  canEdit: boolean;
}

export function StudentForm({
  student,
  sessions,
  classes,
  sectionsByClass,
  feeCategories,
  customFields,
  layout,
  canEdit,
}: StudentFormProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState(layout[0]?.key ?? 'core');
  const formRef = useRef<HTMLFormElement>(null);

  // A promoted row is last year's history: visible, never editable.
  const readOnly = !canEdit || Boolean(student?.promoted);

  /**
   * Switch sections and go back to the top of the new one.
   *
   * Only for the footer buttons. Somebody pressing Next has just read to the
   * bottom of a tall section, and leaving them at that scroll position drops
   * them into the middle of the next one — or, when the next section is
   * shorter, onto blank space below its end.
   */
  function moveToSection(key: string) {
    setTab(key);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const form = useForm<StudentInput>({
    resolver: zodResolver(studentSchema),
    defaultValues: {
      academic_session_id:
        student?.academic_session_id ?? sessions.find((s) => s.is_active)?.id ?? '',
      admission_no: student?.admission_no ?? '',
      first_name: student?.first_name ?? '',
      last_name: student?.last_name ?? '',
      gender: student?.gender ?? '',
      dob: student?.dob ?? '',
      email: student?.email ?? '',
      phone: student?.phone ?? '',
      guardian_name: student?.guardian_name ?? '',
      guardian_phone: student?.guardian_phone ?? '',
      father_name: student?.father_name ?? '',
      mother_name: student?.mother_name ?? '',
      class_name: student?.class_name ?? '',
      fee_category_id: student?.fee_category_id ?? '',
      section: student?.section ?? '',
      roll_no: student?.roll_no ?? '',
      religion: student?.religion ?? '',
      blood_group: student?.blood_group ?? '',
      date_of_admission: student?.date_of_admission ?? '',
      status: student?.status ?? 'active',
      details: (student?.details ?? {}) as StudentInput['details'],
      custom_fields: (student?.custom_fields ?? {}) as StudentInput['custom_fields'],
    },
  });

  const selectedClass = form.watch('class_name');
  const selectedSession = form.watch('academic_session_id');

  /**
   * The number this school's admission register would give the next child.
   *
   * ── Why only while adding ───────────────────────────────────────────────
   * An existing record's admission number is a fact about a child who already
   * has one. Offering to replace it with "the next one" would be offering to
   * renumber them, which is not a thing a school does from an edit form.
   *
   * `undefined` while the register is being asked, `null` once it is known
   * there is no answer — the two are different screens, and 0505 made the
   * second one rare: a school with no series configured is now previewed off
   * the built-in ADM shape, positioned past whatever is already on the roll.
   */
  const numberable = !student && !readOnly;
  const [series, setSeries] = useState<string | null | undefined>(
    numberable ? undefined : null,
  );
  const [numbering, setNumbering] = useState<NumberingMode>('auto');

  /*
   * Asked again whenever the class or the year changes, because both can carry
   * a register of their own — a school keeping one admission book per class has
   * a different next number for each, and 0241 lets a run be claimed by a year.
   */
  useEffect(() => {
    if (!numberable) return;
    let cancelled = false;

    void peekNextAdmissionNo(selectedClass || null, selectedSession || null).then((result) => {
      if (cancelled) return;
      const next = result.ok ? result.data : '';
      setSeries(next || null);

      if (!next) {
        // Nothing to be automatic about.
        setNumbering('manual');
        return;
      }
      if (numbering === 'auto') {
        form.setValue('admission_no', next, { shouldValidate: true });
      }
    });

    return () => {
      cancelled = true;
    };
    // `numbering` is read, not depended on for its own sake: switching back to
    // Automatic re-asks the register, which is what should happen.
  }, [numberable, selectedClass, selectedSession, numbering, form]);

  const sectionOptions = useMemo<Option[]>(
    () =>
      (sectionsByClass[selectedClass ?? ''] ?? []).map((name) => ({ label: name, value: name })),
    [sectionsByClass, selectedClass],
  );

  /**
   * The column inputs, keyed so the layout can place them.
   *
   * These cannot be derived from a type name the way a detail field can:
   * `class_name` drives the section list beside it, `academic_session_id` is a
   * query, `section` disables itself when the chosen class has none. So the form
   * builds them and the layout decides whether and where each one appears.
   *
   * Labels come from the layout, not from here — a school that calls a guardian
   * a "sponsor" renamed the field, and the rename has to reach the input.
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

  const col = (key: keyof StudentInput & string, fallback: string) => ({
    control: form.control,
    name: key as Path<StudentInput>,
    label: columnFields.get(key)?.label ?? fallback,
    required: columnFields.get(key)?.required ?? false,
    disabled: readOnly,
  });

  const slots: Record<string, ReactNode> = {
    first_name: <TextField {...col('first_name', 'First name')} required />,
    last_name: <TextField {...col('last_name', 'Last name')} />,
    gender: (
      <SelectField {...col('gender', 'Gender')} options={GENDER_OPTIONS} allowClear clearLabel="Not set" />
    ),
    dob: <TextField {...col('dob', 'Date of birth')} type="date" />,
    religion: <TextField {...col('religion', 'Religion')} />,
    blood_group: (
      <SelectField
        {...col('blood_group', 'Blood group')}
        options={BLOOD_GROUP_OPTIONS}
        allowClear
        clearLabel="Not set"
      />
    ),
    admission_no: numberable ? (
      <AutoNumberField
        control={form.control}
        name="admission_no"
        label={columnFields.get('admission_no')?.label ?? 'Admission number'}
        register="admission register"
        series={series}
        mode={numbering}
        disabled={readOnly}
        required={columnFields.get('admission_no')?.required ?? false}
        onModeChange={(next) => {
          setNumbering(next);
          if (next === 'auto' && series) {
            form.setValue('admission_no', series, { shouldValidate: true });
          }
        }}
      />
    ) : (
      <TextField
        {...col('admission_no', 'Admission number')}
        description="One number identifies one child for as long as they are at the school, in every academic year."
      />
    ),
    academic_session_id: (
      <SelectField
        {...col('academic_session_id', 'Academic session')}
        options={sessions.map((entry) => ({
          label: entry.is_active ? `${entry.name} · Active` : entry.name,
          value: entry.id,
        }))}
      />
    ),
    date_of_admission: <TextField {...col('date_of_admission', 'Date of admission')} type="date" />,
    /*
     * No "Not assigned" on either of these two any more.
     *
     * A clear option on a required select is a way to un-answer it — the input
     * offers the empty value, the resolver refuses it, and the reader is left
     * looking at a red message under a box they just used. `layout-fields.tsx`
     * has bound `allowClear` to `!field.required` for the dynamic inputs since
     * it was written; these are the hand-built slots, and they were the two that
     * disagreed.
     */
    class_name: (
      <SelectField
        {...col('class_name', 'Class')}
        options={classes.map((entry) => ({ label: entry.name, value: entry.name }))}
        description={
          classes.length === 0
            ? 'No classes are set up yet — add them under Settings → Classes.'
            : undefined
        }
      />
    ),
    fee_category_id: (
      <SelectField
        {...col('fee_category_id', 'Fee category')}
        options={feeCategories.map((entry) => ({ label: entry.name, value: entry.id }))}
        allowClear
        clearLabel="Not allocated"
        description="Which price list this student is charged from. Without one, no fee structure applies to them."
      />
    ),
    /*
     * Left enabled with an empty list when the class has none, deliberately.
     *
     * A section is required of every school now, so a class nobody has divided
     * is a class no child can be admitted to — and the way out is to add a
     * section, not to save the child without one. A disabled box says "not your
     * decision"; an empty one that names the screen says what to go and do. The
     * asterisk comes from the layout, so the refusal is already legible beside
     * it.
     */
    section: (
      <SelectField
        {...col('section', 'Section')}
        options={sectionOptions}
        description={
          selectedClass && sectionOptions.length === 0
            ? `${selectedClass} has no sections yet — add one under Settings → Classes before admitting a student to it.`
            : 'The roll this student joins. It decides their attendance register, class list and mark sheet.'
        }
      />
    ),
    roll_no: (
      <TextField
        {...col('roll_no', 'Roll number')}
        type="number"
        description="Unique within the class and section for the session. Leave it blank until the class is numbered."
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
    phone: <TextField {...col('phone', 'Phone')} type="tel" />,
    email: <TextField {...col('email', 'Email')} type="email" />,
    guardian_name: <TextField {...col('guardian_name', 'Guardian name')} />,
    guardian_phone: <TextField {...col('guardian_phone', 'Guardian phone')} type="tel" />,
    father_name: <TextField {...col('father_name', "Father's name")} />,
    mother_name: <TextField {...col('mother_name', "Mother's name")} />,
  };

  // A layout that lost the open tab — a section renamed or removed under a stale
  // page — falls back to the first rather than rendering an empty panel.
  const activeTab = layout.some((group) => group.key === tab) ? tab : (layout[0]?.key ?? '');

  /** The section a field lives in, so a validation failure can open its tab. */
  function tabHolding(source: string, key: string) {
    return layout.find((group) =>
      group.fields.some((field) => field.source === source && field.key === key),
    )?.key;
  }

  /**
   * What the rail draws: every section, how many fields it holds, how many of
   * them this school insists on, and whether it is carrying a message.
   *
   * The failure marks go on every failing section rather than only the one the
   * form jumped to — a second problem further along is then visible from here
   * instead of being discovered after the next Save.
   *
   * Required counts are a property of the layout, not of what has been typed.
   * Counting *unanswered* required fields would mean subscribing to every value
   * and re-rendering the whole form on each keystroke, to say something the
   * reader can already see in the field they are standing in.
   */
  const { errors } = form.formState;

  const sections = useMemo(() => {
    const invalid = groupsWithErrors(layout, errors);

    return layout.map((group) => ({
      key: group.key,
      title: group.title,
      count: group.fields.length,
      required: group.fields.filter(isRequired).length,
      invalid: invalid.has(group.key),
    }));
  }, [layout, errors]);

  const requiredTotal = sections.reduce((sum, section) => sum + section.required, 0);
  const requiredSections = sections.filter((section) => section.required > 0).length;

  /**
   * Where to look when the resolver refuses.
   *
   * `studentSchema` runs before `onSubmit` does, so none of the tab-switching in
   * there happens for a schema failure — and its complaints land on fields that
   * may be sections away: the name on the first, a malformed email on the
   * third. Without this the reader gets a red box on whichever section they
   * happened to be looking at, or on none at all, and a Save button that
   * appears to have done nothing.
   */
  function onInvalid(failures: FieldErrors<StudentInput>) {
    const invalid = groupsWithErrors(layout, failures);
    const first = layout.find((group) => invalid.has(group.key));
    if (first) setTab(first.key);
  }

  function onSubmit(values: StudentInput) {
    // The school's own rules, checked before the round trip. A failure here is
    // on a tab that may not be open, so open it — a Save button that quietly
    // does nothing is the worst version of a required field.
    if (!checkCustomFields(form, customFields)) {
      const failed = Object.keys(form.formState.errors.custom_fields ?? {})[0];
      const target = failed ? tabHolding('custom', failed) : undefined;
      if (target) setTab(target);
      return;
    }

    // The requirements this school added to built-in fields. Checked after the
    // custom ones so a form failing both opens on the earlier problem.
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
      const result = student
        ? await updateStudent(student.id, values)
        : await createStudent(
            // Under Automatic the box holds a preview. Sending it would write a
            // number the register has not moved past; blank means the register
            // issues one inside the insert, so two clerks adding a child at the
            // same moment get two numbers rather than a collision. See 0505.
            numbering === 'auto' && series ? { ...values, admission_no: '' } : values,
          );

      const data = handleActionResult(form, result, {
        successMessage: student ? 'Student saved.' : 'Student added.',
      });
      if (!data) return;

      if (student) router.refresh();
      else router.push(`/students/${(data as { id: string }).id}`);
    });
  }

  return (
    <Form {...form}>
      <form
        ref={formRef}
        onSubmit={form.handleSubmit(onSubmit, onInvalid)}
        // `scroll-mt-20`, not `scroll-mt-6`: the app header is `sticky top-0`
        // and `h-14`, so scrolling this element flush to the top of the
        // viewport parks its first rows behind it. The margin has to clear 56px
        // of header before it starts leaving a gap.
        className="scroll-mt-20 space-y-5"
        noValidate
      >
        {student?.promoted && (
          <div className="flex items-start gap-3 rounded-lg border border-info/30 bg-info/5 p-3 text-sm">
            <Lock className="mt-0.5 size-4 shrink-0 text-info-strong" aria-hidden />
            <p>
              This student has been promoted forward. The record for this session is kept as
              read-only history — edit them in the newer session instead.
            </p>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setTab}>
          {/*
            Two columns from `xl`, one below it. The student record is the same
            object the admission form captures — a school's own list of sections,
            each holding a school's own list of fields — and it navigates the
            same way: a rail beside the fields rather than a strip above them,
            which at eight sections is a scrolling row where the section you
            want is off the side and the one you are on may be too.

            The rail is `sticky` because a section can be seventeen hundred
            pixels tall, and a map that scrolls off the top of the screen is a
            map you have to go back for. `items-start` is what lets it stick — a
            stretched grid item is as tall as the row and has nothing to slide
            within. It sticks BELOW the app header, which is `sticky top-0 z-40`
            and 3.5rem tall; the rail carries no z-index of its own, so pinning
            it at `top-4` would slide it underneath. The height cap and its own
            scrollbar are for a school with more sections than fit the screen:
            without them the last one is unreachable while the rail is pinned.
          */}
          <div className="grid gap-5 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start">
            <div className="min-w-0 xl:sticky xl:top-[4.5rem] xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:overscroll-contain">
              <FormSectionNav sections={sections} />
            </div>

            <div className="min-w-0">
              {layout.map((group, index) => {
                const previous = layout[index - 1];
                const next = layout[index + 1];

                return (
                  <TabsContent key={group.key} value={group.key}>
                    <FormPanel
                      index={index}
                      total={layout.length}
                      title={group.title}
                      description={group.description}
                      footer={
                        (previous || next) && (
                          <div className="flex items-center justify-between gap-2">
                            {/*
                              Both slots are always occupied — an empty span
                              holds the first section's missing Back button — so
                              Next does not slide to the left edge on section one
                              and back to the right on section two. A control
                              that moves is a control you have to look for.
                            */}
                            {previous ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="max-w-[45%] gap-1 text-muted-foreground hover:text-foreground"
                                onClick={() => moveToSection(previous.key)}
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
                                onClick={() => moveToSection(next.key)}
                              >
                                <span className="truncate">Next: {next.title}</span>
                                <ChevronRight className="size-4 shrink-0" aria-hidden />
                              </Button>
                            ) : (
                              <span aria-hidden />
                            )}
                          </div>
                        )
                      }
                    >
                      <LayoutFieldGroup
                        control={form.control}
                        group={group}
                        slots={slots}
                        disabled={readOnly}
                        // The panel header has already printed the section
                        // title. The same words twice, four lines apart, read as
                        // a rendering fault rather than as emphasis.
                        heading={false}
                        subgroupOf={subgroupOf}
                      />
                    </FormPanel>
                  </TabsContent>
                );
              })}
            </div>
          </div>
        </Tabs>

        {/*
         * Stuck to the bottom of the viewport, because the Parents section is
         * some seventeen hundred pixels tall and Save was at the end of it. On a
         * form whose sections are one tab apart, saving is not a step you arrive
         * at — it is a thing you do from wherever you happen to be.
         *
         * `bottom` comes from `--app-dock-inset` rather than being zero. A
         * school using the dock navigation has a `fixed`, `z-30` bar across the
         * foot of the window, and the viewport bottom is behind it — so a plain
         * `bottom-0` would put Save underneath the dock with no way to scroll it
         * into view. The layout publishes the height; this reads it, and falls
         * back to zero for the modes that have no dock.
         */}
        <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
          {/* Hidden on a phone, where the bar has room for the buttons and
              nothing else, and where wrapping this onto its own line pushes Save
              down twice as far. The asterisks on the rail say the same thing and
              are already on screen. */}
          <div className="mr-auto hidden items-center gap-3 sm:flex">
            {student && <Badge variant="outline">Added {student.created_at.slice(0, 10)}</Badge>}

            {!readOnly && requiredTotal > 0 && (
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
            <Link href="/students">Cancel</Link>
          </Button>

          {student && canEdit && !student.promoted && (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="ghost" className="text-destructive">
                  <Trash2 className="size-4" aria-hidden />
                  Delete
                </Button>
              }
              title="Delete this student?"
              description="Everything linked to them, including attendance, letters and receipts, is lost. Marking them inactive is usually the better choice."
              confirmLabel="Delete student"
              destructive
              onConfirm={async () => {
                if (toastResult(await deleteStudent(student.id), 'Student deleted.') !== undefined) {
                  router.push('/students');
                }
              }}
            />
          )}

          {!readOnly && (
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              {student ? 'Save changes' : 'Add student'}
            </Button>
          )}
        </div>
      </form>
    </Form>
  );
}

/**
 * Renders one declarative section of `details` fields. Shared by the student
 * form and the admission enquiry form so both capture the same record shape.
 */
export function DetailFieldGroup<TValues extends FieldValues>({
  control,
  title,
  description,
  fields,
  disabled,
  prefix = 'details',
}: {
  control: Control<TValues>;
  title?: string;
  description?: string;
  fields: DetailField[];
  disabled?: boolean;
  prefix?: string;
}) {
  return (
    <FieldGroup title={title} description={description} columns={3}>
      {fields.map((field) => {
        const name = `${prefix}.${field.key}` as Path<TValues>;
        const shared = { control, name, label: field.label, disabled, placeholder: field.placeholder };
        const wide = field.wide ? 'sm:col-span-2 lg:col-span-3' : undefined;

        switch (field.type) {
          case 'multiline':
            return <TextAreaField key={field.key} {...shared} rows={3} className={wide} />;
          case 'select':
            return (
              <SelectField
                key={field.key}
                {...shared}
                options={field.options ?? []}
                allowClear
                clearLabel="Not set"
                className={wide}
              />
            );
          case 'number':
            return (
              <TextField key={field.key} {...shared} type="number" inputMode="decimal" className={wide} />
            );
          case 'date':
            return <TextField key={field.key} {...shared} type="date" className={wide} />;
          case 'tel':
            return <TextField key={field.key} {...shared} type="tel" className={wide} />;
          case 'email':
            return <TextField key={field.key} {...shared} type="email" className={wide} />;
          default:
            return <TextField key={field.key} {...shared} className={wide} />;
        }
      })}
    </FieldGroup>
  );
}
