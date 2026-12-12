/**
 * The client-side mirror of `format_series_no` and `expand_series_tokens`
 * (migration 0089).
 *
 * The database is the enforcing copy: it stamps the number as the row is
 * written, and `preview_series_no` is what every server-rendered screen asks.
 * This exists for one job only — showing a school what a prefix it is still
 * TYPING will produce, which cannot be a round trip per keystroke.
 *
 * It must therefore agree with the SQL, character for character, including the
 * fallbacks: a design whose name has no letters numbers as LTR, and a document
 * about no class and no department numbers as GEN, because that is what letters
 * did before either copy existed and a school's certificate register must not
 * silently change series.
 */
export interface FormatContext {
  /** The active academic session, `2025-26`. */
  session?: string | null;
  /** The design a per-design series is being previewed against. */
  template?: string | null;
  className?: string | null;
  /** The fee head and the student fee category, for `{fee_type}` and
   *  `{category}`. Both read GEN when absent, as `{class}` always has. */
  feeType?: string | null;
  feeCategory?: string | null;
}

export function expandSeriesTokens(text: string, context: FormatContext = {}): string {
  const code =
    (context.template ?? '').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'LTR';
  const className = (context.className ?? '').trim() || 'GEN';
  // {dept} reads the same value as {class} and shortens it, because that is
  // what staff letters were numbered by before this screen existed.
  const dept =
    (context.className ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || 'GEN';

  // Stripped of everything but letters and digits and upper-cased, which is
  // what `expand_series_tokens` does to them in 0094: a fee head called
  // "Transport Fee" reads TRANSPORTFEE, because a number with a space in it is
  // a number nobody can search for.
  const shout = (value: string | null | undefined) =>
    (value ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'GEN';

  return (text ?? '')
    .replaceAll('{session}', context.session ?? '')
    .replaceAll('{code}', code)
    .replaceAll('{class}', className)
    .replaceAll('{dept}', dept)
    .replaceAll('{fee_type}', shout(context.feeType))
    .replaceAll('{category}', shout(context.feeCategory));
}

export function formatSeriesNo(
  prefix: string,
  suffix: string,
  padding: number,
  n: number,
  context: FormatContext = {},
): string {
  const width = Math.max(Number(padding) || 4, 1);
  return (
    expandSeriesTokens(prefix, context) +
    String(Math.max(Number(n) || 1, 0)).padStart(width, '0') +
    expandSeriesTokens(suffix, context)
  );
}
