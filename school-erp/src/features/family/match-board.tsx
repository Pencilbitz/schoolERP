"use client";

import type { ColumnDef, RowSelectionState } from "@tanstack/react-table";
import {
  Check,
  Link2Off,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from "@/components/icon-set";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DataTable } from "@/components/shared/data-table";
import { describeFamilyMatch } from "@/features/family/labels";
import type {
  FamilyCandidate,
  FamilyKind,
  SubjectWords,
} from "@/features/family/types";
import { useTransition } from "@/hooks/use-transition";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * The worklist: everything a matcher proposes, and everything a person has
 * already answered about it.
 *
 * Presentational on purpose. It is given rows and three callbacks and knows
 * nothing about whether the left-hand column is an admission applicant or an
 * enrolled student — which is what lets the admission board and the student
 * board be the same screen with the same keyboard, rather than two tables that
 * gradually stop agreeing about what "possible" means.
 *
 * ── Why confirming is a bulk action first ─────────────────────────────────
 * A season produces matches in the dozens and most are obvious — same mobile,
 * same both parents, the elder child in Class VI. Making somebody open each one
 * to agree with it is how a hundred true matches go unconfirmed and the feature
 * is written off. So the strong ones sweep in one press and the guesses do not:
 * "Confirm N strong matches" ticks only what the matcher was sure about, and
 * the possible ones wait for a human. That is the only reason the two are
 * labelled differently at all.
 *
 * ── Why rejecting is as prominent as confirming ───────────────────────────
 * A wrong guess that cannot be dismissed is read every morning and believed
 * less each time. "Not related" is stored, not deleted, so it stays dismissed.
 */

export interface BoardResult {
  ok: boolean;
  error?: string;
  affected?: number;
  missing?: number;
  found?: number;
}

const KIND_WORDS: Record<
  FamilyKind,
  { one: string; many: string; target: string }
> = {
  sibling: { one: "sibling", many: "siblings", target: "Studying here" },
  staff_child: {
    one: "staff parent",
    many: "staff parents",
    target: "Works here",
  },
};

const TARGET_HREF: Record<FamilyKind, (id: string) => string> = {
  sibling: (id) => `/students/${id}`,
  staff_child: (id) => `/staff/${id}`,
};

