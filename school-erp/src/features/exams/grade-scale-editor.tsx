'use client';

import { GraduationCap, Loader2, Save, Sparkles } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { saveGradeScale } from '@/features/exams/actions';
import {
  BandTable,
  IssueList,
  MarkTester,
  RoundingField,
  bandKey,
  bandsForSave,
  rowsFromPreset,
  type BandRow,
} from '@/features/exams/grade-scale-bands';
import { blocking, checkScale } from '@/features/exams/grade-scale-check';
import { Crown, PanelHead } from '@/features/exams/grading-ui';
import { SCALE_PRESETS, presetsFor } from '@/features/exams/scale-presets';
import {
  GRADE_SCALE_KINDS,
  GRADE_SCALE_KIND_HINTS,
  GRADE_SCALE_KIND_LABELS,
} from '@/features/exams/masters-schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * What the scale's own page hands in — one row of `grade_bands`, as strings.
 *
 * Kept in this shape because the page builds it straight off the query, and
 * because `BandRow` carries a React key the server has no business minting.
 */
export interface BandDraft {
  grade: string;
  /** Empty on an ordinal scale, where a band covers no range (0192). */
  min_percent: string;
  max_percent: string;
  grade_point: string;
  remark: string;
  is_pass: boolean;
  description: string;
  color: string;
}

const toRows = (bands: BandDraft[]): BandRow[] =>
  bands.map((band) => ({
    key: bandKey(),
    grade: band.grade,
    min: band.min_percent,
    max: band.max_percent,
    point: band.grade_point,
    remark: band.remark,
    isPass: band.is_pass,
    description: band.description,
    color: band.color,
  }));

/**
 * The grade scale.
 *
 * ── Why the whole scale is saved at once ────────────────────────────────────
 * A scale is only meaningful whole. Saving 90–100 A before deleting an old
 * 85–100 A+ would leave 87% sitting in two bands, and which grade a child got
 * would depend on which query reached first. The action replaces the set and
 * refuses overlaps outright.
 *
 * ── Why gaps are only warned about ──────────────────────────────────────────
 * A gap (81–90 then 71–79) means 80.5% has no grade, which is usually a typo —
 * but a school that deliberately grades only distinctions is entitled to. So a
 * gap is shown and allowed; an overlap is refused, because it produces two
 * different report cards for one child. Every one of those sentences is written
 * once, in `grade-scale-check.ts`, and read by this screen and by the creation
 * wizard — the two used to disagree about what was wrong.
 */
