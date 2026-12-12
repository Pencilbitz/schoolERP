import { NextResponse, type NextRequest } from 'next/server';

import { buildPortalDocument } from '@/features/admission/portal/document';
import { documentFileName } from '@/lib/documents/file-name';
import { MAX_DOCUMENT_BYTES, PdfBusyError, prewarm, renderPdf } from '@/lib/documents/pdf';

/**
 * A family's own admission form, as a PDF.
 *
 * ── Why this is not `/api/documents/pdf` ───────────────────────────────────
 * That route takes the markup from the caller and requires a signed-in session,
 * which is exactly right for the office: the clerk has already paid to render
 * the document they are looking at, and a session is what stops the route being
 * a rendering service for the internet.
 *
 * Neither half survives contact with a parent. An applicant has no session —
 * they have a reference number and the phone number they applied with — so the
 * session check refuses them, which is how every Download button on the public
 * portal came to hand back a web page instead of a file. And the obvious repair
 * of dropping the session check is how you publish an anonymous HTML-to-PDF
 * renderer.
 *
 * So this route accepts no markup at all. It takes the same four values the
 * portal already proves itself with — school code, reference, phone, template —
 * and rebuilds the document server-side through `buildPortalDocument`, whose
 * first act is to ask `portal_printable` whether this pair may have this design
 * at the stage their record has reached. The only thing a caller can do by
 * posting to it is ask for a document they were already entitled to read.
 *
 * ── Why a route and not a server action ────────────────────────────────────
 * A server action answers with JSON. This answers with bytes, and with the
 * `Content-Disposition` that makes a phone save the file under a name the
 * parent will recognise in March rather than opening it in a tab.
 */

export const runtime = 'nodejs';
/** A cold container launches Chromium first. Thirty seconds is not enough. */
export const maxDuration = 60;
/** A document about one child, built per request. Nothing here is prerendered. */
export const dynamic = 'force-dynamic';

/**
 * Open Chromium now, so the press that follows does not have to.
 *
 * The measured shape of a download is about a second and a half of browser
 * launch followed by a quarter-second of actual work, and only the first
 * download of a server process pays the launch. The portal fires this when a
 * finger starts moving towards the button (`warmPdfRendererAt`), so the launch
 * runs beside the merge instead of behind it.
 *
 * It tells an anonymous caller nothing — there is no record named, no template,
 * and the answer is the same for everybody. Awaited rather than fired and
 * forgotten: on a serverless host a response that returns before its promise
 * settles may have the container frozen underneath it, leaving a half-launched
 * browser for the very request this was meant to help.
 */
export async function GET() {
  return NextResponse.json(
    { warm: await prewarm() },
    { headers: { 'Cache-Control': 'no-store, private' } },
  );
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed request.' }, { status: 400 });
  }

  const { code, reference, phone, templateId } = (body ?? {}) as Record<string, unknown>;

  if (
    typeof reference !== 'string' ||
    typeof phone !== 'string' ||
    typeof templateId !== 'string'
  ) {
    return NextResponse.json({ error: 'That form could not be produced.' }, { status: 400 });
  }

  /*
   * `standalone: false` — the renderer draws the page boundary itself. The
   * grey desk and the drop shadow are for reading in a tab; laid out into a
   * PDF they come out as a screenshot of a web page.
   */
  const built = await buildPortalDocument(
    reference,
    phone,
    templateId,
    typeof code === 'string' && code.trim() ? code : undefined,
    false,
  );

  /*
   * A refusal is the caller's message, verbatim — but always 403, never 404.
   *
   * `buildPortalDocument` is deliberately unable to tell a wrong phone number
   * from a reference that does not exist, and the status code must not put
   * that distinction back: a 404 on one reference and a 403 on another is an
   * oracle for which children applied here.
   */
  if (!built.ok) {
    return NextResponse.json({ error: built.error }, { status: 403 });
  }

  /*
   * `preview` means the school said a file of this form may not circulate
   * before the seat is decided. Honoured here as well as in the page that
   * hides the button — a button nobody drew is not a check, and this route is
   * reachable without it.
   */
  if (built.data.mode !== 'download') {
    return NextResponse.json(
      { error: 'This school offers this form to read on screen only.' },
      { status: 403 },
    );
  }

  if (Buffer.byteLength(built.data.html, 'utf8') > MAX_DOCUMENT_BYTES) {
    return NextResponse.json(
      { error: 'That form is too large to save as one file. Please call the school office.' },
      { status: 413 },
    );
  }

  /*
   * Named for the folder it lands in: the design, the reference and the child.
   * A parent applying to four schools ends up with four of these, and
   * `document.pdf` four times is not a set of files anybody can use.
   */
  const named = documentFileName(
    `${built.data.name} ${built.data.reference} ${built.data.subject}`,
  );

  try {
    const pdf = await renderPdf(built.data.html);
    return new NextResponse(pdf as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdf.byteLength),
        'Content-Disposition': `attachment; filename="${named}"`,
        // A form about a child. Nothing between here and the parent keeps a copy.
        'Cache-Control': 'no-store, private',
      },
    });
  } catch (error) {
    // Busy is not broken. See the same branch in `/api/documents/pdf`.
    if (error instanceof PdfBusyError) {
      return NextResponse.json(
        { error: 'Several documents are being prepared at once. Try again in a moment.' },
        { status: 503, headers: { 'Retry-After': '10' } },
      );
    }

    console.error('[portal/admission/document] render failed', error);
    return NextResponse.json(
      { error: 'The form could not be prepared as a PDF. Try again, or read it on screen.' },
      { status: 500 },
    );
  }
}
