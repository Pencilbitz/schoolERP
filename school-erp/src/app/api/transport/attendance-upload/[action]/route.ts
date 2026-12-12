import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';

import {
  analyseRegisterUpload,
  buildRegisterTemplate,
  commitRegisterUpload,
} from '@/features/transport/run-register-workbook';
import { isRunKind } from '@/features/transport/run-register';
import { can, type PermissionAction } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The bus register's Excel round trip: template, validate, commit.
 *
 * Route handlers for the attendance upload's reason — a workbook has to come
 * back as a download with a filename, which a server action cannot return.
 * Who may mark which bus is decided again by `transport_mark_run` per route.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Action = 'template' | 'validate' | 'commit';

const ACTIONS: Record<Action, PermissionAction> = {
  template: 'view',
  validate: 'edit',
  commit: 'edit',
};

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (action !== 'template' && action !== 'validate' && action !== 'commit') {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });
  }

  const session = await getSession();
  if (!session?.school) {
    return NextResponse.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
  }
  const access = { role: session.role, permissions: session.permissions, iam: session.iam };
  if (!can(access, 'transport', ACTIONS[action])) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  try {
    if (action === 'template') {
      const body = (await request.json()) as { date?: string; kind?: string; routeId?: string | null };
      if (!body.date || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
        return NextResponse.json({ error: 'Pick a date first.' }, { status: 400 });
      }
      if (!isRunKind(body.kind)) {
        return NextResponse.json({ error: 'Pick pick-up or drop.' }, { status: 400 });
      }
      const built = await buildRegisterTemplate({
        date: body.date,
        kind: body.kind,
        routeId: body.routeId || null,
      });
      if (built.rows === 0) {
        return NextResponse.json(
          { error: 'No child rides that run on that day, so there is nothing to fill in.' },
          { status: 400 },
        );
      }
      return new NextResponse(new Uint8Array(built.buffer), {
        headers: {
          'Content-Type': XLSX,
          'Content-Disposition': `attachment; filename="${built.fileName}"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    const data = await request.formData();
    const file = data.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());

    if (action === 'validate') {
      return NextResponse.json(await analyseRegisterUpload(buffer));
    }

    const committed = await commitRegisterUpload(buffer);
    revalidatePath('/transport/attendance');
    return NextResponse.json(committed);
  } catch (error) {
    console.error(`[transport/attendance-upload] ${action} failed`, error);
    return NextResponse.json(
      {
        error:
          action === 'template'
            ? 'The template could not be built. Try again.'
            : 'That file could not be read. Save it again as .xlsx and try once more.',
      },
      { status: 400 },
    );
  }
}