export function GradeScaleEditor({
  initial,
  initialKind = 'percent',
  initialRounding = { mode: '', decimals: '' },
  canEdit,
  scaleId,
}: {
  initial: BandDraft[];
  /**
   * 0192. A list scale is picked from rather than calculated, so it has no
   * ranges to edit, no gaps to warn about and no overlaps to refuse.
   */
  initialKind?: (typeof GRADE_SCALE_KINDS)[number];
  /**
   * This scale's own rounding (0573), as the control holds it — `''` for
   * "follow the result rule", because a `<select>` cannot hold a null.
   */
  initialRounding?: { mode: string; decimals: string };
  canEdit: boolean;
  /**
   * Which scale these bands belong to. 0104 turned the school's single set of
   * bands into one scale among several, and the save REPLACES the scale it is
   * given — passing the wrong id, or none where several exist, would wipe
   * another scale's bands. Undefined still means the school default, which is
   * what this screen meant when there was only one.
   */
  scaleId?: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<BandRow[]>(() => toRows(initial));
  const [kind, setKind] = useState(initialKind);
  const [rounding, setRounding] = useState(initialRounding);
  const [pending, startTransition] = useTransition();

  const issues = useMemo(() => checkScale(kind, rows), [kind, rows]);
  const broken = blocking(issues);

  /*
    An empty scale is offered the catalogue rather than one hard-coded shape.
    It used to be a single button — "Use the CBSE scale" — which is the right
    offer for a CBSE school and the wrong one for the ICSE, state-board, IGCSE
    and IB schools whose boundaries are all different; see `scale-presets.ts`.
  */
  const offers = useMemo(() => presetsFor({ kind }).slice(0, 6), [kind]);

  return (
    <section className="panel">
      <Crown tone="emerald" />
      <PanelHead
        tone="emerald"
        icon={GraduationCap}
        title="Bands"
        hint={GRADE_SCALE_KIND_HINTS[kind]}
      >
        {canEdit && (
          <span className="flex items-center gap-1 rounded-md border border-input bg-background p-0.5">
            {GRADE_SCALE_KINDS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setKind(option)}
                className={cn(
                  'rounded px-2.5 py-1 text-xs',
                  option === kind
                    ? 'bg-primary font-medium text-primary-foreground'
                    : 'hover:bg-muted',
                )}
              >
                {GRADE_SCALE_KIND_LABELS[option]}
              </button>
            ))}
          </span>
        )}

        {canEdit && (
          <Button
            size="sm"
            disabled={pending || broken}
            title={broken ? 'Fix the problems below first.' : undefined}
            onClick={() =>
              startTransition(async () => {
                const done = toastResult(
                  await saveGradeScale(
                    {
                      scale_kind: kind,
                      // A list scale has no percentage to round, and the schema
                      // refuses the pair — so converting to one hands the
                      // rounding back rather than failing the save.
                      round_mode: kind === 'ordinal' ? '' : rounding.mode,
                      round_decimals: kind === 'ordinal' ? '' : rounding.decimals,
                      bands: bandsForSave(kind, rows),
                    },
                    scaleId,
                  ),
                  'Grade scale saved.',
                );
                if (done) router.refresh();
              })
            }
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Save className="size-4" aria-hidden />
            )}
            Save bands
          </Button>
        )}
      </PanelHead>

      <div className="space-y-3 p-4">
        {/* Changing the kind is changing every band, so it is said before the
            table rather than discovered when the ranges vanish. */}
        {kind !== initialKind && (
          <p className="rounded-lg border border-info/40 bg-info-subtle/40 px-3 py-2 text-sm text-muted-foreground">
            {kind === 'ordinal'
              ? 'Saving now turns this into a list scale, and the ranges above are dropped. A list band covers no marks.'
              : 'Saving now converts this to a percentage scale. Every band needs a from and a to before it can be saved.'}
          </p>
        )}

        <IssueList issues={issues} />

        {canEdit && rows.length === 0 && offers.length > 0 && (
          <div className="rounded-lg border border-dashed border-border p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <Sparkles className="size-4 text-violet-600 dark:text-violet-300" aria-hidden />
              Start from a board&rsquo;s shape
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Every band is editable the moment it lands, and nothing is written until Save.
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {offers.map((option) => (
                <Button
                  key={option.key}
                  size="sm"
                  variant="outline"
                  title={option.hint}
                  onClick={() => setRows(rowsFromPreset(option.bands))}
                >
                  {option.label}
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {option.bands.length}
                  </span>
                </Button>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Looking for a board that is not here?{' '}
              <span className="font-medium">New scale</span> on the gallery asks which one and
              offers the whole catalogue.
            </p>
          </div>
        )}

        {kind === 'percent' && rows.length > 0 && <MarkTester rows={rows} />}

        <BandTable rows={rows} kind={kind} canEdit={canEdit} onChange={setRows} />

        {/* Under the table, because it is a question about the boundaries
            above it: whether 90.6% reaches the band that starts at 91. */}
        {kind === 'percent' && (
          <RoundingField
            rows={rows}
            mode={rounding.mode}
            decimals={rounding.decimals}
            canEdit={canEdit}
            onChange={setRounding}
          />
        )}

        {/* The note behind whichever shape these bands came from, when the
            school started from one and the grades still match it. */}
        <PresetNote rows={rows} />
      </div>
    </section>
  );
}

/**
 * The real-world rule behind a recognised shape.
 *
 * Matched on the set of grade names rather than stored, because a scale carries
 * no record of which preset it was drawn from — and because a school that has
 * renamed two bands is no longer on that board's shape and should not be told
 * that it is.
 */
function PresetNote({ rows }: { rows: BandRow[] }) {
  const note = useMemo(() => {
    /*
      Grade AND lower bound, not the grade alone. "A, B, C, D, E" is both the
      CBSE primary scale and the board-independent "Five grades", and they cut
      at different marks — matching on names alone would caption one of them
      with the other's rule.
    */
    const fingerprint = (bands: { grade: string; from: string }[]) =>
      bands
        .map((band) => `${band.grade.trim()}@${band.from.trim()}`)
        .sort()
        .join('|');

    const mine = fingerprint(
      rows.filter((row) => row.grade.trim() !== '').map((row) => ({ grade: row.grade, from: row.min })),
    );
    if (mine === '') return null;

    const match = SCALE_PRESETS.find((preset) => fingerprint(preset.bands) === mine);
    return match ? `${match.label} — ${match.note}` : null;
  }, [rows]);

  if (!note) return null;
  return (
    <p className="rounded-lg border border-border bg-surface/60 px-3 py-2 text-xs text-muted-foreground">
      {note}
    </p>
  );
}
