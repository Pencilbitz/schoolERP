'use client';

import { FileCheck2 } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import {
  PrintablePreviewDialog,
  type Printable,
} from '@/components/shared/printable-preview-dialog';
import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { issueFeeCertificate } from '@/features/fees/actions';
import type { CertificateKind } from '@/features/fees/certificate-kinds';
import { useTransition } from '@/hooks/use-transition';

/**
 * Issue a paid fee or fee due certificate for one student, then look at it.
 *
 * ── Why the press opens a preview and not a print sheet ────────────────────
 * Since 0093 the press ISSUES rather than merely prints: the certificate takes
 * the next number in its series and is recorded in the student certificate
 * register. It used to go straight from the click into a second browser window
 * with the browser's print dialog over it — so the first sight anybody had of a
 * numbered document was already committed to paper, and on the machines whose
 * pop-up blocker ate the window there was no sight of it at all.
 *
 * It is drawn on this page now, at the size it prints, with Print and Download
 * on the far side of reading it. The toast still names the number: a button
 * that quietly consumed one and said nothing would leave whoever pressed it
 * twice unable to explain the gap.
 *
 * A refusal closes the preview rather than leaving a wait on screen — the
 * commonest refusal is "no certificate has been designed yet", which is a
 * sentence somebody has to read.
 */
export function PrintCertificateButton({
  studentId,
  kind,
  label,
  disabled = false,
  disabledReason,
}: {
  studentId: string;
  kind: CertificateKind;
  label: string;
  /**
   * Off before it is pressed, for a student the action would refuse anyway.
   *
   * The fee card issues one child at a time and knows nothing until it has
   * loaded them, so it leaves both buttons live and lets the server say no.
   * The certificates roll already holds `received` and `outstanding` for
   * everybody on it, and a row of live buttons that fail on press is a list of
   * forty guesses. The reason is carried with the flag so the refusal is
   * readable on hover rather than only after the click that never comes.
   */
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [certificate, setCertificate] = useState<Printable | null>(null);
  const [issued, setIssued] = useState<string | null>(null);

  function issue() {
    setCertificate(null);
    setIssued(null);
    setOpen(true);

    startTransition(async () => {
      const result = await issueFeeCertificate(studentId, kind);
      if (!result.ok) {
        setOpen(false);
        notifyActionFailure(result);
        return;
      }
      setCertificate({ html: result.data.html, title: result.data.title });
      setIssued(result.data.certificateNo);
      toast.success(
        result.data.reissued
          ? `${result.data.certificateNo} again — one was already issued today.`
          : `Issued as ${result.data.certificateNo}.`,
      );
    });
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={issue}
        disabled={pending || disabled}
        title={disabled ? disabledReason : undefined}
      >
        <FileCheck2 className="size-4" aria-hidden />
        {label}
      </Button>

      <PrintablePreviewDialog
        open={open}
        onOpenChange={setOpen}
        printable={certificate}
        heading={label}
        subject={issued ?? undefined}
        waitingLabel="Producing the certificate…"
        note="It is already in the certificate register under the number above. You can print it or save it as a PDF as often as you like, and it is the same certificate each time."
      />
    </>
  );
}
