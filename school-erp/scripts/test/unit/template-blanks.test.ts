/**
 * A template's blanks: what the composer asks the sender to replace, and what
 * the send path refuses to put out with the braces still in.
 *
 * The cases that matter are the ones a parent would otherwise read: a DLT
 * `{#var#}` sent as typed, and an alert's `{{amount}}` that `personalise`
 * cannot answer. A token it CAN answer is not a blank — it is the answer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const { countDltBlanks, fillBlanks, findBlanks } = await import(
  '@/features/communication/blanks'
);

const KNOWN = new Set(['name', 'student', 'class', 'school', 'date']);

test('DLT blanks and unanswerable tokens are found in reading order', () => {
  const body = 'Dear {{name}}, {#var#} is due for {{amount}} as on {#numeric#}. - {{school}}';
  const blanks = findBlanks(body, 'body', KNOWN);
  assert.deepEqual(
    blanks.map((blank) => [blank.text, blank.kind]),
    [
      ['{#var#}', 'dlt'],
      ['{{amount}}', 'token'],
      ['{#numeric#}', 'dlt'],
    ],
  );
  for (const blank of blanks) assert.equal(body.slice(blank.start, blank.end), blank.text);
});

test('a token personalise fills is not a blank, whatever its case or spacing', () => {
  assert.deepEqual(findBlanks('Hello {{ Student }} of {{CLASS}}', 'body', KNOWN), []);
});

test('filling replaces each blank with its own value and leaves empty ones alone', () => {
  const body = 'Dear Parent, {#var#} is due for {#var#} as on {#var#}.';
  const blanks = findBlanks(body, 'body', KNOWN);
  assert.equal(
    fillBlanks(body, blanks, ['Term 2 fee', '{{student}}', '']),
    'Dear Parent, Term 2 fee is due for {{student}} as on {#var#}.',
  );
});

test('the server counts DLT blanks across subject and body, and nothing else', () => {
  assert.equal(countDltBlanks('Fee {#var#}', 'Dear {#var#}, {{amount}} due {#url#}', null), 3);
  assert.equal(countDltBlanks('Half day', 'Dear {{name}}, school closes at noon.'), 0);
});
