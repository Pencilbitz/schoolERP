'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, Loader2, School, TriangleAlert } from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states';
import { loadSchoolPromotion, promoteWholeSchool } from '@/features/promotion/actions';
import {
  defaultSection,
  nameKey,
  suggestTarget,
  type SectionMatch,
  type TargetClass,
  type TargetSuggestion,
  type WaitingClass,
} from '@/features/promotion/school-plan';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

import { Notice } from './notice';
import { plural, Tally } from './plan-parts';

/** Radix Select will not take "" as a value, so "none" needs a name of its own. */
const NOT_PROMOTED = '__not_promoted__';
const ASSIGN_LATER = '__assign_later__';

interface PlannedSection {
  key: string;
  label: string | null;
  count: number;
  target: string | null;
  match: SectionMatch;
  /** Same-letter moves are fixed; only a section with no twin next year is a choice. */
  editable: boolean;
}

interface PlannedClass {
  key: string;
  name: string;
  total: number;
  suggestion: TargetSuggestion;
  target: string | null;
  targetSections: string[];
  included: boolean;
  sections: PlannedSection[];
}

/**
 * The "Promote whole school" button and the popup it opens.
 *
 * The popup IS the confirmation: every class, where it is going, and — section
 * by section — whether its children keep their letter or are being moved,
 * with the moved ones painted amber and listed again at the top so nobody has
 * to scroll fifteen classes to find the two that need a decision.
 */
