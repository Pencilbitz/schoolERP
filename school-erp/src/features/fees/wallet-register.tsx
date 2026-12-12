"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  CircleOff,
  Layers,
  Search,
  UserMinus,
  Wallet,
  X,
} from "@/components/icons";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WalletCloseDialog } from "@/features/fees/wallet-dialogs";
import type { WalletRegisterRow } from "@/features/fees/wallet-data";
import { LedgerNote, LedgerSheet } from "@/features/fees/ui";
import { useTransition } from "@/hooks/use-transition";
import { formatCurrency, formatDate, initials } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Who the school is holding money for.
 *
 * ── Why this opens on "holding" and not on everything ──────────────────────
 * A wallet at zero is a family who spent their advance exactly, which is the
 * system working. Listing them alongside the balances that need attention makes
 * a register whose length has nothing to do with how much work is in it — and a
 * register like that gets scrolled past rather than read.
 *
 * ── Why "left the school" is a filter of its own ───────────────────────────
 * It is the entire year-end question. A balance on a child still on the roll
 * carries forward and nobody need do anything about it — the wallet is not
 * scoped to a session, so April arrives and the money is still there. A balance
 * on a child who has LEFT is money the school owes somebody who is not coming
 * back to spend it, and it stays owed until somebody pays it out or closes the
 * wallet with a sentence saying what happened to it.
 *
 * That is the whole end-of-year process, and it is deliberately a filtered list
 * with two buttons rather than a wizard: the decisions are one family at a time
 * and each one has a reason of its own.
 *
 * ── Why the tab is in the URL and the rest of the narrowing is not ─────────
 * The tab decides what is FETCHED — four different registers, and a link to one
 * of them is a thing a bursar sends to somebody. Searching for a family, or
 * picking a class, or sorting by the largest balance, is a lens over rows that
 * are already on the page: it costs nothing, so it should cost nothing, and
 * putting it through the URL would put a database round trip between a typed
 * letter and the row it is meant to reveal.
 *
 * The consequence is stated where it matters: the search reads the rows that
 * were loaded, so on a register long enough to be truncated the note under the
 * table says so rather than letting a miss read as "no such family".
 */

const FILTERS: {
  value: string;
  label: string;
  icon: typeof Wallet;
  hint: string;
}[] = [
  {
    value: "holding",
    label: "Holding money",
    icon: Wallet,
    hint: "Open wallets with a balance on them.",
  },
  {
    value: "leavers",
    label: "Left the school",
    icon: UserMinus,
    hint: "Balances owed to families whose children are no longer enrolled. This is the year-end list.",
  },
  {
    value: "all",
    label: "All",
    icon: Layers,
    hint: "Every wallet ever opened, spent or not.",
  },
  {
    value: "closed",
    label: "Closed",
    icon: CircleOff,
    hint: "Wallets shut, and the reason each was shut for.",
  },
];

/** The value the class picker uses for "not narrowed". */
const ALL = "__all__";

type SortKey = "name" | "class" | "credited" | "debited" | "balance" | "moved";
type SortDir = "asc" | "desc";

/**
 * Which way a column wants to be read the first time it is clicked.
 *
 * A name is looked up alphabetically and a sum is looked at largest-first, so a
 * single default would make every second click a correction.
 */
const FIRST_DIR: Record<SortKey, SortDir> = {
  name: "asc",
  class: "asc",
  credited: "desc",
  debited: "desc",
  balance: "desc",
  moved: "desc",
};

const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

function compareBy(
  a: WalletRegisterRow,
  b: WalletRegisterRow,
  key: SortKey,
): number {
  switch (key) {
    case "name":
      return collator.compare(a.studentName, b.studentName);
    case "class":
      return collator.compare(a.className ?? "", b.className ?? "");
    case "credited":
      return a.credited - b.credited;
    case "debited":
      return a.debited - b.debited;
    case "balance":
      return a.balance - b.balance;
    case "moved":
      return (a.lastMovedAt ?? "").localeCompare(b.lastMovedAt ?? "");
  }
}

