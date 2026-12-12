/**
 * What leaves this application on its way to GlitchTip, and what is dropped.
 *
 * `beforeSend` is the last gate before an event goes to a server, and it is the
 * one piece of 0604 whose mistakes are invisible from the inside: too strict and
 * the issue list is empty while everybody believes reporting works; too loose
 * and a parent's mobile number is sitting in an issue title. Neither shows up
 * in a type check and neither shows up in a screenshot.
 *
 * Three things are pinned here.
 *
 *  1. The two refusal classes are DROPPED. `EXPECTED_CODES` is what makes
 *     reporting from ~1,100 call sites survivable — a clerk typing a duplicate
 *     class name raises 23505 sixty times a day — and `redirect()` does its job
 *     by throwing, so every year switch and post-save bounce in the application
 *     arrives here looking like an exception.
 *  2. Email and phone are MASKED, in the message, the exception value and the
 *     breadcrumb trail. A stack from this codebase quotes row data.
 *  3. Credentials and bodies are REMOVED. A cookie header is a session this
 *     project minted, and it would be replayable by anyone who can read the
 *     issue.
 *
 * The negative assertions matter as much as the positive ones: a masker that
 * eats a receipt number or a row count has quietly destroyed the diagnostic
 * value the reporter exists to provide.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import type { ErrorEvent, EventHint } from '@sentry/core';

import { isExpectedRefusal, isFrameworkControlFlow } from '@/lib/observability/expected';
import { routeOf } from '@/lib/observability/route';
import { scrubSentryEvent } from '@/lib/observability/sentry';

/** A minimally valid event; `scrubSentryEvent` only reads what it edits. */
const event = (over: Partial<ErrorEvent> = {}): ErrorEvent =>
  ({ event_id: 'e1', ...over }) as ErrorEvent;

const hintFor = (error: unknown): EventHint => ({ originalException: error }) as EventHint;

describe('the refusals that are the product working', () => {
  test('every expected Postgres code is dropped', () => {
    for (const code of ['23505', '23503', '23514', '23P01', 'PGRST116', 'P0001']) {
      assert.equal(
        scrubSentryEvent(event(), hintFor({ code })),
        null,
        `${code} is a rule refusing and must never become an issue`,
      );
    }
  });

  test('a mistyped password is a refusal, not a defect', () => {
    // Written from production every time somebody fumbled a sign-in, and
    // reachable with no session at all — so it was both a permanent
    // defect-shaped row at the top of the console and a way for anyone to
    // push `app_errors` past its 500-rows-a-minute throttle and silence the
    // log for every school.
    for (const code of [
      'invalid_credentials',
      'user_not_found',
      'email_not_confirmed',
      'otp_expired',
      'same_password',
      'weak_password',
      'email_exists',
    ]) {
      assert.equal(
        scrubSentryEvent(event(), hintFor({ code })),
        null,
        `${code} is the sign-in form working and must never become an issue`,
      );
    }
  });

  test('an auth failure that is an OUTAGE is still reported', () => {
    // The other half of the same line. Silencing these would hide the auth
    // server falling over and the send quotas this project has actually
    // exhausted — and `email_address_not_authorized` is SES refusing an
    // unverified recipient, which is a live misconfiguration.
    for (const code of [
      'unexpected_failure',
      'over_request_rate_limit',
      'over_email_send_rate_limit',
      'email_address_not_authorized',
      'validation_failed',
    ]) {
      assert.notEqual(
        scrubSentryEvent(event(), hintFor({ code })),
        null,
        `${code} is a breakage and must be reported`,
      );
    }
  });

  test('the codes that have cost this project money are NOT dropped', () => {
    // 42703 is the receipt-allocation bug: money in, nothing settled, and the
    // toast said only "Something went wrong". Losing these is going blind.
    for (const code of ['42703', '42P01', '42501', '42883']) {
      assert.notEqual(
        scrubSentryEvent(event(), hintFor({ code })),
        null,
        `${code} is a defect and must be reported`,
      );
    }
  });

  test('isExpectedRefusal ignores anything that is not a coded object', () => {
    for (const value of [null, undefined, 'P0001', 42, new Error('P0001')]) {
      assert.equal(isExpectedRefusal(value), false);
    }
  });
});

