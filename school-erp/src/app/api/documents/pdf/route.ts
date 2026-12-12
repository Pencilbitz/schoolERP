import { NextResponse, type NextRequest } from 'next/server';

import { getSession } from '@/lib/auth/session';
import { MAX_DOCUMENT_BYTES, PdfBusyError, prewarm, renderPdf } from '@/lib/documents/pdf';

/**
 * The one door every Download button in the app goes through.
 *
 * ── Why a route and not a server action ────────────────────────────────────
 * Server actions answer with JSON. This answers with bytes, and with the
 * `Content-Disposition` that makes a browser save them under the name the
 * school will look for in March. Streaming a file back is what a route handler
 * is for.
 *
 * ── Why the caller sends the markup ────────────────────────────────────────
 * Because the caller already has it, and already paid for it. Every one of
 * these buttons sits next to a Print button that renders the same document
 * from the same server call — a certificate that was just issued and numbered,
 * a receipt that was just taken. Re-deriving it here would mean a second trip
 * through the issuing path per download, and any drift between the two
 * derivations would be a file that disagrees with the paper.
 *
 * The markup is therefore treated as untrusted input, because a caller can post
 * anything: nothing in it executes, and what it may fetch is fenced in
 * `renderPdf`. A signed-in session is required so this is not a rendering
 * service for the internet at large.
 */

export const runtime = 'nodejs';
/** A cold container launches Chromium first. Thirty seconds is not enough. */
export const maxDuration = 60;

/**
 * Open Chromium now, so the press that follows does not have to.
 *
 * ── Why a GET on the same route ────────────────────────────────────────────
 * Because it is the same resource, answering the same question a beat early.
 * The measured shape of a download is 1.5 seconds of browser launch followed by
 * roughly a quarter-second of actual work, and only the FIRST download of a
 * server process pays the launch — which is why the complaint is never "PDFs
 * are slow", it is "the first one takes for ever and then they are fine".
 *
 * A register carrying Download buttons pings this as soon as a clerk reaches
 * for one (`warmPdfRenderer`), and the launch then runs beside the server
 * action that is rendering the markup instead of behind it.
 *
 * It is awaited rather than fired and forgotten: on a serverless host a
 * response returning before its promise settles may have the container frozen
 * underneath it, which would leave a half-launched browser to be found by the
 * very request this was meant to help. The caller does not wait for the answer.
 */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  return NextResponse.json(
    { warm: await prewarm() },
    { headers: { 'Cache-Control': 'no-store, private' } },
  );
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed request.' }, { status: 400 });
  }

  const { html, fileName } = (body ?? {}) as { html?: unknown; fileName?: unknown };
  if (typeof html !== 'string' || html.trim().length === 0) {
    return NextResponse.json({ error: 'There was no document to save.' }, { status: 400 });
  }
  if (Buffer.byteLength(html, 'utf8') > MAX_DOCUMENT_BYTES) {
    return NextResponse.json(
      { error: 'That document is too large to save in one file. Save it in smaller batches.' },
      { status: 413 },
    );
  }

  /*
   * Named here as well as trusted from the caller, so a name can never carry a
   * path or a quote into the header. Anything outside the conservative set is
   * folded to a hyphen — the same scrub `documentFileName` applies on the way
   * in, run again because this header is what a browser writes to disk.
   */
  const safe =
    (typeof fileName === 'string' ? fileName : '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 100) || 'document.pdf';
  const named = safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`;

  try {
    const pdf = await renderPdf(html);
    return new NextResponse(pdf as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdf.byteLength),
        'Content-Disposition': `attachment; filename="${named}"`,
        // A certificate is a record about a child. Nothing between here and the
        // clerk gets to keep a copy.
        'Cache-Control': 'no-store, private',
      },
    });
  } catch (error) {
    /*
     * Busy is not broken, and the two must not share a sentence. A full queue
     * clears itself in seconds, so telling a clerk to go and print it by hand
     * sends them to solve a problem that has already gone away — and `503`
     * rather than `500` is the honest status for a server that is merely
     * saturated. `Retry-After` is advisory here; nothing retries automatically,
     * because a second press is a decision a clerk should make.
     */
    if (error instanceof PdfBusyError) {
      return NextResponse.json(
        { error: 'Several documents are being prepared at once. Try again in a moment.' },
        { status: 503, headers: { 'Retry-After': '10' } },
      );
    }

    console.error('[documents/pdf] render failed', error);
    return NextResponse.json(
      { error: 'The document could not be prepared as a PDF. Print it instead, or try again.' },
      { status: 500 },
    );
  }
}
