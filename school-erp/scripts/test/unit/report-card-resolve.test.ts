/**
 * Which report card prints — the one rule, pinned down.
 *
 * ── Why this is tested and the rest of the mapping screen is not ──────────
 * `resolveCard()` decides what a family receives. It is read by seven call
 * sites across the exam module — the print path, the publish sweep, the result
 * run builder, the wizard's card step, the mapping board — and all seven feed
 * it the same shape. A mistake here is not a broken screen: it is a child
 * handed somebody else's layout, discovered by a parent.
 *
 * 0575 changed it from "this card is pinned to ONE assessment" to "this card
 * serves a SET of them", which is exactly the kind of generalisation that
 * silently widens something. The property that makes it safe to roll out
 * across seven callers one at a time is asserted first and by name: a
 * single-member set must score identically to the scalar it replaced, and a
 * caller that has not been given the new rows at all must behave the way it
 * did yesterday.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveCard, type CardCandidate } from '@/features/templates/report-card-resolve';

const EXAM_A = 'exam-a';
const EXAM_B = 'exam-b';
const TERM_1 = 'term-1';
const TERM_2 = 'term-2';
const CLASS_5 = 'class-5';

const card = (over: Partial<CardCandidate> & { id: string }): CardCandidate => ({
  name: over.id,
  html: '<p>a design</p>',
  term_id: null,
  exam_id: null,
  ...over,
});

/** No class mapping anywhere — every card serves every class. */
const noClasses = new Map<string, Set<string>>();

const winner = (candidates: CardCandidate[], options: Parameters<typeof resolveCard>[1]) =>
  resolveCard(candidates, options).card?.id ?? null;

test('a design with no claims at all serves every assessment', () => {
  const general = card({ id: 'general' });
  assert.equal(
    winner([general], { examId: EXAM_A, examTermId: TERM_1, classesOfTemplate: noClasses }),
    'general',
  );
  assert.equal(
    winner([general], { examId: EXAM_B, examTermId: TERM_2, classesOfTemplate: noClasses }),
    'general',
  );
});

test('a one-member set scores exactly as the scalar it replaced', () => {
  /*
    The safety property of 0575. If these two ever disagree, a caller that has
    been migrated resolves differently from one that has not — which is seven
    call sites quietly printing two different cards for one child.
  */
  const cases: { label: string; scalar: CardCandidate; set: CardCandidate }[] = [
    {
      label: 'pinned to this assessment',
      scalar: card({ id: 'x', exam_id: EXAM_A }),
      set: card({ id: 'x', examIds: [EXAM_A] }),
    },
    {
      label: 'pinned to another assessment',
      scalar: card({ id: 'x', exam_id: EXAM_B }),
      set: card({ id: 'x', examIds: [EXAM_B] }),
    },
    {
      label: "this term's card",
      scalar: card({ id: 'x', term_id: TERM_1 }),
      set: card({ id: 'x', termIds: [TERM_1] }),
    },
    {
      label: "another term's card",
      scalar: card({ id: 'x', term_id: TERM_2 }),
      set: card({ id: 'x', termIds: [TERM_2] }),
    },
  ];

  for (const { label, scalar, set } of cases) {
    const options = { examId: EXAM_A, examTermId: TERM_1, classesOfTemplate: noClasses };
    const bare = resolveCard([scalar], options);
    const listed = resolveCard([set], options);
    assert.deepEqual(
      { card: listed.card?.id ?? null, score: listed.score, reason: listed.reason },
      { card: bare.card?.id ?? null, score: bare.score, reason: bare.reason },
      `${label}: the set and the scalar disagree`,
    );
  }
});

test('a design serving several assessments wins on any of them', () => {
  // The whole point of 0575: one design across the three unit tests, instead
  // of three copies of it that drift.
  const unitTests = card({ id: 'unit-tests', examIds: [EXAM_A, EXAM_B] });
  const general = card({ id: 'general' });

  for (const examId of [EXAM_A, EXAM_B]) {
    assert.equal(
      winner([general, unitTests], { examId, examTermId: TERM_1, classesOfTemplate: noClasses }),
      'unit-tests',
      `${examId} should reach the card that names it`,
    );
  }

  // And loses on one it does not name, where the general card takes over.
  assert.equal(
    winner([general, unitTests], {
      examId: 'exam-c',
      examTermId: TERM_1,
      classesOfTemplate: noClasses,
    }),
    'general',
  );
});

