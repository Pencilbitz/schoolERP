/**
 * Asking Spring Edge what became of each SMS (`springedge-poll.ts`).
 *
 * The sweep exists because Spring Edge never calls the delivery-report route,
 * so the tests that matter are the ones about what it WRITES: a delivered
 * message gets Spring Edge's own time, a failed one is marked failed with the
 * same words the callback route uses, an unsettled one is left alone, and
 * every write is guarded so a row somebody already settled is never touched.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_VAULT_SECRET = 'unit-test-secret-one';

const { pollWindow, pollSpringEdgeDelivery } = await import('@/lib/messaging/springedge-poll');
const { springEdgeMessageStatus, springEdgeTime } = await import('@/lib/messaging/springedge');

const MINUTE = 60_000;

test('the window reaches back further on the tenth minutes and at minute 7', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 4, 4, minute, 0));
  const reach = (minute: number) => {
    const now = at(minute);
    const { since, until } = pollWindow(now);
    assert.equal(now.getTime() - until.getTime(), MINUTE, 'the newest minute is left alone');
    return (now.getTime() - since.getTime()) / MINUTE;
  };
  assert.equal(reach(3), 30);
  assert.equal(reach(0), 6 * 60);
  assert.equal(reach(40), 6 * 60);
  assert.equal(reach(7), 48 * 60);
  assert.equal(reach(17), 30);
});

test("Spring Edge's UpdatedTime is India time", () => {
  const now = new Date('2026-12-04T05:00:00Z');
  assert.equal(springEdgeTime('2026-12-04 09:56:31', now), '2026-12-04T04:26:31.000Z');
  assert.equal(springEdgeTime('2026-12-04T09:56:31', now), null, 'not the observed shape');
  assert.equal(springEdgeTime('', now), null);
  assert.equal(springEdgeTime(null, now), null);
  assert.equal(springEdgeTime('2026-12-04 12:00:00', now), null, 'hours in the future');
});

function stubFetch(status: number, body: string) {
  const seen: URLSearchParams[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    seen.push(new URLSearchParams(String(init.body)));
    return new Response(body, { status });
  }) as typeof fetch;
  return seen;
}

test('a status lookup reads the status and its time', async () => {
  const seen = stubFetch(
    200,
    '{"id":"133593750-1","Recipient":"918015355674","status":"DELIVRD","UpdatedTime":"2026-12-04 09:56:31"}',
  );
  const answer = await springEdgeMessageStatus('key-1', '133593750-1', new Date('2026-12-04T05:00:00Z'));
  assert.deepEqual(answer, { status: 'DELIVRD', updatedAt: '2026-12-04T04:26:31.000Z', error: null });
  assert.equal(seen[0].get('apikey'), 'key-1');
  assert.equal(seen[0].get('messageid'), '133593750-1');
  assert.equal(seen[0].get('format'), 'json');
});

test('a refused or unreadable lookup is an error, never a status', async () => {
  stubFetch(200, '{"error":"Invalid Credentials or Inactive Account"}');
  const refused = await springEdgeMessageStatus('key-1', '1-1');
  assert.equal(refused.status, null);
  assert.equal(refused.error, 'Invalid Credentials or Inactive Account');

  stubFetch(502, '<html>Bad gateway</html>');
  const html = await springEdgeMessageStatus('key-1', '1-1');
  assert.equal(html.status, null);
  assert.match(html.error ?? '', /HTTP 502/);

  stubFetch(200, '{"status":false}');
  assert.equal((await springEdgeMessageStatus('key-1', '1-1')).status, null);
});

/** A stand-in for the admin client: the read returns `rows`; every update is recorded. */
function fakeAdmin(rows: { id: string; school_id: string; provider_ref: string | null }[]) {
  const reads: { filters: unknown[][]; limit?: number }[] = [];
  const writes: { patch: Record<string, unknown>; filters: unknown[][] }[] = [];
  const admin = {
    from(table: string) {
      assert.equal(table, 'message_log');
      const call = { kind: 'select', patch: {} as Record<string, unknown>, filters: [] as unknown[][], limit: undefined as number | undefined };
      const builder = {
        select: () => builder,
        update: (patch: Record<string, unknown>) => ((call.kind = 'update'), (call.patch = patch), builder),
        eq: (...args: unknown[]) => (call.filters.push(['eq', ...args]), builder),
        is: (...args: unknown[]) => (call.filters.push(['is', ...args]), builder),
        not: (...args: unknown[]) => (call.filters.push(['not', ...args]), builder),
        gte: (...args: unknown[]) => (call.filters.push(['gte', ...args]), builder),
        lte: (...args: unknown[]) => (call.filters.push(['lte', ...args]), builder),
        order: () => builder,
        limit: (n: number) => ((call.limit = n), builder),
        then(resolve: (value: unknown) => void) {
          if (call.kind === 'select') {
            reads.push({ filters: call.filters, limit: call.limit });
            resolve({ data: rows, error: null });
          } else {
            writes.push({ patch: call.patch, filters: call.filters });
            resolve({ error: null });
          }
        },
      };
      return builder;
    },
  };
  return { admin: admin as never, reads, writes };
}

