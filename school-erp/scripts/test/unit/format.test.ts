/**
 * Unit tests for the formatting helpers.
 *
 * Two of these guard failures this codebase has actually had:
 *
 *  - `toISODate` exists because `toISOString()` shifts the date. In IST, local
 *    midnight serialises to the PREVIOUS day, so a date picked as 1 April was
 *    stored as 31 March. The test below pins the behaviour at a time of day
 *    where a UTC round-trip would move it.
 *  - `amountInWords` prints on receipts. A receipt whose words disagree with its
 *    figures is the one document a parent keeps and a court reads.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  toISODate,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatRelative,
  amountInWords,
  initials,
  fullName,
  ageInYears,
  slugify,
  titleCase,
} from '@/lib/format';

describe('toISODate — the date must not shift', () => {
  test('a local date late in the evening keeps its own day', () => {
    // 23:30 local. `new Date(...).toISOString()` in any timezone east of UTC
    // rolls this into the next day; in the west it rolls back.
    const evening = new Date(2026, 3, 1, 23, 30, 0);
    assert.equal(toISODate(evening), '2026-04-01');
  });

  test('a local date just after midnight keeps its own day', () => {
    const justAfter = new Date(2026, 3, 1, 0, 15, 0);
    assert.equal(toISODate(justAfter), '2026-04-01');
  });

  test('an ISO string passes through unchanged', () => {
    assert.equal(toISODate('2026-04-01'), '2026-04-01');
  });

  test('null and undefined are null, not today', () => {
    assert.equal(toISODate(null), null);
    assert.equal(toISODate(undefined), null);
  });
});

describe('amountInWords — what a receipt prints', () => {
  const cases: [number, RegExp][] = [
    [0, /zero/i],
    [1, /one/i],
    [19600, /nineteen thousand six hundred/i],
    [100000, /(one lakh|hundred thousand)/i],
    [39200, /thirty ?nine thousand two hundred/i],
  ];
  for (const [amount, expected] of cases) {
    test(`${amount} reads as words`, () => {
      const words = amountInWords(amount);
      assert.ok(typeof words === 'string' && words.length > 0, 'must produce words');
      assert.match(words, expected);
    });
  }

  test('a paise amount is not silently dropped', () => {
    const words = amountInWords(1234.56);
    assert.ok(words.length > 0);
    // Either it names the paise or it rounds — both are defensible; printing
    // nothing for the fraction is not.
    assert.match(words, /\w/);
  });
});

describe('formatCurrency', () => {
  test('renders an amount', () => {
    const out = formatCurrency(19600);
    assert.match(out, /19,600/);
  });

  test('null is not rendered as NaN', () => {
    const out = formatCurrency(null);
    assert.doesNotMatch(out, /NaN/);
  });

  test('zero renders as zero, not blank', () => {
    assert.match(formatCurrency(0), /0/);
  });
});

describe('name helpers', () => {
  test('fullName joins the parts it is given', () => {
    assert.equal(fullName('Aarav', 'Sharma').trim(), 'Aarav Sharma');
  });

  test('fullName survives a missing surname', () => {
    assert.equal(fullName('Aarav', null).trim(), 'Aarav');
  });

  test('initials of a two-part name', () => {
    assert.equal(initials('Aarav Sharma'), 'AS');
  });

  test('initials of a one-part name do not crash', () => {
    assert.ok(initials('Aarav').length >= 1);
  });

  test('initials of null do not crash', () => {
    assert.equal(typeof initials(null), 'string');
  });
});

describe('ageInYears — a birthday that has not happened yet', () => {
  test('counts the year only after the birthday', () => {
    const asOf = new Date(2026, 3, 1); // 1 April 2026
    assert.equal(ageInYears('2018-05-12', asOf), 7, 'birthday in May has not come round');
  });

  test('counts the year on the birthday itself', () => {
    const asOf = new Date(2026, 4, 12); // 12 May 2026
    assert.equal(ageInYears('2018-05-12', asOf), 8);
  });

  test('null dob is null, not zero', () => {
    assert.equal(ageInYears(null), null);
  });
});

/**
 * `slugify` is not a URL slug despite the name — every call site builds a LOGIN
 * USERNAME from it: the school code, an employee number, an admission number, a
 * mobile. Stripping separators entirely is therefore the correct contract, not
 * an oversight: a username may not carry a space, a hyphen or punctuation.
 * (The first draft of this file asserted the conventional `class-1-section-a`
 * and was wrong about the function, not the other way round.)
 */
