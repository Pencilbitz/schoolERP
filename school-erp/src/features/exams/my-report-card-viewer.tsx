'use client';

import { useState } from 'react';

import { Eye, Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { myReportCard } from '@/features/exams/my-report-card';
import { toastResult } from '@/lib/forms';

/**
 * Look at the report card, without saving a file first.
 *
 * ── Why "Download" alone was not enough ───────────────────────────────────
 * The results page listed every released exam with its marks, its grade and
 * its rank, and offered exactly one thing to do with the card itself: save a
 * PDF. On a phone — which is where this portal is read — that is a file in a
 * downloads folder, opened by whatever the handset hands it to, and backed out
 * of to get here again. A parent who only wanted to LOOK at their child's
 * report card had to commit to keeping it.
 *
 * There used to be a viewer: `MyReportCardButton` opened a second window and
 * wrote the card into it. It was removed because a pop-up blocker eats that on
 * roughly one machine in three — a good reason to delete a pop-up, and not a
 * reason to have no viewer at all. A dialog cannot be blocked.
 *
 * ── The same bytes as the download ────────────────────────────────────────
 * Both controls call `myReportCard`, so the card on screen is the card in the
 * file is the card in the school's own print run — laid out on the design the
 * school stamped on the publication. A preview rendered from different data
 * would be the fourth place a report card is built, and the one a family would
 * quote back to the office.
 *
 * ── Why the HTML is safe to put in the page ───────────────────────────────
 * It is a school's own template, already through `sanitizeTemplateHtml` on the
 * way in: scripts are gone and every stylesheet selector has been rewritten to
 * sit under `.tpl-scope`, which is why that class is on the wrapper. Same
 * treatment `mark-table-dialog` gives the same kind of HTML.
 */
export function MyReportCardViewer({
  examId,
  studentId,
  examName,
}: {
  examId: string;
  studentId: string;
  examName: string;
}) {
  const [open, setOpen] = useState(false);
  const [html, setHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function show() {
    /* Fetched on the FIRST open and kept. A released card does not change
       while the page is open, and re-reading it on every peek would re-run a
       dozen definer RPCs for bytes already in memory. */
    if (html) {
      setOpen(true);
      return;
    }
    setLoading(true);
    const card = toastResult(await myReportCard({ examId, studentId }));
    setLoading(false);
    /* `toastResult` has already said why — the school has designed no card for
       this result, or the marks are not released. Opening an empty dialog on
       top of that message would bury it. */
    if (!card) return;
    setHtml(card.html);
    setOpen(true);
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => void show()} disabled={loading}>
        {loading ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Eye className="size-4" aria-hidden />
        )}
        {loading ? 'Opening…' : 'View'}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        {/* `sm:max-w-4xl`, never a bare `max-w-4xl`: the dialog's own base
            style is `sm:max-w-lg`, which wins over an unprefixed utility at
            every width above `sm` and silently renders a report card in a
            512px column. */}
        <DialogContent className="max-h-[90dvh] overflow-hidden p-0 sm:max-w-4xl">
          <DialogHeader className="px-5 pt-5">
            <DialogTitle>{examName}</DialogTitle>
            <DialogDescription>
              This is the same report card the Download button saves, and the same one the school
              prints.
            </DialogDescription>
          </DialogHeader>

          {/* The card scrolls inside the dialog rather than the dialog growing
              past the screen. `overflow-x-auto` as well as `y`: a report card
              is a fixed-width sheet and a 390px phone cannot narrow it, so it
              is panned rather than crushed — crushing it would reflow a table
              the school laid out to fit a page. */}
          <div className="overflow-auto px-5 pb-5">
            <div
              className="tpl-scope mx-auto w-fit min-w-full"
              dangerouslySetInnerHTML={{ __html: html ?? '' }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
