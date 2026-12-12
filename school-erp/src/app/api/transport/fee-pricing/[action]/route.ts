import { NextResponse } from 'next/server';

import { loadPricingWorkspace } from '@/features/transport/fee-pricing-actions';
import {
  readPricingRunFile,
  stashPricingFile,
} from '@/features/transport/fee-pricing-history';
import {
  buildPricingWorkbook,
  readPricingWorkbook,
  PRICING_XLSX,
} from '@/features/transport/fee-pricing-workbook';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The three things bulk transport pricing does with a file.
 *
 * ── Why route handlers and not server actions ───────────────────────────────
 * All three move a file, and a server action cannot usefully return one: a
 * workbook has to arrive as a download with a filename on it, which is a
 * `Content-Disposition` header, which is a response. Keeping the upload half
 * here too means one guard and one place that knows the vocabulary — the same
 * reasoning the fee-collection and student importers give.
 *
 * ── Why `parse` returns a grid and judges nothing ───────────────────────────
 * The preview has to be the thing the person is looking at, and it has to say
 * the same sentences the server would. So the workbook is turned into
 * `string[][]` here and handed back, and the browser runs `readPricingGrid` on
 * it — the very function `importTransportFeePricing` re-runs before writing.
 * Nothing about which rows are valid is decided on this trip, and nothing the
 * browser later posts is trusted either.
 *
 * ── Why `parse` also archives ───────────────────────────────────────────────
 * This is the one moment the workbook is on the server. The apply that follows
 * carries a grid, not a file, so a copy taken later would mean asking the
 * browser to upload the same megabytes twice. `parse` parks it and hands back
 * a stash id; the apply turns that back into a path using its own session's
 * school. A file parsed and never applied is simply left behind.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A file this big is not a price list, it is a mistake. */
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

    const workspace = await loadPricingWorkspace();
    if (!workspace.ok || !workspace.data) {
      return NextResponse.json(
        { error: workspace.ok ? 'The routes could not be read.' : workspace.error },
        { status: 400 },
      );
    }

    if (workspace.data.installments.length === 0) {
      return NextResponse.json(
        {
          error:
            'No class has transport instalments mapped yet, so the sheet would have no columns to price. Map them in Fee Settings first.',
        },
        { status: 409 },
      );
    }
    if (workspace.data.stops.length === 0) {
      return NextResponse.json(
        {
          error:
            'No route has any stops yet, so the sheet would have no rows. Add stops under Route Management first.',
        },
        { status: 409 },
      );
    }

    const file = await buildPricingWorkbook(workspace.data);

    return new NextResponse(new Uint8Array(file), {
      headers: {
        'Content-Type': PRICING_XLSX,
        'Content-Disposition': `attachment; filename="transport-fee-all-routes-${workspace.data.today}.xlsx"`,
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
    const found = await readPricingRunFile(id);
    if (!found) return NextResponse.json({ error: 'That file is not on file.' }, { status: 404 });

    return new NextResponse(new Uint8Array(found.body), {
      headers: {
        'Content-Type': PRICING_XLSX,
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
      { error: 'You do not have access to change transport fees.' },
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
      { error: 'That file is larger than 12 MB. Split it, or remove the sheets you are not pricing.' },
      { status: 413 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const read = await readPricingWorkbook(buffer);

  if (read.fatal) return NextResponse.json({ error: read.fatal }, { status: 400 });

  /*
   * Archived before it is judged, on purpose. A file that turns out to be full
   * of refusals is exactly the file somebody wants to look at again, and by the
   * time we know that, the browser is the only place holding it.
   */
  const stash = await stashPricingFile(session.schoolId, buffer);

  return NextResponse.json({
    grid: read.grid,
    stash,
    fileName: file.name,
    fileSize: file.size,
  });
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
    : NextResponse.json({ error: 'You do not have access to transport fees.' }, { status: 403 });
}
