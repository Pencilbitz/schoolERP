import { NextResponse } from 'next/server';

import { readRunFile } from '@/features/exams/result-runs';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';

/**
 * Handing a result run's cards back — the download half of 0339.
 *
 * ── Why a route handler and not a server action ───────────────────────────
 * A server action cannot usefully return a file. A PDF has to arrive with a
 * filename on it, which is a `Content-Disposition` header, which is a response.
 * Same reasoning as every other download in this codebase.
 *
 * ── Why the request names a run and never a path ──────────────────────────
 * The object key is read off the row AFTER that row's RLS has decided this
 * caller may see it. A request that could name its own path could name another
 * school's, and the bucket policy alone would not stop a member of staff in one
 * school guessing at another's key — it gates on the school segment, which is
 * exactly what a guessed path would have to get right anyway. So the id is the
 * only thing the request carries.
 *
 * ── Why there is no gate on `status` here ─────────────────────────────────
 * Because there is nothing to gate. `readRunFile` returns null when the row has
 * no `file_path`, and 0339's check constraint is what guarantees a run claiming
 * to be `ready` has one. A run still generating simply has no bytes, so this
 * answers 404 — the download is unavailable because the file does not exist,
 * not because a flag says so. That is the whole reason the PDF is stored.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (action !== 'download' && action !== 'preview') {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 404 });
  }

  const id = new URL(request.url).searchParams.get('run');
  if (!id) return NextResponse.json({ error: 'Say which run.' }, { status: 400 });

  /**
   * `print`, not `edit`.
   *
   * Reading back cards the school has already built is the same act as printing
   * them, and the person asked for a copy is often a clerk who may not change a
   * mark. `requirePage` cannot be used here: it redirects, and a redirect
   * answered to `fetch` arrives at the browser as a login page pretending to be
   * a PDF.
   */
  const session = await getSession();
  if (!session?.school) {
    return NextResponse.json({ error: 'Your session has ended. Sign in again.' }, { status: 401 });
  }
  if (!can({ role: session.role, permissions: session.permissions }, 'exams', 'print')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const file = await readRunFile(id);
  if (!file) {
    return NextResponse.json(
      { error: 'These cards have not been built yet, or are no longer stored.' },
      { status: 404 },
    );
  }

  /*
   * `inline` for preview so the browser's own viewer opens it in a tab, and
   * `attachment` for download so it lands in the folder with the right name.
   * One file, two dispositions — rendering it twice would be two documents, and
   * a school that previews one card and sends another has no idea which it
   * released.
   */
  const disposition = action === 'preview' ? 'inline' : 'attachment';

  return new NextResponse(new Uint8Array(file.buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(file.buffer.byteLength),
      'Content-Disposition': `${disposition}; filename="${file.fileName}"`,
      // The bytes are stamped at generate time and never change under a run, so
      // a browser may keep them — but only for this signed-in person.
      'Cache-Control': 'private, max-age=300',
    },
  });
}
