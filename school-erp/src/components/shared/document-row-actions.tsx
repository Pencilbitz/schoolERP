'use client';

import { Download, Loader2, Printer } from '@/components/icons';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { documentFileName, downloadPdf, printHtml, warmPdfRenderer } from '@/lib/print-frame';
import { cn } from '@/lib/utils';

/**
 * Print it again, or save it as a file — on every row of every register.
 *
 * ── What was there before ──────────────────────────────────────────────────
 * One button per row, carrying a download icon, which opened a pop-up window
 * that printed itself. It was mislabelled in the most consequential way an
 * icon can be: a clerk asked to email a bonafide pressed the thing that looked
 * like Download and got a print dialog, and there was no way to a file at all
 * short of "Save as PDF" from inside that dialog. Schools asked for the paper
 * and the file, so both are here and each is the icon it says it is — and
 * Download hands over a PDF, which is the only thing a school can attach to an
 * email without explaining it first.
 *
 * ── Why both go through the same call ──────────────────────────────────────
 * The document is remade from the record either way and under the number it
 * was issued with — a reprint is the SAME certificate, not a second one. Print
 * and Download differing by so much as a line break would mean the copy in the
 * family's inbox and the copy in the school's file could be compared and found
 * to disagree, which is the one thing a register exists to prevent.
 *
 * ── Why it prints from this page ───────────────────────────────────────────
 * `printHtml` uses a hidden frame rather than a new window: nothing to be
 * blocked, and the register stays on screen behind the print sheet, so a clerk
 * working down a class does not lose their place per certificate. The
 * documents these actions return therefore carry no self-printing script — see
 * `documentSheet`.
 */
export function DocumentRowActions({
  /** Remakes the document. The same call answers both buttons. */
  load,
  /** Names the row in the screen-reader labels and the saved file. */
  label,
  disabled = false,
  /** Said instead of the default when the row cannot be remade at all. */
  disabledReason,
  /**
   * How much room the row has.
   *
   * A table of forty certificates has one narrow column for this, so the icons
   * carry it alone; a card list has the width to say the words, and saying them
   * is better wherever there is space for it.
   */
  appearance = 'icons',
  /**
   * Which halves of the pair are offered.
   *
   * `'both'` is the register's control and the default. `'download'` drops
   * Print entirely — not disabled, not hidden behind a tooltip, absent — which
   * is what the PARENT PORTAL wants. A family is on a phone; there is no
   * printer at the other end of it, and a print button there is a control that
   * either does nothing useful or opens a system sheet somebody then has to
   * escape from. What a parent actually wants is the file: to keep it, to
   * forward it, to show it at a counter. The office, which does have a printer
   * and a parent standing in front of it, keeps both.
   */
  offer = 'both',
}: {
  load: () => Promise<{ ok: true; data: { html: string; title: string } } | { ok: false; error: string }>;
  label: string;
  disabled?: boolean;
  disabledReason?: string;
  appearance?: 'icons' | 'labelled';
  offer?: 'both' | 'download';
}) {
  const [acting, setActing] = useState<'print' | 'download' | null>(null);

  async function run(action: 'print' | 'download') {
    setActing(action);
    const result = await load();
    setActing(null);

    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    if (action === 'print') {
      printHtml(result.data.html);
      return;
    }

    // Laid out on the server, so the row stays busy until the file is actually
    // in the Downloads folder rather than until the request was sent.
    setActing('download');
    const saved = await downloadPdf(result.data.html, documentFileName(result.data.title));
    setActing(null);
    if (saved) toast.success('Saved to your downloads as a PDF.');
  }

  const busy = acting !== null;
  const words = appearance === 'labelled';
  const variant = words ? 'outline' : 'ghost';
  // A square for an icon and a text button for words. `sm` carries the padding
  // a label needs, which around a lone icon reads as a button that missed its
  // text — and two of those side by side in a table's last column push the
  // number column left on every row.
  const size = words ? 'sm' : 'icon-sm';

  return (
    /*
     * Held together as a pair. In a table cell the two icons sit tight, so they
     * read as one control with two halves rather than as two unrelated icons;
     * in a card row they take the same gap as the buttons beside them, because
     * there they ARE two buttons among several.
     */
    <span className={cn('inline-flex items-center', words ? 'gap-2' : 'gap-1')}>
      {offer === 'both' && (
        <Button
          variant={variant}
          size={size}
          disabled={disabled || busy}
          title={
            disabled ? disabledReason : `Print ${label} again, under the number it was issued with`
          }
          onClick={() => void run('print')}
        >
          {acting === 'print' ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Printer className="size-4" aria-hidden />
          )}
          {words ? 'Print' : <span className="sr-only">Print {label}</span>}
        </Button>
      )}

      {/* `pointerenter`/`focus`, not mount: the PDF engine is asked to start
          the moment somebody REACHES for this, which buys the second and a
          half Chromium takes to launch without spending it on the registers
          nobody downloads from. Once per page — see `warmPdfRenderer`. */}
      <Button
        variant={variant}
        size={size}
        disabled={disabled || busy}
        title={disabled ? disabledReason : `Download ${label} as a PDF`}
        onPointerEnter={warmPdfRenderer}
        onFocus={warmPdfRenderer}
        onClick={() => void run('download')}
      >
        {acting === 'download' ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Download className="size-4" aria-hidden />
        )}
        {words ? 'Download' : <span className="sr-only">Download {label}</span>}
      </Button>
    </span>
  );
}
