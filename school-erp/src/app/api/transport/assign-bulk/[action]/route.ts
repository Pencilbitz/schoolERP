import { NextResponse } from 'next/server';

import { loadAssignWorkspace } from '@/features/transport/assign-bulk-data';
import {
  readAssignRunFile,
  stashAssignFile,
} from '@/features/transport/assign-bulk-history';
import { readAssignGrid, findAssignHeaderRow, key } from '@/features/transport/assign-sheet';
import {
  ASSIGN_XLSX,
  buildAssignWorkbook,
  readAssignWorkbook,
} from '@/features/transport/assign-workbook';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The three things a bulk assignment does with a file.
 *
 * ── Why route handlers and not server actions ──────────────────────────────
 * All three move a file, and a server action cannot usefully return one: a
 * workbook has to arrive as a download with a filename on it, which is a
 * `Content-Disposition` header, which is a response. Keeping the upload half
 * here too means one guard and one place that knows the vocabulary — the same
 * reasoning the fee-pricing and fee-collection importers give.
 *
 * ── Why `parse` judges the file, where the pricing route does not ──────────
 * The pricing preview runs in the browser because everything it needs — stops,
 * classes, prices — is already on the page. An assignment is judged against
 * the ROLL: six hundred children, their classes and every service they ride.
 * Shipping that to the browser to preview eleven rows would be the largest
 * payload in the product, and it would be the school's own student list going
 * over the wire for no reason. So the same reader runs here, over the same
 * grid `importTransportAssignments` will re-run it on, and the browser is
 * handed verdicts rather than data to reach them with.
 *
 * ── Why `parse` also archives ──────────────────────────────────────────────
 * This is the one moment the workbook is on the server. The apply that follows
 * carries a grid, not a file, so a copy taken later would mean asking the
 * browser to upload the same megabytes twice. `parse` parks it and hands back
 * a stash id; the apply turns that back into a path using its own session's
 * school. A file parsed and never applied is simply left behind.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A file this big is not a roll of children, it is a mistake. */
const MAX_UPLOAD = 12 * 1024 * 1024;

export async function GET(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  const { action } = await context.params;
  const url = new URL(request.url);

  if (action === 'template') {
    const denied = await authorise('export');
    if (denied) return denied;

    const workspace = await loadAssignWorkspace({
      kind: 'roll',
      className: url.searchParams.get('class') || null,
      section: url.searchParams.get('section') || null,
      unassignedOnly: url.searchParams.get('unassigned') === '1',
    });

    if (workspace.stops.length === 0) {
      return NextResponse.json(
        {
          error:
            'No route has any stops yet, so the sheet would have nothing to put anybody on. Add stops under Route Management first.',
        },
        { status: 409 },
      );
    }
    if (workspace.students.length === 0) {
      return NextResponse.json(
        {
          error:
            'No child matches that scope, so the sheet would have no rows. Widen the class or section and try again.',
        },
        { status: 409 },
      );
    }

    const file = await buildAssignWorkbook(workspace);
    const scope = (url.searchParams.get('class') || 'all-classes')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    return new NextResponse(new Uint8Array(file), {
      headers: {
        'Content-Type': ASSIGN_XLSX,
        'Content-Disposition': `attachment; filename="transport-assignment-${scope || 'all-classes'}-${workspace.today}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  if (action === 'file') {
    const denied = await authorise('view');
    if (denied) return denied;

    const id = url.searchParams.get('run');
    if (!id) return NextResponse.json({ error: 'Say which upload.' }, { status: 400 });

    /*
     * The run row is read first and the path taken off it, so a request can
     * never name an object. That is what lets the bucket policy stay a coarse
     * per-school gate.
     */
    const found = await readAssignRunFile(id);
    if (!found) return NextResponse.json({ error: 'That file is not on file.' }, { status: 404 });

    return new NextResponse(new Uint8Array(found.body), {
      headers: {
        'Content-Type': ASSIGN_XLSX,
        'Content-Disposition': `attachment; filename="${found.fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  const { action } = await context.params;
  if (action !== 'parse') {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });
  }

  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  if (!can({ role: session.role, permissions: session.permissions }, 'transport', 'edit')) {
    return NextResponse.json(
      { error: 'You do not have access to change transport services.' },
      { status: 403 },
    );
  }

  const form = await request.formData();
  const file = form.get('file');

  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD) {
    return NextResponse.json(
      { error: 'That file is larger than 12 MB. Split it by class and upload it again.' },
      { status: 413 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const read = await readAssignWorkbook(buffer);

  if (read.fatal) return NextResponse.json({ error: read.fatal }, { status: 400 });

  const workspace = await loadAssignWorkspace({ kind: 'keys', ...gridKeys(read.grid) });
  const preview = readAssignGrid(read.grid, workspace);

  if (preview.fatal) return NextResponse.json({ error: preview.fatal }, { status: 400 });

  /*
   * Archived before anybody decides what to do with it, on purpose. A file
   * that turns out to be full of refusals is exactly the file somebody wants
   * to look at again, and by the time we know that the browser is the only
   * place holding it.
   */
  const stash = await stashAssignFile(session.schoolId, buffer);

  return NextResponse.json({
    grid: read.grid,
    preview,
    stash,
    fileName: file.name,
    fileSize: file.size,
  });
}

/**
 * The children a grid names, so only they are loaded.
 *
 * The same shape `importTransportAssignments` derives for itself — deliberately
 * not shared through it, because that module is `'use server'` and may export
 * nothing but async functions.
 */
function gridKeys(grid: string[][]): { studentIds: string[]; admissionNos: string[] } {
  const headerIndex = findAssignHeaderRow(grid);
  if (headerIndex < 0) return { studentIds: [], admissionNos: [] };

  const header = (grid[headerIndex] ?? []).map((cell) => key(cell ?? ''));
  const idAt = header.indexOf(key('Student ID'));
  const admissionAt = header.indexOf(key('Admission No'));

  const studentIds = new Set<string>();
  const admissionNos = new Set<string>();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  for (let index = headerIndex + 1; index < grid.length; index += 1) {
    const cells = grid[index] ?? [];
    const id = idAt >= 0 ? (cells[idAt] ?? '').trim() : '';
    const admission = admissionAt >= 0 ? (cells[admissionAt] ?? '').trim() : '';
    if (uuid.test(id)) studentIds.add(id);
    if (admission) admissionNos.add(admission);
  }

  return { studentIds: [...studentIds], admissionNos: [...admissionNos] };
}

async function authorise(action: 'view' | 'edit' | 'export'): Promise<NextResponse | null> {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });

  const allowed = can(
    { role: session.role, permissions: session.permissions },
    'transport',
    action,
  );

  return allowed
    ? null
    : NextResponse.json({ error: 'You do not have access to transport.' }, { status: 403 });
}
