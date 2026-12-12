import { Percent, Plus, ShieldCheck, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/states';
import { FeeCardGrid } from '@/features/fees/fee-card';
import { ConcessionTabs } from '@/features/fees/concession-tabs';
import { CONCESSION_KINDS, CONCESSION_KIND_LABELS } from '@/features/fees/schema';
import { LedgerMeta, LedgerScreen } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/server';
import type { ConcessionKind, ConcessionStatus, FeeConcessionRow } from '@/types/database';

import { FEE_RAIL, FEE_TILE, tileInitials } from '@/features/fees/colour';
import {
  CONCESSION_CHIP,
  CONCESSION_COLOUR,
  describeConcessionValue,
} from '@/features/fees/concession-tone';
import { inFeeYear } from '@/features/fees/year-scope';

export const metadata: Metadata = { title: 'Fee concessions' };

const ALL = 'all';

/**
 * What the school gives away.
 *
 * ── What this grid was not saying ──────────────────────────────────────────
 * It listed a name, a kind and a number, which answers "what discounts exist"
 * and nothing else. The two questions a bursar actually arrives with went
 * unanswered: is anybody on this, and does it come off anything at all.
 *
 * Both are on the card now. A concession with no heads mapped to it discounts
 * nothing however carefully it is priced — it is the same silent failure as an
 * optional head with nobody taking it, and it is now called out in the header,
 * in a banner, and on the card itself.
 *
 * Retired concessions are listed apart rather than faded into the same grid.
 * "What do we give away" and "what did we used to give away" are different
 * questions, and one grid cannot answer both.
 */
export default async function FeeConcessionsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;
  const { kind: kindParam } = await searchParams;

  const active: string =
    kindParam && (CONCESSION_KINDS as readonly string[]).includes(kindParam) ? kindParam : ALL;

  const [{ data }, { data: targetRows }, { data: holdingRows }] = await Promise.all([
    // The catalogue the school maintains. A one-off raised at a counter is not
    // one of them, and four hundred of them would bury the nine that are (0334).
    inFeeYear(supabase.from('fee_concessions').select('*').eq('is_adhoc', false), sessionId).order(
      'name',
    ),
    // Scoped to the open session: a concession's reach is recorded per year, so
    // counting every year's rows would report a head mapped in 2024-25 as
    // reach the school no longer has.
    sessionId
      ? supabase
          .from('fee_concession_targets')
          .select('concession_id, class_id, fee_type_id')
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    supabase.from('student_fee_concessions').select('concession_id, status'),
  ]);

  const concessions = (data ?? []) as FeeConcessionRow[];
  const live = concessions.filter((row) => !row.archived_at);
  const retired = concessions.filter((row) => row.archived_at);

  /** Heads and classes each concession reaches, counted once per pair. */
  const reachByConcession = new Map<string, { heads: Set<string>; classes: Set<string> }>();
  for (const row of (targetRows ?? []) as {
    concession_id: string;
    class_id: string;
    fee_type_id: string;
  }[]) {
    const entry = reachByConcession.get(row.concession_id) ?? {
      heads: new Set<string>(),
      classes: new Set<string>(),
    };
    entry.heads.add(row.fee_type_id);
    entry.classes.add(row.class_id);
    reachByConcession.set(row.concession_id, entry);
  }

  /*
   * Counted over EVERY grant held, including the one-off discounts raised at a
   * counter (0334) — which the catalogue above deliberately does not list.
   *
   * So the two tiles can exceed what the rows account for, and that is the
   * right way round: "4 waiting for a signature" beside a link to the approval
   * queue has to agree with the queue, and the queue shows adhoc discounts.
   * Excluding them would send somebody to an empty-looking banner over a queue
   * with work in it.
   */
  const heldByConcession = new Map<string, { approved: number; pending: number }>();
  let approvedTotal = 0;
  let pendingTotal = 0;
  for (const row of (holdingRows ?? []) as {
    concession_id: string;
    status: ConcessionStatus;
  }[]) {
    const entry = heldByConcession.get(row.concession_id) ?? { approved: 0, pending: 0 };
    if (row.status === 'approved') {
      entry.approved += 1;
      approvedTotal += 1;
    } else if (row.status === 'pending') {
      entry.pending += 1;
      pendingTotal += 1;
    }
    heldByConcession.set(row.concession_id, entry);
  }

  /**
   * The concessions that come off nothing.
   *
   * In use, not retired, and pointed at no head in this session — which is the
   * state a school lands in by default, because naming a discount and mapping
   * it onto the heads it reduces are two halves of one form and only the first
   * is required to save.
   */
  const unmapped = live.filter(
    (row) => row.is_active && (reachByConcession.get(row.id)?.heads.size ?? 0) === 0,
  );

  const shown = active === ALL ? live : live.filter((row) => (row.kind ?? 'general') === active);
  const canEdit = await canEditNow(session, 'fees');

  function chip(href: string, label: string, on: boolean, count: number) {
    return (
      <Link
        key={label}
        href={href}
        aria-current={on ? 'true' : undefined}
        className={cn(
          'flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          on
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        {label}
        <span className={cn('text-xs tabular-nums', on ? 'opacity-80' : 'opacity-60')}>
          {formatNumber(count)}
        </span>
      </Link>
    );
  }

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fee concession"
      description="What the school gives away, who qualifies, and which heads it comes off."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Concessions' }]}
      meta={
        concessions.length > 0 && (
          <LedgerMeta
            items={[
              { label: 'In use', value: formatNumber(live.filter((row) => row.is_active).length) },
              { label: 'Granted', value: formatNumber(approvedTotal) },
              {
                label: 'Awaiting',
                value: formatNumber(pendingTotal),
                tone: pendingTotal > 0 ? 'warning' : 'default',
              },
            ]}
          />
        )
      }
      actions={
        canEdit && (
          <Button asChild size="sm">
            <Link href="/fees/concessions/new">
              <Plus className="size-4" aria-hidden />
              New concession
            </Link>
          </Button>
        )
      }
      banner={
        /**
         * One panel, not two stacked ones.
         *
         * Both facts are amber and both are about money not yet given away, and
         * two identical bands one above the other read as a page in trouble
         * rather than as two sentences. Ruled apart inside one frame, they take
         * a third of the height and stay two distinct readings.
         */
        pendingTotal > 0 || unmapped.length > 0 ? (
          <div className="mb-4 divide-y divide-warning/30 overflow-hidden rounded-lg border border-warning/50 bg-warning-subtle text-sm text-warning-strong">
            {pendingTotal > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <ShieldCheck className="size-4 shrink-0" aria-hidden />
                <p className="min-w-0 flex-1">
                  <strong className="font-semibold tabular-nums">
                    {formatNumber(pendingTotal)}
                  </strong>{' '}
                  {pendingTotal === 1 ? 'concession is' : 'concessions are'} waiting for a
                  signature. Nothing pending has come off a bill.
                </p>
                <Button asChild size="sm" variant="outline" className="h-7">
                  <Link href="/fees/concessions/approve">Review queue</Link>
                </Button>
              </div>
            )}

            {unmapped.length > 0 && (
              <div className="flex items-start gap-3 px-4 py-2.5">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <p className="min-w-0 flex-1">
                  <strong className="font-semibold">
                    {unmapped.length === 1
                      ? 'One concession comes off nothing'
                      : `${formatNumber(unmapped.length)} concessions come off nothing`}
                  </strong>{' '}
                  — a discount reduces only the heads mapped to it, so{' '}
                  {unmapped.length === 1 ? 'it discounts' : 'they discount'} nothing this session
                  however {unmapped.length === 1 ? 'it is' : 'they are'} priced.{' '}
                  {unmapped.map((row, index) => (
                    <span key={row.id}>
                      {index > 0 && ', '}
                      <Link href={`/fees/concessions/${row.id}`} className="underline">
                        {row.name}
                      </Link>
                    </span>
                  ))}
                </p>
              </div>
            )}
          </div>
        ) : null
      }
    >
      <ConcessionTabs active="master" />

      {concessions.length === 0 ? (
        <EmptyState
          icon={Percent}
          title="No concessions yet"
          description="Create the discounts your school gives, such as staff, sibling, RTE and early payment, then assign them to students."
          action={
            canEdit && (
              <Button asChild size="sm">
                <Link href="/fees/concessions/new">
                  <Plus className="size-4" aria-hidden />
                  New concession
                </Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          {/* Filter by kind. Links rather than a select: the filter belongs in
              the URL so a shared link opens on the same list, and it works
              before any JavaScript has loaded. */}
          {live.length > 0 && (
            <nav aria-label="Filter by kind" className="flex flex-wrap gap-1.5">
              {chip('/fees/concessions', 'All', active === ALL, live.length)}
              {CONCESSION_KINDS.map((value) =>
                chip(
                  `/fees/concessions?kind=${value}`,
                  CONCESSION_KIND_LABELS[value],
                  active === value,
                  live.filter((row) => (row.kind ?? 'general') === value).length,
                ),
              )}
            </nav>
          )}

          {shown.length === 0 ? (
            <EmptyState
              icon={Percent}
              title={
                live.length === 0
                  ? 'Every concession is retired'
                  : `No ${CONCESSION_KIND_LABELS[active as ConcessionKind].toLowerCase()} concessions`
              }
              description={
                live.length === 0
                  ? 'Nothing here is in use. Restore one from the retired list below, or create a discount to grant.'
                  : 'Nothing of this kind is defined. Clear the filter to see the rest.'
              }
              action={
                live.length > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/fees/concessions">Show all</Link>
                  </Button>
                )
              }
            />
          ) : (
            <FeeCardGrid>
              {shown.map((concession) => (
                <ConcessionCard
                  key={concession.id}
                  concession={concession}
                  held={heldByConcession.get(concession.id)?.approved ?? 0}
                  waiting={heldByConcession.get(concession.id)?.pending ?? 0}
                  heads={reachByConcession.get(concession.id)?.heads.size ?? 0}
                  classes={reachByConcession.get(concession.id)?.classes.size ?? 0}
                />
              ))}
            </FeeCardGrid>
          )}

          {retired.length > 0 && (
            <section className="space-y-3 pt-2">
              <h2 className="text-sm font-semibold text-muted-foreground">
                Retired ({formatNumber(retired.length)})
              </h2>
              <FeeCardGrid>
                {retired.map((concession) => (
                  <ConcessionCard
                    key={concession.id}
                    concession={concession}
                    held={heldByConcession.get(concession.id)?.approved ?? 0}
                    waiting={heldByConcession.get(concession.id)?.pending ?? 0}
                    heads={reachByConcession.get(concession.id)?.heads.size ?? 0}
                    classes={reachByConcession.get(concession.id)?.classes.size ?? 0}
                  />
                ))}
              </FeeCardGrid>
            </section>
          )}
        </>
      )}
    </LedgerScreen>
  );
}

/**
 * One concession, as a card.
 *
 * Built here rather than from `FeeCard` because this record has a second fact
 * the grid exists to show — the value — and a number that is the answer to the
 * card should not be squeezed into the line of grey meta under the name. It
 * gets its own ruled band at the foot, stated with its unit, in lining figures
 * so a column of them reads down.
 *
 * The rail and the chip are the fee module's own colour, keyed to the kind, so
 * the eye finds the Staff cards in a grid of twenty before it has read a word.
 */
function ConcessionCard({
  concession,
  held,
  waiting,
  heads,
  classes,
}: {
  concession: FeeConcessionRow;
  held: number;
  waiting: number;
  heads: number;
  classes: number;
}) {
  const kind = (concession.kind ?? 'general') as ConcessionKind;
  const colour = CONCESSION_COLOUR[kind] ?? 'sky';
  const percent = concession.concession_type === 'percent';
  const retired = Boolean(concession.archived_at);
  const dimmed = retired || !concession.is_active;

  return (
    <Card
      className={cn(
        'group relative h-full gap-3 overflow-hidden pl-6 transition-all',
        'hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md',
        'focus-within:border-primary/45 focus-within:shadow-md',
        // Faded, not hidden: a retired discount is still a real record, and
        // students granted it before it was retired still hold it.
        dimmed && 'opacity-60',
      )}
    >
      <span
        className={cn('absolute inset-y-0 left-0 w-1', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
        aria-hidden
      />

      <CardHeader className="gap-3">
        <div className="flex items-center justify-between gap-2">
          <span
            className={cn(
              'flex size-10 items-center justify-center rounded-lg text-sm font-semibold tracking-wide',
              FEE_TILE[colour] ?? FEE_TILE.sky,
            )}
            aria-hidden
          >
            {tileInitials(concession.code, concession.name)}
          </span>
          <span
            className={cn(
              'rounded-full px-2.5 py-1 text-xs font-medium',
              CONCESSION_CHIP[kind] ?? CONCESSION_CHIP.general,
            )}
          >
            {CONCESSION_KIND_LABELS[kind]}
          </span>
        </div>

        <CardTitle className="truncate">
          <Link
            href={`/fees/concessions/${concession.id}`}
            className={cn(
              'after:absolute after:inset-0 after:z-0 after:content-[""]',
              'rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            )}
          >
            {concession.name}
          </Link>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-2">
        {concession.description && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{concession.description}</p>
        )}

        {/* The counts as one sentence, not four boxes.
            Bordered chips are for facts that are exceptional — retired, waiting,
            reaching nothing. "One student, two heads" is ordinary, and boxing it
            gave every card four outlines to read before its name. */}
        <p className="text-sm text-muted-foreground">
          <span className="tabular-nums">{formatNumber(held)}</span>{' '}
          {held === 1 ? 'student' : 'students'}
          {heads > 0 && (
            <>
              {' · '}
              <span className="tabular-nums">{formatNumber(heads)}</span>{' '}
              {heads === 1 ? 'head' : 'heads'} across{' '}
              <span className="tabular-nums">{formatNumber(classes)}</span>{' '}
              {classes === 1 ? 'class' : 'classes'}
            </>
          )}
        </p>

        {(retired || !concession.is_active || waiting > 0 || heads === 0) && (
          <div className="flex flex-wrap gap-1">
            {retired && <Note>Retired</Note>}
            {!retired && !concession.is_active && <Note>Not offered</Note>}
            {waiting > 0 && (
              <Note tone="warning">
                <span className="tabular-nums">{formatNumber(waiting)}</span> awaiting
              </Note>
            )}
            {/* The fact the old card was silent about: a discount pointed at no
                head reduces nothing, and looks identical to one that halves the
                tuition of every class. */}
            {heads === 0 && <Note tone="warning">Comes off nothing</Note>}
          </div>
        )}
      </CardContent>

      {/* The value is the card's answer, so it gets its own band and is stated
          with its unit — "50" alone is a rupee or a percentage depending on a
          field nobody re-reads. */}
      <div className="mt-auto flex items-baseline justify-between gap-3 border-t border-border px-5 pt-3">
        <span className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
          {percent ? 'Fixed percentage' : 'Fixed amount'}
        </span>
        <span className="text-lg font-semibold tabular-nums">
          {describeConcessionValue(percent, Number(concession.value))}
        </span>
      </div>
    </Card>
  );
}

/** One of the short phrases under a card's name. */
function Note({
  tone = 'default',
  children,
}: {
  tone?: 'default' | 'warning';
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 text-[11px] leading-tight',
        tone === 'warning'
          ? 'border-warning/50 bg-warning-subtle text-warning-strong'
          : 'border-border text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}
