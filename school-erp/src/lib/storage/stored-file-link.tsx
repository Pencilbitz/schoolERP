'use client';

/**
 * Opening a file that lives in a private bucket.
 *
 * Every document link in the application used to be a plain `<a href={url}>`
 * pointing at a public storage URL. The buckets went private in 0394 and the
 * column now holds a PATH, which an anchor cannot follow.
 *
 * Signing happens on the CLICK, not when the list renders. A page of documents
 * is twenty files and a family opens one of them; pre-signing the list would
 * mint nineteen links nobody follows, and any link minted at render time is
 * already ageing while the page sits open. Signing at the moment of asking also
 * means the permission is evaluated then — a session that has since lost its
 * reach gets a refusal rather than a link that still works.
 */

import { ExternalLink, Loader2 } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';

/** An already-signed link, or a legacy absolute URL, opens as it stands. */
function isAbsolute(value: string): boolean {
  return value.startsWith('http://') || value.startsWith('https://');
}

/**
 * Sign and open, with no markup attached.
 *
 * The document panels want a button; the evidence chips on a disciplinary
 * incident want a chip. Both want the same act, and two copies of it is two
 * answers to what happens when a file has been removed.
 */
export async function openStoredFile(bucket: string, path: string): Promise<void> {
  if (isAbsolute(path)) {
    window.open(path, '_blank', 'noopener,noreferrer');
    return;
  }

  const supabase = createClient();
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 5);

  if (error || !data?.signedUrl) {
    toast.error('That file could not be opened. It may have been removed.');
    return;
  }
  window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
}

export function StoredFileLink({
  bucket,
  path,
  children,
  className,
  variant = 'link',
  size = 'sm',
}: {
  bucket: string;
  path: string;
  children?: React.ReactNode;
  className?: string;
  variant?: 'link' | 'ghost' | 'outline' | 'secondary';
  size?: 'sm' | 'default' | 'icon';
}) {
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    try {
      await openStoredFile(bucket, path);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      disabled={busy}
      onClick={open}
    >
      {busy ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <ExternalLink className="size-3.5" />
      )}
      {children ?? 'Open file'}
    </Button>
  );
}
