/**
 * Transport read through the academic year the shell is on.
 *
 * ── The two halves of the problem ──────────────────────────────────────────
 * A `students` row belongs to ONE academic year: the child promoted into
 * 2027-28 is a DIFFERENT row from the one their 2026-27 record is. A transport
 * assignment points at the row, and nothing ends an assignment when a year
 * does — a bus pass is closed when the family stops riding, not every April.
 * So a rider figure taken straight off `transport_assignments` carries the
 * whole history of the school forward. That is what `inStudentYear` is for.
 *
 * The other half is the yard itself. Until 0551 a route had no year at all, so
 * next year's routes and this year's were the same rows and preparing one
 * rewrote the other. `inTransportYear` narrows to the year a route is run for.
 *
 * ── What is NOT year-scoped, deliberately ──────────────────────────────────
 * Vehicles, drivers, their compliance papers and the fuel and workshop logs
 * are the fleet: a bus is a physical asset with a registration number, and a
 * refill that happened is a fact about the bus rather than about the calendar.
 * Stops, service stops and assignments carry no year of their own either —
 * they hang off a route, and the route's year reaches them.
 *
 * Staff riders (`transport_staff_assignments`) are left alone too: `staff` rows
 * are per school, not per year, so that side of the module has no year to be
 * read through.
 *
 * ── Where the rider COUNT lives ────────────────────────────────────────────
 * Not here. `vw_transport_route_load` joins the roll and counts riders in the
 * route's own year since 0551, so `riders` and `seats_free` are correct for
 * anything that reads the view — including the API, which has no screen to
 * restate them. An earlier version of this file restated the count per caller;
 * giving the route a year made that unnecessary and it was removed.
 */

/**
 * Narrow a `students` query to the selected year.
 *
 * Null means NO year is selected, and then the query is left alone rather than
 * matched against a null column. That is the opposite of `inTransportYear`
 * below, and for a reason: a student is enrolled in a year or is not a student,
 * so the honest fallback is "do not narrow" — the same call the assignment
 * screens have always made.
 */
export function inStudentYear<
  Q extends { eq(column: 'academic_session_id', value: string): Q },
>(query: Q, sessionId: string | null): Q {
  return sessionId ? query.eq('academic_session_id', sessionId) : query;
}

/**
 * Narrow a `transport_routes`, `transport_services` or `vw_transport_route_load`
 * query to the year — 0551.
 *
 * Deliberately the OPPOSITE fallback to `inStudentYear`, and deliberately the
 * same one as `inFeeYear`. A route is setup, not a fact about a person: a
 * school that has no academic session still runs buses, and 0551 leaves those
 * rows with a null year because there was no year to file them under. `is null`
 * is what reaches them. Were this to fall through un-narrowed instead, a school
 * WITH years would see every year's routes on every screen — which is the bug
 * the migration exists to end.
 *
 * `inFeeYear` is not reused across the feature boundary on purpose: the two
 * modules choose this rule independently, and a shared helper would make a
 * later change to one silently change the other.
 */
export function inTransportYear<
  Q extends {
    eq(column: 'academic_session_id', value: string): Q;
    is(column: 'academic_session_id', value: null): Q;
  },
>(query: Q, sessionId: string | null): Q {
  return sessionId
    ? query.eq('academic_session_id', sessionId)
    : query.is('academic_session_id', null);
}

/**
 * The same rule again, for `transport_fee_slabs`.
 *
 * A separate function only because the column is spelled `academic_year_id`
 * there — 0182 named it that and renaming it now would break every reader for
 * a tidier word. The behaviour is `inTransportYear`'s exactly: a fare belongs
 * to a year, and a school with no year keeps the fares it set before it had one.
 */
export function inSlabYear<
  Q extends {
    eq(column: 'academic_year_id', value: string): Q;
    is(column: 'academic_year_id', value: null): Q;
  },
>(query: Q, sessionId: string | null): Q {
  return sessionId
    ? query.eq('academic_year_id', sessionId)
    : query.is('academic_year_id', null);
}