const has = (filters: unknown[][], ...want: unknown[]) =>
  filters.some((filter) => JSON.stringify(filter) === JSON.stringify(want));

test('the sweep records delivered, failed and pending as the callback would', async () => {
  const { admin, reads, writes } = fakeAdmin([
    { id: 'a', school_id: 's1', provider_ref: '100-1' },
    { id: 'b', school_id: 's1', provider_ref: '101-1' },
    { id: 'c', school_id: 's1', provider_ref: '102-1' },
    { id: 'd', school_id: 's2', provider_ref: '103-1' },
  ]);
  const statuses: Record<string, string> = { '100-1': 'DELIVRD', '101-1': 'FAILED', '102-1': 'AWAITED-DLR' };

  const result = await pollSpringEdgeDelivery(admin, {
    now: new Date('2026-12-04T05:03:00Z'),
    apiKeyFor: async (school) => (school === 's1' ? 'key-1' : null),
    statusOf: async (_key, id) => ({ status: statuses[id], updatedAt: '2026-12-04T05:01:05.000Z', error: null }),
  });

  assert.deepEqual(result, { checked: 3, delivered: 1, failed: 1, pending: 1, unchecked: 1 });

  // The read is the partial index's predicate (0640).
  const [read] = reads;
  assert.ok(has(read.filters, 'eq', 'provider', 'springedge'));
  assert.ok(has(read.filters, 'eq', 'status', 'sent'));
  assert.ok(has(read.filters, 'is', 'delivered_at', null));
  assert.ok(has(read.filters, 'not', 'provider_ref', 'is', null));

  assert.equal(writes.length, 2, 'nothing is written for the pending row');
  const delivered = writes.find((write) => has(write.filters, 'eq', 'id', 'a'))!;
  assert.deepEqual(delivered.patch, { delivered_at: '2026-12-04T05:01:05.000Z' });
  assert.ok(has(delivered.filters, 'eq', 'status', 'sent'));
  assert.ok(has(delivered.filters, 'is', 'delivered_at', null));

  const failed = writes.find((write) => has(write.filters, 'eq', 'id', 'b'))!;
  assert.equal(failed.patch.status, 'failed');
  assert.equal(
    failed.patch.error,
    'Not delivered: Spring Edge reported FAILED (the mobile operator did not deliver it).',
  );
  assert.ok(has(failed.filters, 'eq', 'status', 'sent'), 'a row already settled is left alone');
});

