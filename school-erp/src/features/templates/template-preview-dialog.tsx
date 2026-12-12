"use client";

import { Pencil } from "@/components/icon-set";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { pageBox, previewDocument } from "@/features/templates/template-thumb";
import type { PageSize } from "@/types/database";

/**
 * A design at full size, without leaving the gallery.
 *
 * ── Why the thumbnail is not enough on its own ─────────────────────────────
 * A fifth-size card answers "which design is this?" and nothing finer. Whether
 * the crest sits straight, whether the address wrapped, whether the fee table
 * still has its rules — those are read at reading size, and until now the only
 * way to read one was to open the designer, which is a page load, an editor
 * boot, and a screen a read-only clerk is not always allowed onto.
 *
 * ── Why the same render as the thumbnail ───────────────────────────────────
 * One `previewDocument` builds both, so the picture that is clicked and the
 * page that opens cannot drift apart. Same sandboxed frame, same sample values.
 *
 * ── Why the frame keeps its pointer events here ───────────────────────────
 * A design longer than its sheet — a two-page letter, a long fee table — is
 * cropped in a thumbnail and scrollable here. `sandbox=""` still forbids
 * scripts, forms, popups and same-origin access, so scrolling is all it buys.
 */
export function TemplatePreviewDialog({
  open,
  onOpenChange,
  name,
  html,
  pageSize = "A4",
  schoolName,
  editHref,
  editLabel = "Edit design",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  html: string;
  pageSize?: PageSize;
  /** Fills the sample values, so the preview carries the reader's own school. */
  schoolName: string;
  /** Where the designer for this document lives. Omitted hides the button. */
  editHref?: string;
  editLabel?: string;
}) {
  const page = pageBox(pageSize);
  /**
   * The sheet's own element, held in state rather than a ref.
   *
   * A ref plus an effect measured nothing and left the dialog blank: Radix
   * portals its content into `document.body` from an effect of its own, so on
   * the pass where this component's effects run the sheet does not exist yet,
   * and the effect — its dependencies unchanged ever after — never looked
   * again. State set from the ref callback fires when the node actually
   * attaches, whenever that turns out to be.
   */
  const [holder, setHolder] = useState<HTMLDivElement | null>(null);
  /**
   * Never magnified past its true size: a 105mm slip blown up to fill a wide
   * dialog is a picture of a document nobody will hold.
   */
  const [scale, setScale] = useState(0);

  useEffect(() => {
    if (!holder) return;

    const fit = () => {
      const width = holder.clientWidth;
      if (width > 0) setScale(Math.min(1, width / page.width));
    };

    fit();
    const measure = new ResizeObserver(fit);
    measure.observe(holder);
    return () => measure.disconnect();
  }, [holder, page.width]);

  // Built only while the dialog is open; a gallery of thirty designs should not
  // carry thirty parsed documents it has not been asked for.
  const document = useMemo(
    () => (open ? previewDocument(html, schoolName) : null),
    [open, html, schoolName],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {name}
            <Badge variant="outline">{pageSize}</Badge>
          </DialogTitle>
          <DialogDescription>
            The design as it will print, filled with sample details. Your own
            records fill in when the document is issued.
          </DialogDescription>
        </DialogHeader>

        {html?.trim() ? (
          <div ref={setHolder} className="w-full">
            {/* Sized to the scaled page, so the dialog reserves exactly the
                room the sheet takes and nothing rattles when it loads. */}
            <div
              className="relative mx-auto overflow-hidden rounded-md border bg-white"
              style={{
                width: scale > 0 ? page.width * scale : "100%",
                height: scale > 0 ? page.height * scale : 0,
              }}
            >
              {document && scale > 0 && (
                <iframe
                  title={`${name} preview`}
                  sandbox=""
                  srcDoc={document}
                  className="absolute top-0 left-0 origin-top-left border-0"
                  style={{
                    width: page.width,
                    height: page.height,
                    transform: `scale(${scale})`,
                  }}
                />
              )}
            </div>
          </div>
        ) : (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Nothing has been designed yet. Open the designer and this preview
            will show what it prints.
          </p>
        )}

        {editHref && (
          <DialogFooter>
            <Button asChild variant="outline">
              <Link href={editHref}>
                <Pencil className="size-3.5" aria-hidden />
                {editLabel}
              </Link>
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
