'use client';

import { CalendarClock, CircleDollarSign, Gauge, HandCoins, Plus, ShieldOff, Target } from '@/components/icon-set';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import type { FineSummary } from '@/features/fees/fine-data';
import { FineDatesForm } from '@/features/fees/fine-dates-form';
import type { FineSettings } from '@/features/fees/fine-policy';
import { FineRegister } from '@/features/fees/fine-register';
import { FineSettingsForm } from '@/features/fees/fine-settings-form';
import { FineSettingsPreview, previewHeads } from '@/features/fees/fine-settings-preview';
import type { FineDueDateInput } from '@/features/fees/schema';
import { LedgerSheet } from '@/features/fees/ui';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FeeFineDueDateRow } from '@/types/database';

/**
 * Fines, on one screen: the rules, the switches above them, and what the two
 * together cost a family.
 *
 * ── Why the settings are no longer their own page ──────────────────────────
 * They were, and the split cost a bursar the only thing that makes either half
 * legible. A rule says "₹10 a day, uncapped"; the settings say "₹2,000 a
 * family, and nothing before the child joined". Neither sentence is an answer
 * on its own, and reading them on two screens meant holding the first in your
 * head while you changed the second. Together they are one configuration, so
 * they are one page, and the panel on the right does the arithmetic on both.
 *
 * ── Why the drafts are held here ───────────────────────────────────────────
 * The two forms save separately and must go on saving separately — they write
 * different tables, and one button over two writes leaves half of it saved when
 * either fails. But the preview has to read BOTH, unsaved, because the question
 * a bursar is asking is "what will this do", not "what does the saved
 * configuration do". So the draft of each form lives one level up, where the
 * panel can see it, and the save buttons stay where they are.
 *
 * ── Why the date table is controlled from here rather than mirrored ────────
 * Two copies of the same editor state is the drift this module keeps warning
 * about, in miniature: the panel would show a date the form was no longer
 * offering. One state, owned here, passed down.
 */

/**
 * The five tones, written out in full.
 *
 * Each one belongs to the card that sets it — blue for what a fine attaches to,
 * green for who is spared, amber for the ceiling, brand for the date table — so
 * a tile and the card it summarises are the same colour, and a reader who has
 * seen the tile knows which card to scroll to. Written as whole class strings
 * because Tailwind scans source text: a class assembled at runtime is a class
 * that was never generated.
 */
const TONES = {
  primary: { bar: 'bg-primary', ink: 'text-primary-strong', fill: 'bg-primary-subtle/40' },
  success: { bar: 'bg-success', ink: 'text-success-strong', fill: 'bg-success-subtle/40' },
  warning: { bar: 'bg-warning', ink: 'text-warning-strong', fill: 'bg-warning-subtle/40' },
  info: { bar: 'bg-info', ink: 'text-info-strong', fill: 'bg-info-subtle/40' },
} as const;

/** Every head carries a rule; `installment` is the one that writes nothing. */
function seedDates(
  heads: { id: string; name: string }[],
  dueDates: FeeFineDueDateRow[],
): Record<string, FineDueDateInput> {
  return Object.fromEntries(
    heads.map((head) => {
      const rule = dueDates.find((row) => row.fee_type_id === head.id);
      return [
        head.id,
        {
          fee_type_id: head.id,
          mode: rule?.mode ?? 'installment',
          offset_days: rule?.offset_days ?? 0,
          day_of_month: rule?.day_of_month ?? 1,
          fixed_date: rule?.fixed_date ?? '',
        } satisfies FineDueDateInput,
      ];
    }),
  );
}

