/**
 * The server-side Supabase `fetch` retries ONCE, and only where repeating the
 * request cannot write anything twice. See `src/lib/supabase/resilient-fetch.ts`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createResilientFetch } from '@/lib/supabase/resilient-fetch';

/** What Node's fetch throws: a bare TypeError, the real reason on `cause`. */
function fetchFailed(code: string | string[]): TypeError {
  const cause = Array.isArray(code)
    ? Object.assign(new AggregateError(code.map((c) => Object.assign(new Error(c), { code: c }))), {})
    : Object.assign(new Error(code), { code });
  return Object.assign(new TypeError('fetch failed'), { cause });
}

/** A fake transport that fails with the given errors in turn, then answers 200. */
function transport(...failures: unknown[]) {
  const calls: { input: unknown; init?: RequestInit }[] = [];
  const base = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ input, init });
    const failure = failures.shift();
    if (failure) throw failure;
    return new Response('ok', { status: 200 });
  }) as typeof fetch;
  const resilient = createResilientFetch(base, async () => {});
  return { calls, resilient };
}

const URL_RPC = 'https://example.supabase.co/rest/v1/rpc/my_page_session';
const URL_TABLE = 'https://example.supabase.co/rest/v1/students?select=*';

test('an answer passes straight through, with no second call', async () => {
  const { calls, resilient } = transport();
  const response = await resilient(URL_TABLE);
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
});

test('a POST whose connection never opened is sent once more', async () => {
  const { calls, resilient } = transport(fetchFailed('UND_ERR_CONNECT_TIMEOUT'));
  const response = await resilient(URL_RPC, { method: 'POST', body: '{}' });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
});

test('a failed DNS lookup is retried for a write too', async () => {
  const { calls, resilient } = transport(fetchFailed('EAI_AGAIN'));
  await resilient(URL_TABLE, { method: 'PATCH', body: '{}' });
  assert.equal(calls.length, 2);
});

test('every address refused (happy-eyeballs AggregateError) counts as never connected', async () => {
  const { calls, resilient } = transport(fetchFailed(['ETIMEDOUT', 'ECONNREFUSED']));
  await resilient(URL_RPC, { method: 'POST', body: '{}' });
  assert.equal(calls.length, 2);
});

test('a GET is retried whatever broke, because it changes nothing', async () => {
  const { calls, resilient } = transport(fetchFailed('UND_ERR_SOCKET'));
  await resilient(URL_TABLE);
  assert.equal(calls.length, 2);
});

test('a POST that broke AFTER connecting is not repeated — it may have landed', async () => {
  const { calls, resilient } = transport(fetchFailed('UND_ERR_SOCKET'));
  await assert.rejects(resilient(URL_RPC, { method: 'POST', body: '{}' }), /fetch failed/);
  assert.equal(calls.length, 1);
});

test('a reset connection on a DELETE is not repeated either', async () => {
  const { calls, resilient } = transport(fetchFailed('ECONNRESET'));
  await assert.rejects(resilient(URL_TABLE, { method: 'DELETE' }), /fetch failed/);
  assert.equal(calls.length, 1);
});

test('one retry, not a loop: a second failure is the answer', async () => {
  const { calls, resilient } = transport(
    fetchFailed('UND_ERR_CONNECT_TIMEOUT'),
    fetchFailed('UND_ERR_CONNECT_TIMEOUT'),
  );
  await assert.rejects(resilient(URL_RPC, { method: 'POST', body: '{}' }), /fetch failed/);
  assert.equal(calls.length, 2);
});

test('a request the caller aborted is not retried', async () => {
  const controller = new AbortController();
  controller.abort();
  const { calls, resilient } = transport(fetchFailed('ECONNREFUSED'));
  await assert.rejects(resilient(URL_TABLE, { signal: controller.signal }), /fetch failed/);
  assert.equal(calls.length, 1);
});

test('a streamed body cannot be sent twice, so it is not', async () => {
  const body = new ReadableStream({ start: (c) => c.close() });
  const { calls, resilient } = transport(fetchFailed('ECONNREFUSED'));
  await assert.rejects(
    resilient(URL_TABLE, { method: 'POST', body, duplex: 'half' } as RequestInit),
    /fetch failed/,
  );
  assert.equal(calls.length, 1);
});

test('an error that is not a transport failure is left alone', async () => {
  const { calls, resilient } = transport(new TypeError('Invalid URL'));
  await assert.rejects(resilient(URL_TABLE), /Invalid URL/);
  assert.equal(calls.length, 1);
});
