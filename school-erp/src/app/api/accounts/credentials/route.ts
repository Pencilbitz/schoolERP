import { NextResponse } from 'next/server';

import {
  credentialSheetCaveats,
  credentialSheetSchema,
  sheetColumns,
} from '@/features/accounts/credentials-sheet';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { buildReportWorkbook } from '@/lib/report-workbook';

/**
 * The credential sheet, as a file. Parents and staff, one route.
 *
 * ── Why a route handler and not a server action ────────────────────────────
 * A workbook has to arrive as a download with a filename on it, which is a
 * `Content-Disposition` header, which is a response — and a server action
 * cannot usefully return one. Same reasoning as the transport and fee
 * importers.
 *
 * ── Why POST, and why it carries the rows ──────────────────────────────────
 * See `credentials-sheet`: the passwords in this file exist nowhere else. They
 * were returned once, to this administrator, by the batch that minted them, and
 * the server cannot re-derive them from any query. So the browser sends back
 * what it was given, and this turns it into a spreadsheet.
 *
 * The guard is on the ACT — creating and handing out logins is `accounts.edit`,
 * and administrators only, the same gate `activateStaffAccounts` and
 * `activateGuardianAccounts` both apply. It deliberately does NOT try to
 * validate the payload against the directory: the rows are written into cells
 * and read by nothing, and a caller who could forge them already had them.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });

  if (session.role !== 'admin' && session.role !== 'super_admin') {
    return NextResponse.json(
      { error: 'Only administrators can download credentials.' },
      { status: 403 },
    );
  }

  if (!can({ role: session.role, permissions: session.permissions }, 'accounts', 'edit')) {
    return NextResponse.json({ error: 'You do not have access to accounts.' }, { status: 403 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'Could not read that request.' }, { status: 400 });
  }

  const parsed = credentialSheetSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'That export is not valid.' },
      { status: 400 },
    );
  }

  const { kind, title, subtitle, withPasswords, rows } = parsed.data;

  const file = await buildReportWorkbook({
    schoolName: session.school?.name ?? 'School',
    title,
    subtitle: subtitle || `${rows.length} row(s)`,
    columns: sheetColumns(kind, withPasswords),
    rows,
    caveats: credentialSheetCaveats(kind, withPasswords),
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  return new NextResponse(new Uint8Array(file), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${slug || `${kind}-logins`}-${stamp}.xlsx"`,
      // Never cached, and never stored: this file is the only copy of live
      // passwords and it must not sit in a proxy.
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}
