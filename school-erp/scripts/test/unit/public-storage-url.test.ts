/**
 * Unit tests for `@/lib/storage/public` — the crest that broke when the
 * database moved projects.
 *
 * The first case is the real row: DEMO's `logo_url` named the deleted Sydney
 * project, whose hostname no longer resolves, while the file sat at the same
 * path in Mumbai. Whatever the column holds — that dead address, a fresh path,
 * or a URL on the current host — the crest must come out on the current host.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { publicStorageUrl, storagePathOf } from '@/lib/storage/public';

const MUMBAI = 'https://qyjgjphpeghjnsqvmqzj.supabase.co';
const PATH = '823f00d4-8f79-40c7-bcf2-837285bd0b6e/logo-1787941154050.png';
const LIVE = `${MUMBAI}/storage/v1/object/public/logos/${PATH}`;
const SYDNEY = `https://rrneclaoyisuawnbklqi.supabase.co/storage/v1/object/public/logos/${PATH}`;

describe('publicStorageUrl', () => {
  test('a URL on a deleted project is re-addressed to the current one', () => {
    assert.equal(publicStorageUrl('logos', SYDNEY, MUMBAI), LIVE);
  });

  test('a stored path is addressed on the current project', () => {
    assert.equal(publicStorageUrl('logos', PATH, MUMBAI), LIVE);
  });

  test('a URL already on the current project comes back the same', () => {
    assert.equal(publicStorageUrl('logos', LIVE, MUMBAI), LIVE);
  });

  test('resolving twice is the same as resolving once', () => {
    const once = publicStorageUrl('logos', PATH, MUMBAI);
    assert.equal(publicStorageUrl('logos', once, MUMBAI), once);
  });

  test('nothing stored is null, not an address', () => {
    assert.equal(publicStorageUrl('logos', null, MUMBAI), null);
    assert.equal(publicStorageUrl('logos', undefined, MUMBAI), null);
    assert.equal(publicStorageUrl('logos', '   ', MUMBAI), null);
  });

  test('a link that is not a logos object is handed back as stored', () => {
    const cdn = 'https://cdn.example.org/crest.png';
    assert.equal(publicStorageUrl('logos', cdn, MUMBAI), cdn);
    const otherBucket = `${MUMBAI}/storage/v1/object/public/avatars/x.png`;
    assert.equal(publicStorageUrl('logos', otherBucket, MUMBAI), otherBucket);
  });

  test('a trailing slash on the project URL does not double up', () => {
    assert.equal(publicStorageUrl('logos', PATH, `${MUMBAI}/`), LIVE);
  });

  test('awkward characters in a path survive the round trip', () => {
    const odd = 'school/logo 1#a.png';
    const url = publicStorageUrl('logos', odd, MUMBAI);
    assert.equal(url, `${MUMBAI}/storage/v1/object/public/logos/school/logo%201%23a.png`);
    assert.equal(storagePathOf('logos', url), odd);
  });

  // '' rather than undefined: an explicit undefined takes the default, which is
  // whatever `.env.local` the suite happened to load.
  test('with no project configured, a path cannot be addressed', () => {
    assert.equal(publicStorageUrl('logos', PATH, ''), null);
    assert.equal(publicStorageUrl('logos', SYDNEY, ''), SYDNEY);
  });
});

describe('storagePathOf', () => {
  test('reduces a public-object URL on any host to its path', () => {
    assert.equal(storagePathOf('logos', SYDNEY), PATH);
    assert.equal(storagePathOf('logos', LIVE), PATH);
  });

  test('a bare path is the path, without a leading slash', () => {
    assert.equal(storagePathOf('logos', PATH), PATH);
    assert.equal(storagePathOf('logos', `/${PATH}`), PATH);
  });

  test('a URL outside the bucket names no path', () => {
    assert.equal(storagePathOf('logos', 'https://cdn.example.org/crest.png'), null);
    assert.equal(storagePathOf('logos', `${MUMBAI}/storage/v1/object/public/logos/`), null);
  });
});
