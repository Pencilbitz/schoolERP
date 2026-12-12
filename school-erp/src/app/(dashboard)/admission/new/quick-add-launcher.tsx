'use client';

import { useState } from 'react';

import { Zap } from '@/components/icons';
import { Button } from '@/components/ui/button';

import { QuickAddDialog } from '../quick-add-dialog';

/**
 * The short form, offered from inside the long one.
 *
 * ── Why it is on this page at all ─────────────────────────────────────────
 * Quick add lived on the pipeline toolbar and nowhere else, which put it one
 * screen away from the moment it is actually wanted. A clerk who has already
 * pressed "New enquiry" is looking at eight tabs of questions with a parent on
 * the telephone; the fix is not to go back and find a different button, and
 * what they did instead was fill the long form in badly.
 *
 * So the same dialog opens from here. It is the SAME component and the same
 * `createEnquiry` behind it — this adds a door, not a second way of saving.
 *
 * The stage is the one this page was opened at, so a record started from the
 * "New application" door is still an application when it is taken the short
 * way.
 */
export function QuickAddLauncher({
  entryStage,
  canConfigure,
}: {
  entryStage: string;
  canConfigure: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="soft" size="lg" onClick={() => setOpen(true)}>
        <Zap className="size-4" aria-hidden />
        Quick add
      </Button>
      <QuickAddDialog
        open={open}
        onOpenChange={setOpen}
        entryStage={entryStage}
        canConfigure={canConfigure}
      />
    </>
  );
}
