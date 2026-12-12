import { NextResponse } from 'next/server';

import {
  fieldsForMode,
  getBulkCatalog,
  type ServerCatalog,
} from '@/features/bulk-upload/catalog';
import { commitRows } from '@/features/bulk-upload/commit';
import { exportRows } from '@/features/bulk-upload/export';
import { pageKeyFor } from '@/features/bulk-upload/health-catalog';
import { readRunFile, recordRun } from '@/features/bulk-upload/history';
import {
  FORM_PLURALS,
  MAX_REPORTED_ROWS,
  MAX_ROWS,
  type AnalysisSummary,
  type BulkForm,
  type BulkMode,
  type CommitSummary,
  type RowReport,
} from '@/features/bulk-upload/types';
import { analyseRows } from '@/features/bulk-upload/validate';
import { annotateWorkbook, buildWorkbook, readWorkbook } from '@/features/bulk-upload/workbook';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { can, type PermissionAction } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * The four things a bulk upload does, behind one URL.
 *
 * ── Why route handlers and not server actions ───────────────────────────────
 * Three of the four move a file. A server action can accept one and cannot
 * usefully return one — a workbook has to arrive as a download with a filename
 * on it, which is a `Content-Disposition` header, which is a response. Keeping
 * the upload half symmetrical with the download half means one guard, one place
 * that knows the vocabulary, and no split between "the action that validates"
 * and "the endpoint that hands the marked-up file back".
 *
 * ── Why the file is sent three times ────────────────────────────────────────
 * Validate, download-errors and commit each receive the same workbook again, and
 * each re-reads and re-judges it from scratch. The alternative is to keep the
 * parsed file on the server between steps — a session cache, a temp table, a
 * blob keyed by a token — and then to answer what happens when the school edits
 * the file and presses Import, or comes back tomorrow, or has two tabs open.
 * Re-reading costs a second on a three-thousand-row file and removes all of it:
 * there is no server state to go stale, the confirmation is judged on the file
 * in front of the user, and nothing the browser says about which rows were valid
 * is trusted, because the browser is not asked.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Action = 'template' | 'validate' | 'errors' | 'commit';

const ACTIONS: Record<Action, PermissionAction> = {
  template: 'export',
  validate: 'edit',
  errors: 'edit',
  commit: 'edit',
};

export async function POST(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  const { action } = await context.params;
  if (!isAction(action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });

  const url = new URL(request.url);
  const form = url.searchParams.get('form');
  const mode = url.searchParams.get('mode');
  if (!isForm(form) || !isMode(mode)) {
    return NextResponse.json({ error: 'Say which form and which mode.' }, { status: 400 });
  }

  const denied = await authorise(form, ACTIONS[action], action !== 'template');
  if (denied) return denied;

  const catalog = await getBulkCatalog(form);

  try {
    switch (action) {
      case 'template':
        return await template(request, catalog, mode);
      case 'validate':
        return await validate(request, catalog, mode);
      case 'errors':
        return await errors(request, catalog, mode);
      case 'commit':
        return await commit(request, catalog, mode);
    }
  } catch (error) {
    // A malformed workbook throws from deep inside the parser with a message
    // about zip entries. The school gets a sentence it can act on; the detail
    // goes to the server log.
    console.error(`[bulk-upload] ${action} failed`, error);
    return NextResponse.json(
      { error: 'That file could not be read. Save it again as .xlsx and try once more.' },
      { status: 400 },
    );
  }
}

/**
 * Handing back a workbook this school uploaded before.
 *
 * A GET because it is a link in a list — a row in the history panel that a
 * clerk clicks, and which must work from a bookmark and from the browser's own
 * download manager. The run id is the only thing the request carries: the
 * object's path is read off the row after that row's RLS has decided this
 * caller may see it, so naming a path is not something a request can do.
 */
export async function GET(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (action !== 'archive') {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });
  }

  const url = new URL(request.url);
  const form = url.searchParams.get('form');
  const id = url.searchParams.get('run');
  if (!isForm(form) || !id) {
    return NextResponse.json({ error: 'Say which run.' }, { status: 400 });
  }

  // `export`, not `edit`: reading back a file the school already uploaded is
  // the same act as downloading a template, and a clerk who may not write
  // records may still be the person asked what Tuesday's file said.
  const denied = await authorise(form, 'export', false);
  if (denied) return denied;

  const archived = await readRunFile(id);
  if (!archived) {
    return NextResponse.json(
      { error: 'That file is no longer stored.' },
      { status: 404 },
    );
  }

  return workbookResponse(archived.buffer, archived.fileName);
}

