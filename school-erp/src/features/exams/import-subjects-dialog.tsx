'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { BookOpen, Check, Loader2 } from '@/components/icons';
import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { loadImportCandidates } from '@/features/exams/hierarchy-actions';
import { importSubjects } from '@/features/exams/masters-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

type Candidate = { id: string; name: string; code: string | null; mapped: boolean };

/**
 * "Examine the rest of what this class takes."
 *
 * ── Why the whole list is shown, mapped rows included ─────────────────────
 * Hiding what is already there makes the dialog answer a question nobody
 * asked. A person opening this is checking the assessment against the class's
 * subjects — "does Half Yearly cover all nine?" — and a list of the three it
 * is missing cannot be checked against anything. The mapped rows are drawn,
 * ticked and locked, so the list reads as the class's subjects with this
 * assessment's answer against each.
 *
 * ── Why it reads the candidates rather than taking them as props ──────────
 * The canvas only holds the OPEN assessment's maps, and this dialog is opened
 * from any card in the lane. See `loadImportCandidates`.
 */
export function ImportSubjectsDialog({
  examId,
  examName,
  classId,
  className,
  open,
  onOpenChange,
}: {
  examId: string;
  examName: string;
  classId: string;
  className: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Candidate[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reading, startReading] = useTransition();
  const [saving, startSaving] = useTransition();

  /**
   * Read on mount, and nothing else.
   *
   * The dialog is mounted only while it is open — see the canvas — so there is
   * no stale state to clear first, and clearing it here would be a synchronous
   * setState inside an effect, which is a cascading render for no gain.
   */
  useEffect(() => {
    startReading(async () => {
      const result = await loadImportCandidates({ examId, classId });
      if (!toastResult(result)) return;
      if (result.ok) {
        setRows(result.data);
        /* Everything not yet examined starts ticked. The overwhelmingly common
           use of this is "all of them" — the dialog exists because a class's
           subjects and an assessment's subjects are usually the same list. */
        setPicked(new Set(result.data.filter((row) => !row.mapped).map((row) => row.id)));
      }
    });
  }, [examId, classId]);

  const missing = (rows ?? []).filter((row) => !row.mapped);

  function save() {
    startSaving(async () => {
      const result = await importSubjects({
        exam_id: examId,
        class_subject_ids: [...picked],
      });
      if (!result.ok) {
        toastResult(result);
        return;
      }
      toastResult(
        result,
        result.data.added === 0
          ? 'Nothing new to add — this assessment already examines those.'
          : `${result.data.added} subject${result.data.added === 1 ? '' : 's'} added to ${examName}${result.data.skipped > 0 ? `, ${result.data.skipped} already there` : ''}.`,
      );
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader icon={BookOpen} className="px-5 py-4">
          <DialogTitle>Import subjects</DialogTitle>
          <DialogDescription>
            Every subject <span className="font-medium text-foreground">{className}</span>{' '}
            takes. The ticked ones will be examined in{' '}
            <span className="font-medium text-foreground">{examName}</span>.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {reading || rows === null ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Reading what {className} takes…
            </p>
          ) : rows.length === 0 ? (
            <p className="rounded-lg bg-surface/60 px-3 py-4 text-sm text-muted-foreground">
              {className} has no subjects allocated to it yet, so there is nothing to
              examine. Allocate them under Academic Setup › Subjects first.
            </p>
          ) : (
            <>
              <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {missing.length === 0
                    ? 'Every one of them is already examined here.'
                    : `${missing.length} not examined yet`}
                </span>
                {missing.length > 0 && (
                  <span className="ml-auto flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      onClick={() => setPicked(new Set(missing.map((row) => row.id)))}
                    >
                      All
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      onClick={() => setPicked(new Set())}
                    >
                      None
                    </Button>
                  </span>
                )}
              </div>

              <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                {rows.map((row) => (
                  <li key={row.id} className="bg-card">
                    <Tickable
                      on={row.mapped || picked.has(row.id)}
                      disabled={row.mapped}
                      title={
                        row.mapped
                          ? `${examName} already examines ${row.name}.`
                          : undefined
                      }
                      onToggle={() =>
                        setPicked((was) => {
                          const next = new Set(was);
                          if (next.has(row.id)) next.delete(row.id);
                          else next.add(row.id);
                          return next;
                        })
                      }
                      className="rounded-none px-3 py-2"
                    >
                      <span className="min-w-0 flex-1 truncate text-left">{row.name}</span>
                      {row.code && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {row.code}
                        </span>
                      )}
                      {row.mapped && (
                        <span className="shrink-0 rounded bg-slate-500/12 px-1.5 py-px text-[10px] font-semibold text-slate-600 uppercase dark:text-slate-300">
                          already in
                        </span>
                      )}
                    </Tickable>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <DialogFooter className="flex-row items-center gap-2 border-t border-border bg-surface/40 px-5 py-3">
          <span className="mr-auto text-xs text-muted-foreground">
            {picked.size === 0
              ? 'Nothing picked.'
              : `${picked.size} subject${picked.size === 1 ? '' : 's'} will be added, each out of what ${className} is marked out of.`}
          </span>
          <Button size="sm" onClick={save} disabled={picked.size === 0 || saving}>
            {saving ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Check className="size-4" aria-hidden />
            )}
            Add {picked.size > 0 ? picked.size : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
