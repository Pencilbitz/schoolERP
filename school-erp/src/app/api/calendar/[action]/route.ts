import { NextResponse } from 'next/server';

import { getCalendarLookups } from '@/features/calendar/queries';
import { buildCalendarTemplate, readCalendarGrid } from '@/features/calendar/workbook';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The two halves of a calendar bulk upload that have to move a file.
 *
 * Route handlers rather than server actions for the same reason
 * `api/bulk-upload` uses them: a workbook has to arrive as a download with a
 * filename on it, which is a `Content-Disposition` header, which is a response
 * and not something an action can return.
 *
 * `sheet` reads a file and hands back a GRID, not calendar rows. The judging
 * lives in `features/calendar/import.ts`, which the browser runs on the grid
 * from here and on the grid it parses out of a `.csv` itself — one set of
 * rules for both formats. Nothing is written by either endpoint; the import
 * itself is a server action, and it re-validates every row.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Bigger than any school year, small enough that a wrong file is refused fast. */
const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (action !== 'template' && action !== 'sheet') {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });
  }

  const session = await getSession();
  if (!session?.schoolId) {
    return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
  }

  const permitted = can(
    { role: session.role, permissions: session.permissions },
    'timetable',
    action === 'template' ? 'export' : 'edit',
  );
  if (!permitted) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  try {
    return action === 'template' ? await template() : await sheet(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

async function template() {
  const lookups = await getCalendarLookups();
  const sessionName =
    lookups.sessions.find((option) => option.id === lookups.currentSessionId)?.name ?? null;

  const buffer = await buildCalendarTemplate(lookups, sessionName);

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': XLSX,
      'Content-Disposition': 'attachment; filename="school-calendar-template.xlsx"',
      'Cache-Control': 'no-store',
    },
  });
}

async function sheet(request: Request) {
  const form = await request.formData();
  const file = form.get('file');

  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Choose a file first.' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: 'That file is larger than 4 MB. Split it, or save it as .xlsx.' },
      { status: 400 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  try {
    const grid = await readCalendarGrid(buffer);
    if (grid.length === 0) {
      return NextResponse.json({ error: 'That workbook has no rows in it.' }, { status: 400 });
    }
    return NextResponse.json({ grid });
  } catch {
    return NextResponse.json(
      { error: 'That file could not be opened as a workbook. Save it as .xlsx, or upload a .csv.' },
      { status: 400 },
    );
  }
}
