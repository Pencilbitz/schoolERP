import { NextResponse } from 'next/server';

import {
  buildCollectionWorkbook,
  readCollectionWorkbook,
  COLLECTION_XLSX,
} from '@/features/fees/bulk-collect-workbook';
import { loadBulkCollectWorkspace } from '@/features/fees/bulk-collect-actions';
import { readCollectionRunFile } from '@/features/fees/bulk-collect-history';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The three things bulk fee collection does with a file.
 *
 * ── Why route handlers and not server actions ───────────────────────────────
 * All three move a file, and a server action cannot usefully return one: a
 * workbook has to arrive as a download with a filename on it, which is a
 * `Content-Disposition` header, which is a response. The same reasoning the
 * student importer's route gives — and keeping the upload half here too means
 * one guard and one place that knows the vocabulary.
 *
 * ── Why `parse` returns a grid and judges nothing ───────────────────────────
 * The preview has to be the thing the person is looking at, and it has to say
 * the same sentences a pasted CSV gets. So the workbook is turned into
 * `string[][]` here and handed back, and the browser runs the same
 * `readCollectionGrid` it runs on a paste. Nothing about which rows are valid
 * is decided on this trip, and nothing the browser later posts is trusted
 * either — `importFeeCollection` re-reads every card and re-runs every rule.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A file this big is not a class's collection, it is a mistake. */
const MAX_UPLOAD = 8 * 1024 * 1024;

type Action = 'template' | 'parse' | 'file';

export async function GET(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  const { action } = await context.params;
  const url = new URL(request.url);

  if (action === 'template') {
    const denied = await authorise('export');
    if (denied) return denied;

    const scope = url.searchParams.get('scope');
    if (!scope) return NextResponse.json({ error: 'Say which class.' }, { status: 400 });

    const workspace = await loadBulkCollectWorkspace(scope);
    if (!workspace.ok) return NextResponse.json({ error: workspace.error }, { status: 400 });

    const file = await buildCollectionWorkbook(workspace.data);
    const name = workspace.data.scope.wholeSchool
      ? 'all-classes'
      : workspace.data.scope.name.replace(/[^\w-]+/g, '-').toLowerCase();

    return new NextResponse(new Uint8Array(file), {
      headers: {
        'Content-Type': COLLECTION_XLSX,
        'Content-Disposition': `attachment; filename="fee-collection-${name}-${workspace.data.today}.xlsx"`,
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
     * never name an object. Exactly the student importer's rule, and the reason
     * the bucket policy can stay a coarse per-school gate.
     */
    const found = await readCollectionRunFile(id);
    if (!found) return NextResponse.json({ error: 'That file is not on file.' }, { status: 404 });

    return new NextResponse(new Uint8Array(found.body), {
      headers: {
        'Content-Type': COLLECTION_XLSX,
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

  const denied = await authorise('edit');
  if (denied) return denied;

  const form = await request.formData();
  const file = form.get('file');

  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD) {
    return NextResponse.json(
      { error: 'That file is larger than 8 MB. One class at a time.' },
      { status: 413 },
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const read = await readCollectionWorkbook(buffer);

  if (read.fatal) return NextResponse.json({ error: read.fatal }, { status: 400 });

  return NextResponse.json({ grid: read.grid });
}

async function authorise(action: 'view' | 'edit' | 'export'): Promise<NextResponse | null> {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });

  const allowed = can(
    { role: session.role, permissions: session.permissions },
    'fees',
    action,
  );

  return allowed
    ? null
    : NextResponse.json({ error: 'You do not have access to fee collection.' }, { status: 403 });
}

export type { Action };
