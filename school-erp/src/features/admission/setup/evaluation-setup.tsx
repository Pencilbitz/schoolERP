'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  ClipboardList,
  Copy,
  Loader2,
  Pencil,
  Plus,
  Target,
  Trash2,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  copyExamSetup,
  deleteExamSubject,
  saveExamPaperForClasses,
  saveExamRule,
  updateExamSubject,
} from '@/features/admission/settings-actions';
import { examPaperSchema, type ExamPaperInput } from '@/features/admission/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { AdmissionExamRuleRow, AdmissionExamSubjectRow } from '@/types/database';

/**
 * The entrance test, class by class.
 *
 * ── What this screen used to make a school do ──────────────────────────────
 * One dropdown, one "Add subject" button, one row at a time. A school running
 * the same three papers for Classes I to V typed them fifteen times, and the
 * only thing telling it whether Class IV had been set up at all was picking
 * Class IV from the dropdown and looking. Both are fixed by the same idea: the
 * classes are a LIST on the screen, showing what each one holds, and a paper is
 * created against as many of them as it belongs to.
 *
 * ── Why the bar sits beside the papers and not in a settings row ───────────
 * "Pass marks" per paper was the only rule the assessment had, and it cannot
 * express what a school actually admits on — an aggregate, usually, with a
 * weak paper forgiven or not. That rule (0232) is a property of the CLASS, so
 * it is on the class's own panel, under the papers it is computed from, with
 * the arithmetic spelled out in the school's own numbers rather than left for
 * somebody to work out from two percentages on different screens.
 */