test('a key that keeps failing is not asked about the rest of its rows', async () => {
  const rows = Array.from({ length: 8 }, (_, index) => ({
    id: `r${index}`,
    school_id: 's1',
    provider_ref: `${200 + index}-1`,
  }));
  const { admin, writes } = fakeAdmin(rows);
  let lookups = 0;

  const result = await pollSpringEdgeDelivery(admin, {
    apiKeyFor: async () => 'key-1',
    statusOf: async () => {
      lookups += 1;
      return { status: null, updatedAt: null, error: 'Invalid Credentials or Inactive Account' };
    },
  });

  assert.ok(lookups <= 3 + 3, 'stops shortly after the third refusal, whatever runs in parallel');
  assert.ok(lookups < rows.length);
  assert.equal(result.checked, 0);
  assert.equal(result.unchecked, rows.length);
  assert.equal(writes.length, 0);
});

test('an id Spring Edge does not know costs only its own row', async () => {
  const rows = [
    ...Array.from({ length: 5 }, (_, index) => ({ id: `bad${index}`, school_id: 's1', provider_ref: `9${index}-1` })),
    { id: 'good', school_id: 's1', provider_ref: '100-1' },
  ];
  const { admin, writes } = fakeAdmin(rows);

  const result = await pollSpringEdgeDelivery(admin, {
    apiKeyFor: async () => 'key-1',
    statusOf: async (_key, id) =>
      id === '100-1'
        ? { status: 'FAILED', updatedAt: null, error: null }
        : { status: null, updatedAt: null, error: 'Invalid Message ID' },
  });

  assert.equal(result.unchecked, 5);
  assert.equal(result.failed, 1, 'the row after five unknown ids is still asked about');
  assert.equal(writes.length, 1);
});

test('a delivered row with no time from Spring Edge is stamped with the sweep time', async () => {
  const { admin, writes } = fakeAdmin([{ id: 'a', school_id: 's1', provider_ref: '100-1' }]);
  const now = new Date('2026-12-04T05:03:00Z');
  await pollSpringEdgeDelivery(admin, {
    now,
    apiKeyFor: async () => 'key-1',
    statusOf: async () => ({ status: 'DELIVRD', updatedAt: null, error: null }),
  });
  assert.deepEqual(writes[0].patch, { delivered_at: now.toISOString() });
});

test('nothing to ask about is no work at all', async () => {
  const { admin, writes } = fakeAdmin([]);
  let asked = false;
  const result = await pollSpringEdgeDelivery(admin, {
    apiKeyFor: async () => ((asked = true), 'key-1'),
    statusOf: async () => ((asked = true), { status: 'DELIVRD', updatedAt: null, error: null }),
  });
  assert.deepEqual(result, { checked: 0, delivered: 0, failed: 0, pending: 0, unchecked: 0 });
  assert.equal(asked, false);
  assert.equal(writes.length, 0);
});

/*
 * A refusal of the WORDING is final; the outbox stops at the first one
 * (outbox-drain.ts). Every other refusal can clear by itself and must stay
 * retryable, so it carries no code.
 */
test('only a template refusal is tagged as final', async () => {
  const { sendSpringEdgeSms, SPRINGEDGE_TEMPLATE_MISMATCH } = await import('@/lib/messaging/springedge');
  const send = () => sendSpringEdgeSms({ apiKey: 'key-1', sender: 'EDORBQ', to: '9800000000', body: 'x' });

  stubFetch(200, '{"error":"Invalid Template Match"}');
  const refused = await send();
  assert.equal(refused.ok, false);
  assert.equal(refused.code, SPRINGEDGE_TEMPLATE_MISMATCH);
  assert.equal(refused.error, 'Invalid Template Match', 'the words classifyFailure reads are unchanged');

  for (const body of ['{"error":"Insufficent Funds"}', '{"error":"Invalid Sender ID"}']) {
    stubFetch(200, body);
    const other = await send();
    assert.equal(other.ok, false, body);
    assert.equal(other.code ?? null, null, body);
  }

  stubFetch(200, '{"groupID":129944559,"MessageIDs":"129944559-1","status":"AWAITED-DLR"}');
  const accepted = await send();
  assert.equal(accepted.ok, true);
  assert.equal(accepted.code ?? null, null);
});
