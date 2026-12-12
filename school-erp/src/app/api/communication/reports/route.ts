import { NextResponse, type NextRequest } from 'next/server';

import { runCommunicationReport, type ReportFilters } from '@/features/communication/reports/queries';
import { findCommunicationReport } from '@/features/communication/reports/definitions';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * One endpoint for all eighteen communication reports.
 *
 * ── Why a route and not a server action ────────────────────────────────────
 * The report screen re-runs on every filter change and wants to show a spinner
 * over the last result while the next one arrives. A `fetch` gives that for
 * nothing; an action inside a transition re-renders the whole subtree and
 * cannot be cancelled. It is also the shape the transport reports already use,
 * and two report screens answering differently is a difference somebody has to
 * hold in their head for no benefit.
 *
 * ── Why the caller's own client ────────────────────────────────────────────
 * Never the service role. Every table behind these reports is school-scoped by
 * RLS, and a report route holding a key that ignores those policies is one
 * mistaken filter away from showing another school's parents' phone numbers.
 * The grant check below is about the module; the tenant boundary is the
 * database's, where it belongs.
 *
 * ── Why the error text is passed through ───────────────────────────────────
 * A report that fails should say why — "column X does not exist" after a
 * migration lands is a fact the person reading it can act on or forward. The
 * only thing filtered is the absence of a session, which is a redirect
 * elsewhere and a 401 here.
 */
export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  if (!can({ role: session.role, permissions: session.permissions }, 'communication', 'view')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const reportId = searchParams.get('report') ?? '';

  // Checked against the catalogue before anything else runs: the id picks a
  // branch in the runner, and an unknown one must be a clean 404 rather than
  // whatever the default branch happens to do.
  const report = findCommunicationReport(reportId);
  if (!report) {
    return NextResponse.json({ error: 'There is no report with that name.' }, { status: 404 });
  }

  /**
   * Only the filters this report declares.
   *
   * A parameter the report does not draw a control for is a parameter nobody
   * can see the effect of — accepting it would let a hand-typed URL produce a
   * result the screen cannot explain or reproduce.
   */
  const allowed = new Set(report.filters);
  const filters: ReportFilters = {};
  if (allowed.has('fromDate')) filters.fromDate = searchParams.get('fromDate') || undefined;
  if (allowed.has('toDate')) filters.toDate = searchParams.get('toDate') || undefined;
  if (allowed.has('channel')) filters.channel = searchParams.get('channel') || undefined;
  if (allowed.has('status')) filters.status = searchParams.get('status') || undefined;
  if (allowed.has('module')) filters.module = searchParams.get('module') || undefined;

  try {
    const supabase = await createClient();
    const result = await runCommunicationReport(supabase, report.id, filters);
    return NextResponse.json({ success: true, ...result });
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : 'The report could not be loaded.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
