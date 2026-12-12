'use client';

/*
 * `'use client'` is new here, for the same reason as `lib/forms.ts`: this
 * module opens a `window`, so it was never anything but browser code, and the missing
 * directive made G2.2 see a server module importing the (client) notice
 * renderer.
 */

import { toast } from 'sonner';
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * Opening a print window from a server action.
 *
 * The window is opened SYNCHRONOUSLY inside the click handler and only then
 * filled. After an `await` the call has crossed a task boundary and every
 * browser treats it as a pop-up — which is why this helper exists rather than
 * each screen writing the same four lines and one of them getting it wrong.
 *
 * The work is handed in as a thunk returning an action result, so the same
 * helper serves "issue and print", "print again" and "print the whole bundle":
 * a failure closes the window and says why, rather than leaving a blank tab
 * with a spinner in it.
 */
export function printThrough(
  work: () => Promise<{ ok: true; data: { html: string } } | { ok: false; error: string }>,
  preparing = 'Preparing the document…',
): void {
  const win = window.open('', '_blank', 'width=900,height=1000');
  if (!win) {
    toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
    return;
  }
  win.document.write(`<p style="font:14px sans-serif;padding:24px">${preparing}</p>`);

  void work().then((result) => {
    if (!result.ok) {
      win.close();
      notifyActionFailure(result);
      return;
    }
    win.document.open();
    win.document.write(result.data.html);
    win.document.close();
  });
}
