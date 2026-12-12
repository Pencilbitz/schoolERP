'use client';

import { CalendarClock, Loader2, MoreVertical, Plus, Trash2 } from '@/components/icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Tickable } from '@/components/shared/board-atoms';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import {
  deleteActivity,
  importSubjects,
  removeSubjectMap,
  reorderActivities,
  saveActivity,
  updateSubjectMap,
} from '@/features/exams/masters-actions';
import {
  EXAM_CALC_METHODS,
  EXAM_CALC_METHOD_LABELS,
  EXAM_ENTRY_MODES,
  EXAM_ENTRY_MODE_HINTS,
  EXAM_ENTRY_MODE_LABELS,
  examActivitySchema,
  isNumericEntryMode,
  subjectMapSchema,
  type ExamActivityInput,
  type SubjectMapInput,
} from '@/features/exams/masters-schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { ExamCalcMethod, ExamEntryMode } from '@/types/database';

/** The entry modes, as a picker. */
const ENTRY_MODE_OPTIONS = EXAM_ENTRY_MODES.map((mode) => ({
  value: mode,
  label: EXAM_ENTRY_MODE_LABELS[mode],
}));

/**
 * §9's three headings. `scholastic` is everything that moves the percentage;
 * the other two print beside it under their own headings (0195).
 */
export type SubjectGroup = 'scholastic' | 'co_scholastic' | 'non_scholastic';

export const SUBJECT_GROUP_LABELS: Record<SubjectGroup, string> = {
  scholastic: 'Scholastic',
  co_scholastic: 'Co-scholastic',
  non_scholastic: 'Non-scholastic',
};

export interface SetupActivity {
  id: string;
  /** Null is top-level; otherwise the activity this is a component of (0194). */
  parentId: string | null;
  name: string;
  serialNo: number;
  maxMarks: number;
  minPassMarks: number | null;
  convertsTo: number | null;
  gradeScaleId: string | null;
  /** Null inherits the subject's mode (0192). */
  entryMode: ExamEntryMode | null;
  calcIncluded: boolean;
}

export interface SetupSubject {
  mapId: string;
  subjectId: string;
  name: string;
  code: string | null;
  group: SubjectGroup;
  calcMethod: ExamCalcMethod;
  bestOfN: number | null;
  customFormula: string | null;
  customOutOf: number | null;
  gradeScaleId: string | null;
  passMarks: number | null;
  countsToTotal: boolean;
  entryMode: ExamEntryMode;
  sortOrder: number;
  activities: SetupActivity[];
}

export interface PickableSubject {
  /** The `class_subjects` allocation id — what a mapping actually names (0126). */
  id: string;
  name: string;
  code: string | null;
  group: SubjectGroup;
  /** Optional for the class, so only the enrolled children are marked in it. */
  isElective: boolean;
}

const CALC_OPTIONS = EXAM_CALC_METHODS.map((value) => ({
  value,
  label: EXAM_CALC_METHOD_LABELS[value],
}));

/**
 * Subjects and activities for one assessment, one class at a time.
 *
 * §2.3 and §2.4. The class is part of the mapping rather than a filter over it
 * because Grade 5 and Grade 10 sitting the same "Mid Term" genuinely examine
 * different subjects, and the marks table on their report cards must differ.
 */
