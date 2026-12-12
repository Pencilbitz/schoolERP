'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Download, Eye, FileText, Loader2, Paperclip, Trash2, Upload } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { deleteLeaveFile, getLeaveFileUrl } from '@/features/leave/attachment-actions';
import {
  deleteChildLeaveFile,
  getChildLeaveFileUrl,
} from '@/features/parents/portal-actions';
import type { LeaveDocument } from '@/features/leave/attachments';
import {
  fileSizeLabel,
  LEAVE_FILE_ACCEPT,
  MAX_LEAVE_FILE_BYTES,
  MAX_LEAVE_FILES,
} from '@/features/leave/storage';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * The two halves of documents on a leave application: staging them before the
 * application exists, and reading them back once it does.
 *
 * ── Why staging is a separate component from listing ───────────────────────
 * Because an application has no id until it is submitted, and a document has
 * nowhere to go without one. `submit_leave_request` is what mints the row, so
 * the picker holds real `File` objects in React state and the upload happens on
 * the far side of a successful submit — which is also why a failed submit
 * cannot strand an object in the bucket.
 */

/* -------------------------------------------------------------------------- */
/* Before the application exists                                             */
/* -------------------------------------------------------------------------- */

export function LeaveFilePicker({
  files,
  onChange,
  disabled,
  hint,
}: {
  files: readonly File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
  /** What is worth attaching, in this surface's own words. */
  hint?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const full = files.length >= MAX_LEAVE_FILES;

  function pick(chosen: FileList | null) {
    if (!chosen) return;
    // Appended rather than replaced: a file input reports only the last pick,
    // so choosing twice would silently drop the first batch.
    const room = MAX_LEAVE_FILES - files.length;
    const picked = Array.from(chosen);
    if (picked.length > room) {
      toast.error(
        `An application can carry ${MAX_LEAVE_FILES} documents. ${picked.length - room} were not added.`,
      );
    }
    onChange([...files, ...picked.slice(0, Math.max(0, room))]);
    if (input.current) input.current.value = '';
  }

  const locked = disabled || full;

  /*
   * The native input stays in the page — it is what opens the system picker
   * and what a screen reader announces — but it is visually hidden behind a
   * button that looks like the rest of the form. The browser's own control
   * rendered as a bare "Choose Files  No file chosen" line with no border,
   * the one unstyled thing on the screen.
   */
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Documents</p>

      <div
        className={cn(
          'flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-input bg-surface/40 px-3 py-3',
          !locked && 'hover:border-primary/45 hover:bg-accent/30',
        )}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary-subtle-foreground">
          <Paperclip className="size-4" aria-hidden />
        </span>
        <p className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">
          {full
            ? `${MAX_LEAVE_FILES} of ${MAX_LEAVE_FILES} attached — the most one application can carry.`
            : (hint ??
              `Optional. Up to ${Math.round(MAX_LEAVE_FILE_BYTES / (1024 * 1024))} MB each — a medical certificate, a letter, a photograph of either.`)}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => input.current?.click()}
          disabled={locked}
        >
          <Upload aria-hidden />
          {files.length > 0 ? 'Add more' : 'Choose files'}
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          accept={LEAVE_FILE_ACCEPT}
          aria-label="Choose documents"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => pick(event.target.files)}
          disabled={locked}
        />
      </div>

      {files.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className="flex items-center gap-3 px-3 py-2">
              <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {fileSizeLabel(file.size)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="size-7 shrink-0 p-0 text-destructive"
                onClick={() => onChange(files.filter((_, i) => i !== index))}
                aria-label={`Remove ${file.name}`}
                disabled={disabled}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Once it does                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The documents already on an application.
 *
 * Used on both sides of the decision, which is why `canRemove` is a prop
 * rather than a role check: the applicant may take a paper back while the
 * request is still waiting, and an approver may never — but the approver must
 * still be able to open every one of them, which is the point of the feature.
 *
 * Opening goes through `getLeaveFileUrl` rather than an `href` baked in at
 * render: a signed URL lives five minutes, and an approver reading a queue
 * takes longer than that. See that action for why pre-signing is also a
 * disclosure problem.
 */
export function LeaveDocumentRows({
  documents,
  canRemove = false,
  onRemoved,
  surface = 'staff',
}: {
  documents: readonly LeaveDocument[];
  canRemove?: boolean;
  onRemoved?: () => void;
  /**
   * Which door the reader came through, and therefore which action to call.
   *
   * Not a detail that can be inferred: the two halves authorise through
   * different resolvers — `requireTenant` reads the dashboard's session,
   * `requireFamilyPortal` the portal's — and calling the staff action from
   * `/parent` would be refused by the guard rather than by any permission.
   */
  surface?: 'staff' | 'portal';
}) {
  const open_ = surface === 'portal' ? getChildLeaveFileUrl : getLeaveFileUrl;
  const remove_ = surface === 'portal' ? deleteChildLeaveFile : deleteLeaveFile;
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<LeaveDocument | null>(null);

  if (documents.length === 0) return null;

  function open(id: string, label: string) {
    setBusy(id);
    startTransition(async () => {
      const result = await open_(id, 'download');
      setBusy(null);
      if (!result.ok) {
        toast.error(result.error ?? 'Could not open that document.');
        return;
      }
      /*
       * `_blank` with `noopener`: the signed URL is a bearer token and must not
       * be reachable through `window.opener` from whatever renders it.
       *
       * The call happens after a server round trip, so transient user
       * activation may already have lapsed (Chrome allows ~5s, Safari less) and
       * the popup is then blocked — returning null. Silently doing nothing is
       * the worst outcome, so the window is checked and the reader is told what
       * to do instead.
       */
      const opened = window.open(result.data.url, '_blank', 'noopener,noreferrer');
      if (!opened) {
        toast.error(
          `${label} was blocked by the browser. Allow pop-ups for this site, or try again.`,
        );
      }
    });
  }

  function remove(id: string, label: string) {
    setBusy(id);
    startTransition(async () => {
      const result = await remove_(id);
      setBusy(null);
      if (!result.ok) {
        toast.error(result.error ?? 'Could not remove that document.');
        return;
      }
      toast.success(`${label} removed.`);
      onRemoved?.();
    });
  }

  return (
    <>
    <ul className="divide-y rounded-lg border">
      {documents.map((doc) => (
        <li key={doc.id} className="flex items-center gap-2 px-3 py-2">
          <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          {/* The name opens the preview: reading the certificate is what an
              approver came for, and a download per look clutters the
              Downloads folder with copies of other people's medical notes. */}
          <button
            type="button"
            onClick={() => setPreviewing(doc)}
            disabled={pending}
            className="min-w-0 flex-1 truncate text-left text-sm underline-offset-2 hover:underline disabled:opacity-60"
          >
            {doc.label}
          </button>
          {doc.sizeBytes !== null && (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {fileSizeLabel(doc.sizeBytes)}
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="size-7 shrink-0 p-0"
            onClick={() => setPreviewing(doc)}
            disabled={pending}
            aria-label={`Preview ${doc.label}`}
          >
            <Eye className="size-3.5" aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="size-7 shrink-0 p-0"
            onClick={() => open(doc.id, doc.label)}
            disabled={pending}
            aria-label={`Download ${doc.label}`}
          >
            <Download className="size-3.5" aria-hidden />
          </Button>
          {canRemove && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="size-7 shrink-0 p-0 text-destructive"
              onClick={() => remove(doc.id, doc.label)}
              disabled={pending || busy === doc.id}
              aria-label={`Remove ${doc.label}`}
            >
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          )}
        </li>
      ))}
    </ul>

    <LeaveDocumentPreview
      document={previewing}
      surface={surface}
      onClose={() => setPreviewing(null)}
      onDownload={(doc) => open(doc.id, doc.label)}
    />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Looking at one                                                            */
/* -------------------------------------------------------------------------- */

type PreviewKind = 'image' | 'pdf' | 'none';

/**
 * What the browser can draw in place. HEIC is an image the bucket accepts but
 * only Safari can decode, so it gets the download path like a Word file.
 */
function previewKind(doc: LeaveDocument): PreviewKind {
  const mime = (doc.mimeType ?? '').toLowerCase();
  const ext = doc.label.split('.').pop()?.toLowerCase() ?? '';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime === 'image/heic' || ext === 'heic') return 'none';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'image';
  return 'none';
}

/**
 * One document, shown inside the page.
 *
 * The link is signed when the dialog opens and WITHOUT the download
 * disposition, so the browser renders it rather than saving it. It still
 * expires in five minutes; what is already on screen stays on screen.
 */
function LeaveDocumentPreview({
  document: doc,
  surface,
  onClose,
  onDownload,
}: {
  document: LeaveDocument | null;
  surface: 'staff' | 'portal';
  onClose: () => void;
  onDownload: (doc: LeaveDocument) => void;
}) {
  const [signed, setSigned] = useState<{
    id: string;
    url: string | null;
    error: string | null;
  } | null>(null);

  const kind = doc ? previewKind(doc) : 'none';

  // Signed once per document opened. Keyed on the id, so opening a different
  // paper never shows the previous one's link, and a late answer for a paper
  // already closed is dropped.
  useEffect(() => {
    if (!doc || kind === 'none') return;
    let live = true;
    const sign = surface === 'portal' ? getChildLeaveFileUrl : getLeaveFileUrl;
    void sign(doc.id, 'inline').then((result) => {
      if (!live) return;
      setSigned(
        result.ok
          ? { id: doc.id, url: result.data.url, error: null }
          : { id: doc.id, url: null, error: result.error ?? 'Could not open that document.' },
      );
    });
    return () => {
      live = false;
    };
  }, [doc, kind, surface]);

  const url = doc && signed?.id === doc.id ? signed.url : null;
  const error = doc && signed?.id === doc.id ? signed.error : null;

  // Forget the link on close: it lives five minutes, and reopening the same
  // paper later must sign a fresh one rather than show an expired one.
  function close() {
    setSigned(null);
    onClose();
  }

  return (
    <Dialog
      open={doc !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{doc?.label ?? 'Document'}</DialogTitle>
          <DialogDescription>
            {doc?.sizeBytes != null ? fileSizeLabel(doc.sizeBytes) : 'Attached to the leave application'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-[16rem] items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
          {kind === 'none' ? (
            <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
              <FileText className="size-8" aria-hidden />
              <p>This kind of file can&rsquo;t be shown here. Download it to open it.</p>
            </div>
          ) : error ? (
            <p className="p-8 text-center text-sm text-destructive">{error}</p>
          ) : !url ? (
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />
          ) : kind === 'image' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={doc?.label ?? 'Attached document'}
              className="max-h-[70dvh] w-auto max-w-full object-contain"
            />
          ) : (
            <iframe
              title={doc?.label ?? 'Attached document'}
              src={url}
              className="h-[70dvh] w-full bg-white"
            />
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
          {doc && (
            <Button variant="outline" onClick={() => onDownload(doc)}>
              <Download className="size-4" aria-hidden />
              Download
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The paper-clip and a count, for a queue row.
 *
 * An approver scanning thirty applications needs to know which carry papers
 * before opening any of them — otherwise they open all thirty.
 */
export function LeaveDocumentCount({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Paperclip className="size-3" aria-hidden />
      <span className="tabular-nums">{count}</span>
      <span className="sr-only">{count === 1 ? 'document' : 'documents'} attached</span>
    </span>
  );
}