describe("the throws that are the framework working", () => {
  test('redirect() and notFound() are control flow, not failures', () => {
    for (const digest of [
      'NEXT_REDIRECT',
      'NEXT_REDIRECT;replace;/fees;307',
      'NEXT_NOT_FOUND',
      'NEXT_HTTP_ERROR_FALLBACK;404',
    ]) {
      assert.equal(isFrameworkControlFlow({ digest }), true, `${digest} is not a defect`);
      assert.equal(scrubSentryEvent(event(), hintFor({ digest })), null);
    }
  });

  test('a real error with a digest is still reported', () => {
    // Every server error Next catches carries a digest. Treating the PRESENCE
    // of one as control flow would silence the entire server.
    const real = Object.assign(new Error('column "paid_on" does not exist'), {
      digest: '3094820394',
    });
    assert.equal(isFrameworkControlFlow(real), false);
    assert.notEqual(scrubSentryEvent(event(), hintFor(real)), null);
  });
});

describe('what is masked', () => {
  test('an email address in the message', () => {
    const out = scrubSentryEvent(event({ message: 'no receipt for anita.r+fees@example.co.in' }));
    assert.equal(out?.message, 'no receipt for <email>');
  });

  test('a mobile number, with and without the country code', () => {
    const out = scrubSentryEvent(event({ message: 'sms to 9876543210 and to +91 9123456780' }));
    assert.equal(out?.message, 'sms to <phone> and to <phone>');
  });

  test('the exception value and the breadcrumb trail, not just the message', () => {
    const out = scrubSentryEvent(
      event({
        exception: { values: [{ type: 'Error', value: 'parent raj@example.com not found' }] },
        breadcrumbs: [{ message: 'POST /parent/fees?phone=9876543210' }],
      }),
    );
    assert.equal(out?.exception?.values?.[0]?.value, 'parent <email> not found');
    assert.equal(out?.breadcrumbs?.[0]?.message, 'POST /parent/fees?phone=<phone>');
  });

  test('a number that is NOT a phone number keeps its value', () => {
    // The masker is anchored on a leading 6-9 and on ten digits exactly, so
    // these have to survive — an amount or a receipt number is the diagnosis.
    const text = 'receipt CHL0001 for 28800 on 2026-11-25, 4821 rows, ref 1234567890';
    assert.equal(scrubSentryEvent(event({ message: text }))?.message, text);
  });
});

describe('what is removed outright', () => {
  test('credentials, cookies and the request body', () => {
    const out = scrubSentryEvent(
      event({
        request: {
          url: 'https://x.test/exams/9f2c8b1e-0000-4000-8000-000000000000/build',
          cookies: { 'sb-access-token': 'ey...' },
          data: { father_mobile: '9876543210', password: 'hunter2' },
          headers: {
            cookie: 'sb-access-token=ey...',
            Authorization: 'Bearer ey...',
            'x-forwarded-for': '203.0.113.7',
            'user-agent': 'Mozilla/5.0',
          },
        },
      }),
    );

    assert.equal(out?.request?.cookies, undefined, 'a session cookie is a replayable credential');
    assert.equal(out?.request?.data, undefined, 'a form body is a student record');
    assert.equal(out?.request?.headers?.cookie, undefined);
    assert.equal(out?.request?.headers?.Authorization, undefined, 'matched case-insensitively');
    assert.equal(out?.request?.headers?.['x-forwarded-for'], undefined);
    // Kept: it is which browser, not who.
    assert.equal(out?.request?.headers?.['user-agent'], 'Mozilla/5.0');
  });

  test('the row id comes out of the URL, so two schools group as one defect', () => {
    const out = scrubSentryEvent(
      event({
        request: { url: 'https://x.test/exams/9f2c8b1e-0000-4000-8000-000000000000/build' },
      }),
    );
    assert.equal(out?.request?.url, '/exams/<id>/build');
  });
});

describe('routeOf', () => {
  test('masks uuids and bare numeric segments', () => {
    assert.equal(routeOf('/students/4821'), '/students/<id>');
    assert.equal(
      routeOf('https://x.test/exams/9f2c8b1e-0000-4000-8000-000000000000/build?tab=marks'),
      '/exams/<id>/build',
    );
  });

  test('leaves a segment that is a real distinct route', () => {
    // An academic year IS the route, not an id in it.
    assert.equal(routeOf('/fees/2026-27'), '/fees/2026-27');
  });

  test('answers for a missing url rather than throwing', () => {
    assert.equal(routeOf(null), 'unknown');
    assert.equal(routeOf(undefined), 'unknown');
    assert.equal(routeOf(''), 'unknown');
  });
});