export function AssessmentSetup({
  examId,
  classId,
  mapped,
  pickable,
  scaleOptions,
  canEdit,
  locked,
}: {
  examId: string;
  classId: string;
  mapped: SetupSubject[];
  pickable: PickableSubject[];
  scaleOptions: { value: string; label: string }[];
  canEdit: boolean;
  locked: boolean;
}) {
  const [importing, setImporting] = useState(false);
  const editable = canEdit && !locked;

  const unmapped = pickable.filter(
    (subject) => !mapped.some((row) => row.subjectId === subject.id),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {mapped.length === 0
            ? 'No subject is mapped to this class yet.'
            : `${mapped.length} subject${mapped.length === 1 ? '' : 's'} mapped. A subject only appears for mark entry once it is mapped here.`}
        </p>
        {editable && (
          <Button size="sm" onClick={() => setImporting(true)} disabled={unmapped.length === 0}>
            <Plus className="mr-1.5 size-4" />
            Import subjects
          </Button>
        )}
      </div>

      {mapped.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="Nothing mapped to this class"
          description="Import subjects from the examination subject master, then give each one its activities."
        />
      ) : (
        <Accordion type="multiple" className="rounded-lg border border-border">
          {mapped.map((subject) => (
            <SubjectRow
              key={subject.mapId}
              subject={subject}
              scaleOptions={scaleOptions}
              editable={editable}
            />
          ))}
        </Accordion>
      )}

      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        examId={examId}
        subjects={unmapped}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* One mapped subject: its calculation rule, and its activities               */
/* -------------------------------------------------------------------------- */

function SubjectRow({
  subject,
  scaleOptions,
  editable,
}: {
  subject: SetupSubject;
  scaleOptions: { value: string; label: string }[];
  editable: boolean;
}) {
  const router = useRouter();
  const [activityDialog, setActivityDialog] = useState<{
    open: boolean;
    activity: SetupActivity | null;
    /** Set when "Add component" was clicked on a row rather than "Add activity". */
    parentId: string | null;
    /**
     * Bumped on every open. Without it the dialog keeps the `nextSerial` it was
     * handed the first time — `defaultValues` are read once — so adding a
     * second component in a row offered serial 1 again and the database refused
     * it. Found by adding two papers to one activity.
     */
    seq: number;
  }>({ open: false, activity: null, parentId: null, seq: 0 });
  const [removing, setRemoving] = useState(false);
  const [pending, start] = useTransition();

  const form = useForm<SubjectMapInput>({
    resolver: zodResolver(subjectMapSchema),
    defaultValues: {
      calc_method: subject.calcMethod,
      best_of_n: subject.bestOfN ?? '',
      custom_formula: subject.customFormula ?? '',
      custom_out_of: subject.customOutOf ?? '',
      grade_scale_id: subject.gradeScaleId ?? '',
      pass_marks: subject.passMarks ?? '',
      counts_to_total: subject.countsToTotal,
      entry_mode: subject.entryMode,
      sort_order: subject.sortOrder,
    },
  });

  // `useWatch`, not `form.watch` — the latter returns a function React Compiler
  // cannot memoise, so the whole component drops out of memoisation.
  const method = useWatch({ control: form.control, name: 'calc_method' });
  /**
   * The activities as a tree, flattened for the table. Depth is capped at three
   * by the database (0194), so this cannot recurse away — and "Add component"
   * is hidden at the last level a child may be added to rather than offered and
   * then refused.
   */
  const activityTree = useMemo(() => {
    const out: {
      activity: SetupActivity;
      depth: number;
      hasChildren: boolean;
      first: boolean;
      last: boolean;
    }[] = [];
    const walk = (parentId: string | null, depth: number) => {
      const siblings = subject.activities
        .filter((row) => (row.parentId ?? null) === parentId)
        .sort((a, b) => a.serialNo - b.serialNo);
      siblings.forEach((activity, index) => {
        const hasChildren = subject.activities.some((row) => row.parentId === activity.id);
        out.push({
          activity,
          depth,
          hasChildren,
          first: index === 0,
          last: index === siblings.length - 1,
        });
        walk(activity.id, depth + 1);
      });
    };
    walk(null, 0);
    return out;
  }, [subject.activities]);

  /**
   * §11's ⋮ menu and §54's automatic renumbering. The whole sibling group is
   * sent, in its new order, because that is what `exam_reorder_activities`
   * takes — a swap written one row at a time is refused by the unique serial
   * index, and the write that fails is the one the person asked for (0195).
   */
  function moveActivity(activity: SetupActivity, delta: -1 | 1) {
    const siblings = subject.activities
      .filter((row) => (row.parentId ?? null) === (activity.parentId ?? null))
      .sort((a, b) => a.serialNo - b.serialNo);

    const from = siblings.findIndex((row) => row.id === activity.id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= siblings.length) return;

    const next = [...siblings];
    [next[from], next[to]] = [next[to], next[from]];

    start(async () => {
      const done = toastResult(
        await reorderActivities(next.map((row) => row.id)),
        'Order updated.',
      );
      if (done) router.refresh();
    });
  }

  const entryMode = useWatch({ control: form.control, name: 'entry_mode' });
  const numeric = isNumericEntryMode(entryMode);

  /**
   * A graded subject has no marks to add to an aggregate, and the database
   * refuses the combination outright (0192). Clearing the switch as the mode
   * changes means the person setting it up never has to discover that by
   * being refused — the form simply stops offering a choice that cannot exist.
   */
  useEffect(() => {
    if (!numeric) form.setValue('counts_to_total', false, { shouldDirty: true });
  }, [numeric, form]);

  const onSubmit = form.handleSubmit((values) => {
    start(async () => {
      const result = await updateSubjectMap(subject.mapId, values);
      handleActionResult(form, result, { successMessage: 'Calculation rule saved.' });
      if (result.ok) router.refresh();
    });
  });

  /**
   * The subject total, if every activity were scored full — TOP-LEVEL only.
   * A component's maximum is already inside its parent's (0194), so counting
   * both would say Written 30 + Paper 1 30 = 60 for a paper out of 30.
   */
  const topLevel = subject.activities.filter((activity) => activity.parentId === null);
  const totalMarks = topLevel
    .filter((activity) => activity.calcIncluded)
    .reduce((sum, activity) => sum + (activity.convertsTo ?? activity.maxMarks), 0);

  return (
    <AccordionItem value={subject.mapId} className="px-4">
      <AccordionTrigger className="gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
          <span className="truncate font-medium">{subject.name}</span>
          {subject.group !== 'scholastic' && (
            <Badge variant="outline" className="shrink-0">
              {SUBJECT_GROUP_LABELS[subject.group]}
            </Badge>
          )}
          {!subject.countsToTotal && (
            <Badge variant="outline" className="shrink-0">
              Not in total
            </Badge>
          )}
          <span className="ml-auto shrink-0 pr-2 text-xs text-muted-foreground">
            {subject.activities.length === 0
              ? 'No activities'
              : `${topLevel.length} activit${topLevel.length === 1 ? 'y' : 'ies'} · out of ${totalMarks}`}
          </span>
        </div>
      </AccordionTrigger>

      <AccordionContent className="space-y-6 pb-6">
        {/* -------- Activities -------- */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium">Activities</h4>
            {editable && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setActivityDialog((prev) => ({
                    open: true,
                    activity: null,
                    parentId: null,
                    seq: prev.seq + 1,
                  }))
                }
              >
                <Plus className="mr-1.5 size-4" />
                Add activity
              </Button>
            )}
          </div>

          {subject.activities.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
              No components yet. A subject with no activities is marked as one whole paper.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">#</th>
                    <th className="px-3 py-2 text-left font-medium">Activity</th>
                    <th className="px-3 py-2 text-right font-medium">Max</th>
                    <th className="px-3 py-2 text-right font-medium">Pass</th>
                    <th className="px-3 py-2 text-right font-medium">Converts to</th>
                    <th className="px-3 py-2 text-left font-medium">In total</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {activityTree.map(({ activity, depth, hasChildren, first, last }) => (
                    <tr key={activity.id} className="border-t border-border">
                      <td className="px-3 py-2 tabular-nums text-muted-foreground">
                        {activity.serialNo}
                      </td>
                      <td className="px-3 py-2 font-medium">
                        <span style={{ paddingLeft: `${depth * 1.25}rem` }}>
                          {depth > 0 && (
                            <span className="mr-1.5 text-muted-foreground" aria-hidden>
                              └
                            </span>
                          )}
                          {activity.name}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {activity.maxMarks}
                        {hasChildren && (
                          <span
                            className="ml-1 text-xs text-muted-foreground"
                            title="Worked out from this activity's components"
                          >
                            ⋯
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {activity.minPassMarks ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {activity.convertsTo ?? '—'}
                      </td>
                      <td className="px-3 py-2">
                        {hasChildren ? (
                          <span className="text-muted-foreground">From components</span>
                        ) : activity.calcIncluded ? (
                          'Yes'
                        ) : (
                          <span className="text-muted-foreground">Informational</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {editable && (
                          <div className="flex justify-end gap-1">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="size-8">
                                  <span className="sr-only">Actions for {activity.name}</span>
                                  <MoreVertical className="size-4 text-muted-foreground" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-48">
                                {depth < 2 && (
                                  <DropdownMenuItem
                                    onClick={() =>
                                      setActivityDialog((prev) => ({
                                        open: true,
                                        activity: null,
                                        parentId: activity.id,
                                        seq: prev.seq + 1,
                                      }))
                                    }
                                  >
                                    Add component
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  onClick={() =>
                                    setActivityDialog((prev) => ({
                                      open: true,
                                      activity,
                                      parentId: null,
                                      seq: prev.seq + 1,
                                    }))
                                  }
                                >
                                  Edit
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  disabled={pending || first}
                                  onClick={() => moveActivity(activity, -1)}
                                >
                                  Move up
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={pending || last}
                                  onClick={() => moveActivity(activity, 1)}
                                >
                                  Move down
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                            <ActivityDeleteButton id={activity.id} name={activity.name} />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* -------- Calculation rule -------- */}
        <Form {...form}>
          <form onSubmit={onSubmit} className="space-y-4">
            <h4 className="text-sm font-medium">How the subject total is worked out</h4>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="calc_method"
                label="Calculation"
                options={CALC_OPTIONS}
                disabled={!editable}
              />
              {method === 'best_of' && (
                <TextField
                  control={form.control}
                  name="best_of_n"
                  label="Best of how many"
                  type="number"
                  min={1}
                  disabled={!editable}
                />
              )}
              {method === 'custom' && (
                <>
                  <TextField
                    control={form.control}
                    name="custom_formula"
                    label="Formula"
                    placeholder="a1 * 0.6 + a2 * 0.4"
                    description="a1, a2 and so on are the activities by serial number. m1, m2 and so on are the marks each one is worth."
                    disabled={!editable}
                  />
                  <TextField
                    control={form.control}
                    name="custom_out_of"
                    label="Out of"
                    type="number"
                    min={1}
                    description="Checked against the formula at full marks and at nought when you save."
                    disabled={!editable}
                  />
                </>
              )}
              <SelectField
                control={form.control}
                name="grade_scale_id"
                label="Grading scale"
                options={scaleOptions}
                allowClear
                clearLabel="School default"
                disabled={!editable}
              />
              <TextField
                control={form.control}
                name="pass_marks"
                label="Pass marks"
                type="number"
                min={0}
                description="Leave empty to use the school pass rule."
                disabled={!editable}
              />
              <SelectField
                control={form.control}
                name="entry_mode"
                label="How it is keyed"
                options={ENTRY_MODE_OPTIONS}
                description={EXAM_ENTRY_MODE_HINTS[(entryMode ?? 'marks') as ExamEntryMode]}
                disabled={!editable}
              />
              <SwitchField
                control={form.control}
                name="counts_to_total"
                label="Counts towards the aggregate"
                description={
                  numeric ? undefined : 'A graded subject has no marks to add to the total.'
                }
                disabled={!editable || !numeric}
              />
              <TextField
                control={form.control}
                name="sort_order"
                label="Order on the report card"
                type="number"
                min={0}
                disabled={!editable}
              />
            </div>

            {editable && (
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm" disabled={pending}>
                  {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                  Save rule
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={() => setRemoving(true)}
                >
                  <Trash2 className="mr-1.5 size-4" />
                  Remove subject
                </Button>
              </div>
            )}
          </form>
        </Form>

        <ActivityDialog
          key={`${activityDialog.activity?.id ?? 'new'}:${activityDialog.parentId ?? 'top'}:${activityDialog.seq}`}
          state={activityDialog}
          onOpenChange={(open) => setActivityDialog((prev) => ({ ...prev, open }))}
          subjectMapId={subject.mapId}
          parentId={activityDialog.parentId}
          derivedMax={
            activityDialog.activity
              ? subject.activities.some((row) => row.parentId === activityDialog.activity?.id)
              : false
          }
          parentName={
            subject.activities.find((row) => row.id === activityDialog.parentId)?.name ?? null
          }
          subjectEntryMode={subject.entryMode}
          scaleOptions={scaleOptions}
          nextSerial={
            subject.activities
              .filter((row) => (row.parentId ?? null) === activityDialog.parentId)
              .reduce((max, activity) => Math.max(max, activity.serialNo), 0) + 1
          }
        />

        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={`Remove ${subject.name}?`}
          description="Its activities go with it. Marks already entered against those activities are removed too."
          confirmLabel="Remove"
          destructive
          onConfirm={async () => {
            const result = await removeSubjectMap(subject.mapId);
            toastResult(result, `${subject.name} removed.`);
            router.refresh();
          }}
        />
      </AccordionContent>
    </AccordionItem>
  );
}

function ActivityDeleteButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setOpen(true)}>
        <Trash2 className="size-4" />
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${name}?`}
        description="Any marks entered against this activity are deleted with it."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          const result = await deleteActivity(id);
          toastResult(result, `${name} deleted.`);
          router.refresh();
        }}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* The activity dialog                                                        */
/* -------------------------------------------------------------------------- */

function ActivityDialog({
  state,
  onOpenChange,
  subjectMapId,
  parentId,
  parentName,
  derivedMax,
  subjectEntryMode,
  scaleOptions,
  nextSerial,
}: {
  state: {
    open: boolean;
    activity: SetupActivity | null;
    parentId: string | null;
    seq: number;
  };
  onOpenChange: (open: boolean) => void;
  subjectMapId: string;
  /** Set when adding a component to an existing activity (0194). */
  parentId: string | null;
  parentName: string | null;
  /** True when this activity has components, so its maximum is theirs (0194). */
  derivedMax: boolean;
  /** What an empty entry mode on this activity resolves to. */
  subjectEntryMode: ExamEntryMode;
  scaleOptions: { value: string; label: string }[];
  nextSerial: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const activity = state.activity;

  const form = useForm<ExamActivityInput>({
    resolver: zodResolver(examActivitySchema),
    defaultValues: {
      subject_map_id: subjectMapId,
      parent_id: activity?.parentId ?? parentId ?? '',
      name: activity?.name ?? '',
      serial_no: activity?.serialNo ?? nextSerial,
      max_marks: activity?.maxMarks ?? 100,
      min_pass_marks: activity?.minPassMarks ?? '',
      converts_to: activity?.convertsTo ?? '',
      grade_scale_id: activity?.gradeScaleId ?? '',
      entry_mode: activity?.entryMode ?? '',
      calc_included: activity?.calcIncluded ?? true,
    },
  });

  const chosenMode = useWatch({ control: form.control, name: 'entry_mode' });
  /** Blank means "same as the subject", so that is what the form describes. */
  const activityMode = (chosenMode || subjectEntryMode) as ExamEntryMode;
  const activityNumeric = isNumericEntryMode(activityMode);

  useEffect(() => {
    if (!activityNumeric) form.setValue('calc_included', false, { shouldDirty: true });
  }, [activityNumeric, form]);

  const onSubmit = form.handleSubmit((values) => {
    start(async () => {
      const result = await saveActivity(values, activity?.id);
      // The serial-number clash comes back as a field error, so the message
      // lands on the box the person has to change.
      handleActionResult(form, result, {
        successMessage: activity ? 'Activity updated.' : 'Activity added.',
      });
      if (result.ok) {
        onOpenChange(false);
        router.refresh();
      }
    });
  });

  return (
    <Dialog open={state.open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {activity ? 'Edit activity' : parentName ? `Add a component of ${parentName}` : 'Add activity'}
          </DialogTitle>
          <DialogDescription>
            {parentName ? (
              <>
                A part of {parentName} — Paper 1 and Paper 2, or Lab and Viva. Marks are keyed
                against the components; {parentName}’s mark and maximum are worked out from them.
                No two components of one activity may share a serial number.
              </>
            ) : (
              <>
                A scored component of the subject — Written, Oral, Assignment, Project. No two
                activities in one subject may share a serial number.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="name"
                label="Activity name"
                placeholder="Written Test"
                required
              />
              <TextField
                control={form.control}
                name="serial_no"
                label="Serial no."
                type="number"
                min={1}
                required
              />
              <TextField
                control={form.control}
                name="max_marks"
                label="Max marks"
                type="number"
                min={1}
                required
                disabled={derivedMax}
                description={
                  derivedMax
                    ? 'Worked out from this activity’s components — correct a component to change it.'
                    : undefined
                }
              />
              <TextField
                control={form.control}
                name="min_pass_marks"
                label="Min pass marks"
                type="number"
                min={0}
              />
              <TextField
                control={form.control}
                name="converts_to"
                label="Converts to"
                type="number"
                min={1}
                description="A paper out of 100 worth 20 in the subject: max 100, converts to 20."
              />
              <SelectField
                control={form.control}
                name="grade_scale_id"
                label="Grading scale"
                options={scaleOptions}
                allowClear
                clearLabel="Use the subject’s scale"
              />
              <SelectField
                control={form.control}
                name="entry_mode"
                label="How it is keyed"
                options={ENTRY_MODE_OPTIONS}
                allowClear
                clearLabel="Same as the subject"
                description={
                  chosenMode
                    ? EXAM_ENTRY_MODE_HINTS[activityMode]
                    : `Same as the subject — ${EXAM_ENTRY_MODE_LABELS[subjectEntryMode].toLowerCase()}.`
                }
              />
              <SwitchField
                control={form.control}
                name="calc_included"
                label="Counts towards the subject total"
                description={
                  activityNumeric
                    ? 'Turn off for a component that is printed but never added in.'
                    : 'A graded component has no marks to add up.'
                }
                disabled={!activityNumeric}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                {activity ? 'Save' : 'Add'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Importing subjects into the assessment                                     */
/* -------------------------------------------------------------------------- */

function ImportDialog({
  open,
  onOpenChange,
  examId,
  subjects,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  examId: string;
  /** `class_subjects` allocations — each already carries its own class (0126). */
  subjects: PickableSubject[];
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, start] = useTransition();

  const toggle = (id: string) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((row) => row !== id) : [...prev, id]));

  const submit = () => {
    start(async () => {
      const result = await importSubjects({
        exam_id: examId,
        class_subject_ids: picked,
      });
      toastResult(
        result,
        result.ok
          ? `${result.data.added} subject${result.data.added === 1 ? '' : 's'} imported.`
          : undefined,
      );
      if (result.ok) {
        setPicked([]);
        onOpenChange(false);
        router.refresh();
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import subjects</DialogTitle>
          <DialogDescription>
            From the examination subject master. Pick everything this class is examined in for
            this assessment.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-80 space-y-1 overflow-y-auto">
          {subjects.length === 0 ? (
            <p className="px-1 py-4 text-sm text-muted-foreground">
              Every subject in the master is already mapped to this class.
            </p>
          ) : (
            /*
              `Tickable` rather than `<label><Checkbox/></label>`: Radix renders
              a button, a label forwards activation to the control it wraps, and
              the two loop until the tab stops answering. See `board-atoms.tsx`.
            */
            subjects.map((subject) => (
              <Tickable
                key={subject.id}
                on={picked.includes(subject.id)}
                onToggle={() => toggle(subject.id)}
                className="items-center gap-3 px-2 py-2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{subject.name}</span>
                  {subject.code && (
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {subject.code}
                    </span>
                  )}
                </span>
                {subject.isElective && <Badge variant="outline">Optional</Badge>}
                {subject.group !== 'scholastic' && (
                  <Badge variant="outline">{SUBJECT_GROUP_LABELS[subject.group]}</Badge>
                )}
              </Tickable>
            ))
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || picked.length === 0}>
            {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
            Import {picked.length > 0 ? picked.length : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
