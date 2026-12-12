import { formatCurrency, formatNumber } from '@/lib/format';

/**
 * How a chart should render its numbers, named rather than supplied.
 *
 * ── Why this is not just a `(value: number) => string` prop ──────────────────
 * Because half the charts here are client components, and a function cannot
 * cross that boundary. A server page writing `format={formatCurrency}` compiles,
 * passes review, and then fails at render with "Functions cannot be passed
 * directly to Client Components" — the page still returns 200 and the chart is
 * simply missing, which is the worst way for a defect to present.
 *
 * `tsc` cannot see it (the types are perfectly correct), and G2 does not check
 * for it either — that guard knows about icons, which is the case that bit this
 * repo before. A serialisable name closes the hole by construction: there is no
 * function to pass, so there is no boundary to get wrong.
 *
 * Server-only charts (`BarList`, `Funnel`, `Meter`) still take a plain function,
 * because nothing is serialised for them and a one-off formatter is genuinely
 * more useful there.
 */
export type ValueFormat = 'number' | 'currency' | 'percent' | 'percent1';

export function formatValue(value: number, as: ValueFormat): string {
  switch (as) {
    case 'currency':
      return formatCurrency(value);
    // Whole percents for a share of a whole; one decimal where the difference
    // between 91.4% and 91% is the thing being watched — an attendance rate.
    case 'percent':
      return `${Math.round(value)}%`;
    case 'percent1':
      return `${value.toFixed(1)}%`;
    default:
      return formatNumber(value);
  }
}

/**
 * Rupees at tick-label size. `formatCurrency` writes ₹1,20,000.00 in full,
 * which is right in a table and several times too wide for an axis tick or a
 * dial's rim, so the ticks get the Indian short scale — the one a school
 * actually says out loud. Values in tooltips and tables stay in full.
 */
export function compactMoney(value: number): string {
  if (value >= 10_000_000) return `₹${(value / 10_000_000).toFixed(value % 10_000_000 === 0 ? 0 : 1)}Cr`;
  if (value >= 100_000) return `₹${(value / 100_000).toFixed(value % 100_000 === 0 ? 0 : 1)}L`;
  if (value >= 1_000) return `₹${(value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1)}k`;
  return `₹${Math.round(value)}`;
}
