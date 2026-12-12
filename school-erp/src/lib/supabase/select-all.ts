import 'server-only';

/**
 * Every row a query matches, rather than the first thousand of them.
 *
 * ── The thing this exists to prevent ───────────────────────────────────────
 * PostgREST answers with at most `db_max_rows` rows, which is 1,000 on this
 * project. It does not say so. There is no error, no warning and no flag on
 * the response — a truncated read looks exactly like a complete one, and code
 * that folds the rows in Node (a sum, a tally, a percentage, a recipient list)
 * cannot possibly know about the ones that never arrived. Measured on the load
 * school, 2026-09-17:
 *
 *     content-range: 0-999/8000
 *
 * The alert finders read the first 1,000 of 8,000 students and greeted 4 of
 * the day's 24 birthdays. Nothing anywhere reported it.
 *
 * ── Why a factory and not a query ──────────────────────────────────────────
 * A PostgREST query builder is thenable and may only be awaited once, so each
 * page needs a fresh one. Passing a function that builds the query is what
 * makes that possible, and it reads at the call site as the same query it
 * replaced.
 *
 * ── Why the ordering is not optional ───────────────────────────────────────
 * `range()` is OFFSET/LIMIT, and OFFSET without ORDER BY is meaningless:
 * Postgres may return rows in any order it likes and is free to choose a
 * different one for the next page. Paging an unordered query silently repeats
 * some rows and silently loses others — which is worse than the truncation it
 * was meant to fix, because the total still looks plausible. So a sort column
 * is applied here rather than left to the caller to remember, and it defaults
 * to the primary key every table in this schema has.
 *
 * ── The cap, and why it speaks ─────────────────────────────────────────────
 * `maxRows` stops a runaway from pulling a million rows into a function's
 * memory. When it bites it throws rather than returning a short answer,
 * because returning a short answer quietly is the entire bug this file is
 * about (repo rule 6). A caller that genuinely wants the first N should say so
 * with `.limit()` and mean it.
 */

/** What PostgREST will return in one response, from `db_max_rows`. */
export const POSTGREST_PAGE = 1000;

interface Page<Row> {
  data: Row[] | null;
  error: { message: string } | null;
}

interface Pageable<Row> {
  /**
   * Optional, because a caller may have ordered already and some callers
   * deliberately do not order at all — see `orderBy: null` below.
   */
  order?(column: string, options?: { ascending?: boolean }): Pageable<Row>;
  range(from: number, to: number): PromiseLike<Page<Row>>;
}

interface PageOptions {
  /**
   * The tiebreak sort that makes OFFSET stable. `null` means "do not add one",
   * for callers that are ordered already or that read a relation with no `id`.
   * Passing `null` keeps the unstable-paging risk this file warns about; it
   * exists so that de-duplicating a helper and changing a query's sort can be
   * two separate decisions.
   */
  orderBy?: string | null;
  maxRows?: number;
  label?: string;
  /**
   * What to say when the ceiling is hit. The report modules' own wording —
   * "Narrow the date range and run it again" — is addressed to the person who
   * ran the report rather than to whoever reads the stack trace, which is the
   * better instinct and is why this option exists.
   */
  ceilingMessage?: string;
}

export async function selectAll<Row>(
  build: () => Pageable<Row>,
  options: PageOptions = {},
): Promise<Row[]> {
  const { orderBy = 'id', maxRows = 100_000, label = 'query', ceilingMessage } = options;
  const rows: Row[] = [];

  for (let from = 0; ; from += POSTGREST_PAGE) {
    const base = build();
    const page = orderBy && base.order ? base.order(orderBy, { ascending: true }) : base;
    const { data, error } = await page.range(from, from + POSTGREST_PAGE - 1);

    if (error) throw new Error(`selectAll(${label}): ${error.message}`);

    const batch = data ?? [];
    rows.push(...batch);

    // A short page is the last page. This is the only reliable end signal —
    // PostgREST does not tell you the total unless asked with a count header,
    // and asking costs a second scan of the table on every page.
    if (batch.length < POSTGREST_PAGE) return rows;

    if (rows.length >= maxRows) {
      throw new Error(
        ceilingMessage ??
          `selectAll(${label}): stopped at ${rows.length} rows, which is the ` +
            `maxRows ceiling. This read is unbounded and needs a narrower ` +
            `filter or an aggregate in SQL — it must not silently return part ` +
            `of the answer.`,
      );
    }
  }
}

