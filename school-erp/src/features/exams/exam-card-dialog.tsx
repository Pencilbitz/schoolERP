'use client';

import { Check, FileText, Layers, Loader2, Sparkles, TriangleAlert } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { attachReportCardToExam } from '@/features/exams/exam-card-actions';
import { loadExamCardMapping } from '@/features/exams/exam-card-mapping-actions';
import type { ExamCardChoice, ExamCardMapping } from '@/features/exams/exam-card-mapping-schema';
import { setTemplateMapping } from '@/features/templates/actions';
import { CARD_REASON_LABELS } from '@/features/templates/report-card-resolve';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * "Report card mapping", answered where the question is asked.
 *
 * ── Why this is a dialog and not the door it used to be ───────────────────
 * The row menu's mapping item was a link to /settings/report-card/mapping —
 * the whole year's board, with no mention of which row you came from. Somebody
 * asking "what will the Half Yearly print for Grade 6?" was sent to a screen
 * holding sixty answers and left to find theirs. Opened on request as a dialog
 * over the list, scoped to the one assessment: the answer, the reason, and the
 * two acts that change it.
 *
 * ── The two acts, and the one that is deliberately missing ────────────────
 * * WHICH CLASSES a card covers — `setTemplateMapping`, the same action the
 *   gallery and the wizard write through, so the overlap rule is applied once.
 * * ITS OWN CARD for this assessment — `attachReportCardToExam`, which COPIES.
 *
 * What is not offered is "use this existing card for this assessment", however
 * obviously it belongs in a mapping dialog. `resolveCard` scores
 * `exam_id = <this exam>` at 4 and any OTHER exam's id at **-1**, so pinning a
 * card that is serving the rest of the year would silently delete it from
 * every one of them. The copy is the honest version of that wish, and the
 * header on `exam-card-actions.ts` carries the full account.
 *
 * Everything heavier stays on the settings screen and is linked, not inlined:
 * the block designer, the page size, the four show-switches, and the term
 * level. Those are the design's own questions, not this assessment's.
 */
