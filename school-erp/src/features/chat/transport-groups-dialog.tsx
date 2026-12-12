'use client';

import { Bus, CheckCircle2, Loader2, RefreshCw, TriangleAlert } from '@/components/icon-set';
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
import type { TransportGroupOverviewRow } from '@/features/chat/queries';
import { cn } from '@/lib/utils';

export interface TransportGroupsDialogActions {
  listTransportGroups: () => Promise<ActionResult<TransportGroupOverviewRow[]>>;
  createTransportChatGroups: (input: unknown) => Promise<ActionResult<{ created: number; existing: number }>>;
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** "R1 - Palladam", as the database names the group. */
function routeLabel(row: TransportGroupOverviewRow) {
  return row.routeCode?.trim() ? `${row.routeCode.trim()} - ${row.routeName}` : row.routeName;
}

/**
 * Transport groups — the bus route's smart group (0632), the twin of Class
 * groups (0631).
 *
 * One group per route of the year: the parents of every student riding it,
 * the staff who ride it, and its driver and attendant. The database keeps it
 * in step with the transport record — a child put on another route moves
 * group, a ride that ends takes the parents out, a crew change swaps the crew.
 * Nothing is made until somebody ticks the routes here and presses Create.
 */
export function TransportGroupsDialog({
  open,
  onOpenChange,
  actions,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: TransportGroupsDialogActions;
  /** After at least one group was made — the caller refreshes its conversation list. */
  onCreated: () => void;
}) {
  const [rows, setRows] = useState<TransportGroupOverviewRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [creating, setCreating] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // The function, not the object: the workspace builds `actions` afresh on
  // every render, and a realtime tick must not refetch the overview.
  const { listTransportGroups } = actions;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listTransportGroups().then((result) => {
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
  }, [open, listTransportGroups, reloadKey]);

  const notCreated = useMemo(() => (rows ?? []).filter((row) => !row.conversationId), [rows]);
  const createdCount = (rows?.length ?? 0) - notCreated.length;
  const allNotCreatedSelected = notCreated.length > 0 && notCreated.every((row) => selected.has(row.routeId));

  function reset() {
    setRows(null);
    setLoadError(null);
    setSelected(new Set());
  }

  function toggle(routeId: string, on: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(routeId);
      else next.delete(routeId);
      return next;
    });
  }

  async function handleCreate() {
    if (selected.size === 0) return;
    setCreating(true);
    const result = await actions.createTransportChatGroups({ routeIds: [...selected] });
    setCreating(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    const { created } = result.data;
    toast.success(created === 1 ? 'Transport group created.' : `${created} transport groups created.`, {
      description: 'Parents and the bus crew have been added, and will be kept up to date.',
    });
    if (created > 0) onCreated();
    onOpenChange(false);
    reset();
  }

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
            <Bus className="size-4 text-amber-600" aria-hidden />
            Transport groups
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            One group per bus route. The parents of every student riding it, the staff who ride it, and its driver
            and attendant are added for you — and kept up to date when a child joins or leaves the bus, moves to
            another route, or the crew changes. The crew posts; parents read. Pick the routes and press Create.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-3 border-b border-border/80 px-5 py-2.5">
          <p className="text-[11px] font-semibold text-muted-foreground">
            {rows === null
              ? 'Loading routes…'
              : `${plural(rows.length, 'route')} · ${createdCount} created · ${notCreated.length} not yet`}
          </p>
          <div className="flex items-center gap-1">
            {notCreated.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() =>
                  setSelected(allNotCreatedSelected ? new Set() : new Set(notCreated.map((row) => row.routeId)))
                }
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
              <p className="text-sm font-bold">No routes to show</p>
              <p className="mt-1 text-xs text-muted-foreground">
                There are no running bus routes in the current academic year. Add them under Transport → Routes.
              </p>
            </div>
          )}

          {rows !== null && rows.length > 0 && (
            <ul className="divide-y divide-border/60 rounded-xl border border-border/80">
              {rows.map((row) => {
                const created = Boolean(row.conversationId);
                const isTicked = selected.has(row.routeId);
                const label = routeLabel(row);
                const people = [
                  plural(row.studentCount, 'rider'),
                  plural(row.parentCount, 'parent'),
                  plural(row.crewCount, 'crew', 'crew'),
                  ...(row.staffRiderCount > 0 ? [plural(row.staffRiderCount, 'staff rider')] : []),
                ].join(' · ');
                const bus = [row.vehicleLabel, row.driverName ? `Driver ${row.driverName}` : null]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <li key={row.routeId}>
                    <label
                      className={cn(
                        'flex items-center gap-2.5 px-3 py-2.5',
                        created ? 'cursor-default' : 'cursor-pointer hover:bg-accent/40',
                      )}
                    >
                      <Checkbox
                        checked={created || isTicked}
                        disabled={created}
                        onCheckedChange={(next) => toggle(row.routeId, next === true)}
                        aria-label={label}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold">{label}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {people}
                          {bus ? ` · ${bus}` : ''}
                        </p>
                      </div>
                      {created ? (
                        <Badge variant="success" className="shrink-0 gap-1 text-[10px]">
                          <CheckCircle2 className="size-3" aria-hidden />
                          Created · {plural(row.memberCount, 'member')}
                        </Badge>
                      ) : row.parentCount === 0 ? (
                        // Said before the click: the group will be made, and
                        // fill itself as children are put on the bus and parent
                        // logins are made.
                        <Badge variant="warning" className="shrink-0 text-[10px]">
                          {row.studentCount === 0 ? 'No riders yet' : 'No parent logins yet'}
                        </Badge>
                      ) : null}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <DialogFooter className="items-center border-t border-border/80 px-5 py-3 sm:justify-between">
          <p className="text-xs font-semibold text-muted-foreground">
            {selected.size === 0 ? 'Tick the routes to create.' : `${selected.size} selected`}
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
