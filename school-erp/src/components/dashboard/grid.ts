import type { WidgetSpan } from '@/lib/dashboard-layout';

/**
 * The one answer both dashboard grids give about space.
 *
 * ── Why this file exists ───────────────────────────────────────────────────
 * There are two grids — `ArrangeableDashboard` for a module's fixed set of
 * panels and `DashboardBoard` for the personal, open set — and they had drifted
 * into giving different answers to the same two questions: how wide is a panel
 * at each breakpoint, and what happens to the space a short panel does not use.
 * A reader moving between the fee dashboard and their own board saw two
 * different pages built from the same cards. Both import from here now, so the
 * answer is one answer.
 *
 * ── The two kinds of white space, and what each costs ──────────────────────
 * HORIZONTAL is a row that does not add up to twelve — a third of the screen of
 * bare page at the end of a row, which reads as a panel that failed to load.
 * `tileSpans` in `lib/dashboard-layout.ts` settles it by widening panels until
 * the row reaches twelve, and both grids call it now rather than trusting the
 * widths a dashboard wrote: those are only correct for as long as nothing is
 * switched off.
 *
 * VERTICAL is a panel padded out to the height of the tallest thing beside it —
 * the admission dashboard's document panel carried 255px of blank under its
 * last line. The first half of the answer is that nothing stretches:
 * `items-start`, and a card is exactly as tall as what is in it.
 *
 * ── Why that was only half ─────────────────────────────────────────────────
 * Not stretching moves the hole rather than closing it. A card is the right
 * height now, but the next row still begins below the TALLEST card above it, so
 * a four-line list beside a chart leaves a rectangle of bare page under the
 * list. `usePackedGrid` in `packing.ts` closes that by measuring the cards and
 * giving each an explicit row, so a short card lets the next one rise beside it
 * instead of starting a new shelf — and then grows every card down into
 * whatever no later card could fill, so the board ends with no bare page at
 * all. The blank that is left lives inside a card, above its footer, rather
 * than as a hole in the page.
 *
 * ── Why it is measured in JavaScript and not asked of CSS ──────────────────
 * Both CSS answers were tried and removed, and both objections were about
 * ORDER rather than about space:
 *
 *   · plain placement never looks backwards, so a panel that cannot fit beside
 *     a tall neighbour starts a new shelf and strands the columns beside it —
 *     the students dashboard grew 540px and four separate holes;
 *   · `dense` fills those holes with whatever happens to fit, which on the fee
 *     counter drew the eighth figure tile in the sixth tile's place. A strip of
 *     near-identical tiles shuffled into a different order is not a tidier
 *     dashboard, it is a dashboard nobody can arrange.
 *
 * The packer is bound by the rule neither of those can express — no card may
 * rise above the card before it — so it closes the holes without ever putting a
 * panel where an earlier one belongs. The reader's order still reads down the
 * page.
 */

/**
 * Twelve columns, resolved per breakpoint.
 *
 * ── Why `md` is spelled out rather than inherited ─────────────────────────
 * It used to jump `sm` straight to `lg`, so every tablet between 768 and 1023
 * rendered with the phone's answer: figure tiles two-up at roughly 360px each,
 * which is a KPI drawn at twice the size it needs and four rows where three
 * would do. A tablet has room for three tiles across and no room for a
 * half-width chart, and that is a different answer from either neighbour.
 *
 * The rule down the table: tiles densify as the screen grows (2 → 3 → 4
 * across), and panels stay full width until there is genuinely room for two —
 * a chart squeezed into half a tablet has no horizontal axis worth reading.
 */
export const SPAN_CLASS: Record<WidgetSpan, string> = {
  3: 'sm:col-span-6 md:col-span-4 lg:col-span-4 xl:col-span-3',
  4: 'sm:col-span-6 md:col-span-6 lg:col-span-4 xl:col-span-4',
  6: 'sm:col-span-12 md:col-span-12 lg:col-span-6 xl:col-span-6',
  8: 'sm:col-span-12 lg:col-span-12 xl:col-span-8',
  12: 'sm:col-span-12',
};

/**
 * How far a panel may be widened to close a short row.
 *
 * A quarter or a third is the width a figure tile is drawn at — one word and
 * one number — and stretched across two thirds of a screen it becomes the empty
 * rectangle the widening set out to close. So the narrow widths stop at a half,
 * and anything already half a screen or wider may go to the full twelve.
 *
 * A width the reader set by hand is not widened at all: it is theirs, so it is
 * passed back as its own ceiling.
 */
export function widenTo(designed: WidgetSpan, chosen?: WidgetSpan): WidgetSpan {
  return chosen ?? (designed <= 4 ? 6 : 12);
}
