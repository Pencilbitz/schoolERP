'use client';

import { CheckCircle2, GraduationCap, Loader2, RefreshCw, TriangleAlert } from '@/components/icon-set';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { ActionResult } from '@/lib/actions/types';
import type { ClassGroupOverviewRow } from '@/features/chat/queries';
import { cn } from '@/lib/utils';

export interface ClassGroupsDialogActions {
  listClassGroups: () => Promise<ActionResult<ClassGroupOverviewRow[]>>;
  createClassChatGroups: (input: unknown) => Promise<ActionResult<{ created: number; existing: number }>>;
}

/**
 * Class groups — the smart groups (0631).
 *
 * One group per class and section, named after it ("Grade 1 - A"), holding the
 * parents of every active student, the class teacher and the subject teachers.
 * The database keeps the membership in step with the school record: a student
 * marked inactive takes their parents out, marked active again brings them
 * back, and a teacher reassigned moves with the assignment.
 *
 * Nothing is made until somebody picks the classes here and presses Create.
 * An administrator sees every section of the year; a teacher, when Chat
 * settings allows it, sees the sections they teach — the RPC decides which.
 */
export function ClassGroupsDialog({
  open,
  onOpenChange,
  actions,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: ClassGroupsDialogActions;
  /** After at least one group was made — the caller refreshes its conversation list. */
  onCreated: () => void;
}) {
  const [rows, setRows] = useState<ClassGroupOverviewRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // The function, not the object: the workspace builds `actions` afresh on
  // every render, and a realtime tick must not refetch the overview.
  const { listClassGroups } = actions;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listClassGroups().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setRows(result.data);
        setLoadError(null);
      } else {
        setRows([]);
        setLoadError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, listClassGroups, reloadKey]);

  /** Classes in the order the server sent them, each with its sections. */
  const classes = useMemo(() => {
    const out: { classId: string; className: string; sections: ClassGroupOverviewRow[] }[] = [];
    for (const row of rows ?? []) {
      const last = out.at(-1);
      if (last && last.classId === row.classId) last.sections.push(row);
      else out.push({ classId: row.classId, className: row.className, sections: [row] });
    }
    return out;
  }, [rows]);

  const notCreated = useMemo(() => (rows ?? []).filter((row) => !row.conversationId), [rows]);
  const createdCount = (rows?.length ?? 0) - notCreated.length;

  function reset() {
    setRows(null);
    setLoadError(null);
    setSelected(new Set());
  }

  function toggleSection(sectionId: string, on: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(sectionId);
      else next.delete(sectionId);
      return next;
    });
  }

  function toggleMany(sectionIds: string[], on: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const id of sectionIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function handleCreate() {
    if (selected.size === 0) return;
    setCreating(true);
    const result = await actions.createClassChatGroups({ sectionIds: [...selected] });
    setCreating(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    const { created } = result.data;
    toast.success(
      created === 1 ? 'Class group created.' : `${created} class groups created.`,
      { description: 'Parents and teachers have been added, and will be kept up to date.' },
    );
    setSelected(new Set());
    if (created > 0) onCreated();
    onOpenChange(false);
    reset();
  }

  const allNotCreatedSelected = notCreated.length > 0 && notCreated.every((row) => selected.has(row.sectionId));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="flex max-h-[88dvh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b border-border/80 px-5 pt-5 pb-4">
          <DialogTitle className="flex items-center gap-2">
            <GraduationCap className="size-4 text-primary-strong" aria-hidden />
            Class groups
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            One group per class and section. The parents of every active student, the class teacher and the
            subject teachers are added for you — and kept up to date when a student is marked active or inactive,
            or a teacher changes. Teachers post; parents read. Pick the classes and press Create.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-3 border-b border-border/80 px-5 py-2.5">
          <p className="text-[11px] font-semibold text-muted-foreground">
            {rows === null
              ? 'Loading classes…'
              : `${rows.length} section${rows.length === 1 ? '' : 's'} · ${createdCount} created · ${notCreated.length} not yet`}
          </p>
          <div className="flex items-center gap-1">
            {notCreated.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => toggleMany(notCreated.map((row) => row.sectionId), !allNotCreatedSelected)}
              >
                {allNotCreatedSelected ? 'Clear selection' : `Select all ${notCreated.length}`}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Reload"
              onClick={() => {
                setRows(null);
                setReloadKey((key) => key + 1);
              }}
              disabled={rows === null}
            >
              <RefreshCw className="size-3.5" aria-hidden />
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          {rows === null && (
            <div className="flex items-center justify-center py-14">
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
            </div>
          )}

          {rows !== null && loadError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive-subtle px-4 py-3">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <p className="text-xs text-destructive">{loadError}</p>
            </div>
          )}

          {rows !== null && !loadError && rows.length === 0 && (
            <div className="py-12 text-center">
              <p className="text-sm font-bold">No classes to show</p>
              <p className="mt-1 text-xs text-muted-foreground">
                There are no sections in the current academic year that you can create a group for. Teachers see only
                the classes they teach.
              </p>
            </div>
          )}

          <div className="space-y-3">
            {classes.map((klass) => {
              const pending = klass.sections.filter((row) => !row.conversationId);
              const ticked = pending.filter((row) => selected.has(row.sectionId)).length;
              const headerState: boolean | 'indeterminate' =
                pending.length > 0 && ticked === pending.length ? true : ticked > 0 ? 'indeterminate' : false;
              return (
                <section key={klass.classId} className="rounded-xl border border-border/80">
                  <label
                    className={cn(
                      'flex items-center gap-2.5 border-b border-border/70 bg-muted/40 px-3 py-2',
                      pending.length > 0 ? 'cursor-pointer' : 'cursor-default',
                    )}
                  >
                    <Checkbox
                      checked={headerState}
                      disabled={pending.length === 0}
                      // All ticked → untick them; otherwise tick the rest.
                      onCheckedChange={() =>
                        toggleMany(
                          pending.map((row) => row.sectionId),
                          headerState !== true,
                        )
                      }
                      aria-label={`All sections of ${klass.className}`}
                    />
                    <span className="text-xs font-extrabold">{klass.className}</span>
                    <span className="text-[11px] text-muted-foreground">
                      {klass.sections.length} section{klass.sections.length === 1 ? '' : 's'}
                    </span>
                  </label>

                  <ul className="divide-y divide-border/60">
                    {klass.sections.map((row) => {
                      const created = Boolean(row.conversationId);
                      const isTicked = selected.has(row.sectionId);
                      return (
                        <li key={row.sectionId}>
                          <label
                            className={cn(
                              'flex items-center gap-2.5 px-3 py-2.5',
                              created ? 'cursor-default' : 'cursor-pointer hover:bg-accent/40',
                            )}
                          >
                            <Checkbox
                              checked={created || isTicked}
                              disabled={created}
                              onCheckedChange={(next) => toggleSection(row.sectionId, next === true)}
                              aria-label={`${row.className} - ${row.sectionName}`}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-bold">
                                {row.className} - {row.sectionName}
                              </p>
                              <p className="truncate text-[11px] text-muted-foreground">
                                {row.parentCount} parent{row.parentCount === 1 ? '' : 's'} · {row.teacherCount} teacher
                                {row.teacherCount === 1 ? '' : 's'}
                                {row.classTeacherName ? ` · Class teacher ${row.classTeacherName}` : ''}
                              </p>
                            </div>
                            {created ? (
                              <Badge variant="success" className="shrink-0 gap-1 text-[10px]">
                                <CheckCircle2 className="size-3" aria-hidden />
                                Created · {row.memberCount} member{row.memberCount === 1 ? '' : 's'}
                              </Badge>
                            ) : row.parentCount === 0 ? (
                              // Worth saying before the click: the group will be
                              // made, and fill itself as parent logins are made.
                              <Badge variant="warning" className="shrink-0 text-[10px]">
                                No parent logins yet
                              </Badge>
                            ) : null}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>

        <DialogFooter className="items-center border-t border-border/80 px-5 py-3 sm:justify-between">
          <p className="text-xs font-semibold text-muted-foreground">
            {selected.size === 0 ? 'Tick the classes to create.' : `${selected.size} selected`}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="button" onClick={handleCreate} disabled={creating || selected.size === 0}>
              {creating && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {selected.size > 1 ? `Create ${selected.size} groups` : 'Create group'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
