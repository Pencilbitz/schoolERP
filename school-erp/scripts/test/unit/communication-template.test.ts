/** A message template can be for several channels and several audiences. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  communicationTemplateSchema,
  templateAudiences,
  templateChannels,
} from '../../../src/features/communication/schema.ts';

const base = { name: 'Half-day', title: 'School closes at noon', body: 'Please collect.' };
const errors = (over: object) => {
  const parsed = communicationTemplateSchema.safeParse({ ...base, ...over });
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path[0]);
};

test('several channels and audiences are kept in the order given', () => {
  const parsed = communicationTemplateSchema.parse({
    ...base,
    channels: ['notice', 'email'],
    audiences: ['parents', 'staff'],
  });
  assert.deepEqual(parsed.channels, ['notice', 'email']);
  assert.deepEqual(parsed.audiences, ['parents', 'staff']);
});

test('at least one of each is asked for', () => {
  assert.deepEqual(errors({ channels: [], audiences: ['all'] }), ['channels']);
  assert.deepEqual(errors({ channels: ['email'], audiences: [] }), ['audiences']);
});

test('the whole school stands alone', () => {
  assert.deepEqual(errors({ channels: ['email'], audiences: ['all'] }), []);
  assert.deepEqual(errors({ channels: ['email'], audiences: ['all', 'staff'] }), ['audiences']);
});

test('a withdrawn channel is refused', () => {
  assert.deepEqual(errors({ channels: ['email', 'sms'], audiences: ['all'] }), ['channels']);
});

test('a row from before 0728 still has its one channel and audience', () => {
  assert.deepEqual(templateChannels({ channel: 'email' }), ['email']);
  assert.deepEqual(templateChannels({ channel: 'email', channels: [] }), ['email']);
  assert.deepEqual(templateChannels({ channel: 'push', channels: ['push', 'email'] }), ['push', 'email']);
  assert.deepEqual(templateAudiences({ audience: 'parents' }), ['parents']);
});
