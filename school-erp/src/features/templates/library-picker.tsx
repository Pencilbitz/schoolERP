"use client";

import { BookOpen, Check, Loader2 } from "@/components/icon-set";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { adoptLibraryTemplate } from "@/features/templates/actions";
import { TemplateThumb } from "@/features/templates/template-thumb";
import { useTransition } from "@/hooks/use-transition";
import { cn } from "@/lib/utils";
import type { PageSize, TemplateLibraryRow } from "@/types/database";
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * The sizes a chip row offers, in paper order rather than the order the console
 * happened to add them — a row reading A5, Letter, A4 makes a reader check
 * twice. Full pages first, because that is what most schools print on.
 */
const SIZE_ORDER: PageSize[] = [
  "A4",
  "Letter",
  "A5",
  "A6",
  // 0353. Last, because a landscape starter is the rarer thing to be after.
  "A4 Landscape",
  "Letter Landscape",
  "A5 Landscape",
];

/**
 * The designs a school can start from, shown as pictures rather than a list.
 *
 * ── Why a gallery and not a dropdown of names ──────────────────────────────
 * "Fee Receipt — Classic" and "Fee Receipt — Bordered" are indistinguishable as
 * words and obvious as pictures, and choosing stationery is a visual decision
 * every time. The thumbnail is the real design rendered small (see
 * `TemplateThumb`), so what is on the card is exactly what the copy will print.
 *
 * ── Why there is a size filter ─────────────────────────────────────────────
 * A gallery of four A4 designs needs no filter. A gallery of five, in four
 * different page sizes, is a different problem: an office with a pre-cut A6
 * receipt book has exactly one design it can use, and asking it to read every
 * card's badge to find that out is how somebody adopts an A4 receipt and
 * discovers the mismatch at a printer. The row of chips appears only when the
 * designs actually span more than one size, so the galleries that do not need
 * it never grow a control.
 *
 * ── What "Use this" does ───────────────────────────────────────────────────
 * Takes a COPY into this school and opens it in the designer. The school owns
 * it from that moment: the platform cannot change it afterwards, and the school
 * can edit it to nothing without asking anybody. A design withdrawn from the
 * library later does not take the copy away.
 */
export function LibraryPicker({
  designs,
  schoolName,
  basePath,
  open,
  onOpenChange,
}: {
  designs: TemplateLibraryRow[];
  /** Fills the sample values in the preview, so it carries the reader's own name. */
  schoolName: string;
  /** This gallery's own route, so the copy opens in the right designer. */
  basePath: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [taking, setTaking] = useState<string | null>(null);
  const [size, setSize] = useState<PageSize | "all">("all");

  const sizes = useMemo(() => {
    const seen = new Set(designs.map((design) => design.page_size));
    return SIZE_ORDER.filter((page) => seen.has(page));
  }, [designs]);

  const shown = useMemo(
    () => (size === "all" ? designs : designs.filter((design) => design.page_size === size)),
    [designs, size],
  );

  function adopt(design: TemplateLibraryRow) {
    setTaking(design.id);
    startTransition(async () => {
      const result = await adoptLibraryTemplate({ libraryId: design.id });
      setTaking(null);

      if (!result.ok) {
        notifyActionFailure(result, { title: "That design could not be copied." });
        return;
      }

      toast.success(`“${design.name}” is now yours to edit.`);
      onOpenChange(false);
      // Straight into the designer: a school that just picked a design wants to
      // put its own crest on it, not to hunt for it in the gallery afterwards.
      //
      // `push` alone, with no `refresh()` after it. The two race: `refresh()`
      // re-renders the route the browser is still on, and the navigation loses
      // — the school ended up back on the gallery with a copy it had to go
      // looking for. The destination is a fresh server render anyway, so there
      // is nothing here to refresh.
      router.push(`${basePath}/${result.data.id}`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader icon={BookOpen}>
          <DialogTitle>
            Start from a ready-made design
          </DialogTitle>
          <DialogDescription>
            These come with the product. Taking one makes your own copy — edit
            it however you like, and nothing here will change it afterwards.
          </DialogDescription>
        </DialogHeader>

        {sizes.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-muted-foreground">Paper size</span>
            {(["all", ...sizes] as const).map((option) => (
              <Button
                key={option}
                type="button"
                size="sm"
                variant={size === option ? "secondary" : "ghost"}
                className="h-7 px-2.5 text-xs"
                aria-pressed={size === option}
                onClick={() => setSize(option)}
              >
                {option === "all"
                  ? `All (${designs.length})`
                  : `${option} (${designs.filter((design) => design.page_size === option).length})`}
              </Button>
            ))}
          </div>
        )}

        {designs.length === 0 ? (
          <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            There is no ready-made design for this document yet. Design one from
            a blank page.
          </p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((design) => (
              <li
                key={design.id}
                className="group flex flex-col overflow-hidden rounded-none border bg-card transition-colors hover:border-primary/40"
              >
                <TemplateThumb
                  kind={design.kind}
                  html={design.html}
                  pageSize={design.page_size}
                  schoolName={schoolName}
                  className="h-48 w-full rounded-none border-0 border-b"
                />

                <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {design.name}
                      <Badge variant="secondary">{design.page_size}</Badge>
                    </p>
                    {design.description && (
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {design.description}
                      </p>
                    )}
                  </div>

                  <Button
                    className="mt-auto w-full"
                    variant="outline"
                    disabled={pending}
                    onClick={() => adopt(design)}
                  >
                    {taking === design.id ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Check className="size-4" aria-hidden />
                    )}
                    Use this
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {/* Said once, under the grid: the thumbnails carry made-up names and
            figures, and somebody will otherwise ask who Aarav Sharma is. */}
        <p
          className={cn(
            "text-xs text-muted-foreground",
            designs.length === 0 && "hidden",
          )}
        >
          The previews use sample details. Your own records fill in when the
          document is printed.
        </p>
      </DialogContent>
    </Dialog>
  );
}