test('a design naming assessments is DROPPED for one it does not name', () => {
  // Not merely outscored — dropped. A card pinned elsewhere must never be the
  // fallback, or pinning a card to the Annual would quietly make it the
  // school's general card whenever nothing else matched.
  const pinned = card({ id: 'pinned', examIds: [EXAM_A] });
  const resolution = resolveCard([pinned], {
    examId: EXAM_B,
    examTermId: TERM_1,
    classesOfTemplate: noClasses,
  });
  assert.equal(resolution.card, null);
  assert.equal(resolution.reason, 'none');
});

test('several terms behave the same way as several assessments', () => {
  const twoTerms = card({ id: 'two-terms', termIds: [TERM_1, TERM_2] });
  const general = card({ id: 'general' });

  for (const examTermId of [TERM_1, TERM_2]) {
    assert.equal(
      winner([general, twoTerms], { examId: EXAM_A, examTermId, classesOfTemplate: noClasses }),
      'two-terms',
    );
  }
  assert.equal(
    winner([general, twoTerms], {
      examId: EXAM_A,
      examTermId: 'term-3',
      classesOfTemplate: noClasses,
    }),
    'general',
  );
});

test('an assessment beats a term, and a term beats the general card', () => {
  // The ordering every mapping screen explains, unchanged by 0575.
  const general = card({ id: 'general' });
  const termCard = card({ id: 'term', termIds: [TERM_1] });
  const examCard = card({ id: 'exam', examIds: [EXAM_A] });

  const options = { examId: EXAM_A, examTermId: TERM_1, classesOfTemplate: noClasses };
  assert.equal(winner([general, termCard, examCard], options), 'exam');
  assert.equal(winner([general, termCard], options), 'term');
  assert.equal(winner([general], options), 'general');

  assert.equal(resolveCard([general, termCard, examCard], options).reason, 'pinned-to-exam');
  assert.equal(resolveCard([general, termCard], options).reason, 'term-card');
  assert.equal(resolveCard([general], options).reason, 'general');
});

test('an empty set means every, exactly as no set does', () => {
  const explicitlyEmpty = card({ id: 'empty', termIds: [], examIds: [] });
  assert.equal(
    winner([explicitlyEmpty], { examId: EXAM_A, examTermId: TERM_1, classesOfTemplate: noClasses }),
    'empty',
  );
  assert.equal(
    winner([explicitlyEmpty], { examId: EXAM_B, examTermId: TERM_2, classesOfTemplate: noClasses }),
    'empty',
  );
});

test('the class mapping still narrows, and a card with no design never wins', () => {
  const classes = new Map([['mine', new Set([CLASS_5])]]);
  const mine = card({ id: 'mine' });
  const general = card({ id: 'general' });

  assert.equal(
    winner([general, mine], {
      examId: EXAM_A,
      examTermId: TERM_1,
      classId: CLASS_5,
      classesOfTemplate: classes,
    }),
    'mine',
    'the card naming this class should beat the general one',
  );

  // Another class cannot reach it at all.
  assert.equal(
    winner([general, mine], {
      examId: EXAM_A,
      examTermId: TERM_1,
      classId: 'class-9',
      classesOfTemplate: classes,
    }),
    'general',
  );

  // And an undrawn card is never a candidate, however well it would score.
  const blank = card({ id: 'blank', html: '   ', examIds: [EXAM_A] });
  assert.equal(
    winner([blank, general], {
      examId: EXAM_A,
      examTermId: TERM_1,
      classesOfTemplate: noClasses,
    }),
    'general',
  );
});

test('a set and a stale scalar on one row: the set is the truth', () => {
  /*
    The row 0575 leaves behind: the scalar mirrors the FIRST member, and the
    set is authoritative. A reader given both must follow the set, or a design
    serving three assessments would resolve for only the first.
  */
  const both = card({ id: 'both', exam_id: EXAM_A, examIds: [EXAM_A, EXAM_B] });
  assert.equal(
    winner([both], { examId: EXAM_B, examTermId: TERM_1, classesOfTemplate: noClasses }),
    'both',
    'the second member of the set must resolve even though the scalar names the first',
  );
});
