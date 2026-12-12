'use client';

import { useState } from 'react';
import { FileSpreadsheet } from '@/components/icons';

import { Button } from '@/components/ui/button';
import { BulkCollectDialog } from '@/features/fees/bulk-collect-dialog';

/**
 * The way into the bulk upload, on the counter's own list.
 *
 * ── Why it is never disabled ───────────────────────────────────────────────
 * It was, until a class had been picked — the template's columns come from a
 * class's price list, so there is genuinely nothing to build without one. But a
 * button that silently does nothing is indistinguishable from a broken one, and
 * that is exactly how it was reported. The requirement has not gone away; it is
 * asked as the first field of the dialog instead, with the list's own class
 * already filled in when the list has one.
 */
export function BulkCollectButton({
  classId,
  classes,
  canCollect,
}: {
  /** The class this list is filtered to, when it is filtered to one. */
  classId: string | null;
  classes: { id: string; name: string }[];
  /**
   * Whether this person holds the fee edit grant (0381).
   *
   * Not used to disable the button — see the note above, which applies with more
   * force to a reader: the dialog is where a file is CHECKED, and somebody who
   * may not collect can still usefully see what a sheet would do. It is passed
   * through because the history tab decides whether to offer a reversal, and
   * that question has no class in it.
   */
  canCollect: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <FileSpreadsheet className="size-4" aria-hidden />
        Bulk collect
      </Button>
      {/* Mounted only while open, and keyed on the list's class, so coming back
          after switching class starts from that class rather than from the
          roll the previous visit had already loaded. */}
      {open && (
        <BulkCollectDialog
          key={classId ?? 'none'}
          open={open}
          onOpenChange={setOpen}
          classId={classId}
          classes={classes}
          canCollect={canCollect}
        />
      )}
    </>
  );
}
