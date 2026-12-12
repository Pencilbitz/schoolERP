/**
 * The key a drain remembers a campaign's files under.
 *
 * The outbox turns one campaign into one row per recipient (0480), so four
 * hundred parents name the same 2 MB circular four hundred times. The drain
 * downloads a set once per pass and keys it with `attachmentKey`.
 *
 * Both ways of getting this wrong are silent. Too STRICT and the cache misses,
 * nothing breaks, and the queue quietly pulls eight hundred megabytes out of
 * storage for one campaign — the exact arithmetic `attachments.ts` exists to
 * avoid. Too LOOSE and two different campaigns collide on one entry, and a
 * parent is sent a file from somebody else's message. Neither shows up in a
 * count, so the rules are pinned here.
 */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { attachmentKey } from '@/features/communication/attachment-key';

test('no files is the empty key', () => {
  assert.equal(attachmentKey([]), '');
});

test('the same paths in a different order share one key', () => {
  const a = attachmentKey([{ path: 'demo/circular.pdf' }, { path: 'demo/form.pdf' }]);
  const b = attachmentKey([{ path: 'demo/form.pdf' }, { path: 'demo/circular.pdf' }]);
  assert.equal(a, b);
});

test('different paths do not', () => {
  const a = attachmentKey([{ path: 'demo/circular.pdf' }]);
  const b = attachmentKey([{ path: 'demo/circular-2.pdf' }]);
  assert.notEqual(a, b);
});

test('a subset is not the same as the whole set', () => {
  const one = attachmentKey([{ path: 'a.pdf' }]);
  const two = attachmentKey([{ path: 'a.pdf' }, { path: 'b.pdf' }]);
  assert.notEqual(one, two);
});

/**
 * The collision that would actually reach a parent.
 *
 * With a comma separator, `['a,b']` and `['a', 'b']` are both `"a,b"` — one
 * campaign attaching a file whose name contains a comma would share a cache
 * entry with a different campaign attaching two files. A newline cannot appear
 * in a Supabase Storage key, so it cannot be forged from inside a path.
 */
test('a comma inside a path cannot forge another list', () => {
  const oneFileWithAComma = attachmentKey([{ path: 'demo/fees,2026.pdf' }]);
  const twoFiles = attachmentKey([{ path: 'demo/fees' }, { path: '2026.pdf' }]);
  assert.notEqual(oneFileWithAComma, twoFiles);
});

test('the key is stable for the same list', () => {
  const list = [{ path: 'x/1.pdf' }, { path: 'x/2.pdf' }];
  assert.equal(attachmentKey(list), attachmentKey(list));
});

/** The caller passes rows straight from the database, labels and all. */
test('only the path decides — name, size and type are ignored', () => {
  // Assigned first, because a literal handed straight to a parameter is
  // excess-property checked and these labels are exactly what a real row carries.
  const labelled = { path: 'x/1.pdf', name: 'Circular.pdf', size: 10, type: 'application/pdf' };
  const relabelled = { path: 'x/1.pdf', name: 'Renamed.pdf', size: 999, type: 'text/plain' };
  assert.equal(attachmentKey([labelled]), attachmentKey([relabelled]));
});

/** Sorting must not mutate the caller's array — it is the row's own list. */
test('the input list is left alone', () => {
  const list = [{ path: 'b.pdf' }, { path: 'a.pdf' }];
  attachmentKey(list);
  assert.deepEqual(
    list.map((f) => f.path),
    ['b.pdf', 'a.pdf'],
  );
});
