/**
 * Narrow a fee SETUP query to one academic year.
 *
 * ── Why this is a function and not `.eq()` at each call site ───────────────
 * Since 0405 the fee module's setup — heads, categories, concessions, fines,
 * ledgers, settings and numbering — is filed under an academic year rather
 * than under the school. Every list query therefore needs the year, and there
 * are roughly forty of them. Written out by hand, some fraction would be
 * written as a plain `.eq('academic_session_id', sessionId)`, and that is
 * wrong in a way that is invisible until a particular school opens the screen:
 *
 * `sessionId` is null for a school that has no academic year at all — OAK is
 * one today, with five fee heads and no year to file them under. Those rows
 * carry a null `academic_session_id`, and PostgREST's `eq` cannot match a
 * null. `.eq('academic_session_id', null)` does not return them; it returns
 * nothing, and the school's whole fee setup vanishes from its own screens
 * with no error anywhere. `is` is the operator that matches a null, and
 * choosing between the two is exactly the decision that should be made once.
 *
 * So: a year selected means rows of that year. No year at all means the rows
 * that are waiting to be filed under one.
 */
export function inFeeYear<
  Q extends {
    eq(column: 'academic_session_id', value: string): Q;
    is(column: 'academic_session_id', value: null): Q;
  },
>(query: Q, sessionId: string | null): Q {
  return sessionId
    ? query.eq('academic_session_id', sessionId)
    : query.is('academic_session_id', null);
}
