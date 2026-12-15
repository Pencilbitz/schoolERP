"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Save,
  TriangleAlert,
} from "@/components/icon-set";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useForm, type FieldErrors, type Path } from "react-hook-form";

import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import {
  DateField,
  SelectField,
  TextAreaField,
  TextField,
  type Option,
} from "@/components/shared/form-fields";
import { checkCustomFields } from "@/features/custom-fields/check-on-submit";
import { checkRequiredFields } from "@/features/custom-fields/check-required";
import {
  FormPanel,
  FormSectionNav,
  sectionIcon,
} from "@/components/shared/form-shell";
import {
  LayoutFieldGroup,
  type FieldSubgroup,
} from "@/features/custom-fields/layout-fields";
import type {
  ResolvedField,
  ResolvedGroup,
} from "@/features/custom-fields/layout";
import { GENDER_OPTIONS } from "@/features/students/fields";
import { createEnquiry, updateEnquiry } from "@/features/admission/actions";
import {
  enquiryFormSchema,
  type EnquiryInput,
} from "@/features/admission/schema";
import {
  ADMISSION_STAGE_LABELS,
  ENQUIRY_SOURCES,
} from "@/features/admission/constants";
import {
  describeRule,
  explainAgeProblem,
} from "@/features/admission/age-rules";
import { useTransition } from "@/hooks/use-transition";
import { titleCase } from "@/lib/format";
import { handleActionResult } from "@/lib/forms";
import type {
  AdmissionEnquiryRow,
  AdmissionStage,
  CustomFieldForForm,
} from "@/types/database";
import type { EnquiryFormOptions } from "@/features/admission/queries";
import type { SeatOptions } from "@/features/admission/seat-data";
import { SeatFields } from "@/features/admission/seat-fields";

/**
 * The key of the Fees & transport section.
 *
 * Not a `system_key` from `admission_form_layouts` — it is the one section on
 * this form that is not the school's to rearrange or switch off, because the
 * fields in it are columns the confirmation step reads and not questions asked
 * of a parent. Prefixed so it can never collide with a section a school names.
 */
const SEAT_SECTION = "__seat__";

const SOURCE_OPTIONS: Option[] = ENQUIRY_SOURCES.map((source) => ({
  label: titleCase(source),
  value: source,
}));

/**
 * The people a section is really about, read off the key each field is stored
 * under.
 *
 * Parents is forty inputs and it is two people's details laid end to end:
 * `father_*` then `mother_*`. Drawn as one grid they run together — "Father is
 * an employee of this school" ends up in the same row as "Mother's salutation"
 * — and a clerk filling in a mother's mobile has nothing on screen confirming
 * which of the two columns of near-identical labels they are in.
 *
 * Guardian is not in this table: it is one person now, and its own panel
 * heading already says whose details these are.
 *
 * Keyed by SECTION, not applied to the whole form, because a prefix is not
 * evidence on its own: `mother_tongue` is a fact about the child and lives in
 * Personal, and matching it everywhere put it under a MOTHER heading with its
 * label cut down to "Tongue". Only the two sections that really are two
 * people's details get split.
 *
 * The section keys are `system_key`s, which a school renaming "Parents" does
 * not change; the titles it can rename are matched on nothing.
 */
const FIELD_SUBGROUPS: Record<
  string,
  { prefix: string; key: string; title: string }[]
> = {
  parents: [
    { prefix: "father_", key: "father", title: "Father" },
    { prefix: "mother_", key: "mother", title: "Mother" },
  ],
};

/**
 * Columns this form marks required whatever the school configured.
 *
 * `student_name` is `min(2)` in `enquirySchema`, which is shared by every
 * school and is not a layout setting — so the layout's own `required` flag is
 * false for it and counting only that flag produced a tab with no marker
 * sitting above an input with a red asterisk on it. A required-field count that
 * disagrees with the form under it is worse than no count.
 */
const ALWAYS_REQUIRED_COLUMNS = new Set(["student_name"]);

function isRequired(field: ResolvedField): boolean {
  return (
    field.required ||
    (field.source === "column" && ALWAYS_REQUIRED_COLUMNS.has(field.key))
  );
}

function subgroupOf(
  field: { source: string; key: string },
  group: { key: string },
): FieldSubgroup | null {
  // Only the `details` bag is prefixed this way. A school's own field named
  // `father_uniform_size` is its own business and is not filed under Father.
  if (field.source !== "detail") return null;
  const table = FIELD_SUBGROUPS[group.key];
  if (!table) return null;
  const match = table.find((entry) => field.key.startsWith(entry.prefix));
  return match ? { key: match.key, title: match.title } : null;
}

