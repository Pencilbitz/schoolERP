'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Download, Loader2, Upload } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  downloadMyChildsDocument,
  recordMyChildsDocument,
  requestMyChildsDocumentUpload,
} from '@/features/students/parent-document-actions';
import { createClient } from '@/lib/supabase/client';
import { toastResult } from '@/lib/forms';

const MAX_BYTES = 10 * 1024 * 1024;

/**
 * What the `student-docs` bucket will actually take.
 *
 * Read off the bucket rather than guessed: it carries an allowed-MIME list, and
 * `accept="image/*"` would let a parent choose a GIF or an SVG that the storage
 * layer then refuses AFTER the upload — which on a phone is a minute of a
 * progress bar followed by a failure they can do nothing about. Offering only
 * what will be accepted is the difference between a picker that works and one
 * that lies.
 */
const ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/heic',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
].join(',');

/**
 * Send a copy, or take one away — on one row of the family's checklist.
 *
 * ── Three steps, and the middle one is not ours ────────────────────────────
 * `requestMyChildsDocumentUpload` mints a signed upload URL for a path the
 * SERVER chose; the browser PUTs the bytes straight to storage with
 * `uploadToSignedUrl`; `recordMyChildsDocument` then files the path against the
 * checklist. The file never crosses a server action, because a 4 MB scan
 * base64'd into a POST body is a request Next refuses — and the family never
 * gains write access to the bucket, because the permission they are handed is
 * spent on that one object.
 *
 * ── Why the size is checked here as well as there ──────────────────────────
 * Not as a security measure — it is trivially skipped, and the server's own
 * limit is what binds. It is so a parent on a phone photographing a birth
 * certificate is told "under 10 MB" before a minute of upload, rather than
 * after it.
 */
export function DocumentRowActions({
  studentId,
  documentId,
  documentName,
  hasFile,
  canUpload,
  canDownload,
}: {
  studentId: string;
  documentId: string;
  documentName: string;
  /** A copy is already on file — the label becomes "Replace". */
  hasFile: boolean;
  canUpload: boolean;
  canDownload: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'upload' | 'download' | null>(null);

  async function send(file: File) {
    if (file.size > MAX_BYTES) {
      toast.error('Files must be under 10 MB. Try photographing one page at a time.');
      return;
    }

    setBusy('upload');
    try {
      const slot = toastResult(
        await requestMyChildsDocumentUpload(studentId, documentName, file.name),
      );
      if (!slot) return;

      const supabase = createClient();
      const { error } = await supabase.storage
        .from('student-docs')
        .uploadToSignedUrl(slot.path, slot.token, file);

      if (error) {
        /* The bucket's own refusal, where it gave one — "mime type … is not
           supported" is a sentence a parent can act on ("send a photo or a
           PDF"), and burying it under a generic apology is how a support call
           starts. */
        toast.error(
          /mime type/i.test(error.message)
            ? 'That kind of file cannot be sent. Please send a photo or a PDF.'
            : 'The file could not be sent. Please try again.',
        );
        return;
      }

      const filed = toastResult(
        await recordMyChildsDocument(studentId, documentName, slot.path),
        'Sent to the school. They will check it against the original.',
      );
      // The row's badge moves to "Copy received" only once the record lands, so
      // nothing is claimed until the school can actually see it.
      if (filed !== null) window.location.reload();
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  }

  async function take() {
    setBusy('download');
    const link = toastResult(await downloadMyChildsDocument(studentId, documentId));
    setBusy(null);
    if (!link) return;
    /* A new tab, not a `download` attribute: the signed URL is cross-origin,
       so the attribute is ignored and the anchor would navigate the portal
       away from itself. */
    window.open(link.url, '_blank', 'noopener,noreferrer');
  }

  if (!canUpload && !canDownload) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canDownload && hasFile && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => void take()}
          disabled={busy !== null}
        >
          {busy === 'download' ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Download className="size-4" aria-hidden />
          )}
          Download
        </Button>
      )}

      {canUpload && (
        <>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void send(file);
            }}
          />
          <Button
            size="sm"
            variant={hasFile ? 'outline' : 'default'}
            onClick={() => input.current?.click()}
            disabled={busy !== null}
          >
            {busy === 'upload' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Upload className="size-4" aria-hidden />
            )}
            {busy === 'upload' ? 'Sending…' : hasFile ? 'Replace copy' : 'Send a copy'}
          </Button>
        </>
      )}
    </div>
  );
}