export function WalletRegister({
  rows,
  filter,
  canClose,
  truncated,
}: {
  rows: WalletRegisterRow[];
  filter: string;
  /** The `approve` grant. Shutting a wallet stops a family spending their own money. */
  canClose: boolean;
  truncated: boolean;
}) {
  const [closing, setClosing] = useState<WalletRegisterRow | null>(null);
  const [term, setTerm] = useState("");
  const [klass, setKlass] = useState(ALL);
  const [sort, setSort] = useState<SortKey>("moved");
  const [dir, setDir] = useState<SortDir>("desc");

  const active = FILTERS.find((entry) => entry.value === filter) ?? FILTERS[0];

  /* The classes that actually have a wallet on this tab, not the whole roll. A
     picker offering forty classes to narrow eleven rows is a list of ways to
     empty the table. */
  const classes = useMemo(() => {
    const seen = new Set<string>();
    for (const row of rows) if (row.className) seen.add(row.className);
    return [...seen].sort(collator.compare);
  }, [rows]);

  const query = term.trim().toLowerCase();

  const shown = useMemo(() => {
    const kept = rows.filter((row) => {
      if (klass !== ALL && row.className !== klass) return false;
      if (!query) return true;
      return (
        row.studentName.toLowerCase().includes(query) ||
        (row.admissionNo ?? "").toLowerCase().includes(query) ||
        (row.className ?? "").toLowerCase().includes(query)
      );
    });

    // Sorted on a copy — `rows` is the server's array and the tie-break below
    // relies on it still being in the order it arrived in.
    return kept.sort((a, b) => {
      const ordered = compareBy(a, b, sort);
      if (ordered !== 0) return dir === "asc" ? ordered : -ordered;
      // Two rows on the same figure read as an accident unless they are ruled
      // by something stable; a name is the one every reader can predict.
      return collator.compare(a.studentName, b.studentName);
    });
  }, [rows, klass, query, sort, dir]);

  const narrowed = Boolean(query) || klass !== ALL;
  const totals = useMemo(
    () =>
      shown.reduce(
        (sum, row) => ({
          credited: sum.credited + row.credited,
          debited: sum.debited + row.debited,
          balance: sum.balance + row.balance,
        }),
        { credited: 0, debited: 0, balance: 0 },
      ),
    [shown],
  );

  /**
   * One way in for both controls.
   *
   * A column head knows only which column was clicked and means "that one, the
   * other way round"; the dropdown names a whole order — "Untouched longest" —
   * and has to be able to ask for a direction the toggle would never land on.
   */
  function onSort(key: SortKey, next?: SortDir) {
    if (next) {
      setSort(key);
      setDir(next);
      return;
    }
    if (key === sort) setDir((current) => (current === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setDir(FIRST_DIR[key]);
    }
  }

  function clearAll() {
    setTerm("");
    setKlass(ALL);
  }

  return (
    <>
      <WalletToolbar
        filter={filter}
        term={term}
        onTerm={setTerm}
        klass={klass}
        onKlass={setKlass}
        classes={classes}
        sort={sort}
        dir={dir}
        onSort={onSort}
        narrowed={narrowed}
        onClear={clearAll}
        shown={shown.length}
        total={rows.length}
      />

      <LedgerSheet
        caption="Fee wallets"
        note={active.hint}
        tone={filter === "leavers" && rows.length > 0 ? "warning" : "default"}
        aside={
          shown.length > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {formatCurrency(totals.balance)} on the wallets shown
            </span>
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <LedgerNote>
            {filter === "holding"
              ? "Nothing is being held for anybody. A wallet opens the first time a family leaves money with the school — take one from a student’s payment screen, under Collect."
              : filter === "leavers"
                ? "Every family who has left has been settled. Nothing is owed."
                : filter === "closed"
                  ? "No wallet has been closed. Closing one is what is done with a residue nobody can be paid back — and it is written with the reason on it."
                  : "No wallets have been opened yet."}
          </LedgerNote>
        ) : shown.length === 0 ? (
          /* A table emptied by a search is a different fact from a register with
             nothing in it, and the way out has to be where the confusion is
             read rather than back up in the toolbar. */
          <div className="px-5 py-10 text-center">
            <p className="text-sm text-muted-foreground">
              No wallet here matches{" "}
              {query ? <strong>“{term.trim()}”</strong> : "that class"}.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={clearAll}
            >
              <X className="size-3.5" aria-hidden />
              Clear the search
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/30">
                <tr className="text-left [&>th]:px-5 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-muted-foreground [&>th]:uppercase">
                  <SortHead
                    label="Student"
                    col="name"
                    sort={sort}
                    dir={dir}
                    onSort={onSort}
                  />
                  <SortHead
                    label="Class"
                    col="class"
                    sort={sort}
                    dir={dir}
                    onSort={onSort}
                    className="hidden sm:table-cell"
                  />
                  <SortHead
                    label="Put in"
                    col="credited"
                    sort={sort}
                    dir={dir}
                    onSort={onSort}
                    align="right"
                    className="hidden lg:table-cell"
                  />
                  <SortHead
                    label="Taken out"
                    col="debited"
                    sort={sort}
                    dir={dir}
                    onSort={onSort}
                    align="right"
                    className="hidden lg:table-cell"
                  />
                  <SortHead
                    label="Balance"
                    col="balance"
                    sort={sort}
                    dir={dir}
                    onSort={onSort}
                    align="right"
                  />
                  <SortHead
                    label="Last moved"
                    col="moved"
                    sort={sort}
                    dir={dir}
                    onSort={onSort}
                    className="hidden md:table-cell"
                  />
                  <th className="w-px">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((row) => (
                  <tr
                    key={row.id}
                    className={cn(
                      "transition-colors hover:bg-accent/40 [&>td]:px-5 [&>td]:py-3",
                      row.closedAt && "opacity-60",
                      !row.closedAt &&
                        row.status !== "active" &&
                        row.balance > 0 &&
                        "bg-warning/5 hover:bg-warning/10",
                    )}
                  >
                    <td>
                      <div className="flex items-center gap-3">
                        {/* A monogram rather than a photo: this register is read
                            down the money column, and the disc is there to give
                            the eye a rung to come back to, not a likeness. */}
                        <span
                          aria-hidden
                          className={cn(
                            "hidden size-8 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-semibold sm:inline-flex",
                            row.closedAt
                              ? "bg-muted text-muted-foreground"
                              : row.status !== "active"
                                ? "bg-warning/15 text-warning-strong"
                                : "bg-primary/10 text-primary-strong",
                          )}
                        >
                          {initials(row.studentName)}
                        </span>
                        <div className="min-w-0">
                          <Link
                            href={`/fees/wallets/${row.studentId}`}
                            className="font-medium text-foreground hover:underline"
                          >
                            {row.studentName}
                          </Link>
                          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                            <span>
                              {row.admissionNo ?? "No admission number"}
                            </span>
                            {/* The class and the date have columns of their own
                                on a wide screen; on a narrow one they fold in
                                here rather than being scrolled to. */}
                            <span className="sm:hidden">
                              · {row.className ?? "—"}
                            </span>
                            {row.status !== "active" && (
                              <span className="rounded bg-warning/15 px-1.5 py-0.5 text-warning-strong">
                                Left the school
                              </span>
                            )}
                          </div>
                          {row.closedAt && row.closeReason && (
                            <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground italic">
                              {row.closeReason}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="hidden text-muted-foreground sm:table-cell">
                      {row.className ?? "—"}
                    </td>
                    <td className="hidden text-right tabular-nums text-muted-foreground lg:table-cell">
                      {formatCurrency(row.credited)}
                    </td>
                    <td className="hidden text-right tabular-nums text-muted-foreground lg:table-cell">
                      {formatCurrency(row.debited)}
                    </td>
                    <td className="text-right">
                      <div
                        className={cn(
                          "font-semibold tabular-nums",
                          row.balance > 0
                            ? "text-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {formatCurrency(row.balance)}
                      </div>
                      {/* Shown only when there is one. A permanent "₹0.00
                          waiting" line would be read as a state rather than as
                          the exception it is. */}
                      {row.claimed > 0 && (
                        <div className="text-xs text-warning-strong">
                          {`${formatCurrency(row.claimed)} waiting`}
                        </div>
                      )}
                    </td>
                    <td className="hidden text-xs whitespace-nowrap text-muted-foreground md:table-cell">
                      {row.lastMovedAt ? formatDate(row.lastMovedAt) : "Never"}
                    </td>
                    <td className="text-right">
                      {row.closedAt ? (
                        <span
                          className="text-xs whitespace-nowrap text-muted-foreground"
                          title={row.closeReason ?? undefined}
                        >
                          Closed {formatDate(row.closedAt)}
                        </span>
                      ) : (
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/fees/wallets/${row.studentId}`}>
                              Passbook
                            </Link>
                          </Button>
                          {canClose && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setClosing(row)}
                              title="Close this wallet — nothing more goes in or out"
                            >
                              <CircleOff className="size-4" aria-hidden />
                              <span className="sr-only">
                                Close {row.studentName}’s wallet
                              </span>
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>

              {/* The register adds up. Whatever the reader has narrowed it to is
                  a figure somebody will want to quote, and adding a column of
                  rupees by hand off a screen is how a wrong one gets quoted. */}
              <tfoot className="border-t border-border bg-muted/30">
                <tr className="[&>td]:px-5 [&>td]:py-2.5">
                  <td
                    colSpan={2}
                    className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase"
                  >
                    {shown.length} {shown.length === 1 ? "wallet" : "wallets"}{" "}
                    shown
                  </td>
                  <td className="hidden text-right tabular-nums text-muted-foreground lg:table-cell">
                    {formatCurrency(totals.credited)}
                  </td>
                  <td className="hidden text-right tabular-nums text-muted-foreground lg:table-cell">
                    {formatCurrency(totals.debited)}
                  </td>
                  <td className="text-right font-semibold tabular-nums">
                    {formatCurrency(totals.balance)}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {truncated && (
          <LedgerNote>
            More wallets exist than are shown, and the search above reads only
            what was loaded. Narrow with the tabs — this page stops at a
            thousand rows so it cannot silently shorten a register.
          </LedgerNote>
        )}
      </LedgerSheet>

      {closing && (
        <WalletCloseDialog
          open
          wallet={closing}
          studentName={closing.studentName}
          onDone={() => setClosing(null)}
        />
      )}
    </>
  );
}

/**
 * The bar over the register: which register, then which part of it.
 *
 * Two rows, and the order is the order the questions are asked in. The tabs
 * decide what is being looked at and go first because changing one reloads the
 * page; the search and the class narrow whatever that turned out to be, and sit
 * with the count they affect.
 */
function WalletToolbar({
  filter,
  term,
  onTerm,
  klass,
  onKlass,
  classes,
  sort,
  dir,
  onSort,
  narrowed,
  onClear,
  shown,
  total,
}: {
  filter: string;
  term: string;
  onTerm: (value: string) => void;
  klass: string;
  onKlass: (value: string) => void;
  classes: string[];
  sort: SortKey;
  dir: SortDir;
  onSort: (key: SortKey, dir?: SortDir) => void;
  narrowed: boolean;
  onClear: () => void;
  shown: number;
  total: number;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const box = useRef<HTMLInputElement>(null);

  /**
   * `/` puts the cursor in the search box — the same gesture as the counter's
   * filter bar, and for the same reason: the register is read with a name in
   * mind and reaching for the mouse to click into a box you are about to type
   * into is friction that repeats. It stands down when the keystroke belongs to
   * a field somebody is already typing in.
   */
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      event.preventDefault();
      box.current?.focus();
      box.current?.select();
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function show(value: string) {
    const next = new URLSearchParams(params.toString());
    next.set("show", value);
    startTransition(() =>
      router.push(`/fees/wallets?${next.toString()}`, { scroll: false }),
    );
  }

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-surface/60">
      {/* ---- Which register ------------------------------------------------ */}
      <div className="flex flex-wrap items-center gap-2 p-2.5">
        <div
          role="group"
          aria-label="Which wallets"
          className="inline-flex flex-wrap items-center gap-0.5 rounded-md bg-muted/70 p-0.5"
        >
          {FILTERS.map((entry) => {
            const Icon = entry.icon;
            const on = entry.value === filter;

            return (
              <button
                key={entry.value}
                type="button"
                aria-pressed={on}
                onClick={() => !on && show(entry.value)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[5px] px-3 text-[0.8125rem] font-medium transition-colors",
                  on
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {entry.label}
              </button>
            );
          })}
        </div>

        <span
          aria-live="polite"
          className={cn(
            "ml-auto text-xs whitespace-nowrap text-muted-foreground",
            !pending && "invisible",
          )}
        >
          Loading…
        </span>
      </div>

      {/* ---- Which part of it ----------------------------------------------
          Only when there is something to narrow. A search box over a register
          with nothing in it is a control whose only possible answer is the
          emptiness already on the screen. */}
      {total > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 p-2.5">
          <div className="relative min-w-[16rem] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              ref={box}
              type="search"
              value={term}
              onChange={(event) => onTerm(event.target.value)}
              aria-label="Search wallets"
              aria-keyshortcuts="/"
              placeholder="Student name, admission number or class"
              className="h-9 w-full rounded-md border border-input bg-background pr-16 pl-9 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
              {/* The shortcut, shown rather than documented. It gives up the room
                the moment there is something to clear. */}
              {!term && (
                <kbd className="pointer-events-none hidden h-5 items-center rounded border border-border bg-muted px-1.5 font-mono text-[0.65rem] text-muted-foreground sm:inline-flex">
                  /
                </kbd>
              )}
              {term && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => onTerm("")}
                >
                  <X className="size-4" aria-hidden />
                  <span className="sr-only">Clear the search</span>
                </Button>
              )}
            </div>
          </div>

          {/* Offered only when there is more than one class to choose between —
            a dropdown holding one option is a control that cannot do anything. */}
          {classes.length > 1 && (
            <Select value={klass} onValueChange={onKlass}>
              <SelectTrigger size="sm" className="w-40" aria-label="Class">
                {/* The label is passed in rather than read back off the selected
                  item: Radix fills `SelectValue` when a `SelectItem` mounts, and
                  the items stay unmounted until the select is opened — so a
                  trigger left to fill itself renders blank on first paint. */}
                <SelectValue>
                  {klass === ALL ? "All classes" : klass}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All classes</SelectItem>
                {classes.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          {/* The same sort the column heads write, in a control that can be found
            without knowing the heads are clickable — and the only place the
            order is legible at all on a narrow screen, where half the sortable
            columns are folded away. */}
          <Select
            value={`${sort}:${dir}`}
            onValueChange={(value) => {
              const [key, next] = value.split(":") as [SortKey, SortDir];
              onSort(key, next);
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-48"
              aria-label="Sort the register"
            >
              <SelectValue>
                {SORT_LABELS[`${sort}:${dir}`] ?? "Sorted"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {SORT_CHOICES.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-2">
            <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
              {narrowed
                ? `${shown} of ${total}`
                : `${total} ${total === 1 ? "wallet" : "wallets"}`}
            </span>
            {narrowed && (
              <Button type="button" variant="ghost" size="xs" onClick={onClear}>
                <X className="size-3.5" aria-hidden />
                Clear
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * The orders the dropdown offers, and what each is called.
 *
 * Named as questions rather than as columns — "Biggest balance first" is the
 * thing somebody wants; "balance, descending" is how it is done.
 */
const SORT_CHOICES: { value: string; label: string }[] = [
  { value: "moved:desc", label: "Moved most recently" },
  { value: "moved:asc", label: "Untouched longest" },
  { value: "balance:desc", label: "Biggest balance first" },
  { value: "balance:asc", label: "Smallest balance first" },
  { value: "name:asc", label: "Student name (A–Z)" },
  { value: "class:asc", label: "Class" },
];

const SORT_LABELS: Record<string, string> = Object.fromEntries(
  SORT_CHOICES.map((choice) => [choice.value, choice.label]),
);

/**
 * A column head that sorts.
 *
 * The arrow is drawn only on the column in force; every other head keeps a
 * faint double chevron that appears on hover, which is what says "these are
 * clickable" without six arrows competing with the one that means something.
 */
function SortHead({
  label,
  col,
  sort,
  dir,
  onSort,
  align = "left",
  className,
}: {
  label: string;
  col: SortKey;
  sort: SortKey;
  dir: SortDir;
  onSort: (key: SortKey) => void;
  align?: "left" | "right";
  className?: string;
}) {
  const on = sort === col;
  const Arrow = dir === "asc" ? ArrowUp : ArrowDown;

  return (
    <th
      className={className}
      aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(col)}
        className={cn(
          "group inline-flex items-center gap-1 uppercase transition-colors hover:text-foreground",
          on && "text-foreground",
          align === "right" && "flex-row-reverse",
        )}
      >
        {label}
        {on ? (
          <Arrow className="size-3" aria-hidden />
        ) : (
          <ChevronsUpDown
            className="size-3 opacity-0 transition-opacity group-hover:opacity-60"
            aria-hidden
          />
        )}
      </button>
    </th>
  );
}
