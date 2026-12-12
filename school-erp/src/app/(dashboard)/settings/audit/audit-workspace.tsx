'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';

import {
  Activity,
  ArrowLeft,
  History,
  Lock,
  LogIn,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UsersRound,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import {
  AUDIT_MODULE_LABELS,
  auditModule,
  REVERSING_ACTIONS,
  type AuditModuleKey,
} from '@/features/audit/catalogue';
import type { AuditActor, AuditDigestRow, AuditFilters, AuditPage } from '@/features/audit/queries';
import { useTransition } from '@/hooks/use-transition';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ActivityLogRow, LoginHistoryRow } from '@/types/database';
import { ActivityBoard } from './activity-board';
import { ChangesBoard } from './changes-board';
import { Figure } from './shared';
import { SignInsBoard } from './signins-board';
import { auditQueryToParams, type AuditQuery } from './query';

/**
 * Audit and activity — one screen, three trails.
 *
 * ── Why the figures are over the tabs and not inside one ──────────────────
 * They describe the CHANGES tab's current filter, which is where somebody
 * spends their time, and they move when that filter moves — "23 changes, 4 of
 * them removals, by 3 people" is the sentence that tells you whether the
 * filter you just set found anything worth reading before you start reading.
 * A static "everything ever recorded" row would be decoration.
 *
 * ── Why the tab is state seeded from the URL, and never read back ─────────
 * Recording the clicked tab into the address and re-deriving it from there is
 * the shape that makes a tab spring back: the RSC transition for the filter
 * change lands afterwards carrying the old value and undoes the click. The
 * filters DO live in the URL, because a filtered trail is a thing people send
 * each other — but they are the server's business, and the tab is not.
 */

const TABS = [
  { key: 'changes', label: 'Changes', icon: History },
  { key: 'activity', label: 'Activity', icon: Activity },
  { key: 'signins', label: 'Sign-ins', icon: LogIn },
] as const;

type Tab = (typeof TABS)[number]['key'];

