'use client';

import { FileSignature, Loader2, Sparkles } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DocumentPreviewDialog } from '@/components/shared/document-preview-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import {
  addStaffExitLetterSamples,
  issueStaffExitLetter,
  staffExitLetterPreview,
} from '@/features/staff/exit-letter-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** A staff letter design, as the picker needs it. */
export interface ExitLetterDesign {
  id: string;
  name: string;
  /**
   * True when this is one of the three samples, so the picker can say when it
   * is issued and withhold the two that state somebody has already gone. A
   * school's own design carries no such promise and is offered at any point.
   */
  sample: boolean;
  /** Set on the samples only — the state the letter's own words require. */
  from?: 'approved' | 'relieved';
  blurb?: string;
  /** A design with no layout behind it prints nothing. See 0087. */
  empty: boolean;
}

/**
 * Issuing the paper that ends an employment.
 *
 * ── Why this is on the exits register and not only in Staff → Letters ──────
 * Because the register is where the question is asked. A clerk who has just
 * pressed Relieve is holding the resignation and being asked for a relieving
 * letter; sending them to another screen to search for the same person by name,
 * pick a design and re-type a last working day the system already knows is
 * three chances to issue a letter about the wrong date.
 *
 * Here the exit IS the context: the design is picked, the resignation's own
 * facts are merged in, and the only thing left to type is the line no record
 * can answer.
 *
 * ── Why the picker leads with what cannot be issued yet ────────────────────
 * A relieving letter says the school has no further claim on somebody. Before
 * they have been relieved that is not true, so those designs are shown greyed
 * with the reason on them rather than hidden: a clerk looking for a relieving
 * letter and not finding one concludes the feature is missing, and goes to
 * Word.
 */
