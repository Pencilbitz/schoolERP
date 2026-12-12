'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Check, GraduationCap, Loader2, Plus, Star, TriangleAlert } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { setDefaultGradeScale } from '@/features/exams/masters-actions';
import {
  BandChips,
  Crown,
  GRADING_TONES,
  ScaleKindChip,
  type BandPreview,
  type GradingTone,
} from '@/features/exams/grading-ui';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { GradeScaleKind } from '@/types/database';

export interface ScaleCard {
  id: string;
  name: string;
  description: string | null;
  kind: GradeScaleKind;
  isDefault: boolean;
  isActive: boolean;
  bands: BandPreview[];
  /** Subjects and activities across every assessment that name this scale. */
  usedBy: number;
}

type Filter = 'all' | 'percent' | 'ordinal' | 'unfinished';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All scales' },
  { key: 'percent', label: 'Percentage' },
  { key: 'ordinal', label: 'Lists' },
  { key: 'unfinished', label: 'Needs bands' },
];

/**
 * The school's grading scales, as cards rather than a table.
 *
 * ── Why this stopped being a `RecordManager` ──────────────────────────────
 * A scale is not a row of text. Its name is arbitrary — "CBSE 2023",
 * "Primary" — and everything that matters about it is the bands inside: what
 * letters it prints, where they start, which of them are a pass. A table gave
 * three columns of name, description and a band COUNT, so choosing between two
 * scales meant opening both. The card draws the bands themselves, which is the
 * only view in which "which of these do I want" is answerable.
 *
 * Creating one is its own page now, and so is editing one. A dialog could hold
 * the name and the kind; it could not hold the eight rows of ranges that make
 * the thing work, and a scale saved without them grades nothing.
 */
export function GradeScaleGallery({
  scales,
  canEdit,
}: {
  scales: ScaleCard[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [filter, setFilter] = useState<Filter>('all');

  const shown = useMemo(
    () =>
      scales.filter((scale) => {
        if (filter === 'all') return true;
        if (filter === 'unfinished') return scale.bands.length === 0;
        return scale.kind === filter;
      }),
    [scales, filter],
  );

  const makeDefault = (id: string) =>
    start(async () => {
      // `toastResult` hands back the action's DATA, and this action's data is
      // `null` — so the result itself is what says whether it worked.
      const result = await setDefaultGradeScale(id);
      toastResult(result, 'Default scale updated.');
      if (result.ok) router.refresh();
    });

  if (scales.length === 0) {
    return (
      <EmptyState
        icon={GraduationCap}
        title="No grading scale yet"
        description="Draw the grade letters your school prints, such as A1 to E, or Excellent to Needs improvement. Marks can be entered without a grading scale, but grades cannot be shown without one. Once created, every assessment can use it."
        action={
          canEdit ? (
            <Button asChild>
              <Link href="/exams/masters/new">
                <Plus className="size-4" aria-hidden />
                Create a grading scale
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap items-center gap-1.5" aria-label="Filter scales">
        {FILTERS.map((option) => {
          const count =
            option.key === 'all'
              ? scales.length
              : option.key === 'unfinished'
                ? scales.filter((scale) => scale.bands.length === 0).length
                : scales.filter((scale) => scale.kind === option.key).length;
          if (count === 0 && option.key !== 'all') return null;
          return (
            <button
              key={option.key}
              type="button"
              onClick={() => setFilter(option.key)}
              aria-pressed={option.key === filter}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                option.key === filter
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-input bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {option.label}
              <span className="ml-1.5 tabular-nums opacity-70">{count}</span>
            </button>
          );
        })}
      </nav>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((scale) => (
          <ScaleTile
            key={scale.id}
            scale={scale}
            canEdit={canEdit}
            pending={pending}
            onMakeDefault={() => makeDefault(scale.id)}
          />
        ))}
      </div>
    </div>
  );
}

function ScaleTile({
  scale,
  canEdit,
  pending,
  onMakeDefault,
}: {
  scale: ScaleCard;
  canEdit: boolean;
  pending: boolean;
  onMakeDefault: () => void;
}) {
  /*
    One tone per card, and it says what the card IS: the school's default is
    emerald wherever it appears, a retired scale is grey, and the rest take the
    colour of their kind — the same sky and violet the kind chip uses, so the
    stripe and the chip can never disagree.
  */
  const tone: GradingTone = !scale.isActive
    ? 'slate'
    : scale.isDefault
      ? 'emerald'
      : scale.kind === 'ordinal'
        ? 'violet'
        : 'sky';

  return (
    <article
      /*
        The card's surface spelled out rather than `.panel`, for the reason
        `ui/card.tsx` gives: `cn` merges through tailwind-merge, which can only
        drop a class it recognises — folded into one custom class the default
        scale's emerald edge and the panel's hairline would both survive, and
        whichever CSS happened to be emitted last would win.
      */
      className={cn(
        'flex flex-col overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]',
        scale.isDefault && cn('border-2', GRADING_TONES.emerald.edge),
        !scale.isActive && 'opacity-75',
      )}
    >
      <Crown tone={tone} />

      <div className="flex flex-1 flex-col gap-3 px-4 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate font-semibold">{scale.name}</h3>
          {scale.isDefault && (
            <Badge variant="secondary" className="shrink-0 gap-1">
              <Star className="size-3" aria-hidden />
              Default
            </Badge>
          )}
          {!scale.isActive && (
            <Badge variant="outline" className="shrink-0">
              Retired
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ScaleKindChip kind={scale.kind} />
          <span className="text-xs text-muted-foreground">
            <span className="tabular-nums">
              {scale.bands.length === 1 ? '1 band' : `${scale.bands.length} bands`}
            </span>
            <span className="mx-1.5 text-border" aria-hidden>
              ·
            </span>
            {scale.usedBy === 0
              ? 'not used yet'
              : `used ${scale.usedBy === 1 ? 'once' : `${scale.usedBy} times`}`}
          </span>
        </div>

        {scale.description && (
          <p className="line-clamp-2 text-xs text-muted-foreground">{scale.description}</p>
        )}

        <BandChips bands={scale.bands} limit={9} />

        {scale.bands.length === 0 && (
          <p className="flex items-start gap-1.5 text-xs text-warning-strong">
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            A report card on this scale prints a dash where the grade goes.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface/50 px-4 py-2.5">
        <Button asChild size="sm" variant="outline">
          <Link href={`/exams/masters/${scale.id}`}>
            {canEdit ? 'Open and edit bands' : 'View bands'}
          </Link>
        </Button>

        {canEdit && !scale.isDefault && scale.isActive && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={pending}
            onClick={onMakeDefault}
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Check className="size-4" aria-hidden />
            )}
            Make default
          </Button>
        )}
      </div>
    </article>
  );
}
