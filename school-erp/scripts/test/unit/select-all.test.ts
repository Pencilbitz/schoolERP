/**
 * The paging helper, against the failure it was written for.
 *
 * PostgREST truncates at 1,000 rows and says nothing. These tests use a stub
 * that behaves the same way — it hands back a slice and never mentions the
 * total — because the whole point is that a caller cannot tell a full page
 * from a finished answer without asking for another one.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import {
  selectAll,
  selectAllBuilt,
  selectAllIn,
  IN_CHUNK,
  POSTGREST_PAGE,
} from '@/lib/supabase/select-all';

/** A table of `total` rows that answers like PostgREST: capped, and silent. */
function table(total: number) {
  const calls: { from: number; to: number; order: string[] }[] = [];
  const build = () => {
    const order: string[] = [];
    const query = {
      order(column: string) {
        order.push(column);
        return query;
      },
      range(from: number, to: number) {
        calls.push({ from, to, order: [...order] });
        const width = Math.min(to - from + 1, POSTGREST_PAGE);
        const rows = [];
        for (let at = from; at < Math.min(from + width, total); at += 1) rows.push({ id: at });
        return Promise.resolve({ data: rows, error: null });
      },
    };
    return query;
  };
  return { build, calls };
}

test('returns every row, not the first page', async () => {
  const { build, calls } = table(8000);
  const rows = await selectAll<{ id: number }>(build);

  assert.equal(rows.length, 8000, 'all 8,000 rows come back');
  assert.equal(calls.length, 9, '8 full pages and one short one');
  assert.deepEqual(
    rows.slice(0, 3).map((r) => r.id),
    [0, 1, 2],
  );
  assert.equal(rows.at(-1)?.id, 7999, 'the last row is present');
});

test('a short page ends the walk', async () => {
  const { build, calls } = table(10);
  const rows = await selectAll<{ id: number }>(build);
  assert.equal(rows.length, 10);
  assert.equal(calls.length, 1, 'one request, because the first page was short');
});

test('an exactly-full single page still asks again', async () => {
  // The case that makes truncation invisible: 1,000 rows looks identical to
  // "there were only 1,000". The helper must not assume.
  const { build, calls } = table(POSTGREST_PAGE);
  const rows = await selectAll<{ id: number }>(build);
  assert.equal(rows.length, POSTGREST_PAGE);
  assert.equal(calls.length, 2, 'a second request proves the page was the end');
});

test('paging is always ordered, because OFFSET without ORDER BY is meaningless', async () => {
  const { build, calls } = table(2500);
  await selectAll<{ id: number }>(build);
  for (const call of calls) {
    assert.deepEqual(call.order, ['id'], 'every page carries the sort');
  }
});

test('the caller keeps priority over the paging sort', async () => {
  const { build, calls } = table(1);
  await selectAll<{ id: number }>(() => build().order('is_primary'), { orderBy: 'id' });
  assert.deepEqual(
    calls[0].order,
    ['is_primary', 'id'],
    "the caller's sort is applied first and therefore wins",
  );
});

test('the ceiling throws rather than returning part of the answer', async () => {
  const { build } = table(1_000_000);
  await assert.rejects(
    () => selectAll<{ id: number }>(build, { maxRows: 3000, label: 'students' }),
    /maxRows ceiling/,
    'a silent short answer is the bug; an exception is not',
  );
});

test('an id list is chunked into askable pieces', async () => {
  const seen: string[][] = [];
  const ids = Array.from({ length: 850 }, (_, i) => `id-${i}`);

  const rows = await selectAllIn<{ id: number }>(ids, (chunk) => {
    seen.push(chunk);
    const { build } = table(2);
    return build();
  });

  assert.equal(seen.length, Math.ceil(850 / IN_CHUNK), '850 ids become 5 chunks of 200');
  assert.ok(
    seen.every((chunk) => chunk.length <= IN_CHUNK),
    'no chunk exceeds the URL-safe size',
  );
  assert.deepEqual(seen.flat(), ids, 'every id is asked for exactly once, in order');
  assert.equal(rows.length, 10, 'rows from every chunk are merged');
});

test('no ids means no query at all', async () => {
  let asked = false;
  const rows = await selectAllIn<{ id: number }>([], () => {
    asked = true;
    return table(5).build();
  });
  assert.deepEqual(rows, []);
  assert.equal(asked, false, 'an empty list must not become "everything"');
});

test('a built query is walked without a factory', async () => {
  const { build, calls } = table(2500);
  const rows = await selectAllBuilt<{ id: number }>(build());

  assert.equal(rows.length, 2500, 'the same builder yields every page');
  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((c) => c.from),
    [0, 1000, 2000],
    'each await asks for the next window',
  );
  assert.deepEqual(calls[0].order, ['id'], 'ordered once, before the walk');
});

test('a builder that stops advancing throws instead of looping for ever', async () => {
  // The failure mode the caveat names: every page identical to the first.
  const stuck = {
    order() {
      return stuck;
    },
    range() {
      return Promise.resolve({
        data: Array.from({ length: POSTGREST_PAGE }, (_, i) => ({ id: i })),
        error: null,
      });
    },
  };

  await assert.rejects(
    () => selectAllBuilt<{ id: number }>(stuck, { maxRows: 5000, label: 'stuck' }),
    /maxRows ceiling/,
  );
});

test('orderBy: null leaves the query sorted exactly as the caller left it', async () => {
  const { build, calls } = table(1500);
  await selectAll<{ id: number }>(build, { orderBy: null });

  for (const call of calls) {
    assert.deepEqual(call.order, [], 'no sort is imposed');
  }
  assert.equal(calls.length, 2, 'it still pages');
});

test('the ceiling can speak to the person who ran the report', async () => {
  const { build } = table(1_000_000);
  await assert.rejects(
    () =>
      selectAll<{ id: number }>(build, {
        maxRows: 2000,
        ceilingMessage: 'This report covers more than 2000 records. Narrow the date range.',
      }),
    /Narrow the date range/,
    'the caller-supplied sentence replaces the developer one',
  );
});