export function FineWorkbench({
  summaries,
  settings,
  liveCount,
  heads,
  dueDates,
  canEdit,
}: {
  summaries: FineSummary[];
  settings: FineSettings;
  liveCount: number;
  heads: { id: string; name: string }[];
  dueDates: FeeFineDueDateRow[];
  canEdit: boolean;
}) {
  const [draft, setDraft] = useState<FineSettings>(settings);

  // Holding the absence as a value rather than as a missing key is what lets a
  // reader put a head back to the default — and what lets the preview answer
  // for a head nobody has touched.
  const [dates, setDates] = useState<Record<string, FineDueDateInput>>(() =>
    seedDates(heads, dueDates),
  );

  // Recomputed from the props, so a save followed by `router.refresh()` moves
  // the baseline and the "unsaved" mark clears itself.
  const saved = useMemo(() => seedDates(heads, dueDates), [heads, dueDates]);
  const datesDirty = JSON.stringify(saved) !== JSON.stringify(dates);

  /**
   * The rules the worked example may be charged with.
   *
   * Live only — a retired rule charges nobody, and offering one would answer a
   * question about money with a rule that no longer moves any. Bounce rules are
   * left out too: they are charged on a returned cheque rather than off a due
   * date, so "days late" and the date table have nothing to say about them.
   */
  const chargeable = useMemo(
    () =>
      summaries
        .filter((row) => !row.fine.archived_at && row.fine.is_active)
        .filter((row) => row.fine.fine_kind !== 'cheque_bounce')
        .map((row) => ({ fine: row.fine, slabs: row.slabs })),
    [summaries],
  );

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
      <div className="min-w-0 space-y-4">
        <Band
          step={1}
          title="The rules"
          hint="What is charged when a payment is late, and which lines each rule lands on."
        />

        {/* The rail is drawn on a wrapper rather than by the sheet or the
            empty state: the sheet takes a `tone`, but its tones fill a whole
            card and are reserved for a rule that stops money moving. This is a
            landmark, not a warning — and it has to sit on the empty state too,
            or a school with no rules yet reads the one uncoloured band on the
            page as the one that is broken. */}
        <div className="relative overflow-hidden rounded-lg">
          <span className="absolute inset-x-0 top-0 z-10 h-1 bg-primary" aria-hidden />

          {summaries.length === 0 ? (
            <EmptyState
              icon={CircleDollarSign}
              title="No fine rules yet"
              description={
                draft.charge_on === 'installment'
                  ? 'A rule names what it charges and the exact instalments it charges it on. Nothing is fined until one exists.'
                  : 'A rule names what it charges and which fee head it attaches to. Nothing is fined until one exists.'
              }
              action={
                canEdit ? (
                  <Button asChild>
                    <Link href="/fees/fines/new">
                      <Plus className="size-4" aria-hidden />
                      New fine rule
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <LedgerSheet
              caption="Fine rules"
              note="A late fee is worked out from the due date and today's date, and it is never stored. So correcting a rule corrects every figure it has produced."
              aside={
                <span className="flex items-center gap-3">
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    {liveCount} live
                  </span>
                  {canEdit && (
                    <Button asChild size="sm" variant="outline">
                      <Link href="/fees/fines/new">
                        <Plus className="size-4" aria-hidden />
                        New rule
                      </Link>
                    </Button>
                  )}
                </span>
              }
            >
              <FineRegister summaries={summaries} canEdit={canEdit} />

              <p className="px-5 py-3 text-xs leading-relaxed text-muted-foreground">
                A line can carry one rule and no more, so a family is never told two penalties
                for one late payment. What a rule charges is capped twice: by
                its own ceiling on a single instalment, and by the per-student
                ceiling below. Late fees are not part of what was demanded.
                They are shown beside the dues, and they can be written off at
                the counter.
              </p>
            </LedgerSheet>
          )}
        </div>

        <Band
          step={2}
          title="The switches above every rule"
          hint="Read every time a figure is calculated, so they apply to every rule above, and to nothing already collected."
        />

        <Digest settings={draft} dates={dates} heads={heads} />

        <FineSettingsForm
          settings={settings}
          liveCount={liveCount}
          canEdit={canEdit}
          methodHead={previewHeads(heads)[0].name}
          onDraft={setDraft}
        />

        {/* Its own form: it writes a table rather than the settings bag, and one
            save button over two different writes would leave half of it saved
            when either failed. */}
        <FineDatesForm
          heads={heads}
          state={dates}
          onChange={setDates}
          canEdit={canEdit}
          dirty={datesDirty}
        />
      </div>

      {/* `top-20`, not `top-6`: the app header is `sticky top-0 z-40` and 3.5rem
          tall, so a panel stuck any higher slides under it. Sticky only from xl,
          where there are genuinely two columns; below that it is simply the last
          thing on the page. Its own scroll, because the rail is taller than a
          laptop viewport and a stuck panel with its foot cut off is worse than
          one that scrolls. */}
      <aside className="xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto xl:pe-1">
        <FineSettingsPreview
          settings={draft}
          dueDates={dates}
          heads={heads}
          rules={chargeable}
        />
      </aside>
    </div>
  );
}

/** A numbered heading, so a long page reads as two parts and not one list. */
function Band({ step, title, hint }: { step: number; title: string; hint: string }) {
  return (
    <div className="pt-2 first:pt-0">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <span className="flex size-6 items-center justify-center rounded-full border border-border bg-muted text-[0.7rem] font-semibold text-muted-foreground">
          {step}
        </span>
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}

/**
 * The four switches and the date table, said in five words each.
 *
 * The forms below state each setting at length, which is right for the person
 * changing one and useless for the person who came to find out what this school
 * currently does. Read off the DRAFT, so it is also the fastest way to see what
 * you have just changed before you save it.
 */
function Digest({
  settings,
  dates,
  heads,
}: {
  settings: FineSettings;
  dates: Record<string, FineDueDateInput>;
  heads: { id: string; name: string }[];
}) {
  const moved = Object.values(dates).filter((rule) => rule.mode !== 'installment').length;

  const tiles = [
    {
      icon: Target,
      tone: TONES.info,
      label: 'A fine attaches to',
      value: settings.charge_on === 'fee_type' ? 'Fee heads' : 'Instalments & classes',
      on: false,
    },
    {
      icon: ShieldOff,
      tone: TONES.success,
      label: 'Dues before joining',
      value: settings.skip_before_joining ? 'Spared' : 'Fined like any other',
      on: settings.skip_before_joining,
    },
    {
      icon: HandCoins,
      tone: TONES.success,
      label: 'After a part payment',
      value: settings.stop_when_partly_paid ? 'Fine stops' : 'Fine goes on climbing',
      on: settings.stop_when_partly_paid,
    },
    {
      icon: Gauge,
      tone: TONES.warning,
      label: 'Ceiling on one student',
      value: settings.student_cap > 0 ? formatCurrency(settings.student_cap) : 'No ceiling',
      on: settings.student_cap > 0,
    },
    {
      icon: CalendarClock,
      tone: TONES.primary,
      label: 'Fined from',
      value:
        moved === 0
          ? 'The instalment’s due date'
          : `${moved} of ${heads.length} heads moved`,
      on: moved > 0,
    },
  ];

  return (
    <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
      {tiles.map((tile) => (
        <div
          key={tile.label}
          className={cn(
            'relative overflow-hidden rounded-lg border border-border py-2 pe-3 ps-4',
            tile.on ? tile.tone.fill : 'bg-card',
          )}
        >
          {/* The colour says which card sets this; the fill says the setting is
              doing something. Two facts, two channels — tinting only the active
              ones would have left a reader hunting for the card a grey tile
              came from. */}
          <span className={cn('absolute inset-y-0 start-0 w-1', tile.tone.bar)} aria-hidden />
          <dt className="flex items-center gap-1.5 text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            <tile.icon className={cn('size-3.5', tile.tone.ink)} aria-hidden />
            {tile.label}
          </dt>
          <dd className="mt-0.5 text-sm font-medium">{tile.value}</dd>
        </div>
      ))}
    </dl>
  );
}