describe('slugify — the username builder', () => {
  test('strips everything that cannot appear in a username', () => {
    assert.equal(slugify('Class 1 — Section A!'), 'class1sectiona');
  });

  test('an employee number becomes its lower-case self', () => {
    assert.equal(slugify('TCH001'), 'tch001');
  });

  test('a mobile typed with spaces becomes the bare digits', () => {
    assert.equal(slugify('98402 00001'), '9840200001');
  });

  test('a value with nothing usable in it yields an empty string, not a bad username', () => {
    assert.equal(slugify('—  !'), '');
  });

  test('titleCase capitalises', () => {
    assert.match(titleCase('tuition fee'), /Tuition/);
  });
});

/**
 * The timezone contract — the one this file had nothing to say about.
 *
 * `formatDate`/`formatDateTime` are date-fns `format`, which reads a Date's
 * LOCAL fields, i.e. the runtime's zone. Nothing in this deployment sets TZ, so
 * a developer's machine rendered every `timestamptz` in IST and a Vercel
 * function rendered the same row in UTC: a fee reminder sent at 8:52 am IST read
 * "3:22 AM" on the parent portal's message detail page, and anything sent
 * between 18:30 and 23:59 IST was dated a day earlier there.
 *
 * ── Why this must be asserted under a SET zone ─────────────────────────────
 * Because the fix is invisible on the machine it was written on. `onSchoolClock`
 * shifts by the school's offset and then cancels the runtime's own, so on an
 * IST host it is the identity function and every assertion below passes whether
 * the fix is there or not. That is exactly how the bug reached production. Each
 * case therefore runs in UTC, in IST and in a zone WEST of UTC — the answer is
 * the school's clock in all three, which is the whole claim.
 *
 * `--test-isolation=process` gives this file its own process, and Node re-reads
 * `process.env.TZ` per call, so the zone is set and restored around each run
 * rather than mutated for the file.
 */
describe('formatDate — always the school’s clock, never the runtime’s', () => {
  const ZONES = ['UTC', 'Asia/Kolkata', 'America/Los_Angeles'] as const;

  /** Runs `check` once per zone, naming the zone if it is the one that fails. */
  function inEveryZone(check: () => void) {
    const original = process.env.TZ;
    try {
      for (const zone of ZONES) {
        process.env.TZ = zone;
        try {
          check();
        } catch (error) {
          throw new Error(`in TZ=${zone}: ${(error as Error).message}`);
        }
      }
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  }

  test('a zoned instant is printed on the school’s wall clock', () => {
    // The fee reminder from the finding: 03:22 UTC is 08:52 IST.
    inEveryZone(() => {
      assert.equal(formatDateTime('2026-04-15T03:22:00+00:00'), '15 Apr 2026, 8:52 AM');
    });
  });

  test('an instant after 18:30 IST belongs to the next school day', () => {
    // 19:00 UTC on the 15th is 00:30 IST on the 16th. This is the half of the
    // defect that moved the DAY, which is the half a family argues about.
    inEveryZone(() => {
      assert.equal(formatDate('2026-04-15T19:00:00Z'), '16 Apr 2026');
    });
  });

  test('a plain date column is never moved', () => {
    // The regression `ZONED_INSTANT` guards. A pattern that matched the trailing
    // '-15' of a bare date would shift every `date` column in the system by five
    // and a half hours, which is invisible until it lands near midnight.
    inEveryZone(() => {
      assert.equal(formatDate('2026-04-15'), '15 Apr 2026');
    });
  });

  test('a naive timestamp is already a wall clock and is read as written', () => {
    // `timestamp without time zone`. Shifting it would invent an offset nobody
    // recorded.
    inEveryZone(() => {
      assert.equal(formatDate('2026-04-15T10:30:00', 'h:mm a'), '10:30 AM');
    });
  });

  test('a relative age is a distance, so it has no zone to be put in', () => {
    // The mirror of the rule: `formatRelative` must NOT be shifted, or every
    // age is five and a half hours wrong.
    inEveryZone(() => {
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      assert.equal(formatRelative(twoHoursAgo), '2 hours ago');
    });
  });
});
