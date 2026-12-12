'use client';

import { Check, ChevronRight, Landmark, RotateCcw, Search } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { Fragment, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { applyBankMapping } from '@/features/fees/actions';
import type {
  BankAccount,
  BankRoute,
  Gateway,
  Instalment,
  Named,
} from '@/features/fees/bank-routing';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** The three scoping columns as one comparable string — the tree's cell id. */
function key(classId: string | null, headId: string | null, instId: string | null) {
  return `${classId ?? ''}|${headId ?? ''}|${instId ?? ''}`;
}

function parseKey(value: string) {
  const [class_id, fee_type_id, installment_id] = value.split('|');
  return {
    class_id: class_id || null,
    fee_type_id: fee_type_id || null,
    installment_id: installment_id || null,
  };
}

type Mode = 'class' | 'head';

/**
 * Mapping fees to a bank account by ticking a tree.
 *
 * ── Why this replaced a dialog per rule ────────────────────────────────────
 * The first version asked for one rule at a time: open a dialog, choose a
 * class, a head, an instalment and an account, save, repeat. That is an honest
 * rendering of the underlying table and it is unusable. A school saying "these
 * nine classes bank here and transport banks there" was nine dialogs and nine
 * round trips, with no way to see what was already mapped without closing the
 * thing you were typing into.
 *
 * So the account is chosen ONCE and the fees are ticked against it, which is
 * the shape of the sentence a bursar actually says. It is deliberately the same
 * shape as the fee structure grid — pick the thing, tick what it covers, save
 * once — because that is the screen everybody in this module has already
 * learned.
 *
 * ── Why the depth is a switch and not always on ────────────────────────────
 * Most schools map at one level. Rendering thirteen classes × six heads ×
 * sixteen instalments to a school that wanted "transport → transport account"
 * buries the decision in twelve hundred checkboxes.
 *
 * ── Why a cell mapped elsewhere is shown, not hidden ───────────────────────
 * One fee maps to one account — the database enforces it with eight partial
 * unique indexes. A reader ticking a cell that belongs to another account is
 * not making a mistake, they are moving it, and the row says where it is moving
 * FROM so that is a decision rather than a surprise.
 */
export function BankMapBuilder({
  accounts,
  gateways,
  routes,
  classes,
  heads,
  instalments,
  sessionId,
  canEdit,
}: {
  accounts: BankAccount[];
  gateways: Gateway[];
  routes: BankRoute[];
  classes: Named[];
  heads: Named[];
  instalments: Instalment[];
  sessionId: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const live = useMemo(
    () => accounts.filter((row) => row.isActive && row.archivedAt === null),
    [accounts],
  );

  const [accountId, setAccountId] = useState<string | null>(
    () => live.find((row) => row.isDefault)?.id ?? live[0]?.id ?? null,
  );
  const [mode, setMode] = useState<Mode>('class');
  const [deep, setDeep] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');

  /**
   * Every mapped cell in the session → the account it points at.
   *
   * Built from the routes rather than from the tree, so a rule written on the
   * rule list, or covering a combination this tree does not render, still shows
   * up as taken.
   */
  const owner = useMemo(() => {
    const map = new Map<string, string>();
    for (const route of routes) {
      const bank =
        route.bankAccountId ??
        (route.gatewayId ? gateways.find((g) => g.id === route.gatewayId)?.bankAccountId : null);
      if (bank) map.set(key(route.classId, route.feeTypeId, route.installmentId), bank);
    }
    return map;
  }, [routes, gateways]);

  const [draft, setDraft] = useState<Set<string>>(() => seed(owner, accountId));

  // Switching account re-seeds from the saved state — an unsaved tick belongs to
  // the account it was made against and must not follow the reader to the next.
  function chooseAccount(id: string) {
    setAccountId(id);
    setDraft(seed(owner, id));
  }

  const saved = useMemo(() => seed(owner, accountId), [owner, accountId]);
  const added = useMemo(() => [...draft].filter((cell) => !saved.has(cell)), [draft, saved]);
  const removed = useMemo(() => [...saved].filter((cell) => !draft.has(cell)), [draft, saved]);
  const dirty = added.length > 0 || removed.length > 0;

  function toggle(cell: string) {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(cell)) next.delete(cell);
      else next.add(cell);
      return next;
    });
  }

  /** Tick or clear a whole list at once — thirteen classes is not thirteen decisions. */
  function toggleMany(cells: string[], on: boolean) {
    setDraft((prev) => {
      const next = new Set(prev);
      for (const cell of cells) {
        if (on) next.add(cell);
        else next.delete(cell);
      }
      return next;
    });
  }

  /**
   * Instalments grouped by the plan they belong to.
   *
   * They arrive ordered by `seq`, which interleaves two plans into
   * "Quarter 1, April, Quarter 2, May…" — a list nobody can read and, worse,
   * one where ticking the wrong "April" is easy. Grouped, each plan is a block
   * and the plan's name is said once instead of on every row.
   */
  const plans = useMemo(() => {
    const map = new Map<string, Instalment[]>();
    for (const row of instalments) {
      const label = row.planArchived ? `${row.planName} (retired)` : row.planName;
      map.set(label, [...(map.get(label) ?? []), row]);
    }
    return [...map.entries()];
  }, [instalments]);

  const rows = mode === 'class' ? classes : heads;
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? rows.filter((row) => row.name.toLowerCase().includes(needle)) : rows;
  }, [rows, query]);

  const topCells = shown.map((row) =>
    mode === 'class' ? key(row.id, null, null) : key(null, row.id, null),
  );
  const allTicked = topCells.length > 0 && topCells.every((cell) => draft.has(cell));

  if (live.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border px-5 py-10 text-center">
        <Landmark className="mx-auto size-5 text-muted-foreground" aria-hidden />
        <p className="mt-2 text-sm font-medium">Add a bank account first</p>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
          A mapping has to have somewhere to point. Add the accounts this school banks into above,
          then come back and say which fees reach each.
        </p>
      </div>
    );
  }

  const account = live.find((row) => row.id === accountId) ?? null;

  return (
    <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      {/* Step one: the account. A strip of them rather than a dropdown, because
          the count is small and which one you are editing has to stay visible
          the whole time you are ticking. */}
      <div className="border-b border-border px-4 py-3">
        <p className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
          Money lands in
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {live.map((row) => {
            const mine = row.id === accountId;
            const count = [...owner.values()].filter((bank) => bank === row.id).length;
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => chooseAccount(row.id)}
                aria-pressed={mine}
                className={cn(
                  'group flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-all',
                  mine
                    ? 'border-primary bg-primary/8 shadow-sm ring-1 ring-primary'
                    : 'border-border bg-card hover:border-border/80 hover:bg-accent/40',
                )}
              >
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-md',
                    mine ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {mine ? (
                    <Check className="size-3.5" aria-hidden />
                  ) : (
                    <Landmark className="size-3.5" aria-hidden />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{row.name}</span>
                    {row.isDefault && (
                      <span className="rounded bg-muted px-1 py-px text-[0.6rem] font-medium text-muted-foreground">
                        Default
                      </span>
                    )}
                  </span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {count === 0 ? 'Nothing mapped' : `${count} mapped`}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step two: what to show, and how deep. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border bg-surface px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Map by</span>
          <div className="flex overflow-hidden rounded-md border border-border">
            {(['class', 'head'] as Mode[]).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setMode(value);
                  setOpen(new Set());
                  setQuery('');
                }}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium transition-colors',
                  mode === value
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-card text-muted-foreground hover:bg-accent/50',
                )}
              >
                {value === 'class' ? 'Class' : 'Fee head'}
              </button>
            ))}
          </div>
        </div>

        {/* Paired by id, not wrapped — the same shape as the tree rows below.
            Radix draws the switch as a `<button>`, a button is a labelable
            element, and a `<label>` around one re-fires the click it just
            received back at it, which loops until the tab stops answering. */}
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Switch id="bank-map-deep" checked={deep} onCheckedChange={setDeep} />
          <label htmlFor="bank-map-deep" className="cursor-pointer">
            Down to instalments
          </label>
        </div>

        <div className="relative ms-auto w-full max-w-[13rem]">
          <Search
            className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={mode === 'class' ? 'Find a class…' : 'Find a fee head…'}
            className="h-8 ps-8 text-xs"
            aria-label={mode === 'class' ? 'Find a class' : 'Find a fee head'}
          />
        </div>

        {canEdit && shown.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-xs"
            onClick={() => toggleMany(topCells, !allTicked)}
          >
            {allTicked ? 'Clear all' : 'Tick all'}
          </Button>
        )}
      </div>

      {/* The tree. */}
      {shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-xs text-muted-foreground">
          {query
            ? `Nothing matches “${query}”.`
            : mode === 'class'
              ? 'This session has no classes yet.'
              : 'No fee heads exist yet. Add them under Fees → Fee Heads.'}
        </p>
      ) : (
        <div className="divide-y divide-border">
          {shown.map((row) => {
            const topCell = mode === 'class' ? key(row.id, null, null) : key(null, row.id, null);
            const expandable = mode === 'class' || deep;
            const isOpen = open.has(row.id);
            // Everything ticked BELOW this row, so a collapsed parent still says
            // that something inside it is spoken for.
            const inside = [...draft].filter(
              (cell) => cell !== topCell && cell.startsWith(mode === 'class' ? `${row.id}|` : `|${row.id}|`),
            ).length;

            return (
              <Fragment key={row.id}>
                <Line
                  depth={0}
                  label={row.name}
                  cell={topCell}
                  owner={owner}
                  draft={draft}
                  accountId={accountId}
                  accounts={live}
                  toggle={toggle}
                  canEdit={canEdit}
                  expandable={expandable}
                  isOpen={isOpen}
                  onExpand={() => setOpen(flip(open, row.id))}
                  inside={inside}
                />

                {isOpen && mode === 'class' && (
                  <div className="bg-surface/40">
                    {heads.map((head) => {
                      const headCell = key(row.id, head.id, null);
                      const headKey = `${row.id}:${head.id}`;
                      const headOpen = open.has(headKey);
                      const headInside = [...draft].filter((cell) =>
                        cell.startsWith(`${row.id}|${head.id}|`),
                      ).length;

                      return (
                        <Fragment key={head.id}>
                          <Line
                            depth={1}
                            label={head.name}
                            cell={headCell}
                            owner={owner}
                            draft={draft}
                            accountId={accountId}
                            accounts={live}
                            toggle={toggle}
                            canEdit={canEdit}
                            expandable={deep}
                            isOpen={headOpen}
                            onExpand={() => setOpen(flip(open, headKey))}
                            inside={headInside}
                          />
                          {deep && headOpen && (
                            <Plans
                              plans={plans}
                              cellFor={(inst) => key(row.id, head.id, inst)}
                              owner={owner}
                              draft={draft}
                              accountId={accountId}
                              accounts={live}
                              toggle={toggle}
                              toggleMany={toggleMany}
                              canEdit={canEdit}
                              depth={2}
                            />
                          )}
                        </Fragment>
                      );
                    })}
                  </div>
                )}

                {isOpen && mode === 'head' && deep && (
                  <div className="bg-surface/40">
                    <Plans
                      plans={plans}
                      cellFor={(inst) => key(null, row.id, inst)}
                      owner={owner}
                      draft={draft}
                      accountId={accountId}
                      accounts={live}
                      toggle={toggle}
                      toggleMany={toggleMany}
                      canEdit={canEdit}
                      depth={1}
                    />
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}

      {/* Stuck to the foot of the card. The tree is taller than a viewport the
          moment anything is expanded, and a save button below it is a save
          button nobody finds. */}
      {canEdit && (
        <div
          className={cn(
            'sticky bottom-0 flex flex-wrap items-center gap-3 border-t px-4 py-3 backdrop-blur',
            dirty ? 'border-primary/30 bg-primary/5' : 'border-border bg-card/90',
          )}
        >
          <p className="mr-auto text-xs text-muted-foreground">
            {dirty ? (
              <>
                {/* "into" for a tick and "from" for an untick. One preposition
                    for both reads as though unmapping put money INTO it. */}
                {added.length > 0 && (
                  <span className="font-medium text-foreground">
                    {added.length} to map{account ? ` into “${account.name}”` : ''}
                  </span>
                )}
                {added.length > 0 && removed.length > 0 && ' · '}
                {removed.length > 0 && (
                  <span className="font-medium text-foreground">
                    {removed.length} to unmap{account ? ` from “${account.name}”` : ''}
                  </span>
                )}
              </>
            ) : (
              `Nothing to save — “${account?.name ?? 'this account'}” is as you left it.`
            )}
          </p>
          <Button variant="outline" size="sm" onClick={() => setDraft(saved)} disabled={!dirty || pending}>
            <RotateCcw className="size-4" aria-hidden />
            Reset
          </Button>
          <Button
            size="sm"
            disabled={!dirty || pending || !sessionId}
            onClick={() => {
              if (!sessionId || !accountId) return;
              startTransition(async () => {
                const result = await applyBankMapping({
                  academic_session_id: sessionId,
                  bank_account_id: accountId,
                  assign: added.map(parseKey),
                  clear: removed.map(parseKey),
                });
                if (toastResult(result, 'Mapping saved.')) router.refresh();
              });
            }}
          >
            <Check className="size-4" aria-hidden />
            {pending ? 'Saving…' : 'Save mapping'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The cells currently pointing at one account. */
function seed(owner: Map<string, string>, accountId: string | null): Set<string> {
  if (!accountId) return new Set();
  return new Set([...owner.entries()].filter(([, bank]) => bank === accountId).map(([cell]) => cell));
}

function flip(set: Set<string>, value: string): Set<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/**
 * Instalments, one block per plan, laid out across rather than down.
 *
 * Sixteen instalments stacked is a screen of scrolling for one decision. In a
 * grid they are one glance, and the plan heading means "April" is said once
 * instead of "MonthlyPlan · April" sixteen times.
 */
function Plans({
  plans,
  cellFor,
  owner,
  draft,
  accountId,
  accounts,
  toggle,
  toggleMany,
  canEdit,
  depth,
}: {
  plans: [string, Instalment[]][];
  cellFor: (instalmentId: string) => string;
  owner: Map<string, string>;
  draft: Set<string>;
  accountId: string | null;
  accounts: BankAccount[];
  toggle: (cell: string) => void;
  toggleMany: (cells: string[], on: boolean) => void;
  canEdit: boolean;
  depth: number;
}) {
  if (plans.length === 0) {
    return (
      <p className={cn('py-3 text-xs text-muted-foreground', depth === 2 ? 'ps-16' : 'ps-10')}>
        No instalment plans in this academic year.
      </p>
    );
  }

  return (
    <div className={cn('space-y-3 py-3 pe-4', depth === 2 ? 'ps-16' : 'ps-10')}>
      {plans.map(([plan, rows]) => {
        const cells = rows.map((row) => cellFor(row.id));
        const all = cells.every((cell) => draft.has(cell));

        return (
          <div key={plan} className="rounded-md border border-border/70 bg-card p-2.5">
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                {plan}
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => toggleMany(cells, !all)}
                  className="text-[0.65rem] font-medium text-muted-foreground hover:text-foreground"
                >
                  {all ? 'Clear' : 'Tick all'}
                </button>
              )}
            </div>
            <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
              {rows.map((row) => {
                const cell = cellFor(row.id);
                const heldBy = owner.get(cell) ?? null;
                const elsewhere = heldBy !== null && heldBy !== accountId;
                return (
                  <div
                    key={row.id}
                    className="flex min-w-0 items-center gap-2 text-xs"
                    title={
                      elsewhere
                        ? `Currently in ${accounts.find((a) => a.id === heldBy)?.name ?? 'another account'}`
                        : undefined
                    }
                  >
                    {/* `plan-`, not `cell-`: `Line` below already owns
                        `cell-${cell}`, and an instalment can be drawn by both
                        on one page. Two controls answering to one id is a label
                        that toggles the wrong tick. */}
                    <Checkbox
                      id={`plan-${cell}`}
                      checked={draft.has(cell)}
                      onCheckedChange={() => toggle(cell)}
                      disabled={!canEdit || !accountId}
                      className="size-3.5"
                    />
                    <label
                      htmlFor={`plan-${cell}`}
                      className={cn(
                        'cursor-pointer truncate',
                        elsewhere && 'text-warning-strong',
                      )}
                    >
                      {row.name}
                    </label>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * One tickable line.
 *
 * The right-hand note is the whole reason a reader can trust the tick: it says
 * whether this fee is already spoken for, and by whom. Without it a tree of
 * checkboxes claims every unticked box is free, which under a one-fee-one-account
 * rule is false.
 */
function Line({
  depth,
  label,
  cell,
  owner,
  draft,
  accountId,
  accounts,
  toggle,
  canEdit,
  expandable = false,
  isOpen = false,
  onExpand,
  inside = 0,
}: {
  depth: number;
  label: string;
  cell: string;
  owner: Map<string, string>;
  draft: Set<string>;
  accountId: string | null;
  accounts: BankAccount[];
  toggle: (cell: string) => void;
  canEdit: boolean;
  expandable?: boolean;
  isOpen?: boolean;
  onExpand?: () => void;
  inside?: number;
}) {
  const ticked = draft.has(cell);
  const heldBy = owner.get(cell) ?? null;
  const elsewhere = heldBy !== null && heldBy !== accountId;

  return (
    <div
      className={cn(
        'flex items-center gap-2.5 px-4 py-2 transition-colors hover:bg-accent/30',
        depth === 1 && 'ps-10',
        // A rule down the left says how deep you are without counting indents.
        depth > 0 && 'border-s-2 border-s-border/60',
      )}
    >
      {expandable ? (
        <button
          type="button"
          onClick={onExpand}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={isOpen ? `Collapse ${label}` : `Expand ${label}`}
        >
          <ChevronRight
            className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')}
            aria-hidden
          />
        </button>
      ) : (
        <span className="w-[1.125rem]" aria-hidden />
      )}

      <Checkbox
        id={`cell-${cell}`}
        checked={ticked}
        onCheckedChange={() => toggle(cell)}
        disabled={!canEdit || !accountId}
        className="size-4"
      />

      <label
        htmlFor={`cell-${cell}`}
        className={cn(
          'min-w-0 flex-1 cursor-pointer truncate text-sm',
          depth === 0 ? 'font-medium' : 'font-normal',
        )}
      >
        {label}
      </label>

      {/* Something inside is ticked, said on the collapsed parent so a reader
          never has to open a row to find out whether it matters. */}
      {!isOpen && inside > 0 && (
        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-px text-[0.65rem] font-medium text-primary-strong tabular-nums">
          {inside} inside
        </span>
      )}

      {elsewhere && (
        <span
          className={cn(
            'shrink-0 truncate text-xs',
            ticked ? 'font-medium text-warning-strong' : 'text-muted-foreground',
          )}
        >
          {ticked ? 'moving from ' : 'in '}
          {accounts.find((row) => row.id === heldBy)?.name ?? 'another account'}
        </span>
      )}
    </div>
  );
}
