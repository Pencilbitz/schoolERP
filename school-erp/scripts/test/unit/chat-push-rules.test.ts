/**
 * Who a chat push reaches, and what it says.
 *
 * The mute rule is the one that matters most: a thread somebody quietened that
 * still buzzes their phone makes the control a lie, and the app's in-app banner
 * already applies the same rule (`_chatIsQuiet`), so the two must agree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { chatLinkFor, chatPushAudience, chatPushText } from '@/features/chat/push-rules';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';

const state = (profile_id: string, notification_preference: string | null, muted = false) => ({
  profile_id,
  muted,
  notification_preference,
});

test('nobody has a state row: everybody is told', () => {
  assert.deepEqual(chatPushAudience([A, B], [], 'hello'), [A, B]);
});

test('muted hears nothing, even when named', () => {
  const body = `@[Asha](${A}) see this`;
  assert.deepEqual(chatPushAudience([A, B], [state(A, 'muted')], body), [B]);
});

test('mentions-only hears a message that names them, and no other', () => {
  const states = [state(A, 'mentions'), state(B, 'mentions')];
  assert.deepEqual(chatPushAudience([A, B, C], states, `@[Asha](${A}) see this`), [A, C]);
  assert.deepEqual(chatPushAudience([A, B, C], states, 'no names here'), [C]);
});

test('a row from before 0163 reads its old muted boolean', () => {
  assert.deepEqual(chatPushAudience([A, B], [state(A, null, true)], 'hi'), [B]);
});

test('a one-to-one thread is titled by the sender', () => {
  assert.deepEqual(
    chatPushText({ isGroup: false, groupName: null, senderName: 'Ms Rao', body: 'Homework is on p. 12', attachmentMime: null }),
    { title: 'Ms Rao', body: 'Homework is on p. 12' },
  );
});

test('a group is titled by the group, with the sender in the line', () => {
  assert.deepEqual(
    chatPushText({ isGroup: true, groupName: 'Class 5B', senderName: 'Ms Rao', body: 'Trip tomorrow', attachmentMime: null }),
    { title: 'Class 5B', body: 'Ms Rao: Trip tomorrow' },
  );
});

test('mention tokens never reach the lock screen as markup', () => {
  const { body } = chatPushText({
    isGroup: false,
    groupName: null,
    senderName: 'Ms Rao',
    body: `@[Asha Verma](${A}) please reply`,
    attachmentMime: null,
  });
  assert.equal(body, '@Asha Verma please reply');
});

test('a message with no text says what it carries', () => {
  const text = (attachmentMime: string | null) =>
    chatPushText({ isGroup: false, groupName: null, senderName: 'X', body: null, attachmentMime }).body;
  assert.equal(text('audio/aac'), '🎤 Voice message');
  assert.equal(text('image/jpeg'), '📷 Photo');
  assert.equal(text('application/pdf'), '📎 Attachment');
  assert.equal(text(null), '📎 Attachment');
});

test('a long message is cut to a notification line', () => {
  const { body } = chatPushText({ isGroup: false, groupName: null, senderName: 'X', body: 'a'.repeat(500), attachmentMime: null });
  assert.equal(body.length, 140);
  assert.ok(body.endsWith('…'));
});

test('a tap lands in the reader’s own shell', () => {
  assert.equal(chatLinkFor('parent'), '/parent/chat');
  assert.equal(chatLinkFor('student'), '/my/chat');
  assert.equal(chatLinkFor('teacher'), '/chat');
  assert.equal(chatLinkFor(null), '/chat');
});
