import { toast } from 'sonner';

/**
 * Printing and saving a document without leaving the page it was built on.
 *
 * ── Why not `print-window.ts` ───────────────────────────────────────────────
 * `printThrough` opens a second browser window and writes the document into it.
 * That is the right shape when the click IS the whole interaction — a receipt,
 * an ID card, a bundle of forty letters. It is the wrong shape for a document
 * the clerk is still working on: the certificate they were reading disappears
 * behind a new window, the pop-up blocker eats it on roughly one machine in
 * three, and coming back to correct a line means finding the original tab again.
 *
 * A hidden iframe prints the same markup from the page the person is already
 * looking at. Nothing is navigated, nothing can be blocked, and the document
 * stays on screen behind the browser's print sheet.
 *
 * A school that wants a file rather than paper does not go through that sheet
 * at all — `downloadPdf` sends the same markup to the server and gets a PDF
 * back. Same markup, two endings.
 *
 * ── Why the frame is not removed immediately ────────────────────────────────
 * `print()` returns as soon as the sheet is shown, not when printing finishes.
 * Tearing the frame down at that point cancels the job in Safari and prints a
 * blank page in Firefox. So it is removed on `afterprint`, with a long timer
 * behind it for the browsers that never fire one.
 *
 * ── Why the markup goes on before the frame goes in ─────────────────────────
 * An iframe added to the page with no `src` and no `srcdoc` loads an empty
 * `about:blank` first, and fires `load` for it synchronously, inside
 * `appendChild`. When `srcdoc` was set after appending, the handler below
 * caught THAT load and printed the empty document: Chrome's print sheet opened
 * on a blank page with only its own header and footer. So `srcdoc` is set while
 * the frame is still detached, and only a load of `about:srcdoc` prints, once.
 */

/** How long a print sheet may stay open before the frame is reclaimed anyway. */
const ABANDONED_AFTER = 120_000;

export function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('title', 'Print');
  frame.style.cssText =
    'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';

  let printed = false;

  frame.addEventListener('load', () => {
    const win = frame.contentWindow;
    // Not the document yet: an empty start page, or a load after printing.
    if (printed || (win && win.location.href !== 'about:srcdoc')) return;
    printed = true;

    if (!win) {
      frame.remove();
      toast.error('The document could not be prepared for printing.');
      return;
    }

    let gone = false;
    const reclaim = () => {
      if (gone) return;
      gone = true;
      window.setTimeout(() => frame.remove(), 400);
    };

    win.addEventListener('afterprint', reclaim, { once: true });
    window.setTimeout(reclaim, ABANDONED_AFTER);

    win.focus();
    win.print();
  });

  // `srcdoc` rather than document.write: the markup arrives as one complete
  // document. Set BEFORE the frame is attached, so its first load is the
  // document and not an empty page (see the note at the top of this file).
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

/**
 * Which renderers this page has already asked the server to open.
 *
 * Per page load, not per button. A register of fifty rows carries fifty
 * Download buttons and the clerk's pointer crosses several of them on the way
 * to the one they want; without this, each crossing is another request.
 *
 * A set rather than a flag, because there is more than one door now and they
 * are not interchangeable. An anonymous applicant cannot reach
 * `/api/documents/pdf` at all — the middleware answers them with a redirect to
 * the sign-in page — so a portal page firing the office's warm-up warmed
 * nothing and still paid the browser launch on the click.
 */
const warmed = new Set<string>();

/**
 * Tell the server to get its PDF engine up, and do not wait for the answer.
 *
 * ── What this is worth ─────────────────────────────────────────────────────
 * The first download after a server starts pays about 1.5 seconds to launch
 * headless Chrome; every one after it costs around a quarter of a second. That
 * is the whole of the "downloads are slow" complaint — it is one slow download,
 * and it is whichever one happens to be first.
 *
 * So the launch is moved off the click. Callers fire this on `pointerenter` or
 * `focus` of a Download button: by the time a hand has travelled and the server
 * action has rendered the markup, the browser is open and the click pays only
 * for the layout.
 *
 * ── Why it never reports anything ──────────────────────────────────────────
 * Nothing has been asked for yet. A clerk who merely moved the mouse past a
 * button must not be told that something failed, and a warm-up that does fail
 * costs nothing — the download itself relaunches and reports properly. Hovering
 * is not a request, so it cannot produce an error message.
 */
export function warmPdfRenderer(): void {
  warmPdfRendererAt('/api/documents/pdf');
}

/**
 * The same, for a page whose PDFs come out of a different door.
 *
 * Deliberately NOT an optional parameter on `warmPdfRenderer`. Every caller of
 * that one passes it straight to `onPointerEnter`/`onFocus`, where React hands
 * the handler a synthetic event as its first argument — so an optional
 * `endpoint` would silently become `[object Object]` at every existing call
 * site and warm a 404 instead of the renderer. Two names, no way to hold it
 * wrong.
 */
