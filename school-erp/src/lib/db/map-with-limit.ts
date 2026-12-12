import 'server-only';

/**
 * Run the same read for many rows, a few at a time, in the caller's order.
 *
 * ── Why not `Promise.all` ──────────────────────────────────────────────────
 * Firing two hundred students' fee cards at once is not faster: each card is
 * roughly thirty queries, so that is six thousand statements arriving together
 * on an instance with `max_connections = 60`. Postgres answers a stampede more
 * slowly than it answers a queue, and the connection pool is shared with every
 * other school on the box — the second non-negotiable in SCALE-PLAN.md is that
 * no school waits behind another, and a stampede is exactly how one comes to.
 *
 * ── Why not a plain sequential loop ────────────────────────────────────────
 * Because that is the N+1 this plan exists to remove. One round trip to Mumbai
 * is ~5 ms from the region and ~90 ms from a laptop; two hundred students at
 * thirty queries each, strictly sequential, is minutes of a clerk's afternoon
 * spent waiting for latency rather than for work.
 *
 * A small fixed width hides the round-trip latency without becoming a
 * stampede. Eight is what `/fees/challans/generate` measured its pricing pass
 * at and is the default here.
 *
 * ── The order guarantee, and what it does NOT cover ────────────────────────
 * Results come back in the order the items went in, so a caller may zip them
 * against its own list. The order the work RUNS in is not defined, so this is
 * for independent reads only. Anything that mints a number, allocates money, or
 * otherwise cares which row is written first must stay in its own sequential
 * loop — see `generateClassChallans`, which prices in parallel here and then
 * issues strictly in the clerk's order.
 */
export const DEFAULT_READ_CONCURRENCY = 8;

export async function mapWithLimit<T, R>(
  items: readonly T[],
  run: (item: T, index: number) => Promise<R>,
  options: { limit?: number } = {},
): Promise<R[]> {
  const { limit = DEFAULT_READ_CONCURRENCY } = options;
  const out = new Array<R>(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const index = next++;
      out[index] = await run(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