export function AuditWorkspace({
  audit,
  digest,
  digestCapped,
  activity,
  logins,
  entityTypes,
  actors,
  query,
  filters,
  initialTab = 'changes',
}: {
  audit: AuditPage;
  /** The whole filtered match, slim, for the figures. */
  digest: AuditDigestRow[];
  /** True when the match was longer than the digest's cap, so the three
      derived figures describe the most recent slice rather than all of it. */
  digestCapped: boolean;
  activity: ActivityLogRow[];
  logins: LoginHistoryRow[];
  entityTypes: string[];
  actors: AuditActor[];
  query: AuditQuery;
  filters: AuditFilters;
  initialTab?: Tab;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [busy, startNavigation] = useTransition();

  /**
   * One writer for the address bar.
   *
   * `scroll: false` because a filter change is not a navigation: scrolling the
   * reader back to the top after they ticked a box forty rows down is the
   * single most annoying thing a filtered table can do.
   */
  const onQuery = useCallback(
    (patch: Partial<AuditQuery>) => {
      const next = auditQueryToParams({ ...query, ...patch });
      // Anything the screen does not own — nothing today, but `?back=` is an
      // app-wide convention — is carried through rather than dropped.
      for (const [key, value] of params.entries()) {
        if (!OWNED.has(key) && !next.has(key)) next.set(key, value);
      }
      startNavigation(() => router.push(`?${next.toString()}`, { scroll: false }));
    },
    [params, query, router],
  );

  const figures = useMemo(() => {
    const reversals = digest.filter((row) => REVERSING_ACTIONS.includes(row.action)).length;
    const people = new Set(digest.map((row) => row.actor_id).filter(Boolean)).size;

    const byModule = new Map<AuditModuleKey, number>();
    for (const row of digest) {
      const area = auditModule(row.entity_type);
      byModule.set(area, (byModule.get(area) ?? 0) + 1);
    }
    const busiest = [...byModule.entries()].sort((a, b) => b[1] - a[1])[0];

    return {
      reversals,
      people,
      busiest: busiest ? AUDIT_MODULE_LABELS[busiest[0]] : null,
      latest: digest[0]?.created_at ?? null,
    };
  }, [digest]);

  const troubled = logins.filter(
    (row) => row.status === 'failed' || row.status === 'locked',
  ).length;

  const counts: Record<Tab, number> = {
    changes: audit.total,
    activity: activity.length,
    signins: logins.length,
  };

  return (
    <div className="space-y-5">
      {/* ── The title card ───────────────────────────────────────────────
          Its own card rather than the app's `PageHeader`, because the tab rail
          belongs to the screen: the three trails are one place, and a change
          on the first is the thing an entry on the second was looking at. */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />

        <div className="flex flex-wrap items-start gap-4 bg-gradient-to-br from-primary-subtle/60 to-transparent px-4 py-4 sm:px-5">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Back to the previous page"
          >
            <PreviousPageLink fallbackHref="/settings">
              <ArrowLeft className="size-5" aria-hidden />
            </PreviousPageLink>
          </Button>

          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
            aria-hidden
          >
            <ShieldCheck className="size-5" />
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">Audit &amp; activity</h1>
            <p className="text-sm text-muted-foreground">
              Who changed what, who looked at it, and who signed in. These three lists are
              append-only — nothing on them can be edited or deleted from the app, by anybody.
            </p>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-surface/80 px-2.5 py-1 text-xs text-muted-foreground ring-1 ring-border ring-inset">
            <Lock className="size-3.5" aria-hidden />
            Append-only
          </span>
        </div>

        <nav
          className="flex items-center gap-5 overflow-x-auto border-t border-border px-4 sm:gap-6 sm:px-5"
          aria-label="Changes, activity and sign-ins"
        >
          {TABS.map((entry) => {
            const Icon = entry.icon;
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => setTab(entry.key)}
                aria-current={tab === entry.key ? 'page' : undefined}
                className={cn(
                  'relative -mb-px flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                  tab === entry.key
                    ? 'border-primary text-primary'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden />
                {entry.label}
                <span className="text-xs tabular-nums opacity-70">
                  {counts[entry.key].toLocaleString('en-IN')}
                </span>
              </button>
            );
          })}
        </nav>
      </section>

      {tab === 'changes' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
            <Figure
              icon={History}
              tone="primary"
              value={audit.total.toLocaleString('en-IN')}
              label={audit.total === 1 ? 'change in view' : 'changes in view'}
              hint={
                figures.latest ? `most recent ${formatRelative(figures.latest)}` : 'nothing yet'
              }
            />
            <Figure
              icon={Trash2}
              tone={figures.reversals > 0 ? 'warning' : 'success'}
              value={figures.reversals.toLocaleString('en-IN')}
              label="removals & reversals"
              hint={
                digestCapped
                  ? `in the most recent ${digest.length.toLocaleString('en-IN')}`
                  : figures.reversals > 0
                    ? 'deletions, rejections, unlocks, unpublishes'
                    : 'nothing was taken back'
              }
            />
            <Figure
              icon={UsersRound}
              tone="info"
              value={figures.people}
              label={figures.people === 1 ? 'person acted' : 'people acted'}
              hint={
                figures.busiest
                  ? `busiest area: ${figures.busiest}${digestCapped ? ' (recent)' : ''}`
                  : 'no named actor in view'
              }
            />
            <Figure
              icon={ShieldAlert}
              tone={troubled > 0 ? 'destructive' : 'success'}
              value={troubled}
              label="refused sign-ins"
              hint={
                troubled > 0
                  ? 'across the most recent attempts'
                  : 'everyone who tried, got in'
              }
            />
          </div>

          <ChangesBoard
            page={audit}
            entityTypes={entityTypes}
            actors={actors}
            query={query}
            filters={filters}
            onQuery={onQuery}
            busy={busy}
          />
        </>
      )}

      {tab === 'activity' && <ActivityBoard rows={activity} />}

      {tab === 'signins' && <SignInsBoard rows={logins} />}
    </div>
  );
}

/** The parameters this screen writes, so everything else survives a filter change. */
const OWNED = new Set([
  'q',
  'module',
  'entity',
  'action',
  'actor',
  'period',
  'from',
  'to',
  'page',
  'per',
]);