/**
 * The sections carrying a message, in the school's own arrangement.
 *
 * Errors are keyed by storage path — `details.father_mobile`,
 * `custom_fields.<id>`, or a bare column — and none of those says which of the
 * eight tabs the field was arranged onto. Only the layout knows, so the walk
 * goes the other way: over the layout, asking the error bag about each field.
 */
function groupsWithErrors(
  layout: ResolvedGroup[],
  errors: FieldErrors<EnquiryInput>,
): Set<string> {
  const invalid = new Set<string>();

  for (const group of layout) {
    for (const field of group.fields) {
      const bag =
        field.source === "detail"
          ? (errors.details as Record<string, unknown> | undefined)
          : field.source === "custom"
            ? (errors.custom_fields as Record<string, unknown> | undefined)
            : (errors as Record<string, unknown>);

      if (bag?.[field.key]) invalid.add(group.key);
    }
  }

  return invalid;
}

/**
 * The full admission record. Its `details` tabs reuse the student sections, so
 * everything captured here carries straight over when the admission is
 * confirmed and the student row is created.
 */
export function EnquiryForm({
  enquiry,
  stage = "enquiry",
  submitLabel,
  options,
  customFields,
  layout,
  canEdit,
  seat = null,
  onSaved,
}: {
  enquiry: AdmissionEnquiryRow | null;
  /**
   * The stage a NEW record is created at — the enquiry unless the school has
   * switched another starting point on (0082) and the screen was reached from
   * that button. Ignored when editing: an existing record's stage is its own,
   * and moving it is the stepper's job.
   *
   * It decides the `layout` and `customFields` this form was handed, so passing
   * one without the other would ask the enquiry's questions of a record the
   * server then judges by the application's list.
   */
  stage?: AdmissionStage;
  /** What the create button says. The stage decides it; the page words it. */
  submitLabel?: string;
  options: EnquiryFormOptions;
  customFields: CustomFieldForForm[];
  /**
   * The arrangement for the stage this record has reached: the enquiry form's
   * until it becomes an application, both forms' after. Resolved on the server
   * by `formsForStage`, so the union rule — strictest requirement, earliest
   * position — is applied once, where 0034 defined it.
   */
  layout: ResolvedGroup[];
  canEdit: boolean;
  /**
   * The price lists, optional heads and bus stops this class is offered.
   *
   * Null on a new record and on any record below the evaluation step — the
   * section is not drawn, and `updateEnquiry` treats the four absent keys as
   * "unchanged" rather than as "clear", so saving from those screens cannot
   * undo a mapping made here.
   */
  seat?: SeatOptions | null;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState(layout[0]?.key ?? "core");
  const formRef = useRef<HTMLFormElement>(null);

  /*
    A new record is short enough to read in one go, so every section is on the
    page. An existing record carries far more and keeps its tabs.
  */
  const onePage = !enquiry;

  /** Bring a section that has just refused the save into view. */
  function showSection(key: string) {
    setTab(key);
    if (onePage) {
      document
        .getElementById(`section-${key}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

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
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const form = useForm<EnquiryInput>({
    resolver: zodResolver(enquiryFormSchema),
    defaultValues: {
      academic_session_id:
        enquiry?.academic_session_id ??
        options.sessions.find((s) => s.admission_enabled)?.id ??
        options.sessions.find((s) => s.is_active)?.id ??
        "",
      student_name: enquiry?.student_name ?? "",
      parent_name: enquiry?.parent_name ?? "",
      phone: enquiry?.phone ?? "",
      email: enquiry?.email ?? "",
      class_applied: enquiry?.class_applied ?? "",
      section: enquiry?.section ?? "",
      source: (enquiry?.source as EnquiryInput["source"]) ?? "walk-in",
      status: enquiry?.status ?? stage,
      dob: enquiry?.dob ?? "",
      gender: enquiry?.gender ?? "",
      address: enquiry?.address ?? "",
      previous_school: enquiry?.previous_school ?? "",
      follow_up_date: enquiry?.follow_up_date ?? "",
      notes: enquiry?.notes ?? "",
      // Only seeded where the section is actually drawn. Registering these
      // four on a form that does not show them would send them on every save
      // and make the absence rule in `updateEnquiry` unreachable.
      ...(seat
        ? {
            fee_category_id: enquiry?.fee_category_id ?? "",
            optional_fee_type_ids: enquiry?.optional_fee_type_ids ?? [],
            transport_stop_id: enquiry?.transport_stop_id ?? null,
            transport_direction: enquiry?.transport_direction ?? "both",
          }
        : {}),
      details: (enquiry?.details ?? {}) as EnquiryInput["details"],
      custom_fields: (enquiry?.custom_fields ??
        {}) as EnquiryInput["custom_fields"],
    },
  });

  const selectedClass = form.watch("class_applied");

  /**
   * The age rule for the class chosen, stated under the date of birth.
   *
   * Without it the clerk types the whole record and the trigger from 0081
   * refuses the insert — a sentence about a range nobody on this screen was
   * ever shown. 0231 made that sentence name the range; this puts it in front
   * of the mistake instead of behind it. The rule is still the database's.
   */
  const dobValue = form.watch("dob");
  const ageRule = options.agePolicy.byClass[selectedClass ?? ""];
  const ageRequirement = describeRule(ageRule, options.agePolicy);
  const ageProblem = explainAgeProblem(
    dobValue,
    selectedClass,
    options.agePolicy,
  );
  const sectionOptions = useMemo<Option[]>(
    () =>
      (options.sectionsByClass[selectedClass ?? ""] ?? []).map((name) => ({
        label: name,
        value: name,
      })),
    [options.sectionsByClass, selectedClass],
  );

  // Classes closed for admission stay selectable when already chosen, so an
  // existing record never loses its value.
  const classOptions = useMemo<Option[]>(
    () =>
      options.classes.map((c) => ({
        label: c.admission_open ? c.name : `${c.name} (closed)`,
        value: c.name,
        disabled: !c.admission_open && c.name !== enquiry?.class_applied,
      })),
    [options.classes, enquiry?.class_applied],
  );

  const columnFields = useMemo(
    () =>
      new Map<string, ResolvedField>(
        layout
          .flatMap((group) => group.fields)
          .filter((field) => field.source === "column")
          .map((field) => [field.key, field]),
      ),
    [layout],
  );

  const col = (key: string, fallback: string) => ({
    control: form.control,
    name: key as Path<EnquiryInput>,
    label: columnFields.get(key)?.label ?? fallback,
    required: columnFields.get(key)?.required ?? false,
    disabled: !canEdit,
  });

  /**
   * `status` has no slot on purpose: a new record's stage is decided by the
   * button that opened this screen and an existing one's is moved by the
   * pipeline stepper. Neither is typed here, so the layout lists no input for
   * it — a stage that could be chosen twice is a stage that can be chosen
   * differently in each place.
   */
  const slots: Record<string, ReactNode> = {
    student_name: (
      <TextField
        {...col("student_name", "Student name")}
        required
        className="sm:col-span-2"
      />
    ),
    gender: (
      <SelectField
        {...col("gender", "Gender")}
        options={GENDER_OPTIONS}
        allowClear
        clearLabel="Not set"
      />
    ),
    dob: (
      <div className="space-y-1.5">
        <DateField
          {...col("dob", "Date of birth")}
          description={ageRequirement ?? undefined}
          min={ageRule?.dob_from ?? undefined}
          max={ageRule?.dob_to ?? undefined}
        />
        {ageProblem && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive-subtle p-2.5 text-xs leading-relaxed text-destructive"
          >
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            {ageProblem}
          </p>
        )}
      </div>
    ),
    academic_session_id: (
      <SelectField
        {...col("academic_session_id", "Admission session")}
        options={options.sessions.map((entry) => ({
          label: entry.admission_enabled ? `${entry.name} · Open` : entry.name,
          value: entry.id,
        }))}
      />
    ),
    source: (
      <SelectField
        {...col("source", "Enquiry source")}
        options={SOURCE_OPTIONS}
      />
    ),
    class_applied: (
      <SelectField
        {...col("class_applied", "Class applied for")}
        options={classOptions}
        allowClear
        clearLabel="Not decided"
      />
    ),
    section: (
      <SelectField
        {...col("section", "Preferred section")}
        options={sectionOptions}
        allowClear
        clearLabel="Any"
        disabled={!canEdit || sectionOptions.length === 0}
      />
    ),
    previous_school: (
      <TextField {...col("previous_school", "Previous school")} />
    ),
    parent_name: <TextField {...col("parent_name", "Parent / guardian")} />,
    // `enquiryFormSchema` refuses a record with neither, on the grounds that an
    // enquiry nobody can be rung about cannot be followed up. Said here rather
    // than only in the message a rejected save produces, which arrives after
    // the whole form has been typed.
    phone: (
      <TextField
        {...col("phone", "Mobile")}
        type="tel"
        description="Mobile number or email. At least one is needed to follow this up."
      />
    ),
    email: <TextField {...col("email", "Email")} type="email" />,
    address: (
      <TextAreaField
        {...col("address", "Address")}
        rows={2}
        className="sm:col-span-2 lg:col-span-3"
      />
    ),
    follow_up_date: (
      <TextField {...col("follow_up_date", "Planned follow-up")} type="date" />
    ),
    // Full row, like every other textarea on the form. At two columns it was
    // the whole row already; at three it was two thirds with a hole beside it.
    notes: (
      <TextAreaField
        {...col("notes", "Notes")}
        rows={2}
        className="sm:col-span-2 lg:col-span-3"
      />
    ),
  };

  const activeTab =
    layout.some((group) => group.key === tab) || (seat && tab === SEAT_SECTION)
      ? tab
      : (layout[0]?.key ?? "");

  function tabHolding(source: string, key: string) {
    return layout.find((group) =>
      group.fields.some(
        (field) => field.source === source && field.key === key,
      ),
    )?.key;
  }

  /**
   * Which tabs are carrying a message, so every failing section is marked and
   * not just the one the form jumped to.
   *
   * Built from the layout rather than from the error object's shape: an error
   * key says `details.father_mobile`, and only the layout knows which of the
   * eight sections that field was arranged into by this school.
   *
   * Required counts come from the same walk. They are a property of the layout,
   * not of what has been typed — counting *unanswered* required fields would
   * mean subscribing to all 121 values and re-rendering the whole form on every
   * keystroke, to tell somebody something they can see in the field they are
   * standing in.
   */
  const { errors } = form.formState;

  const sections = useMemo(() => {
    const invalid = groupsWithErrors(layout, errors);

    const arranged = layout.map((group) => ({
      key: group.key,
      title: group.title,
      count: group.fields.length,
      required: group.fields.filter(isRequired).length,
      invalid: invalid.has(group.key),
    }));

    /*
     * Fees & transport last, and only where there is something to map.
     *
     * Last because it is the only section that is not a question put to the
     * family: everything above it is what the parent said, and this is what
     * the school decided as a result. It is also the answer the office arrives
     * at after reading the rest, which is the order the rail should walk.
     *
     * `required: 0` even though a fee category IS required to confirm. The
     * asterisk on this rail means "the form will not save without it", and
     * this form saves perfectly well without a category — it is the
     * CONFIRMATION that refuses, which is said on the confirmation dialog in
     * the sentence that blocks its button. Marking it here would put a red
     * star on a section that never blocks Save, which is how a rail full of
     * asterisks stops meaning anything.
     */
    if (seat) {
      arranged.push({
        key: SEAT_SECTION,
        title: "Fees & transport",
        count:
          (seat.categories.length > 0 ? 1 : 0) +
          seat.optionalHeads.length +
          (seat.stops.length > 0 ? 1 : 0),
        required: 0,
        invalid: false,
      });
    }

    return arranged;
  }, [layout, errors, seat]);

  const requiredTotal = sections.reduce(
    (sum, section) => sum + section.required,
    0,
  );
  const requiredSections = sections.filter(
    (section) => section.required > 0,
  ).length;

  /**
   * Where to look when the resolver refuses.
   *
   * `enquiryFormSchema` runs before `onSubmit` does, so none of the
   * tab-switching in there happens for a schema failure — and its two commonest
   * complaints are about fields on different tabs: the student's name on the
   * first, "a phone or an email" on the third. Without this the reader gets a
   * red box on whichever section they happened to be looking at, or on no
   * section at all, and a Save button that appears to have done nothing.
   */
  function onInvalid(failures: FieldErrors<EnquiryInput>) {
    const invalid = groupsWithErrors(layout, failures);
    const first = layout.find((group) => invalid.has(group.key));
    if (first) showSection(first.key);
  }

  function onSubmit(values: EnquiryInput) {
    // The school's own rules, checked before the round trip. A failure here is
    // on a tab that may not be open, so open it — a Save button that quietly
    // does nothing is the worst version of a required field.
    if (!checkCustomFields(form, customFields)) {
      const failed = Object.keys(form.formState.errors.custom_fields ?? {})[0];
      const target = failed ? tabHolding("custom", failed) : undefined;
      if (target) showSection(target);
      return;
    }

    const missing = checkRequiredFields(form, layout);
    if (!missing.ok) {
      const target =
        missing.firstSource && missing.firstKey
          ? tabHolding(missing.firstSource, missing.firstKey)
          : undefined;
      if (target) showSection(target);
      return;
    }

    // Checked again on submit, because the class can be changed after a date
    // that suited the previous one was typed. Same rule the trigger applies —
    // stopping here only means the clerk keeps everything else they entered.
    const ageProblemOnSubmit = explainAgeProblem(
      values.dob,
      values.class_applied,
      options.agePolicy,
    );
    if (ageProblemOnSubmit) {
      form.setError("dob", { type: "manual", message: ageProblemOnSubmit });
      const target = tabHolding("column", "dob");
      if (target) showSection(target);
      return;
    }

    startTransition(async () => {
      const result = enquiry
        ? await updateEnquiry(enquiry.id, values)
        : await createEnquiry(values);

      const data = handleActionResult(form, result, {
        successMessage: enquiry
          ? "Enquiry saved."
          : stage === "enquiry"
            ? "Enquiry created."
            : `Record created at the ${ADMISSION_STAGE_LABELS[stage]} stage.`,
      });
      if (!data) return;

      if (enquiry) {
        onSaved?.();
        router.refresh();
      } else {
        router.push(`/admission/${(data as { id: string }).id}`);
      }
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
        className="scroll-mt-20 space-y-6"
        noValidate
      >
        {onePage ? (
          <div className="surface-card divide-y divide-border overflow-hidden">
            {layout.map((group) => {
              const summary = sections.find((entry) => entry.key === group.key);

              return (
                <section
                  key={group.key}
                  id={`section-${group.key}`}
                  aria-labelledby={`section-${group.key}-title`}
                  className="grid scroll-mt-20 gap-5 p-5 sm:p-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8"
                >
                  <header className="flex items-start gap-3">
                    <span
                      className={
                        summary?.invalid
                          ? "flex size-10 shrink-0 items-center justify-center rounded-lg bg-destructive-subtle text-destructive"
                          : "flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"
                      }
                      aria-hidden
                    >
                      {sectionIcon(group.title)}
                    </span>
                    <div className="min-w-0">
                      <h3
                        id={`section-${group.key}-title`}
                        className="text-[0.9375rem] leading-snug font-semibold break-words"
                      >
                        {group.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed break-words text-muted-foreground">
                        {group.description ??
                          (summary?.required ? "Has required fields" : "Optional")}
                      </p>
                    </div>
                  </header>

                  <div className="min-w-0">
                    <LayoutFieldGroup
                      control={form.control}
                      group={group}
                      slots={slots}
                      disabled={!canEdit}
                      heading={false}
                      subgroupOf={subgroupOf}
                    />
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
        <Tabs value={activeTab} onValueChange={setTab}>
          {/*
            Two columns from `xl`, one below it. The rail is `sticky` because
            the section it navigates can be seventeen hundred pixels tall: a map
            that scrolls off the top of the screen is a map you have to go back
            for. `items-start` is what lets it stick — a stretched grid item is
            as tall as the row and has nothing to slide within.

            It sticks BELOW the header, not at the top of the window. The app
            header is `sticky top-0 z-40` and 3.5rem tall, and this rail carries
            no z-index of its own, so pinning it at `top-4` slid it underneath —
            "About the student" disappeared behind the header the moment the
            page moved, which is the one row somebody scrolling back up is
            looking for. 4.5rem is the header plus the gap it deserves.

            The height cap and its own scrollbar are for the case this rail was
            built for: a school with enough sections that the column is taller
            than the screen. Without it the last section is unreachable while
            the rail is stuck, because a stuck element does not scroll with the
            page it is pinned to.
          */}
          <div className="grid gap-5 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start">
            <div className="min-w-0 xl:sticky xl:top-[4.5rem] xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:overscroll-contain">
              <FormSectionNav sections={sections} />
            </div>

            <div className="min-w-0 space-y-0">
              {layout.map((group, index) => {
                const previous = layout[index - 1];
                // The seat section sits after the last arranged group, so the
                // last group's Next has somewhere to go rather than being the
                // one dead end on a form that otherwise walks end to end.
                const next =
                  layout[index + 1] ??
                  (seat ? { key: SEAT_SECTION, title: "Fees & transport" } : undefined);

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
                          Both slots are always occupied — an empty span holds
                          the first section's missing Back button — so Next does
                          not slide to the left edge on section one and back to
                          the right on section two. A control that moves is a
                          control you have to look for.
                        */}
                            {previous ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="max-w-[45%] gap-1 text-muted-foreground hover:text-foreground"
                                onClick={() => moveToSection(previous.key)}
                              >
                                <ChevronLeft
                                  className="size-4 shrink-0"
                                  aria-hidden
                                />
                                <span className="truncate">
                                  {previous.title}
                                </span>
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
                                <span className="truncate">
                                  Next: {next.title}
                                </span>
                                <ChevronRight
                                  className="size-4 shrink-0"
                                  aria-hidden
                                />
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
                        disabled={!canEdit}
                        heading={false}
                        subgroupOf={subgroupOf}
                      />
                    </FormPanel>
                  </TabsContent>
                );
              })}

              {/*
                Fees & transport — the one section built here rather than
                arranged by the school. See `SEAT_SECTION`.
              */}
              {seat && (
                <TabsContent value={SEAT_SECTION}>
                  <FormPanel
                    index={layout.length}
                    total={layout.length + 1}
                    title="Fees & transport"
                    description="What this child will be billed, and whether they travel by bus. This is applied to the student record as soon as the admission is confirmed."
                    footer={
                      layout.length > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="max-w-[45%] gap-1 text-muted-foreground hover:text-foreground"
                            onClick={() => moveToSection(layout[layout.length - 1].key)}
                          >
                            <ChevronLeft className="size-4 shrink-0" aria-hidden />
                            <span className="truncate">
                              {layout[layout.length - 1].title}
                            </span>
                          </Button>
                          <span aria-hidden />
                        </div>
                      )
                    }
                  >
                    <SeatFields
                      control={form.control}
                      watch={form.watch}
                      options={seat}
                      canEdit={canEdit}
                      onToggleHead={(headId, taken) => {
                        const current =
                          (form.getValues(
                            "optional_fee_type_ids" as Path<EnquiryInput>,
                          ) as string[] | undefined) ?? [];
                        const next = taken
                          ? [...new Set([...current, headId])]
                          : current.filter((id) => id !== headId);
                        form.setValue(
                          "optional_fee_type_ids" as Path<EnquiryInput>,
                          next as never,
                          { shouldDirty: true },
                        );
                      }}
                    />
                  </FormPanel>
                </TabsContent>
              )}
            </div>
          </div>
        </Tabs>
        )}

        {canEdit && (
          /*
           * Stuck to the bottom of the viewport, because the Parents section is
           * some seventeen hundred pixels tall and the Save button was at the
           * end of it. On a form whose sections are one tab apart, "save" is
           * not a step you arrive at — it is a thing you do from wherever you
           * happen to be.
           *
           * `bottom` comes from `--app-dock-inset` rather than being zero. A
           * school using the dock navigation has a `fixed`, `z-30` bar across
           * the foot of the window, and the viewport bottom is behind it — so
           * a plain `bottom-0` put Save underneath the dock with no way to
           * scroll it into view. The layout publishes the height; this reads
           * it, and falls back to zero for the two modes that have no dock.
           */
          <div
            className={
              onePage
                ? "sticky bottom-[calc(var(--app-dock-inset,0px)+0.75rem)] z-20 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-border bg-card px-5 py-3 shadow-lg sm:px-6"
                : "sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6"
            }
          >
            {requiredTotal > 0 && (
              // Hidden on a phone, where the bar has room for the buttons and
              // nothing else, and where wrapping it onto its own line pushes
              // Save down twice as far. The asterisks on the tabs say the same
              // thing and are already on screen.
              <p className="mr-auto hidden text-xs text-muted-foreground sm:block">
                <span className="text-destructive" aria-hidden>
                  *
                </span>{" "}
                {requiredTotal} required field{requiredTotal === 1 ? "" : "s"}{" "}
                across {requiredSections} section
                {requiredSections === 1 ? "" : "s"}.
              </p>
            )}
            {!enquiry && (
              <Button type="button" variant="outline" asChild>
                <Link href="/admission">Cancel</Link>
              </Button>
            )}
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              {enquiry ? "Save record" : (submitLabel ?? "Create enquiry")}
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