export function SchoolPromotionDialog({
  fromSessionId,
  toSessionId,
  fromSessionName,
  toSessionName,
  sourceClassNames,
  disabled,
  onPromoted,
}: {
  fromSessionId: string;
  toSessionId: string;
  fromSessionName: string;
  toSessionName: string;
  /** This year's classes, in the school's order — what "the next class" is read from. */
  sourceClassNames: string[];
  disabled?: boolean;
  onPromoted: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)} disabled={disabled} className="shrink-0">
        <School className="size-4" aria-hidden />
        Promote whole school
      </Button>

      <DialogContent className="flex flex-col sm:max-w-4xl">
        <DialogHeader icon={School}>
          <DialogTitle>Promote the whole school</DialogTitle>
          <DialogDescription>
            {fromSessionName} → {toSessionName}. Every class moves up one class, and each student
            keeps their section.
          </DialogDescription>
        </DialogHeader>

        {/* Mounted only while open, and keyed on the pair of years, so every
            opening starts from the school's current numbers and no choice made
            for one pair of years leaks into another. */}
        {open && (
          <SchoolPromotionPlan
            key={`${fromSessionId}|${toSessionId}`}
            fromSessionId={fromSessionId}
            toSessionId={toSessionId}
            fromSessionName={fromSessionName}
            toSessionName={toSessionName}
            sourceClassNames={sourceClassNames}
            onClose={() => setOpen(false)}
            onPromoted={() => {
              setOpen(false);
              onPromoted();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SchoolPromotionPlan({
  fromSessionId,
  toSessionId,
  fromSessionName,
  toSessionName,
  sourceClassNames,
  onClose,
  onPromoted,
}: {
  fromSessionId: string;
  toSessionId: string;
  fromSessionName: string;
  toSessionName: string;
  sourceClassNames: string[];
  onClose: () => void;
  onPromoted: () => void;
}) {
  const [pending, startTransition] = useTransition();

  /*
   * Overrides only — everything else is derived. A class the school never
   * touched keeps following the suggestion, so the popup cannot drift from
   * what it would propose if opened fresh.
   */
  const [targetOverride, setTargetOverride] = useState<Map<string, string | null>>(new Map());
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [sectionOverride, setSectionOverride] = useState<Map<string, string | null>>(new Map());

  const query = useQuery({
    queryKey: ['school-promotion', fromSessionId, toSessionId],
    // A plan read thirty seconds ago may already be half promoted.
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const result = await loadSchoolPromotion({ fromSessionId, toSessionId });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });

  const plan = useMemo(
    () =>
      query.data
        ? buildPlan(query.data.waiting, query.data.targets, sourceClassNames, {
            targetOverride,
            unticked,
            sectionOverride,
          })
        : [],
    [query.data, sourceClassNames, targetOverride, unticked, sectionOverride],
  );

  const targets = query.data?.targets ?? [];
  const moving = plan.filter((row) => row.included);
  const staying = plan.filter((row) => !row.included);
  const movingStudents = moving.reduce((sum, row) => sum + row.total, 0);
  const stayingStudents = staying.reduce((sum, row) => sum + row.total, 0);

  // Every section whose children are NOT keeping their letter, across ticked classes.
  const reseated = moving.flatMap((row) =>
    row.sections
      .filter((section) => section.match === 'moved')
      .map((section) => ({ row, section })),
  );
  const reseatedStudents = reseated.reduce((sum, { section }) => sum + section.count, 0);

  function setTarget(classKey: string, value: string) {
    setTargetOverride((prev) => new Map(prev).set(classKey, value === NOT_PROMOTED ? null : value));
    // Picking a class is a decision to promote it.
    if (value !== NOT_PROMOTED) {
      setUnticked((prev) => {
        const next = new Set(prev);
        next.delete(classKey);
        return next;
      });
    }
  }

  function setTicked(classKey: string, ticked: boolean) {
    setUnticked((prev) => {
      const next = new Set(prev);
      if (ticked) next.delete(classKey);
      else next.add(classKey);
      return next;
    });
  }

  function setSection(classKey: string, sectionKey: string, value: string) {
    setSectionOverride((prev) =>
      new Map(prev).set(`${classKey}|${sectionKey}`, value === ASSIGN_LATER ? null : value),
    );
  }

  function confirm() {
    startTransition(async () => {
      const result = await promoteWholeSchool({
        fromSessionId,
        toSessionId,
        classes: moving.map((row) => ({
          fromClass: row.name,
          toClass: row.target!,
          sections: Object.fromEntries(row.sections.map((s) => [s.key, s.target])),
        })),
      });

      if (result.ok) {
        toastResult(
          result,
          `${plural(result.data.promoted, 'student')} promoted into ${toSessionName}, across ${plural(
            result.data.classes,
            'class',
            'classes',
          )}. If this was a mistake, undo it from the Undo tab.`,
        );
        onPromoted();
      } else {
        toastResult(result);
      }
    });
  }

  if (query.isPending) return <LoadingState label="Reading every class…" />;

  if (query.isError) {
    return (
      <ErrorState
        title="The school could not be read"
        description={query.error.message}
        onRetry={() => query.refetch()}
      />
    );
  }

  if (plan.length === 0) {
    return (
      <EmptyState
        icon={School}
        title="Nobody is waiting to be promoted"
        description={`Every active student in ${fromSessionName} has already moved up.`}
      />
    );
  }

  return (
    <>
      <div className="grid gap-2.5 sm:grid-cols-3">
        <Tally
          label="Moving up"
          value={plural(movingStudents, 'student')}
          hint={`${plural(moving.length, 'class', 'classes')} into ${toSessionName}`}
          tone="primary"
        />
        <Tally
          label="Section changes"
          value={plural(reseatedStudents, 'student')}
          hint={
            reseated.length > 0
              ? `${plural(reseated.length, 'section')} not in next year's class`
              : 'Everyone keeps their section'
          }
          tone={reseated.length > 0 ? 'warning' : 'success'}
        />
        <Tally
          label="Not moving"
          value={plural(stayingStudents, 'student')}
          hint={
            staying.length > 0
              ? staying.map((row) => row.name).join(', ')
              : 'Every class has a class to go to'
          }
          tone="neutral"
        />
      </div>

      {reseated.length > 0 && (
        <Notice tone="warning">
          <p className="font-medium">
            {reseated.length === 1
              ? 'One section does not exist next year.'
              : `${reseated.length} sections do not exist next year.`}{' '}
            Their students will be placed like this:
          </p>
          <ul className="mt-1.5 space-y-1">
            {reseated.map(({ row, section }) => (
              <li
                key={`${row.key}|${section.key}`}
                className="flex flex-wrap items-center gap-x-1.5"
              >
                <span className="font-medium">
                  {row.name} – Section {section.label}
                </span>
                <span className="text-muted-foreground">({plural(section.count, 'student')})</span>
                <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
                <span className="font-medium">
                  {row.target}
                  {section.target ? ` – Section ${section.target}` : ' – no section yet'}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-muted-foreground">
            You can pick a different section for each one in its class below.
          </p>
        </Notice>
      )}

      <Notice tone="info">
        Everyone still waiting in a ticked class moves up — including anyone being held back. Untick
        that class here and promote it from the class-by-class list instead.
      </Notice>

      <ul className="space-y-2.5">
        {plan.map((row) => (
          <ClassRow
            key={row.key}
            row={row}
            targets={targets}
            toSessionName={toSessionName}
            fromSessionName={fromSessionName}
            disabled={pending}
            onTarget={(value) => setTarget(row.key, value)}
            onTicked={(ticked) => setTicked(row.key, ticked)}
            onSection={(sectionKey, value) => setSection(row.key, sectionKey, value)}
          />
        ))}
      </ul>

      <DialogFooter className="items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          {movingStudents > 0 ? (
            <>
              <strong className="text-foreground">{plural(movingStudents, 'student')}</strong> in{' '}
              {plural(moving.length, 'class', 'classes')} will move to {toSessionName}.
            </>
          ) : (
            'Tick at least one class to promote.'
          )}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={pending || moving.length === 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Promote {plural(movingStudents, 'student')}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

/* -------------------------------------------------------------------------- */

function buildPlan(
  waiting: WaitingClass[],
  targets: TargetClass[],
  sourceClassNames: string[],
  choices: {
    targetOverride: Map<string, string | null>;
    unticked: Set<string>;
    sectionOverride: Map<string, string | null>;
  },
): PlannedClass[] {
  const targetNames = targets.map((t) => t.name);
  const targetByKey = new Map(targets.map((t) => [nameKey(t.name), t]));

  // The school's own class order; a class missing from this year's list goes last.
  const position = (name: string) => {
    const index = sourceClassNames.findIndex((n) => nameKey(n) === nameKey(name));
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };

  return [...waiting]
    .sort((a, b) => position(a.name) - position(b.name))
    .map((cls) => {
      const suggestion = suggestTarget(cls.name, sourceClassNames, targetNames);
      const target = choices.targetOverride.has(cls.key)
        ? choices.targetOverride.get(cls.key)!
        : suggestion.target;
      const targetSections = target ? (targetByKey.get(nameKey(target))?.sections ?? []) : [];

      const sections = cls.sections.map((section) => {
        const fallback = defaultSection(section.key, targetSections);
        const editable = targetSections.length > 0 && fallback.match !== 'same';
        const override = choices.sectionOverride.get(`${cls.key}|${section.key}`);

        // An override only stands while it still names a section of the
        // CURRENT target — change the class and the old pick no longer applies.
        const chosen =
          editable &&
          override !== undefined &&
          (override === null || targetSections.includes(override))
            ? override
            : fallback.target;

        return { ...section, target: chosen, match: fallback.match, editable };
      });

      return {
        key: cls.key,
        name: cls.name,
        total: cls.total,
        suggestion,
        target,
        targetSections,
        included: target !== null && !choices.unticked.has(cls.key),
        sections,
      };
    });
}

/* -------------------------------------------------------------------------- */

/** Why a class has nowhere to go, in the words the school would use. */
function noTargetReason(row: PlannedClass, fromSessionName: string, toSessionName: string) {
  switch (row.suggestion.reason) {
    case 'top':
      return `Top class — there is no higher class in ${toSessionName}, so these students are not promoted.`;
    case 'missing-next':
      return `${row.suggestion.expected} is not set up in ${toSessionName}. Pick a class, or add it under Classes first.`;
    case 'unlisted':
      return `This class is not in ${fromSessionName}'s class list. Pick the class these students move into.`;
    default:
      return 'Not being promoted.';
  }
}

function ClassRow({
  row,
  targets,
  fromSessionName,
  toSessionName,
  disabled,
  onTarget,
  onTicked,
  onSection,
}: {
  row: PlannedClass;
  targets: TargetClass[];
  fromSessionName: string;
  toSessionName: string;
  disabled: boolean;
  onTarget: (value: string) => void;
  onTicked: (ticked: boolean) => void;
  onSection: (sectionKey: string, value: string) => void;
}) {
  const checkboxId = `school-promote-${row.key}`;
  const hasMoves = row.included && row.sections.some((s) => s.match === 'moved');

  return (
    <li
      className={cn(
        'rounded-lg border p-3 transition-colors sm:p-3.5',
        row.included
          ? hasMoves
            ? 'border-warning/40 bg-card'
            : 'border-border bg-card'
          : 'border-dashed border-border bg-muted/30',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Checkbox
          id={checkboxId}
          checked={row.included}
          disabled={disabled || row.target === null}
          onCheckedChange={(checked) => onTicked(checked === true)}
          aria-label={`Promote ${row.name}`}
        />
        <label
          htmlFor={checkboxId}
          className={cn(
            'flex min-w-0 flex-1 cursor-pointer items-center gap-2',
            !row.included && 'text-muted-foreground',
          )}
        >
          <span className="truncate font-medium">{row.name}</span>
          <Badge variant="secondary" className="tabular-nums">
            {plural(row.total, 'student')}
          </Badge>
          {hasMoves && (
            <Badge variant="warning">
              <TriangleAlert className="size-3" aria-hidden />
              Section change
            </Badge>
          )}
        </label>

        <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />

        <Select value={row.target ?? NOT_PROMOTED} onValueChange={onTarget} disabled={disabled}>
          <SelectTrigger
            className="w-44 bg-card"
            aria-label={`Class ${row.name} moves into`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NOT_PROMOTED}>Don&apos;t promote</SelectItem>
            {targets.map((target) => (
              <SelectItem key={target.name} value={target.name}>
                {target.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {row.target === null ? (
        <p className="mt-2 pl-7 text-xs text-muted-foreground">
          {noTargetReason(row, fromSessionName, toSessionName)}
        </p>
      ) : (
        <div className="mt-2.5 space-y-1.5 pl-7">
          {row.targetSections.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {row.target} has no sections in {toSessionName}, so these students are placed without
              a section. Add sections to it under Classes first if they need one.
            </p>
          )}

          {row.targetSections.length > 0 &&
            row.sections.map((section) => (
              <SectionLine
                key={section.key}
                classLabel={row.name}
                section={section}
                targetClass={row.target!}
                targetSections={row.targetSections}
                muted={!row.included}
                disabled={disabled || !row.included}
                onChange={(value) => onSection(section.key, value)}
              />
            ))}
        </div>
      )}
    </li>
  );
}

function SectionLine({
  classLabel,
  section,
  targetClass,
  targetSections,
  muted,
  disabled,
  onChange,
}: {
  classLabel: string;
  section: PlannedSection;
  targetClass: string;
  targetSections: string[];
  muted: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const moved = section.match === 'moved';

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md px-2.5 py-1.5 text-sm',
        moved && !muted ? 'bg-warning-subtle/60' : 'bg-surface/60',
        muted && 'opacity-60',
      )}
    >
      <span className="w-28 shrink-0 font-medium">
        {section.label ? `Section ${section.label}` : 'No section'}
      </span>
      <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">
        {plural(section.count, 'student')}
      </span>
      <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />

      {section.editable ? (
        <Select
          value={section.target ?? ASSIGN_LATER}
          onValueChange={onChange}
          disabled={disabled}
        >
          <SelectTrigger
            size="sm"
            className={cn('w-40 bg-card', moved && !muted && 'border-warning/60')}
            aria-label={`${classLabel} ${section.label ? `section ${section.label}` : 'students with no section'} move into`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {targetSections.map((name) => (
              <SelectItem key={name} value={name}>
                Section {name}
              </SelectItem>
            ))}
            <SelectItem value={ASSIGN_LATER}>No section (assign later)</SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <span className="w-40 font-medium">
          {section.target ? `Section ${section.target}` : 'No section'}
        </span>
      )}

      <span
        className={cn(
          'flex items-center gap-1 text-xs',
          moved && !muted ? 'font-medium text-warning-strong' : 'text-muted-foreground',
        )}
      >
        {section.match === 'same' && (
          <>
            <Check className="size-3.5 text-success-strong" aria-hidden />
            Same section
          </>
        )}
        {moved && (
          <>
            <TriangleAlert className="size-3.5" aria-hidden />
            {targetClass} has no section {section.label} next year
          </>
        )}
        {section.match === 'none' && 'Had no section this year'}
      </span>
    </div>
  );
}
