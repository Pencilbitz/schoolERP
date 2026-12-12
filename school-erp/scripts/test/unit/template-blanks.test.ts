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

const { countDltBlanks, fillBlanks, findBlanks, matchesRegistered } = await import(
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

/*
 * The wording check (0638). A registered template picked in the composer may
 * have its blanks filled and nothing else changed, or the operator refuses it.
 */
const HOLIDAY = 'Dear Parent, {#var#} will be a holiday due to {#var#}. - EDORBQ';

test('filling the blanks keeps the registered wording', () => {
  assert.equal(
    matchesRegistered(HOLIDAY, 'Dear Parent, 25 Dec will be a holiday due to Christmas. - EDORBQ'),
    true,
  );
  // An unfilled blank still matches: the blank check is a different question.
  assert.equal(matchesRegistered(HOLIDAY, HOLIDAY), true);
  // A personalise token in a blank is fine; it is replaced per recipient later.
  assert.equal(
    matchesRegistered(HOLIDAY, 'Dear Parent, {{date}} will be a holiday due to rain. - EDORBQ'),
    true,
  );
});

test('changing a word outside the blanks breaks the match', () => {
  assert.equal(
    matchesRegistered(HOLIDAY, 'Dear Parents, 25 Dec will be a holiday due to Christmas. - EDORBQ'),
    false,
  );
  assert.equal(
    matchesRegistered(HOLIDAY, 'Dear Parent, 25 Dec will be a holiday due to Christmas.'),
    false,
  );
});

test('a blank carries at most thirty characters', () => {
  const thirty = 'x'.repeat(30);
  const thirtyOne = 'x'.repeat(31);
  assert.equal(
    matchesRegistered(HOLIDAY, `Dear Parent, ${thirty} will be a holiday due to rain. - EDORBQ`),
    true,
  );
  assert.equal(
    matchesRegistered(HOLIDAY, `Dear Parent, ${thirtyOne} will be a holiday due to rain. - EDORBQ`),
    false,
  );
});

test('line breaks and doubled spaces are not a change of wording', () => {
  assert.equal(
    matchesRegistered(
      'Dear Parent,\r\n{#var#} is a holiday.',
      'Dear Parent,  Monday   is a holiday.\n',
    ),
    true,
  );
});

test('characters that mean something to a regular expression are matched literally', () => {
  const registered = 'Fee (Term {#var#}) of Rs.{#numeric#}* due? [Pay now]';
  assert.equal(matchesRegistered(registered, 'Fee (Term 2) of Rs.4500* due? [Pay now]'), true);
  assert.equal(matchesRegistered(registered, 'Fee (Term 2) of Rs 4500* due? [Pay now]'), false);
});