export function EvaluationSetup({
  subjects,
  rules,
  classNames,
  canEdit,
}: {
  subjects: AdmissionExamSubjectRow[];
  rules: AdmissionExamRuleRow[];
  classNames: string[];
  canEdit: boolean;
}) {
  const [selectedClass, setSelectedClass] = useState(classNames[0] ?? '');
  const [paperDialog, setPaperDialog] = useState<{
    open: boolean;
    record: AdmissionExamSubjectRow | null;
  }>({ open: false, record: null });
  const [copyOpen, setCopyOpen] = useState(false);

  const byClass = useMemo(() => {
    const map = new Map<string, AdmissionExamSubjectRow[]>();
    for (const subject of subjects) {
      (map.get(subject.class_name) ?? map.set(subject.class_name, []).get(subject.class_name)!).push(
        subject,
      );
    }
    return map;
  }, [subjects]);

  const ruleFor = useMemo(
    () => new Map(rules.map((rule) => [rule.class_name, rule])),
    [rules],
  );

  const scoped = byClass.get(selectedClass) ?? [];
  const totals = {
    max: scoped.reduce((sum, s) => sum + Number(s.max_marks), 0),
    pass: scoped.reduce((sum, s) => sum + Number(s.pass_marks), 0),
  };

  const configured = classNames.filter((name) => (byClass.get(name)?.length ?? 0) > 0).length;

  if (classNames.length === 0) {
    return (
      <EmptyState
        icon={ClipboardList}
        title="There are no classes yet"
        description="Add your classes under Settings, then Classes and sections. The entrance exam is set up for each class, so there is nothing to configure until the classes exist."
      />
    );
  }

  return (
    <div className="grid min-w-0 items-start gap-4 @min-[48rem]:grid-cols-[13rem_minmax(0,1fr)]">
      {/* ---- The classes, and what each of them holds ---------------------- */}
      <Card className="h-fit min-w-0 @min-[48rem]:sticky @min-[48rem]:top-4">
        <CardHeader className="border-b">
          <CardTitle className="text-base">Classes</CardTitle>
          <CardDescription>
            {configured === 0
              ? 'No class has papers yet.'
              : `${configured} of ${classNames.length} set up.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-2">
          <ul className="flex gap-1 overflow-x-auto p-1 @min-[48rem]:max-h-[28rem] @min-[48rem]:flex-col @min-[48rem]:overflow-y-auto">
            {classNames.map((name) => {
              const papers = byClass.get(name) ?? [];
              const marks = papers.reduce((sum, s) => sum + Number(s.max_marks), 0);
              const active = name === selectedClass;

              return (
                <li key={name} className="min-w-32 shrink-0 @min-[48rem]:min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedClass(name)}
                    aria-current={active}
                    className={cn(
                      'flex h-full min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                      active ? 'bg-primary-subtle text-primary-strong' : 'hover:bg-muted',
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{name}</span>
                      <span
                        className={cn(
                          'block text-xs',
                          active ? 'text-primary-strong/80' : 'text-muted-foreground',
                        )}
                      >
                        {papers.length === 0
                          ? 'No papers'
                          : `${papers.length} paper${papers.length === 1 ? '' : 's'} · ${marks} marks`}
                      </span>
                    </span>
                    {ruleFor.get(name)?.pass_percent != null && (
                      <Badge variant="outline" className="shrink-0 tabular-nums">
                        {Number(ruleFor.get(name)!.pass_percent)}%
                      </Badge>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <div className="min-w-0 space-y-4">
        {/* ---- The papers this class sits -------------------------------- */}
        <Card>
          <CardHeader className="border-b">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="text-base">Papers for {selectedClass}</CardTitle>
                <CardDescription>
                  {scoped.length === 0
                    ? 'A candidate applying for this class has nothing to sit, and their Entrance exam tab will say so.'
                    : `${scoped.length} paper${scoped.length === 1 ? '' : 's'}, ${totals.max} marks in total.`}
                </CardDescription>
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  {scoped.length > 0 && (
                    <Button variant="outline" size="sm" onClick={() => setCopyOpen(true)}>
                      <Copy className="size-4" aria-hidden />
                      Copy to other classes
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setPaperDialog({ open: true, record: null })}>
                    <Plus className="size-4" aria-hidden />
                    Add a paper
                  </Button>
                </div>
              )}
            </div>
          </CardHeader>

          <CardContent className={cn(scoped.length > 0 && 'p-0')}>
            {scoped.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title={`${selectedClass} has no entrance papers`}
                description="Add the first one, or copy the setup from a class you have already done."
                action={
                  canEdit ? (
                    <Button onClick={() => setPaperDialog({ open: true, record: null })}>
                      <Plus className="size-4" aria-hidden />
                      Add a paper
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div role="region" aria-label="Exam papers" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring">
                <table className="w-full min-w-[30rem] text-sm">
                  <thead className="bg-surface text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-medium">Paper</th>
                      <th className="px-4 py-2.5 text-left font-medium">Duration</th>
                      <th className="w-28 px-4 py-2.5 text-right font-medium">Out of</th>
                      <th className="w-40 px-4 py-2.5 text-right font-medium">Pass mark</th>
                      {canEdit && <th className="w-24 px-4 py-2.5" />}
                    </tr>
                  </thead>
                  <tbody>
                    {scoped.map((subject) => {
                      const percent = Number(subject.max_marks)
                        ? (Number(subject.pass_marks) / Number(subject.max_marks)) * 100
                        : 0;
                      return (
                        <tr key={subject.id} className="border-t">
                          <td className="px-4 py-2.5 font-medium">{subject.subject_name}</td>
                          <td className="px-4 py-2.5 text-muted-foreground">
                            {subject.duration || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums">
                            {subject.max_marks}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums">
                            {subject.pass_marks}
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              ({percent.toFixed(0)}%)
                            </span>
                          </td>
                          {canEdit && (
                            <td className="px-4 py-2.5">
                              <div className="flex justify-end gap-1">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-8"
                                  onClick={() => setPaperDialog({ open: true, record: subject })}
                                  aria-label={`Edit ${subject.subject_name}`}
                                >
                                  <Pencil className="size-3.5" aria-hidden />
                                </Button>
                                <DeletePaper subject={subject} />
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    <tr className="border-t bg-surface font-medium">
                      <td className="px-4 py-2.5" colSpan={2}>
                        Total
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{totals.max}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{totals.pass}</td>
                      {canEdit && <td />}
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* ---- What passing means for this class -------------------------- */}
        <PassRuleCard
          key={selectedClass}
          className={selectedClass}
          rule={ruleFor.get(selectedClass) ?? null}
          totalMarks={totals.max}
          paperCount={scoped.length}
          canEdit={canEdit}
        />
      </div>

      <PaperDialog
        open={paperDialog.open}
        record={paperDialog.record}
        currentClass={selectedClass}
        classNames={classNames}
        onClose={() => setPaperDialog({ open: false, record: null })}
      />

      <CopyDialog
        open={copyOpen}
        fromClass={selectedClass}
        classNames={classNames}
        onClose={() => setCopyOpen(false)}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function DeletePaper({ subject }: { subject: AdmissionExamSubjectRow }) {
  const router = useRouter();
  return (
    <ConfirmDialog
      trigger={
        <Button
          size="icon"
          variant="ghost"
          className="size-8 text-destructive"
          aria-label={`Delete ${subject.subject_name}`}
        >
          <Trash2 className="size-3.5" aria-hidden />
        </Button>
      }
      title={`Delete ${subject.subject_name}?`}
      description="Candidates who already have a mark for this paper keep it on their record, but it stops counting towards their result. If any candidate has a mark, the database refuses the deletion rather than changing their score."
      confirmLabel="Delete"
      destructive
      onConfirm={async () => {
        toastResult(await deleteExamSubject(subject.id), 'Paper deleted.');
        router.refresh();
      }}
    />
  );
}

/**
 * The bar, in the school's own numbers.
 *
 * The two knobs are stated as one sentence underneath, recomputed as they move
 * — "a candidate needs 120 of 300, and every paper's own pass mark" — because a
 * percentage and a per-paper switch are two abstract things whose combination
 * is exactly what people get wrong. The sentence is the check.
 */
function PassRuleCard({
  className,
  rule,
  totalMarks,
  paperCount,
  canEdit,
}: {
  className: string;
  rule: AdmissionExamRuleRow | null;
  totalMarks: number;
  paperCount: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const storedPercent = rule?.pass_percent == null ? '' : String(Number(rule.pass_percent));
  const storedEach = rule?.require_each_subject ?? true;

  const [percent, setPercent] = useState(storedPercent);
  const [each, setEach] = useState(storedEach);

  const dirty = percent !== storedPercent || each !== storedEach;
  const numeric = percent === '' ? null : Number(percent);
  const valid = numeric === null || (Number.isFinite(numeric) && numeric >= 1 && numeric <= 100);
  const needed = numeric !== null && totalMarks > 0 ? Math.ceil((numeric / 100) * totalMarks) : null;

  function save() {
    startTransition(async () => {
      const result = await saveExamRule({
        class_name: className,
        pass_percent: percent,
        require_each_subject: each,
      });
      if (!result.ok) {
        setPercent(storedPercent);
        setEach(storedEach);
        notifyActionFailure(result, { title: 'That rule could not be saved.' });
        return;
      }
      toast.success(`Saved. ${className} now passes on the rule below.`);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader className="border-b">
        <div className="flex items-start gap-3">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-strong"
            aria-hidden
          >
            <Target className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <CardTitle className="text-base">How a candidate passes {className}</CardTitle>
            <CardDescription>
              This decides the Pass or Below-the-bar badge on the candidate&rsquo;s record and in
              the admission list. It decides nothing else — no record is rejected automatically.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={`percent-${className}`}>Overall pass percentage</Label>
            <div className="flex items-center gap-2">
              <Input
                id={`percent-${className}`}
                type="number"
                inputMode="decimal"
                min={1}
                max={100}
                placeholder="No overall bar"
                value={percent}
                disabled={!canEdit || pending}
                onChange={(event) => setPercent(event.target.value)}
                className="tabular-nums"
                aria-invalid={!valid}
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['33', '35', '40', '50', '60'].map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  size="sm"
                  variant={percent === preset ? 'default' : 'outline'}
                  className="h-7 px-2 text-xs tabular-nums"
                  disabled={!canEdit || pending}
                  onClick={() => setPercent(percent === preset ? '' : preset)}
                >
                  {preset}%
                </Button>
              ))}
              {percent !== '' && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  disabled={!canEdit || pending}
                  onClick={() => setPercent('')}
                >
                  Clear
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Leave it empty and there is no overall minimum, so the papers alone decide.
            </p>
          </div>

          <div className="flex items-start gap-3 rounded-lg border p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Every paper must also be cleared</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                On: a single paper below its own pass mark fails the candidate, whatever the
                total says. Off: one weak paper is forgiven as long as the
                overall bar is met. That is the only reason to set an overall
                bar at all.
              </p>
            </div>
            <Switch
              checked={each}
              disabled={!canEdit || pending}
              onCheckedChange={setEach}
              aria-label="Every paper must also be cleared"
            />
          </div>
        </div>

        {/* The two knobs, read back as one sentence. */}
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">
          {paperCount === 0 ? (
            <span className="text-muted-foreground">
              {className} has no papers yet, so nothing is scored and no badge is shown.
            </span>
          ) : (
            <>
              A candidate for <strong>{className}</strong> passes when they score{' '}
              {needed !== null ? (
                <strong className="tabular-nums">
                  {needed} of {totalMarks} ({numeric}%)
                </strong>
              ) : (
                <span className="text-muted-foreground">any total</span>
              )}
              {each ? (
                <>
                  {' '}
                  <strong>and</strong> clear the pass mark on each of the {paperCount} paper
                  {paperCount === 1 ? '' : 's'}.
                </>
              ) : (
                <>
                  , however the individual papers went.
                  {needed === null && (
                    <span className="text-warning-strong">
                      {' '}
                      With no overall bar and papers not required, everyone who sits the test
                      passes.
                    </span>
                  )}
                </>
              )}
            </>
          )}
        </p>

        {canEdit && (
          <div className="flex items-center gap-3">
            <Button onClick={save} disabled={!dirty || !valid || pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save rule
            </Button>
            <p className="text-xs text-muted-foreground">
              {pending
                ? 'Saving…'
                : dirty
                  ? 'Candidates already marked are re-scored against the new rule.'
                  : 'Everything is saved.'}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Add a paper to as many classes as it belongs to, or edit the one in hand.
 *
 * Editing is deliberately single-class: the class list only appears when
 * creating. An edit that fanned out would rewrite papers the person is not
 * looking at, and "correct Class V's total" would quietly become "correct
 * everybody's".
 */
function PaperDialog({
  open,
  record,
  currentClass,
  classNames,
  onClose,
}: {
  open: boolean;
  record: AdmissionExamSubjectRow | null;
  currentClass: string;
  classNames: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [targets, setTargets] = useState<string[]>([currentClass]);
  /* Index, not the class name: "Grade 1" and "Grade-1" both normalise to one
     id, and then ticking the second chip's name ticks the first. */
  const targetGroupId = useId();

  const form = useForm<ExamPaperInput>({
    resolver: zodResolver(examPaperSchema),
    values: {
      class_name: record?.class_name ?? currentClass,
      class_names: record ? [record.class_name] : targets,
      subject_name: record?.subject_name ?? '',
      duration: record?.duration ?? '',
      max_marks: record?.max_marks ?? 100,
      pass_marks: record?.pass_marks ?? 35,
      sort_order: record?.sort_order ?? 0,
    },
  });

  const [maxMarks, passMarks] = useWatch({
    control: form.control,
    name: ['max_marks', 'pass_marks'],
  });
  const max = Number(maxMarks) || 0;
  const pass = Number(passMarks) || 0;
  const passPercent = max > 0 ? (pass / max) * 100 : 0;

  function setPassByPercent(percent: number) {
    form.setValue('pass_marks', Math.round((percent / 100) * max), { shouldDirty: true });
  }

  function toggle(name: string) {
    setTargets((current) =>
      current.includes(name) ? current.filter((n) => n !== name) : [...current, name],
    );
  }

  function onSubmit(values: ExamPaperInput) {
    startTransition(async () => {
      const result = record
        ? await updateExamSubject(record.id, {
            class_name: values.class_name,
            subject_name: values.subject_name,
            duration: values.duration,
            max_marks: values.max_marks,
            pass_marks: values.pass_marks,
            sort_order: values.sort_order,
          })
        : await saveExamPaperForClasses({ ...values, class_names: targets });

      if (
        handleActionResult(form, result, {
          successMessage: record
            ? 'Paper saved.'
            : `Paper added to ${targets.length} class${targets.length === 1 ? '' : 'es'}.`,
        })
      ) {
        setTargets([currentClass]);
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{record ? `Edit ${record.subject_name}` : 'Add an entrance paper'}</DialogTitle>
          <DialogDescription>
            {record
              ? `This edits the paper for ${record.class_name} only. Other classes keep theirs.`
              : 'Set the paper up once and tick every class that sits it. Each class gets its own copy, so you can adjust one later without touching the rest.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="subject_name"
                label="Paper"
                placeholder="Mathematics"
                required
              />
              <TextField
                control={form.control}
                name="duration"
                label="Duration"
                placeholder="1 hr 30 min"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="max_marks"
                label="Out of"
                type="number"
                min={1}
                required
              />
              <div className="space-y-2">
                <TextField
                  control={form.control}
                  name="pass_marks"
                  label="Pass mark"
                  type="number"
                  min={0}
                  required
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {max > 0 ? `${passPercent.toFixed(0)}% of ${max}` : 'Set the total first'}
                  </span>
                  {max > 0 &&
                    [33, 35, 40, 50].map((preset) => (
                      <Button
                        key={preset}
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 px-1.5 text-[0.7rem] tabular-nums"
                        onClick={() => setPassByPercent(preset)}
                      >
                        {preset}%
                      </Button>
                    ))}
                </div>
              </div>
            </div>

            <TextField
              control={form.control}
              name="sort_order"
              label="Order on the mark sheet"
              type="number"
              min={0}
            />

            {!record && (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-sm font-medium">Classes that sit this paper</Label>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => setTargets(classNames)}
                    >
                      Select all
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => setTargets([currentClass])}
                    >
                      Just {currentClass}
                    </Button>
                  </div>
                </div>
                <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
                  {/* Tick beside its name, not inside it. Radix renders the
                      Checkbox as a <button>, and a <label> wrapping one
                      forwards every activation back into it until the tab
                      stops answering — see `Tickable` in board-atoms. */}
                  {classNames.map((name, index) => {
                    const optionId = `${targetGroupId}-${index}`;
                    return (
                      <div
                        key={name}
                        className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                      >
                        <Checkbox
                          id={optionId}
                          checked={targets.includes(name)}
                          onCheckedChange={() => toggle(name)}
                        />
                        <label htmlFor={optionId} className="min-w-0 flex-1 cursor-pointer truncate">
                          {name}
                        </label>
                      </div>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {targets.length === 0
                    ? 'Pick at least one class.'
                    : `Adding to ${targets.length} class${targets.length === 1 ? '' : 'es'}. A class that already has a paper by this name has it updated rather than duplicated.`}
                </p>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || (!record && targets.length === 0)}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {record ? 'Save paper' : 'Add paper'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** Copy one class's whole setup — papers and the bar — onto others. */
function CopyDialog({
  open,
  fromClass,
  classNames,
  onClose,
}: {
  open: boolean;
  fromClass: string;
  classNames: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [targets, setTargets] = useState<string[]>([]);
  const [replace, setReplace] = useState(false);
  /* Index, not the class name — see the note in `PaperDialog`. */
  const targetGroupId = useId();

  const others = classNames.filter((name) => name !== fromClass);

  function copy() {
    startTransition(async () => {
      const result = await copyExamSetup({
        from_class: fromClass,
        to_classes: targets,
        replace,
      });
      if (!result.ok) {
        notifyActionFailure(result, { title: 'That could not be copied.' });
        return;
      }
      toast.success(
        result.data.papers === 0
          ? 'Those classes already had every paper — nothing was changed.'
          : `${result.data.papers} paper${result.data.papers === 1 ? '' : 's'} added across ${result.data.classes} class${result.data.classes === 1 ? '' : 'es'}.`,
      );
      setTargets([]);
      setReplace(false);
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy {fromClass}&rsquo;s setup</DialogTitle>
          <DialogDescription>
            Every paper in {fromClass}, and its pass rule, copied to the classes you tick.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border p-2 sm:grid-cols-3">
            {others.map((name, index) => {
              const optionId = `${targetGroupId}-${index}`;
              return (
                <div
                  key={name}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <Checkbox
                    id={optionId}
                    checked={targets.includes(name)}
                    onCheckedChange={() =>
                      setTargets((current) =>
                        current.includes(name)
                          ? current.filter((n) => n !== name)
                          : [...current, name],
                      )
                    }
                  />
                  <label htmlFor={optionId} className="min-w-0 flex-1 cursor-pointer truncate">
                    {name}
                  </label>
                </div>
              );
            })}
          </div>

          <div className="flex items-start gap-3 rounded-lg border p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Replace what those classes already have</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Off, their existing papers are kept and only the missing ones are added. On, their
                papers are cleared first — which the database refuses outright if any candidate has
                already been marked, rather than rewriting a score.
              </p>
            </div>
            <Switch
              checked={replace}
              disabled={pending}
              onCheckedChange={setReplace}
              aria-label="Replace what those classes already have"
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={copy} disabled={pending || targets.length === 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Copy to {targets.length || 'no'} class{targets.length === 1 ? '' : 'es'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
