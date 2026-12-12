'use client';

import { FileDown } from '@/components/icons';
import { useState } from 'react';
import { toast } from 'sonner';

import {
  PrintablePreviewDialog,
  type Printable,
} from '@/components/shared/printable-preview-dialog';
import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { issueFeeChallan } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';

/**
 * Issue a challan, look at it, then print it or save it as a PDF.
 *
 * ── Why it no longer opens a window ────────────────────────────────────────
 * It used to write the challan into a second browser window opened
 * synchronously in the click handler, because `window.open` after an `await`
 * has crossed a task boundary and every browser blocks it as a popup. That
 * worked and it was still the wrong shape: the challan is a numbered demand
 * for money, and the first time anybody saw it was already inside the browser's
 * print sheet, in a window a pop-up blocker was free to eat.
 *
 * The document is drawn on this page instead, at the size it prints, and the
 * two things a clerk actually wants — paper for the parent, a PDF to send —
 * are both on the far side of looking at it. Nothing is navigated and nothing
 * can be blocked.
 *
 * The toast still distinguishes a fresh demand from a reprint, because those
 * are different facts about the school's register and the clerk is the only
 * person who can tell whether the reprint was what they meant.
 */
export function IssueChallanButton({ studentId }: { studentId: string }) {
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [challan, setChallan] = useState<Printable | null>(null);
  const [issued, setIssued] = useState<string | null>(null);

  function issue() {
    // Opened first, holding a wait, so the click has a visible consequence
    // before the server has decided anything. The challan is priced from the
    // whole fee card, which is the heaviest read in the module.
    setChallan(null);
    setIssued(null);
    setOpen(true);

    startTransition(async () => {
      const result = await issueFeeChallan(studentId);
      if (!result.ok) {
        setOpen(false);
        notifyActionFailure(result);
        return;
      }
      setChallan({ html: result.data.html, title: result.data.title });
      setIssued(result.data.challanNo);
      toast.success(
        result.data.reused
          ? `Reprinted challan ${result.data.challanNo ?? ''} — the amount has not changed since it was issued.`
          : `Challan ${result.data.challanNo ?? ''} issued.`,
      );
    });
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={issue} disabled={pending}>
        <FileDown className="size-4" aria-hidden />
        Challan
      </Button>

      <PrintablePreviewDialog
        open={open}
        onOpenChange={setOpen}
        printable={challan}
        heading="Fee challan"
        subject={issued ?? undefined}
        waitingLabel="Pricing the challan…"
        note="The number above is already in the challan register. Printing it again, or saving it as a PDF, hands over the same demand, not a second one."
      />
    </>
  );
}