export function FamilyMatchBoard({
  kind,
  rows,
  canEdit,
  enabled,
  subject,
  onDecide,
  onUndo,
  onRecheck,
  offTitle,
  offDetail,
  emptyDescription,
  dropped = 0,
}: {
  kind: FamilyKind;
  rows: FamilyCandidate[];
  canEdit: boolean;
  enabled: boolean;
  subject: SubjectWords;
  onDecide: (
    keys: string[],
    decision: "confirmed" | "rejected",
  ) => Promise<BoardResult>;
  onUndo: (keys: string[]) => Promise<BoardResult>;
  onRecheck: () => Promise<BoardResult>;
  offTitle: string;
  offDetail: string;
  emptyDescription: string;
  /** Guesses left behind at the read cap. Said out loud, never swallowed. */
  dropped?: number;
}) {
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [pending, startTransition] = useTransition();
  const words = KIND_WORDS[kind];

  const selectedKeys = useMemo(
    () =>
      Object.entries(selection)
        .filter(([, on]) => on)
        .map(([key]) => key),
    [selection],
  );

  const undecidedStrong = useMemo(
    () => rows.filter((row) => !row.decision && row.confidence === "strong"),
    [rows],
  );

  // Memoised because the columns depend on them, and the columns are memoised
  // so a table of two hundred rows is not rebuilt on every keystroke in the
  // search box.
  const decide = useCallback(
    (keys: string[], decision: "confirmed" | "rejected") => {
      if (keys.length === 0) return;
      startTransition(async () => {
        const result = await onDecide(keys, decision);
        if (!result.ok) {
          notifyActionFailure(result, { title: "That could not be saved just now." });
          return;
        }
        setSelection({});
        const affected = result.affected ?? 0;
        const verb =
          decision === "confirmed" ? "confirmed" : "marked as not related";
        toast.success(
          `${affected} ${affected === 1 ? "match" : "matches"} ${verb}.` +
            // Never silent about what went missing. See bulk-actions.ts.
            ((result.missing ?? 0) > 0
              ? ` ${result.missing} could not be read and were left alone.`
              : ""),
        );
      });
    },
    [onDecide],
  );

  const undo = useCallback(
    (keys: string[]) => {
      if (keys.length === 0) return;
      startTransition(async () => {
        const result = await onUndo(keys);
        if (!result.ok) {
          notifyActionFailure(result, { title: "That could not be undone just now." });
          return;
        }
        setSelection({});
        const affected = result.affected ?? 0;
        toast.success(
          `${affected} ${affected === 1 ? "answer" : "answers"} taken back.`,
        );
      });
    },
    [onUndo],
  );

  function recheck() {
    startTransition(async () => {
      const result = await onRecheck();
      if (!result.ok) {
        toast.error(
          result.error ?? "The records could not be checked just now.",
        );
        return;
      }
      const found = result.found ?? 0;
      toast.success(
        found === 0
          ? `No ${words.one} was found for any record.`
          : `${found} possible ${found === 1 ? words.one : words.many} across the school.`,
      );
    });
  }

  const columns = useMemo<ColumnDef<FamilyCandidate, unknown>[]>(
    () => [
      {
        id: "select",
        enableSorting: false,
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && "indeterminate")
            }
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(Boolean(value))
            }
            aria-label="Select every match on this page"
            disabled={!canEdit}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={`Select ${row.original.subjectName}`}
            disabled={!canEdit}
          />
        ),
      },
      {
        id: "subject",
        accessorFn: (row) => `${row.subjectName} ${row.subjectRef ?? ""}`,
        header: subject.column,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="min-w-0">
              <Link
                href={subject.href(item.subjectId)}
                className="font-medium hover:underline"
              >
                {item.subjectName}
              </Link>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[item.subjectDetail ?? "No class", item.subjectRef]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          );
        },
      },
      {
        id: "target",
        accessorFn: (row) => `${row.targetName} ${row.targetRef ?? ""}`,
        header: words.target,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="min-w-0">
              <Link
                href={TARGET_HREF[kind](item.targetId)}
                className="font-medium hover:underline"
              >
                {item.targetName}
              </Link>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[item.targetDetail, item.targetRef]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </p>
            </div>
          );
        },
      },
      {
        id: "why",
        accessorFn: (row) => row.matchedOn?.join(" ") ?? "",
        header: "Why",
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          if (!item.matchedOn?.length) {
            return (
              <span className="text-xs text-muted-foreground">
                Linked by hand
              </span>
            );
          }
          return (
            // Capped and wrapped. Five signals spell out to a sentence long
            // enough to push the Confirm buttons off the right-hand edge, and
            // `TableCell` is `whitespace-nowrap`, so without the override the
            // sentence runs straight under the next column instead of wrapping.
            // A row whose reason is fully readable but whose actions are not is
            // the wrong way round for a screen whose whole job is answering.
            <div className="min-w-0 max-w-[22rem] whitespace-normal">
              <p className="text-xs">{describeFamilyMatch(item.matchedOn)}</p>
              {item.relation && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Appears to be the {item.relation}
                </p>
              )}
            </div>
          );
        },
      },
      {
        id: "confidence",
        accessorFn: (row) => row.confidence ?? "",
        header: "How sure",
        cell: ({ row }) => {
          const item = row.original;
          // A confirmation whose match the record no longer produces is not an
          // error — it is a decision about a record that has since been edited,
          // and the only way anybody notices is by it being said here.
          if (!item.stillMatched) {
            return (
              <Badge variant="outline" className="gap-1">
                <Link2Off className="size-3" aria-hidden />
                No longer matches
              </Badge>
            );
          }
          return item.confidence === "strong" ? (
            <Badge variant="info">Strong</Badge>
          ) : (
            <Badge variant="outline">Possible</Badge>
          );
        },
      },
      {
        id: "decision",
        accessorFn: (row) => row.decision ?? "undecided",
        header: "Answer",
        cell: ({ row }) => {
          const item = row.original;
          if (!item.decision) {
            return (
              <span className="text-xs text-muted-foreground">
                Not answered
              </span>
            );
          }
          return (
            <div className="min-w-0">
              <Badge
                variant={item.decision === "confirmed" ? "success" : "outline"}
              >
                {item.decision === "confirmed"
                  ? `Confirmed ${words.one}`
                  : "Not related"}
              </Badge>
              {item.decidedAt && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatDate(item.decidedAt)}
                </p>
              )}
            </div>
          );
        },
      },
      {
        id: "actions",
        enableSorting: false,
        header: "",
        cell: ({ row }) => {
          const item = row.original;
          if (!canEdit) return null;
          if (item.decision) {
            return (
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => undo([item.key])}
                >
                  <RotateCcw className="size-4" aria-hidden />
                  Undo
                </Button>
              </div>
            );
          }
          return (
            <div className="flex justify-end gap-1">
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => decide([item.key], "confirmed")}
              >
                <Check className="size-4" aria-hidden />
                Confirm
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => decide([item.key], "rejected")}
              >
                <X className="size-4" aria-hidden />
                Not related
              </Button>
            </div>
          );
        },
      },
    ],
    // `pending` and `canEdit` decide whether the row buttons work, so the
    // columns have to be rebuilt when either changes.
    [canEdit, pending, words, kind, subject, decide, undo],
  );

  if (!enabled) {
    return (
      <div className="rounded-lg border border-dashed p-6 text-center">
        <p className="text-sm font-medium">{offTitle}</p>
        <p className="mx-auto mt-1 max-w-lg text-xs text-muted-foreground">
          {offDetail}
        </p>
        <Button asChild variant="outline" size="sm" className="mt-3">
          <Link href="/settings/admission-setup">Open Admission setup</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {dropped > 0 && (
        // The one thing a capped list must not do is look complete. Said above
        // the table rather than under it, because the bulk buttons are up here
        // and "Confirm all strong matches" means the ones on this page.
        <p className="rounded-lg border border-warning/40 bg-warning-subtle/40 p-3 text-xs">
          Showing the first {rows.length} of {rows.length + dropped} possible
          matches, strongest first. {dropped} more are not on this page — answer
          or dismiss some of these and they will take their place. A school with
          this many guesses usually has parent names too common to match on;
          adding mobiles to those records is what turns them into certainties.
        </p>
      )}
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => row.key}
        rowSelection={selection}
        onRowSelectionChange={setSelection}
        searchPlaceholder="Search a name or a number"
        hideColumnToggle
        emptyTitle={`No ${words.one} matches yet`}
        emptyDescription={emptyDescription}
        toolbar={() =>
          canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              {selectedKeys.length > 0 ? (
                <>
                  <span className="text-xs text-muted-foreground">
                    {selectedKeys.length} selected
                  </span>
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() => decide(selectedKeys, "confirmed")}
                  >
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Check className="size-4" aria-hidden />
                    )}
                    Confirm {selectedKeys.length}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => decide(selectedKeys, "rejected")}
                  >
                    <X className="size-4" aria-hidden />
                    Not related
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => undo(selectedKeys)}
                  >
                    <RotateCcw className="size-4" aria-hidden />
                    Undo answer
                  </Button>
                </>
              ) : (
                <>
                  {/* Only the strong ones. The whole reason a guess is labelled a
                    guess is that it is not swept up with the certainties. */}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending || undecidedStrong.length === 0}
                    onClick={() =>
                      decide(
                        undecidedStrong.map((row) => row.key),
                        "confirmed",
                      )
                    }
                  >
                    <Check className="size-4" aria-hidden />
                    Confirm {undecidedStrong.length} strong{" "}
                    {undecidedStrong.length === 1 ? "match" : "matches"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={recheck}
                  >
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <RefreshCw className="size-4" aria-hidden />
                    )}
                    Check every record
                  </Button>
                </>
              )}
            </div>
          ) : null
        }
        className={cn(pending && "pointer-events-none opacity-70")}
      />
    </div>
  );
}