export function ExitLetterDialog({
  exit,
  designs,
  missingSamples,
  open,
  onOpenChange,
  canDesign,
}: {
  exit: {
    id: string;
    staffName: string;
    status: 'requested' | 'approved' | 'rejected' | 'relieved';
    lastWorkingDay: string;
    relievedOn: string | null;
  } | null;
  designs: ExitLetterDesign[];
  /**
   * How many of the three samples this school does not have.
   *
   * Not derived from `designs` being empty, which is the mistake this replaced:
   * a school with one unrelated staff letter — a service certificate, say — has
   * a non-empty picker and still nothing to issue on a departure, and the offer
   * to add the samples was hidden behind a list that was no longer empty.
   */
  missingSamples: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether this person may create the samples — the same grant as editing staff. */
  canDesign: boolean;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<ExitLetterDesign | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [bundle, setBundle] = useState<PreviewBundle | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [adding, startAdding] = useTransition();

  function close(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setChosen(null);
      setBundle(null);
      setPreviewing(false);
    }
  }

  /**
   * Why a design cannot be issued for this exit, in a sentence, or null.
   *
   * The same three rules the action enforces, said shorter — this decides
   * whether a row is pressable, and `stateRefusal` on the server decides
   * whether the letter exists. Neither is the other's guard: a picker that
   * offered everything and refused on press teaches a clerk that the screen is
   * broken, and a server that trusted the picker would take its rules from
   * whatever a browser sent.
   */
  function blocked(design: ExitLetterDesign): string | null {
    if (design.empty) return 'This design has no layout yet';
    if (!exit) return null;
    if (exit.status === 'rejected') return 'This resignation was refused';
    if (design.from === 'relieved' && exit.status !== 'relieved') {
      return 'Issued after they are relieved';
    }
    if (design.from === 'approved' && exit.status === 'requested') {
      return 'Issued once the resignation is approved';
    }
    return null;
  }

  /** Merge it and show it. Nothing is numbered until the preview is acted on. */
  async function preview(design: ExitLetterDesign) {
    if (!exit) return;
    setChosen(design);
    setPreviewing(true);
    setBundle(null);

    const result = await staffExitLetterPreview({ exitId: exit.id, templateId: design.id });
    if (!result.ok) {
      setPreviewing(false);
      setChosen(null);
      notifyActionFailure(result);
      return;
    }
    setBundle(result.data);
  }

  /** Number it, record it, and hand the markup back to the preview. */
  async function issue(fields: Record<string, Record<string, string>>) {
    if (!exit || !chosen) return null;
    setIssuing(true);
    const result = await issueStaffExitLetter({
      exitId: exit.id,
      templateId: chosen.id,
      // One document, so one page of answers — see the students' register.
      fields: Object.values(fields)[0] ?? {},
    });
    setIssuing(false);

    if (!result.ok) {
      notifyActionFailure(result);
      return null;
    }

    toast.success(`Issued as ${result.data.letterNo}.`);
    router.refresh();
    return result.data;
  }

  /** One button, two homes: the empty state and the footer of a partial list. */
  const addSamples = (
    <Button
      size="sm"
      className="shrink-0"
      disabled={adding}
      onClick={() =>
        startAdding(async () => {
          const created = await addStaffExitLetterSamples();
          if (
            toastResult(
              created,
              'Sample letters added — edit them under Settings → Staff letters.',
            )
          ) {
            router.refresh();
          }
        })
      }
    >
      {adding ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Sparkles className="size-4" aria-hidden />
      )}
      Add the sample letters
    </Button>
  );

  return (
    <>
      <Dialog open={open && !previewing} onOpenChange={close}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Exit letter — {exit?.staffName}</DialogTitle>
            <DialogDescription>
              The dates, the reason and the length of service are taken from this resignation.
              Anything the records cannot answer is asked for on the letter itself, before it is
              numbered.
            </DialogDescription>
          </DialogHeader>

          {designs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-surface/60 p-6 text-center">
              <FileSignature className="mx-auto size-8 text-muted-foreground" aria-hidden />
              <p className="mt-3 font-medium">No staff letter designs yet</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                A certificate is the school’s own document, so there is no stock layout behind
                this button. Add the three samples — acceptance, relieving and experience — and
                issue one now, or lay out your own.
              </p>

              {canDesign && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {addSamples}
                  <Button asChild variant="outline">
                    <Link href="/settings/staff-letters">Design my own</Link>
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <ul className="space-y-2">
              {designs.map((design) => {
                const why = blocked(design);
                const busy = previewing && chosen?.id === design.id;

                return (
                  <li key={design.id}>
                    <button
                      type="button"
                      disabled={Boolean(why) || previewing}
                      onClick={() => preview(design)}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors',
                        why
                          ? 'cursor-not-allowed border-border bg-muted/30 opacity-70'
                          : 'border-border hover:border-primary/50 hover:bg-accent/40',
                      )}
                    >
                      <span
                        className={cn(
                          'grid size-9 shrink-0 place-items-center rounded-md',
                          why ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary-strong',
                        )}
                        aria-hidden
                      >
                        {busy ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <FileSignature className="size-4" />
                        )}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{design.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {why ?? design.blurb ?? 'Preview it filled in before it is numbered'}
                        </span>
                      </span>

                      {design.sample && !why && (
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          Sample
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {designs.length > 0 && canDesign && (
            <div className="space-y-3 border-t border-border pt-3">
              {missingSamples > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border bg-surface/60 p-3">
                  <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                    {missingSamples === 3
                      ? 'None of these are written for a departure.'
                      : 'Some of the departure letters are missing.'}{' '}
                    Add the samples — acceptance of resignation, relieving letter and experience
                    certificate — already worded and filled from this resignation.
                  </p>
                  {addSamples}
                </div>
              )}

              <p className="text-xs text-muted-foreground">
                The wording is the school’s own — every one of these is editable under{' '}
                <Link href="/settings/staff-letters" className="underline hover:text-foreground">
                  Settings → Staff letters
                </Link>
                .
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => close(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DocumentPreviewDialog
        bundle={bundle}
        open={previewing}
        onOpenChange={(next) => {
          setPreviewing(next);
          if (!next) {
            setBundle(null);
            setChosen(null);
          }
        }}
        onConfirm={issue}
        busy={issuing}
        confirmLabel="Issue and print"
        note={
          exit?.status === 'relieved'
            ? undefined
            : 'They are still on the staff. This letter does not relieve them — that is the button on the register.'
        }
      />
    </>
  );
}