/* -------------------------------------------------------------------------- */
/* Guard                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Reads the caller's grant for the module the file belongs to.
 *
 * A route handler cannot use `requirePage`: that redirects, and a redirect
 * answered to `fetch` arrives at the browser as a login page pretending to be a
 * spreadsheet. Same decision, plain status codes.
 */
async function authorise(form: BulkForm, action: PermissionAction, writing: boolean) {
  const session = await getSession();
  if (!session?.school) {
    return NextResponse.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
  }

  const page = pageKeyFor(form);
  const context = { role: session.role, permissions: session.permissions, iam: session.iam };

  if (!can(context, page, action)) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  // Students are filed under a year, and a closed year is history. A checkup
  // is filed against a student, so it is the same year and the same rule: a
  // closed year does not acquire new medical records either.
  if (writing && form !== 'staff') {
    const year = await getAcademicYear();
    if (year.isHistorical) {
      return NextResponse.json({ error: readOnlyMessage(year) }, { status: 409 });
    }
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/* Template and export                                                         */
/* -------------------------------------------------------------------------- */

async function template(request: Request, catalog: ServerCatalog, mode: BulkMode) {
  const body = (await request.json()) as {
    fieldIds?: string[];
    className?: string;
    section?: string;
  };

  const fields = selectedFields(catalog, mode, body.fieldIds);
  if (fields.length === 0) {
    return NextResponse.json({ error: 'Choose at least one column.' }, { status: 400 });
  }

  const rows =
    mode === 'update'
      ? await exportRows(catalog, fields, { className: body.className, section: body.section })
      : [];

  const workbook = await buildWorkbook({
    form: catalog.form,
    mode,
    fields,
    rows,
    sessionName: catalog.session?.name ?? null,
  });

  const scope = [body.className, body.section].filter(Boolean).join('-');
  const name = [
    FORM_PLURALS[catalog.form].replace(/\s+/g, '-'),
    mode === 'add' ? 'template' : 'update',
    scope || (catalog.session?.name ?? ''),
  ]
    .filter(Boolean)
    .join('-')
    .replace(/[^a-zA-Z0-9\-]/g, '-');

  return workbookResponse(workbook, `${name}.xlsx`);
}

/**
 * Which columns the file carries.
 *
 * The mandatory ones are added back whatever the browser asked for. The picker
 * greys their checkboxes, but the picker is a screen and this is the server: a
 * template missing `first_name` produces a file where every row fails, which is
 * a worse outcome than ignoring a request nobody meant to make.
 */
function selectedFields(catalog: ServerCatalog, mode: BulkMode, ids: string[] | undefined) {
  const all = fieldsForMode(catalog, mode);
  if (!ids?.length) return all;

  const wanted = new Set(ids);
  for (const field of all) if (field.mandatory) wanted.add(field.id);
  // The key column is what an update row is matched on, so it is never optional.
  if (mode === 'update') wanted.add(catalog.keyFieldId);

  return all.filter((field) => wanted.has(field.id));
}

/* -------------------------------------------------------------------------- */
/* Upload                                                                      */
/* -------------------------------------------------------------------------- */

/** The workbook and the name the school gave it — the archive keeps both. */
async function readUpload(request: Request) {
  const data = await request.formData();
  const file = data.get('file');
  if (!(file instanceof File)) return null;
  return { buffer: Buffer.from(await file.arrayBuffer()), name: file.name || 'upload.xlsx' };
}

async function validate(request: Request, catalog: ServerCatalog, mode: BulkMode) {
  const upload = await readUpload(request);
  if (!upload) return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });

  const { summary } = await judge(upload.buffer, catalog, mode);
  return NextResponse.json(summary);
}

