'use client';

import {
  AlertTriangle,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Printer,
  Receipt,
} from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  previewAdmissionDocument,
  renderAdmissionDocument,
} from '@/features/admission/print-actions';
import { DocumentPreviewDialog } from '@/components/shared/document-preview-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import { renderAdmissionReceipt } from '@/features/admission/receipt-actions';
import {
  ReceiptBlockedDialog,
  type BlockedReceipt,
} from '@/features/admission/workspace/receipt-blocked-dialog';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import {
  documentFileName,
  downloadPdf,
  printHtml,
  warmPdfRenderer,
} from '@/lib/print-frame';
import type { FeeReceiptRow } from '@/types/database';

/**
 * Everything printable for one admission record, named, in one menu.
 *
 * ── Why this is a menu and not a dialog ─────────────────────────────────────
 * It was a dialog: press Print, wait for it to open, read a `<select>` that
 * said "Choose a form", pick one, press Print again. Two clicks and a modal to
 * answer a question — WHICH piece of paper — that a menu answers by just
 * showing them. The dialog was also the only thing that knew the school had
 * more than one form, so a registrar who never opened it never learned there
 * was an application form as well as an enquiry form.
 *
 * Now the names ARE the buttons. One click opens the form, merged, with a box
 * on every line the record cannot fill; printing is the button on that.
 *
 * ── Why the receipts are in here too ────────────────────────────────────────
 * "What can I print for this applicant" is one question, and the answer was
 * split across two places: forms behind this button, receipts three tabs away
 * under Fees. They are the same question about the same person. The receipts
 * stay on the Fees tab as well — that is where you go when you are thinking
 * about money rather than about paper — and both call the same action, so
 * there is one answer to what a receipt looks like.
 *
 * ── What is still a dialog, and why ─────────────────────────────────────────
 * The preview, and the refusals. A form whose record is missing a required field offers
 * "Print anyway", because a blank field is sometimes genuinely intended — a
 * duplicate copy for the office — and refusing outright would send the
 * registrar to Word. A receipt with no design offers the steps to design one.
 * Neither is a question the happy path has to stop for.
 *
 * ── Nothing here opens a window any more ────────────────────────────────────
 * It used to, and it had to open it SYNCHRONOUSLY, before the server action was
 * awaited — `window.open` after an `await` has crossed a task boundary and
 * every current browser blocks it as a pop-up. The symptom was "the print
 * button does nothing", intermittently, depending on how fast the server
 * replied; this module shipped that bug more than once.
 *
 * Forms and receipts both print from a hidden frame on this page now, so there
 * is no window to be blocked and none left blank behind a refusal. The same
 * markup is what Download saves.
 */

interface PrintableTemplate {
  id: string;
  name: string;
  kind: string;
  stage: string | null;
  page_size: string;
}

/**
 * Which step a form belongs to, in the pipeline's own words.
 *
 * `both` and null are the same claim — "any record" — and "Both" would invite
 * the question "both of what?" from somebody who has only ever seen one form.
 */
function stageWord(stage: string | null): string {
  if (!stage || stage === 'both') return 'Any step';
  return stage === 'enquiry' ? 'Enquiry' : 'Application';
}

