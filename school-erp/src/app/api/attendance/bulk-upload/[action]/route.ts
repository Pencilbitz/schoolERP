import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';

import {
  analyseAttendanceUpload,
  buildAttendanceTemplate,
  commitAttendanceUpload,
} from '@/features/attendance/bulk-upload';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { can, type PermissionAction } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The three things an attendance bulk upload does, behind one URL.
 *
 * Route handlers rather than server actions for the same reason the people
 * importer uses them: two of the three move a file, and a server action can
 * accept one but cannot usefully return one — a workbook has to arrive as a
 * download with a filename on it, which is a header, which is a response.
 * Keeping the download and the upload symmetrical means one guard and one place
 * that knows the vocabulary.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Action = 'template' | 'validate' | 'commit';

const ACTIONS: Record<Action, PermissionAction> = {
  // A template is a download of the register a reader may already print, so it
  // is `export`. Judging a file is `edit`: the verdict names every child on the
  // roll, and it is the first half of an act that writes.
  template: 'export',
  validate: 'edit',
  commit: 'edit',
};

export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (!isAction(action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });

  const denied = await authorise(ACTIONS[action], action !== 'template');
  if (denied) return denied;

  try {
    switch (action) {
      case 'template':
        return await template(request);
      case 'validate':
        return await validate(request);
      case 'commit':
        return await commit(request);
    }
  } catch (error) {
    // A malformed workbook throws from deep inside the parser with a message
    // about zip entries. The school gets a sentence it can act on; the detail
    // goes to the server log.
    console.error(`[attendance/bulk-upload] ${action} failed`, error);
    return NextResponse.json(
      { error: 'That file could not be read. Save it again as .xlsx and try once more.' },
      { status: 400 },
    );
  }
}

/**
 * Reads the caller's attendance grant.
 *
 * A route handler cannot use `requirePage`: that redirects, and a redirect
 * answered to `fetch` arrives at the browser as a login page pretending to be a
 * spreadsheet. Same decision, plain status codes.
 */
async function authorise(action: PermissionAction, writing: boolean) {
  const session = await getSession();
  if (!session?.school) {
    return NextResponse.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
  }

  const context = { role: session.role, permissions: session.permissions, iam: session.iam };
  if (!can(context, 'attendance', action)) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  // A register belongs to a year, and a closed year is history — readable and
  // printable, not writable. The same rule the marking screen enforces.
  if (writing) {
    const year = await getAcademicYear();
    if (year.isHistorical) {
      return NextResponse.json({ error: readOnlyMessage(year) }, { status: 409 });
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Template                                                                    */
/* -------------------------------------------------------------------------- */

async function template(request: Request) {
  const body = (await request.json()) as {
    className?: string;
    section?: string | null;
    month?: string;
    prefill?: boolean;
  };

  const className = body.className?.trim();
  const month = body.month?.trim();

  if (!className) return NextResponse.json({ error: 'Pick a class first.' }, { status: 400 });
  if (!month || !/^\d{4}-\d{2}$/.test(month)) {
    return NextResponse.json({ error: 'Pick a month first.' }, { status: 400 });
  }

  const built = await buildAttendanceTemplate({
    className,
    section: body.section?.trim() || null,
    month,
    prefill: body.prefill !== false,
  });

  if (built.students === 0) {
    return NextResponse.json(
      { error: 'No active students are on that class roll, so there is nothing to fill in.' },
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

/* -------------------------------------------------------------------------- */
/* Upload                                                                      */
/* -------------------------------------------------------------------------- */

async function readUpload(request: Request) {
  const data = await request.formData();
  const file = data.get('file');
  if (!(file instanceof File)) return null;
  return Buffer.from(await file.arrayBuffer());
}

async function validate(request: Request) {
  const buffer = await readUpload(request);
  if (!buffer) return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });

  const analysis = await analyseAttendanceUpload(buffer);
  // A fatal is still a 200: it is a verdict about the file, not a failure of
  // the request, and the screen shows it in the same panel as everything else.
  return NextResponse.json(analysis);
}

async function commit(request: Request) {
  const buffer = await readUpload(request);
  if (!buffer) return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });

  // Re-read rather than trust the browser: nothing the previous step said about
  // which rows were valid travels with the import.
  const session = await getSession();
  if (!session?.school) {
    return NextResponse.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
  }

  const result = await commitAttendanceUpload(buffer, session.userId, session.schoolId);

  if (result.error && result.summary.saved === 0) {
    return NextResponse.json({ error: result.error, analysis: result.analysis }, { status: 400 });
  }

  revalidatePath('/attendance');
  revalidatePath('/attendance/reports/register');
  revalidatePath('/attendance/dashboard');
  revalidatePath('/dashboard');

  return NextResponse.json({ ...result.summary, analysis: result.analysis, warning: result.error });
}

function isAction(value: string): value is Action {
  return value === 'template' || value === 'validate' || value === 'commit';
}