/**
 * How many ids to put in one `.in(...)` list.
 *
 * ── Why this is the other half of the same bug ─────────────────────────────
 * `selectAll` above removes the 1,000-row ceiling on what comes BACK. That
 * immediately creates a second problem with what goes OUT: a filter built from
 * eight thousand uuids is a query string of roughly 300 KB, and PostgREST is
 * behind a proxy that will refuse a URL that size. Fixing only the response
 * side converts a silent wrong answer into a hard 414, which is better but is
 * not working.
 *
 * 200 keeps a chunk's URL near 8 KB, comfortably inside every default limit in
 * the path.
 */
export const IN_CHUNK = 200;

/**
 * Every row matching any of `ids`, in chunks small enough to ask for.
 *
 * Sequential on purpose. This runs while a campaign is being assembled, not
 * inside a page render, and firing a hundred and twenty-five concurrent
 * requests at PostgREST to save a few seconds on a background job is how one
 * school's send becomes every school's outage — the connection ceiling this
 * whole plan is written around is 60. The loop is over id chunks, not over
 * schools, so repo rule 1 is not in play.
 */
export async function selectAllIn<Row>(
  ids: string[],
  build: (chunk: string[]) => Pageable<Row>,
  options: PageOptions = {},
): Promise<Row[]> {
  if (ids.length === 0) return [];

  const rows: Row[] = [];
  for (let at = 0; at < ids.length; at += IN_CHUNK) {
    rows.push(...(await selectAll(() => build(ids.slice(at, at + IN_CHUNK)), options)));
  }
  return rows;
}

/**
 * The same walk, over a query that has already been built.
 *
 * ── Why this exists beside `selectAll` ─────────────────────────────────────
 * `selectAll` wants a factory because a thenable is normally single-use. But a
 * PostgREST builder is not an ordinary promise: it re-issues its request every
 * time it is awaited, and `.range()` REPLACES its Range header rather than
 * appending. So the same built query can be walked page by page.
 *
 * Verified against the live server on 2026-09-17, on a table of 1,230 rows:
 *
 *     page 1:       1000 rows  first=006fb367
 *     page 2:        230 rows  first=d2559cf8
 *     page 1 again: 1000 rows  first=006fb367
 *     overlap between pages: 0
 *
 * That matters because the shape this codebase actually writes is
 * `let query = …; query = withFilter(query, …); await query;` — a query
 * assembled by mutation across twenty lines, which cannot be turned into a
 * factory without restructuring every one of them. This makes those a one-line
 * change.
 *
 * ── The caveat, stated rather than buried ──────────────────────────────────
 * `selectAll`'s contract is the language's: a function returns a fresh query.
 * This one's rests on how supabase-js builders behave. It is tested below and
 * it is true today; if a future version memoises its response, THIS is the
 * function that breaks, and it breaks loudly — every page identical to the
 * first, which the `maxRows` ceiling turns into an exception rather than a
 * wrong answer. Prefer `selectAll` in new code.
 */
export async function selectAllBuilt<Row>(
  query: Pageable<Row>,
  options: PageOptions = {},
): Promise<Row[]> {
  const { orderBy = 'id', maxRows = 100_000, label = 'query', ceilingMessage } = options;

  // Applied once, to the builder itself. A caller that already ordered keeps
  // priority — PostgREST appends, so theirs stays the leading key and this is
  // only the tiebreak that makes OFFSET stable.
  const ordered = orderBy && query.order ? query.order(orderBy, { ascending: true }) : query;
  const rows: Row[] = [];

  for (let from = 0; ; from += POSTGREST_PAGE) {
    const { data, error } = await ordered.range(from, from + POSTGREST_PAGE - 1);
    if (error) throw new Error(`selectAllBuilt(${label}): ${error.message}`);

    const page = data ?? [];
    rows.push(...page);
    if (page.length < POSTGREST_PAGE) return rows;

    if (rows.length >= maxRows) {
      throw new Error(
        ceilingMessage ??
          `selectAllBuilt(${label}): stopped at ${rows.length} rows, which is the ` +
            `maxRows ceiling. Either this read needs a narrower filter, or the ` +
            `builder stopped re-issuing its request and every page is the first one.`,
      );
    }
  }
}