async function errors(request: Request, catalog: ServerCatalog, mode: BulkMode) {
  const upload = await readUpload(request);
  if (!upload) return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });

  const { summary, reports, warned, columnByField } = await judge(upload.buffer, catalog, mode);

  // Nothing was judged, so nothing can be marked up. Handing back a file with
  // every row stamped "Ready" would be a lie told in the school's own workbook.
  if (summary.fatal) return NextResponse.json({ error: summary.fatal }, { status: 400 });

  const marked = await annotateWorkbook(
    upload.buffer,
    new Map(reports.map((report) => [report.row, report])),
    columnByField,
    new Map(warned.map((report) => [report.row, report])),
  );

  return workbookResponse(
    marked,
    `${FORM_PLURALS[catalog.form].replace(/\s+/g, '-')}-to-fix.xlsx`,
  );
}

async function commit(request: Request, catalog: ServerCatalog, mode: BulkMode) {
  const upload = await readUpload(request);
  if (!upload) return NextResponse.json({ error: 'No file was attached.' }, { status: 400 });

  const session = await getSession();
  if (!session?.schoolId) {
    return NextResponse.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
  }

  const { summary, prepared, reports, warned } = await judge(upload.buffer, catalog, mode);
  if (summary.fatal) return NextResponse.json(summary, { status: 400 });

  const written = await commitRows(catalog, mode, prepared, session.schoolId);

  const result: CommitSummary = {
    form: catalog.form,
    mode,
    created: written.created,
    updated: written.updated,
    failed: written.failed,
    skipped: reports.length,
    flagged: warned.length,
    errors: [...written.errors, ...reports].slice(0, MAX_REPORTED_ROWS),
  };

  // Awaited, not fired and forgotten: on a serverless runtime the function is
  // frozen the moment the response is returned, and a floating promise there
  // is an archive that works locally and silently keeps nothing in production.
  // It costs one object write and it cannot fail the import — see `history.ts`.
  if (written.created + written.updated > 0) {
    await recordRun({
      schoolId: session.schoolId,
      sessionId: catalog.session?.id ?? null,
      userId: session.userId || null,
      userName: session.profile?.full_name ?? session.email ?? null,
      form: catalog.form,
      mode,
      fileName: upload.name,
      file: upload.buffer,
      totals: {
        total: summary.total,
        created: written.created,
        updated: written.updated,
        failed: written.failed,
        skipped: reports.length,
        flagged: warned.length,
      },
    });
  }

  return NextResponse.json(result);
}

/** Read the workbook, judge every row, and describe the result. */
async function judge(buffer: Buffer, catalog: ServerCatalog, mode: BulkMode) {
  const fields = fieldsForMode(catalog, mode);
  const read = await readWorkbook(buffer, fields, MAX_ROWS);

  if (read.fatal && read.rows.length === 0) {
    return {
      summary: emptySummary(catalog.form, mode, read.fatal),
      prepared: [],
      reports: [] as RowReport[],
      warned: [] as RowReport[],
      columnByField: read.columnByField,
    };
  }

  const analysis = await analyseRows(catalog, mode, read.rows, read.columnByField);

  const summary: AnalysisSummary = {
    form: catalog.form,
    mode,
    total: read.rows.length,
    valid: analysis.prepared.length,
    invalid: analysis.reports.length,
    flagged: analysis.warned.length,
    rows: analysis.reports.slice(0, MAX_REPORTED_ROWS),
    warned: analysis.warned.slice(0, MAX_REPORTED_ROWS),
    ignored: read.ignored,
    fatal: analysis.fatal ?? read.fatal,
  };

  return {
    summary,
    prepared: analysis.fatal ? [] : analysis.prepared,
    reports: analysis.fatal ? [] : analysis.reports,
    warned: analysis.fatal ? [] : analysis.warned,
    columnByField: read.columnByField,
  };
}

function emptySummary(form: BulkForm, mode: BulkMode, fatal: string): AnalysisSummary {
  return {
    form,
    mode,
    total: 0,
    valid: 0,
    invalid: 0,
    flagged: 0,
    rows: [],
    warned: [],
    ignored: [],
    fatal,
  };
}

function workbookResponse(buffer: Buffer, filename: string) {
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': XLSX,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}

function isAction(value: string): value is Action {
  return value === 'template' || value === 'validate' || value === 'errors' || value === 'commit';
}

function isForm(value: string | null): value is BulkForm {
  return (
    value === 'student' || value === 'staff' || value === 'health' || value === 'immunization'
  );
}

function isMode(value: string | null): value is BulkMode {
  return value === 'add' || value === 'update';
}
