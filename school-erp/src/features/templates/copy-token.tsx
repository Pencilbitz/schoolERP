'use client';

import { Check, Copy } from '@/components/icon-set';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * A token, click to copy (§12).
 *
 * ── Why copy and not only insert ────────────────────────────────────────────
 * The designers insert at a caret, which is right when the person is already
 * in the design. The registry screen is where somebody goes to FIND OUT what a
 * field is called — usually with the design open in another tab, or a
 * spreadsheet of tokens they are migrating from the other ERP. There is
 * nothing to insert into, and the alternative is retyping `{{attendance_
 * working_days}}` by eye, which is how a template ends up with a token that is
 * silently one letter wrong.
 *
 * Deliberately no toast. A copy is confirmed by the tick on the thing that was
 * clicked; a toast for something this small is a notification a person has to
 * dismiss forty times while they work down a list.
 */
export function CopyToken({ text, muted = false }: { text: string; muted?: boolean }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={() => {
        /*
          `writeText` rejects when the document is not focused or the page is
          not on a secure origin. Swallowed: the button simply does not tick,
          which is the honest outcome, and an error toast about clipboard
          permissions is not something a school can act on.
        */
        void navigator.clipboard
          ?.writeText(text)
          .then(() => setCopied(true))
          .catch(() => undefined);
      }}
      title={`Copy ${text}`}
      className={cn(
        'group inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-xs',
        'transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        muted ? 'bg-transparent text-muted-foreground hover:bg-muted' : 'bg-muted hover:bg-muted/70',
      )}
    >
      <code className="truncate">{text}</code>
      {copied ? (
        <Check className="size-3 shrink-0 text-success-strong" aria-hidden />
      ) : (
        <Copy
          className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-60"
          aria-hidden
        />
      )}
      <span className="sr-only">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