export function ExamCardDialog({
  exam,
  onClose,
}: {
  /** The row the menu was opened on; null keeps the dialog shut. */
  exam: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [saving, startSaving] = useTransition();
  const [data, setData] = useState<ExamCardMapping | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /** The sub-view, if any. One dialog, never two stacked on each other. */
  const [coverage, setCoverage] = useState<ExamCardChoice | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [making, setMaking] = useState(false);
  const [cardName, setCardName] = useState('');
  const [source, setSource] = useState('');

  const examId = exam?.id ?? null;

  const read = useCallback(
    (id: string) =>
      startLoading(async () => {
        const result = await loadExamCardMapping(id);
        if (result.ok) {
          setData(result.data);
          setProblem(null);
        } else {
          setData(null);
          setProblem(result.error);
        }
      }),
    [],
  );

  /*
    Read when the dialog opens on a row.

    Nothing is reset on the way out: the parent mounts this under
    `key={row?.id}`, so every row gets its own instance and a dialog opened a
    second time starts from nothing rather than from the last row's answer.
    That matters more here than it would for a form — what a card resolves to
    depends on templates another screen can change, and a cached answer shown
    as fact is the one mistake this dialog exists to prevent.
  */
  useEffect(() => {
    if (examId) read(examId);
  }, [examId, read]);

  const open = exam !== null;
  const winner = data?.cells.find((cell) => cell.cardId) ?? null;
  const pinned = data?.choices.find((choice) => choice.id === data.pinnedCardId) ?? null;

  /** The distinct cards this assessment resolves to, in the order met. */
  const inPlay = (data?.cells ?? [])
    .map((cell) => cell.cardId)
    .filter((id, index, all): id is string => Boolean(id) && all.indexOf(id) === index)
    .map((id) => data?.choices.find((choice) => choice.id === id))
    .filter((choice): choice is ExamCardChoice => Boolean(choice));

  const openCoverage = (choice: ExamCardChoice) => {
    setChosen(choice.classIds);
    setCoverage(choice);
  };

  const saveCoverage = () => {
    if (!coverage || !examId) return;
    startSaving(async () => {
      const done = toastResult(
        await setTemplateMapping({ templateId: coverage.id, classIds: chosen }),
        chosen.length === 0
          ? `“${coverage.name}” now covers every class.`
          : `“${coverage.name}” now covers ${chosen.length} class${chosen.length === 1 ? '' : 'es'}.`,
      );
      /* `toastResult` answers `undefined` for a refusal, and `null` is this
         action's own success payload — so the test is for "not undefined",
         not for truthiness. Re-read rather than patch the row in place: a
         coverage change re-runs the scoring for every class, and the winner
         for three of them may have changed. */
      if (done !== undefined) {
        setCoverage(null);
        read(examId);
        router.refresh();
      }
    });
  };

  const makeOwnCard = () => {
    if (!examId || !exam) return;
    const name = cardName.trim();
    if (!name) return;
    startSaving(async () => {
      const made = toastResult(
        await attachReportCardToExam({ exam_id: examId, source_template_id: source, name }),
        `“${name}” is ready to edit.`,
      );
      if (made) {
        setMaking(false);
        read(examId);
        router.refresh();
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        {/* ------------------------------------------------- Class coverage */}
        {coverage ? (
          <>
            <DialogHeader>
              <DialogTitle>Which classes print on “{coverage.name}”?</DialogTitle>
              <DialogDescription>
                Tick none and it covers every class — that is what an unmapped design has always
                meant. Tick some and it covers only those, and every other class falls back to
                whichever design fits it best.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap gap-1.5">
              {(data?.classes ?? []).map((klass) => {
                const on = chosen.includes(klass.id);
                return (
                  <button
                    key={klass.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setChosen((was) =>
                        was.includes(klass.id)
                          ? was.filter((other) => other !== klass.id)
                          : [...was, klass.id],
                      )
                    }
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors',
                      on
                        ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                        : 'border-border text-muted-foreground hover:bg-surface/60',
                    )}
                  >
                    {on && <Check className="size-3.5" aria-hidden />}
                    {klass.name}
                  </button>
                );
              })}
            </div>

            <p className="text-xs text-muted-foreground">
              {chosen.length === 0
                ? 'Covers every class.'
                : `Covers ${chosen.length} class${chosen.length === 1 ? '' : 'es'}.`}
            </p>

            <DialogFooter>
              <Button variant="outline" onClick={() => setCoverage(null)} disabled={saving}>
                Back
              </Button>
              <Button onClick={saveCoverage} disabled={saving}>
                {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </>
        ) : making ? (
          /* ------------------------------------- A card of its own, copied */
          <>
            <DialogHeader>
              <DialogTitle>Give “{exam?.name}” its own report card</DialogTitle>
              <DialogDescription>
                A copy is made and pinned to this assessment. The design it is copied from is
                left exactly as it is, and goes on serving everything else it
                serves. That is why this copies, instead of re-pointing an
                existing card at this assessment.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="exam-card-name">What to call it</Label>
                <input
                  id="exam-card-name"
                  value={cardName}
                  onChange={(event) => setCardName(event.target.value)}
                  placeholder={`${exam?.name ?? 'Assessment'} report card`}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                />
                <p className="text-xs text-muted-foreground">
                  Two cards with one name is a gallery nobody can read. So a name already taken
                  is refused.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="exam-card-source">Start from</Label>
                <select
                  id="exam-card-source"
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <option value="">The standard layout</option>
                  {(data?.choices ?? [])
                    .filter((choice) => choice.hasDesign)
                    .map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {choice.name}
                        {choice.pinnedTo ? ` · pinned to ${choice.pinnedTo}` : ''}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setMaking(false)} disabled={saving}>
                Back
              </Button>
              <Button onClick={makeOwnCard} disabled={saving || cardName.trim() === ''}>
                {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Create the card
              </Button>
            </DialogFooter>
          </>
        ) : (
          /* ------------------------------------------- What this will print */
          <>
            <DialogHeader>
              <DialogTitle className="truncate">
                What “{exam?.name}” will print on
              </DialogTitle>
              <DialogDescription>
                {data?.termName
                  ? `${data.termName} · the card each class resolves to today, and why it won.`
                  : 'The card each class resolves to today, and why it won.'}
              </DialogDescription>
            </DialogHeader>

            {loading && !data ? (
              <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Running the real rule over this assessment…
              </p>
            ) : problem ? (
              <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {problem}
              </p>
            ) : !data ? null : data.cells.length === 0 ? (
              <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 text-sm text-warning-strong">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  This assessment examines no class yet, so there is nothing to resolve a card
                  against. Put classes on it first — the card follows from them.
                </span>
              </p>
            ) : (
              <>
                {data.gaps > 0 && (
                  <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 text-sm text-warning-strong">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>
                      {data.gaps} of these {data.cells.length} classes would print{' '}
                      <strong>nothing</strong> today. A card with no design, or one mapped away
                      from the class, is not a candidate.
                    </span>
                  </p>
                )}

                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {data.cells.map((cell) => (
                    <li
                      key={cell.classId}
                      className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 text-sm"
                    >
                      <span className="min-w-20 font-medium">{cell.className}</span>
                      <span className={cn('min-w-0', !cell.cardId && 'text-warning-strong')}>
                        {cell.cardName ?? 'Nothing will print'}
                      </span>
                      <span className="ml-auto text-xs text-muted-foreground">
                        {CARD_REASON_LABELS[cell.reason]}
                        {cell.runnersUp > 0 &&
                          ` · ${cell.runnersUp} other${cell.runnersUp === 1 ? '' : 's'} lost`}
                      </span>
                    </li>
                  ))}
                </ul>

                {!data.canDesign && (
                  <p className="text-xs text-muted-foreground">
                    Changing a card needs the Designs permission — a report card is a design, and
                    the exams grant is not it. This is what it will print.
                  </p>
                )}

                {data.canDesign && (
                  <div className="flex flex-wrap gap-2">
                    {inPlay.map((choice) => (
                      <Button
                        key={choice.id}
                        size="sm"
                        variant="outline"
                        onClick={() => openCoverage(choice)}
                      >
                        <Layers className="size-4" aria-hidden />
                        Classes on “{choice.name}”
                      </Button>
                    ))}

                    {!pinned && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setCardName(`${exam?.name ?? 'Assessment'} report card`);
                          setSource(winner?.cardId ?? '');
                          setMaking(true);
                        }}
                      >
                        <Sparkles className="size-4" aria-hidden />
                        Give it its own card
                      </Button>
                    )}

                    {pinned && (
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/settings/report-card/${pinned.id}/design`}>
                          <FileText className="size-4" aria-hidden />
                          Design “{pinned.name}”
                        </Link>
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
