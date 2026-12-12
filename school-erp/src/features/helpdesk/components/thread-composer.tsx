'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Loader2, Paperclip, Send, Trash2, UserRound } from '@/components/icons';
import { PickList } from '@/features/helpdesk/components/pick-list';
import {
  fileSizeLabel,
  MAX_TICKET_FILE_BYTES,
  TICKET_FILE_ACCEPT,
} from '@/features/helpdesk/storage';
import { uploadTicketFiles } from '@/features/helpdesk/upload';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

/**
 * The box you write a reply in — text, files, and who else should hear about it.
 *
 * ── Why one component for three boxes ──────────────────────────────────────
 * The staff conversation, the staff internal note and the family's thread are
 * the same act with different audiences, and the FIRST version of this module
 * made that mistake in the opposite direction: three text boxes, and a separate
 * attachments panel underneath all of them. So sending a photograph with a reply
 * was two gestures in two places, and the photograph arrived detached from the
 * sentence explaining it.
 *
 * ── Order matters, and it is the same order everywhere ─────────────────────
 * The MESSAGE is posted first, then the files. A reply that saved and whose
 * attachment failed is a reply the other side can see, asking about a photograph
 * that is not there — recoverable, and the composer says which file to re-attach.
 * The reverse — files up, message lost — is an orphan nobody ever learns about.
 */
export interface ComposerPerson {
  value: string;
  label: string;
}

export function ThreadComposer({
  schoolId,
  ticketId,
  placeholder,
  submitLabel,
  tone = 'primary',
  notice,
  /** Files are filed as agent-only. Never offered on a family's composer. */
  internal = false,
  /**
   * Colleagues who can be told about this note.
   *
   * Only a NOTIFICATION — being tagged does not grant anybody access to a ticket
   * they could not already open. The copy says so, because "tag somebody in" reads
   * like it might.
   */
  people,
  onSend,
  onRecordFile,
}: {
  schoolId: string;
  ticketId: string;
  placeholder: string;
  submitLabel: string;
  tone?: 'primary' | 'amber';
  /** A sentence above the box — "replying reopens this", and the like. */
  notice?: string;
  internal?: boolean;
  people?: ComposerPerson[];
  onSend: (input: { body: string; notifyStaffIds: string[] }) => Promise<boolean>;
  onRecordFile: (input: {
    ticketId: string;
    storagePath: string;
    label: string;
    mimeType: string | null;
    sizeBytes: number | null;
    internal?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [notify, setNotify] = useState<string[]>([]);
  const [tagging, setTagging] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const canSend = body.trim().length > 0 || files.length > 0;

  const send = async () => {
    if (!canSend || busy) return;
    setBusy(true);
    try {
      /*
       * A file with no words is still a reply — somebody photographs the broken
       * thing and sends it. The body falls back to a sentence rather than being
       * refused, because `ticket_messages_body_sane` demands a non-empty one and
       * "say something as well" is a rule nobody would thank us for.
       */
      const text =
        body.trim() ||
        `Attached ${files.length} file${files.length === 1 ? '' : 's'}.`;

      const sent = await onSend({ body: text, notifyStaffIds: notify });
      if (!sent) return;

      if (files.length > 0) {
        const outcome = await uploadTicketFiles(files, {
          schoolId,
          ticketId,
          internal,
          record: onRecordFile,
        });
        for (const problem of outcome.problems) toast.error(problem);
      }

      setBody('');
      setFiles([]);
      setNotify([]);
      setTagging(false);
      if (fileInput.current) fileInput.current.value = '';
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {notice && (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {notice}
        </p>
      )}

      {files.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="flex max-w-full items-center gap-2 rounded-xl border border-border bg-muted/40 py-1 pr-1 pl-2.5"
            >
              <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 max-w-48 truncate text-xs font-medium">{file.name}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {fileSizeLabel(file.size)}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="size-6 shrink-0 rounded-full p-0 text-muted-foreground hover:text-destructive"
                onClick={() => setFiles((held) => held.filter((_, i) => i !== index))}
                aria-label={`Remove ${file.name}`}
                disabled={busy}
              >
                <Trash2 className="size-3" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {tagging && people && (
        <div className="rounded-xl border border-border bg-muted/30 p-3">
          <PickList
            label="Also tell"
            hint="They get a notification with this note. It does not give anyone access they did not already have."
            empty="No colleagues to tell."
            options={people}
            selected={notify}
            onToggle={(value) =>
              setNotify((held) =>
                held.includes(value) ? held.filter((id) => id !== value) : [...held, value],
              )
            }
          />
        </div>
      )}

      {/* The chat row: attach, the field, send — the phone's composer. */}
      <div className="flex items-end gap-2">
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={TICKET_FILE_ACCEPT || undefined}
          className="hidden"
          aria-label="Attach files"
          onChange={(event) => {
            const chosen = event.target.files;
            if (!chosen) return;
            setFiles((held) => [...held, ...Array.from(chosen)]);
            if (fileInput.current) fileInput.current.value = '';
          }}
          disabled={busy}
        />
        <Button
          type="button"
          variant="outline"
          className="relative size-10 shrink-0 rounded-full p-0"
          onClick={() => fileInput.current?.click()}
          disabled={busy}
          aria-label={`Attach files, up to ${Math.round(MAX_TICKET_FILE_BYTES / (1024 * 1024))} MB each`}
          title={`Attach — any file, up to ${Math.round(MAX_TICKET_FILE_BYTES / (1024 * 1024))} MB each`}
        >
          <Paperclip className="size-4.5" aria-hidden />
          {files.length > 0 && (
            <span className="absolute -top-1 -right-1 rounded-full bg-primary px-1.5 text-[10px] font-semibold tabular-nums text-primary-foreground">
              {files.length}
            </span>
          )}
        </Button>

        {people && people.length > 0 && (
          <Button
            type="button"
            variant="outline"
            className={cn('relative size-10 shrink-0 rounded-full p-0', tagging && 'bg-accent')}
            onClick={() => setTagging((on) => !on)}
            disabled={busy}
            aria-label="Tag colleagues"
            title="Tag colleagues"
          >
            <UserRound className="size-4.5" aria-hidden />
            {notify.length > 0 && (
              <span className="absolute -top-1 -right-1 rounded-full bg-primary px-1.5 text-[10px] font-semibold tabular-nums text-primary-foreground">
                {notify.length}
              </span>
            )}
          </Button>
        )}

        <Textarea
          rows={1}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends, Shift+Enter breaks the line — what every chat does.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder={placeholder}
          disabled={busy}
          className={cn(
            'field-sizing-content max-h-40 min-h-10 flex-1 resize-none rounded-2xl py-2.5',
            tone === 'amber' && 'focus-visible:ring-amber-500/40',
          )}
        />

        <Button
          type="button"
          onClick={send}
          disabled={busy || !canSend}
          className={cn(
            'size-10 shrink-0 rounded-full p-0',
            tone === 'amber' && 'bg-amber-500 text-white hover:bg-amber-600',
          )}
          aria-label={submitLabel}
          title={`${submitLabel} (Enter)`}
        >
          {busy ? (
            <Loader2 className="size-4.5 animate-spin" aria-hidden />
          ) : (
            <Send className="size-4.5" aria-hidden />
          )}
        </Button>
      </div>
    </div>
  );
}
