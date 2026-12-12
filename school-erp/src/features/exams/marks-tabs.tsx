'use client';

import { CheckCheck, Lock } from '@/components/icons';
import { reportUnsaved } from '@/features/exams/marks-unsaved';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * The subject tabs on the mark-entry board.
 *
 * ── Why the tabs are not links ────────────────────────────────────────────
 * Every tab holds unsaved work. A teacher keys 6B's English, taps Maths, keys
 * half of it, then goes back to correct an English mark — and if a tab were a
 * navigation, the first two would be gone before they noticed. So all of the
 * chosen subjects are ONE screen: every grid is mounted, one is shown, and each
 * keeps its own draft and its own Save button.
 *
 * Which is only safe if an inactive tab can say what is unsaved inside it.
 * `useTabDirty` is how a grid tells this shell, and the count on the tab is the
 * only warning anybody gets before closing the page — which is also why this
 * component arms `beforeunload` while any count is above zero.
 *
 * ── Why a grid is hidden rather than unmounted ────────────────────────────
 * `hidden` keeps React state alive; unmounting throws the draft away. Radix
 * Tabs would unmount by default, which is exactly the bug this screen exists to
 * avoid, so the switching is done here in four lines rather than configured
 * around.
 */

interface DirtyBus {
  report: (key: string, count: number) => void;
}

const DirtyContext = createContext<DirtyBus | null>(null);

/**
 * A grid's line to the tab above it: "I have N unsaved cells".
 *
 * A no-op outside the board, so the same grid renders unchanged on the
 * single-subject doors — a component that needs a provider to work is a
 * component that cannot be reused.
 */
export function useTabDirty(key: string, count: number) {
  const bus = useContext(DirtyContext);
  useEffect(() => {
    bus?.report(key, count);
  }, [bus, key, count]);

  // Report zero on the way out, so a closed tab cannot leave a count behind.
  useEffect(() => {
    return () => bus?.report(key, 0);
  }, [bus, key]);
}

export interface MarksTab {
  key: string;
  label: string;
  /** "38 of 40 keyed" — the state of the roll as it stands on the server. */
  hint: string;
  locked: boolean;
  node: React.ReactNode;
}

export function MarksTabs({ tabs, initial }: { tabs: MarksTab[]; initial?: string }) {
  const [wanted, setActive] = useState(initial ?? '');
  const [dirty, setDirty] = useState<Record<string, number>>({});

  /*
    The open tab is DERIVED, not stored. Closing a tab from the filter bar
    above leaves a selection naming something that is no longer on screen, and
    correcting that in an effect means a render showing nothing followed by a
    second render showing the first tab. Falling back during render means there
    is never a frame where the selection is wrong.
  */
  const active = tabs.some((tab) => tab.key === wanted) ? wanted : (tabs[0]?.key ?? '');

  const report = useCallback((key: string, count: number) => {
    /* The filter bar is a sibling of this component and cannot read its
       state, so the same number goes into a module both can reach — see
       `marks-unsaved.ts`. A filter change is a client navigation, which
       `beforeunload` does not cover. */
    reportUnsaved(key, count);
    setDirty((current) => (current[key] === count ? current : { ...current, [key]: count }));
  }, []);

  const bus = useMemo<DirtyBus>(() => ({ report }), [report]);

  const unsaved = tabs.reduce((sum, tab) => sum + (dirty[tab.key] ?? 0), 0);

  /**
   * The browser's own "leave site?" prompt, armed only while something is
   * actually unsaved. Nothing else on this screen can stop a closed tab from
   * losing a morning's keying, and a count on a tab somebody is not looking at
   * is not a warning.
   */
  useEffect(() => {
    if (unsaved === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  if (tabs.length === 0) return null;

  return (
    <DirtyContext.Provider value={bus}>
      <div className="space-y-3">
        <div
          role="tablist"
          aria-label="Subjects"
          className="flex flex-wrap items-center gap-1 rounded-card border border-card-border bg-card p-1 shadow-[var(--card-shadow)]"
        >
          {tabs.map((tab) => {
            const count = dirty[tab.key] ?? 0;
            const current = tab.key === active;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`marks-tab-${tab.key}`}
                aria-selected={current}
                aria-controls={`marks-panel-${tab.key}`}
                onClick={() => setActive(tab.key)}
                className={cn(
                  'group flex min-w-0 items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm transition-colors',
                  current
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{tab.label}</span>
                    {tab.locked && <Lock className="size-3 shrink-0 opacity-70" aria-hidden />}
                  </span>
                  <span
                    className={cn(
                      'block truncate text-[11px] leading-tight',
                      current ? 'text-white/75' : 'text-muted-foreground',
                    )}
                  >
                    {tab.hint}
                  </span>
                </span>

                {count > 0 ? (
                  <span
                    title={`${count} unsaved change${count === 1 ? '' : 's'}`}
                    className={cn(
                      'flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums',
                      current ? 'bg-white text-emerald-700' : 'bg-amber-500 text-white',
                    )}
                  >
                    {count}
                  </span>
                ) : (
                  <CheckCheck
                    className={cn(
                      'size-3.5 shrink-0',
                      current ? 'text-white/60' : 'text-muted-foreground/40',
                    )}
                    aria-hidden
                  />
                )}
              </button>
            );
          })}

          {unsaved > 0 && (
            <span className="ml-auto px-2 text-xs font-medium text-amber-600 dark:text-amber-400">
              {unsaved} unsaved across {tabs.filter((tab) => (dirty[tab.key] ?? 0) > 0).length}{' '}
              subject{tabs.filter((tab) => (dirty[tab.key] ?? 0) > 0).length === 1 ? '' : 's'}
            </span>
          )}
        </div>

        {tabs.map((tab) => (
          <div
            key={tab.key}
            role="tabpanel"
            id={`marks-panel-${tab.key}`}
            aria-labelledby={`marks-tab-${tab.key}`}
            hidden={tab.key !== active}
          >
            {tab.node}
          </div>
        ))}
      </div>
    </DirtyContext.Provider>
  );
}