export function PrintDialog({
  enquiryId,
  templates,
  receipts,
  canPrintReceipts,
  studentName,
}: {
  enquiryId: string;
  templates: PrintableTemplate[];
  /**
   * The receipts this applicant has been given, newest first.
   *
   * Cancelled ones are included and marked. An office has to be able to hand a
   * family the copy of something that was reversed, and a menu that hides them
   * is a menu that sends somebody to the Fees tab to do the same thing.
   */
  receipts: FeeReceiptRow[];
  /** `admission_fees` + print. A form and a receipt answer to different desks. */
  canPrintReceipts: boolean;
  studentName: string;
}) {
  const [issues, setIssues] = useState<{
    templateId: string;
    fields: Record<string, string>;
    messages: string[];
    /** What the clerk was reaching for, so "anyway" offers the same thing. */
    action: 'print' | 'download';
  } | null>(null);
  const [blocked, setBlocked] = useState<BlockedReceipt | null>(null);
  const [pending, startTransition] = useTransition();
  /**
   * The form being read before it is printed.
   *
   * A form used to go from a menu item straight to the browser's print dialog,
   * over a page nobody had seen. Anything the record could not fill printed as
   * the literal `{{token}}`, and the only warning was a toast counting them —
   * after the paper was in the printer.
   */
  const [preview, setPreview] = useState<{
    templateId: string;
    bundle: PreviewBundle | null;
  } | null>(null);

  const printableReceipts = canPrintReceipts ? receipts : [];

  /** Merge it and show it. Nothing is written until the preview's own button. */
  function openPreview(templateId: string) {
    setPreview({ templateId, bundle: null });
    void previewAdmissionDocument({ enquiryId, templateId }).then((result) => {
      if (!result.ok) {
        setPreview(null);
        notifyActionFailure(result);
        return;
      }
      setPreview({ templateId, bundle: result.data });
    });
  }

  /**
   * Merge the form for real, keep what was typed on it, and hand the markup
   * back to whoever asked — the preview prints or saves it.
   *
   * Null on a refusal, having opened the "not ready" dialog instead. The
   * refusal is the only thing between choosing a form and holding it, and it
   * offers "Print anyway" rather than being a dead end: a blank field is
   * sometimes genuinely intended.
   */
  async function printForm(
    templateId: string,
    fields: Record<string, string>,
    force: boolean,
    action: 'print' | 'download',
  ): Promise<{ html: string; title: string } | null> {
    const result = await renderAdmissionDocument({ enquiryId, templateId, force, fields });

    if (!result.ok) {
      setIssues({
        templateId,
        fields,
        messages: result.fieldErrors ? Object.values(result.fieldErrors).flat() : [result.error],
        action,
      });
      return null;
    }

    setIssues(null);

    if (result.data.unresolved.length > 0) {
      // A warning, not an error: an unresolved token renders as itself, which
      // is visible on the page and gets fixed. Silence here would mean a
      // school printing 200 forms with a blank where a field should be.
      toast.warning(
        `${action === 'download' ? 'Saved' : 'Printed'} with ` +
          `${result.data.unresolved.length} unfilled field(s): ` +
          result.data.unresolved.join(', '),
      );
    }

    return { html: result.data.html, title: `${result.data.templateName} — ${studentName}` };
  }

  /**
   * A receipt, on paper or as a file.
   *
   * `mode` is not cosmetic and the server decides it: print returns a document
   * that raises the print sheet, download returns the same document without
   * that script, because a file that prints itself when it is opened is not a
   * file. The two are asked for separately for exactly that reason.
   *
   * Printed from a hidden frame rather than a pop-up, like everything else on
   * this screen now — there is no window left blank behind a refusal, which is
   * what used to be reported as "it printed an empty page".
   */
  function handleReceipt(receiptId: string, action: 'print' | 'download') {
    startTransition(async () => {
      const result = await renderAdmissionReceipt({ receiptId, mode: action });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      if (result.data.status !== 'ready') {
        setBlocked(result.data);
        return;
      }

      if (action === 'print') {
        printHtml(result.data.html);
      } else {
        const saved = await downloadPdf(result.data.html, result.data.filename);
        if (!saved) return;
        toast.success(`Saved ${result.data.filename}.`);
      }

      if (result.data.unresolved.length > 0) {
        toast.warning(
          `${action === 'print' ? 'Printed' : 'Saved'} with ${result.data.unresolved.length} ` +
            `unfilled field(s): ${result.data.unresolved.join(', ')}`,
        );
      }
    });
  }

  if (templates.length === 0 && printableReceipts.length === 0) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/*
            "Download", not "Print".
 
            Both are here and both always were — the preview this opens ends in
            two buttons — but only one of them is what the button is usually
            reached for. A form is emailed, filed, or sent to a parent far more
            often than it is put on paper, and a trigger labelled Print reads as
            "this needs a printer", which is the one thing that stops somebody
            with no printer to hand from pressing it at all.
          */}
          <Button variant="outline" size="sm" disabled={pending}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Download className="size-4" aria-hidden />
            )}
            Download
            <ChevronDown className="size-3.5 opacity-60" aria-hidden />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-80">
          {templates.length > 0 && (
            <>
              <DropdownMenuLabel>Forms — filled in for {studentName}</DropdownMenuLabel>
              {templates.map((template) => (
                <DropdownMenuItem
                  key={template.id}
                  onSelect={() => openPreview(template.id)}
                >
                  <FileText className="size-4 opacity-60" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{template.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {stageWord(template.stage)}
                  </span>
                </DropdownMenuItem>
              ))}
            </>
          )}

          {templates.length > 0 && printableReceipts.length > 0 && <DropdownMenuSeparator />}

          {printableReceipts.length > 0 && (
            <>
              <DropdownMenuLabel>Fee receipts</DropdownMenuLabel>
              {/*
                A submenu rather than one action, because a receipt is asked for
                two ways — handed over at the counter, and emailed to a parent
                who has lost theirs — and a menu that only prints sends the
                second case to the Fees tab to do the same thing again.
              */}
              {printableReceipts.map((receipt) => (
                <DropdownMenuSub key={receipt.id}>
                  {/* Warmed on the way INTO the submenu, not on the Download
                      item itself: by the time a pointer is on that item it is a
                      fraction of a second from the click, which buys none of
                      the second and a half Chromium takes to launch. Opening
                      the submenu is the earliest sign a receipt is wanted, and
                      `warmPdfRenderer` answers once per page however many
                      receipts this student has. */}
                  <DropdownMenuSubTrigger onPointerEnter={warmPdfRenderer}>
                    <Receipt className="size-4 opacity-60" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">
                      {receipt.receipt_no ?? 'Receipt'}
                      {receipt.deleted_at ? ' · cancelled' : ''}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {formatCurrency(Number(receipt.amount))}
                    </span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem onSelect={() => handleReceipt(receipt.id, 'print')}>
                      <Printer className="size-4 opacity-60" aria-hidden />
                      Print
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => handleReceipt(receipt.id, 'download')}>
                      <Download className="size-4 opacity-60" aria-hidden />
                      Download
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <DocumentPreviewDialog
        bundle={preview?.bundle ?? null}
        open={preview !== null}
        onOpenChange={(open) => !open && setPreview(null)}
        busy={pending}
        confirmLabel="Print"
        primaryAction="download"
        note={`Boxes appear only where the record has nothing to print. Anything typed into one stays on ${studentName}\u2019s paperwork \u2014 it is not added to their record and does not become a field \u2014 and it fills itself in on the next form that asks the same thing. A name or a date of birth is corrected on the Record tab instead, where the correction also reaches the receipt and the register.`}
        onConfirm={async (fields, action) =>
          preview
            ? printForm(preview.templateId, Object.values(fields)[0] ?? {}, false, action)
            : null
        }
      />

      {/*
        The only stop on the way to paper, and only when the record cannot fill
        a field the form cannot go out without. `force` is a deliberate second
        click rather than a checkbox nobody reads.
      */}
      <AlertDialog open={issues !== null} onOpenChange={(open) => !open && setIssues(null)}>
        <AlertDialogContent>
          <AlertDialogHeader icon={AlertTriangle} tone="warning">
            <AlertDialogTitle>
              Not ready to print
            </AlertDialogTitle>
            <AlertDialogDescription>
              This form needs details that are blank on {studentName}&apos;s record. Fill them in
              on the Record tab, or print it as it stands.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {issues?.messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            {/*
              The same button they pressed, with "anyway" after it.

              It used to say "Print anyway" whichever one they pressed, which
              meant a registrar who asked for a PDF of a half-filled form —
              a duplicate for the office, an enquiry a parent wants emailed —
              was handed the browser's print sheet and told to find "Save as
              PDF" in it. That is the job the Download button claimed to have
              done, and this dialog is the only thing standing between the two.
            */}
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                if (!issues) return;
                const { templateId, fields, action } = issues;
                startTransition(async () => {
                  const printable = await printForm(templateId, fields, true, action);
                  if (!printable) return;
                  if (action === 'print') {
                    // Printed from this page rather than a pop-up: the same
                    // frame the preview uses, so a blocked window cannot
                    // swallow a form the registrar has now confirmed twice.
                    printHtml(printable.html);
                    return;
                  }
                  const saved = await downloadPdf(
                    printable.html,
                    documentFileName(printable.title),
                  );
                  if (saved) toast.success('Saved to your downloads as a PDF.');
                });
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {issues?.action === 'download' ? 'Download anyway' : 'Print anyway'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ReceiptBlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />
    </>
  );
}