export function warmPdfRendererAt(endpoint: string): void {
  if (warmed.has(endpoint)) return;
  warmed.add(endpoint);
  void fetch(endpoint, { method: 'GET', cache: 'no-store' }).catch(() => {});
}

/**
 * Save the document as a PDF.
 *
 * ── What this used to be ────────────────────────────────────────────────────
 * A `.html` file, with a comment here defending it: there was no renderer on
 * the server, and every browser can already reach "Save as PDF" from the print
 * sheet. Both halves were true and the conclusion was still wrong. A school
 * asked to email a bonafide got a web page; a parent opened it on a phone and
 * saw a document with the school's crest missing and no page boundaries at
 * all; and a clerk told to "open it and print it to PDF" was being handed the
 * job the button claimed to have done. Download meant download everywhere else
 * in the world, and here it meant "here are the ingredients".
 *
 * So the markup now goes to `/api/documents/pdf`, which lays it out through the
 * same engine the print sheet uses and hands back the file. Print and Download
 * still start from the identical markup — the invariant every register in this
 * codebase is built on — and now they end at the identical page as well.
 *
 * ── Why it can fail, and what happens when it does ─────────────────────────
 * Laying a document out happens on the server, so it can time out or come back
 * refused where saving a blob could not. It reports rather than throws: the
 * caller has usually just ISSUED the thing being saved — a number is minted and
 * a register row is written — and a rejected promise there would read as though
 * the certificate itself had failed. `false` means the document exists and only
 * the file did not; the message has already been shown.
 */
export async function downloadPdf(html: string, fileName: string): Promise<boolean> {
  return savePdfFrom({
    endpoint: '/api/documents/pdf',
    payload: { html, fileName },
    fileName,
    /*
     * What came back has to BE a PDF, not merely have arrived without complaint.
     *
     * A session that lapsed between opening the register and pressing Download
     * is answered by the middleware with the sign-in page — at 200, because
     * that is a page and not an error. Saving that blob under the certificate's
     * name puts a file called `Bonafide-Certificate-BC-7-Aarav-Sharma.pdf` in
     * somebody's Downloads folder that opens as a login screen, and they would
     * reasonably conclude the certificate itself was corrupt.
     */
    whenNotPdf: 'Your session has expired. Sign in again and download it once more.',
  });
}

/**
 * Ask a route for a PDF and hand the browser the file it sends back.
 *
 * ── Why the endpoint is a parameter ────────────────────────────────────────
 * Because there are two doors and they are not interchangeable. The office's
 * `/api/documents/pdf` takes the markup the clerk is already looking at and
 * requires a session. The public portal has neither: an applicant holds a
 * reference number, not a session, and must not be able to post markup at all
 * — so `/api/portal/admission/document` takes the four values that identify
 * the family and rebuilds the document itself.
 *
 * What both share is everything below: the same check that what arrived is a
 * file and not a login page, the same reporting, the same save. Duplicating it
 * per door is how one of them silently stops checking.
 *
 * ── Why the server may name the file ───────────────────────────────────────
 * `fileName` is what the caller would like it called; a
 * `Content-Disposition: attachment; filename="…"` on the response wins. On the
 * portal the caller genuinely does not know the name — the reference number
 * and the child's name belong to the record, which is server-side — so the
 * route names it and this honours that.
 */
export async function savePdfFrom({
  endpoint,
  payload,
  fileName,
  whenNotPdf = 'The document could not be saved as a PDF.',
}: {
  endpoint: string;
  payload: unknown;
  fileName: string;
  whenNotPdf?: string;
}): Promise<boolean> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    toast.error('The document could not be saved — check your connection and try again.');
    return false;
  }

  if (!response.ok) {
    const said = await response
      .json()
      .then((body: { error?: string }) => body.error)
      .catch(() => null);
    toast.error(said ?? 'The document could not be saved as a PDF.');
    return false;
  }

  const kind = response.headers.get('Content-Type') ?? '';
  if (!kind.startsWith('application/pdf')) {
    toast.error(whenNotPdf);
    return false;
  }

  saveBlob(await response.blob(), namedBy(response) ?? fileName);
  return true;
}

/** The name the server asked for, if it asked for one. */
function namedBy(response: Response): string | null {
  const header = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(header);
  return match ? match[1] : null;
}

/** Hand a blob to the browser under a name. */
function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = fileName;
  link.click();

  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * A file name a school can find again — `@/lib/documents/file-name`.
 *
 * Re-exported rather than defined here so a route handler can name its own file
 * without importing this module, which reaches for `sonner` and therefore for
 * the browser. Every caller in the app still reads `from '@/lib/print-frame'`.
 */
export { documentFileName } from '@/lib/documents/file-name';
