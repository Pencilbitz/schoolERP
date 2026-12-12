'use client';

import { Clock, Loader2, Paperclip, SendHorizontal } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { replyOnWhatsapp, sendWhatsappFile } from '@/features/communication/whatsapp-actions';
import { safeFileName } from '@/features/helpdesk/storage';
import { createClient } from '@/lib/supabase/client';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * The line at the foot of a conversation, as in WhatsApp itself.
 *
 * Open only while the parent's 24-hour window is (`windowLeft` is how long, in
 * words, worked out on the server). The action checks the window again: this
 * only saves somebody typing a reply WhatsApp would refuse.
 */
export function ReplyBox({
  to,
  schoolId,
  windowLeft,
  canReply,
}: {
  /** Whose `out/` folder a file is uploaded to. */
  schoolId: string;
  /** The conversation's key: the number's last ten digits. */
  to: string;
  /** "5 h 12 min", or null when the window is closed. */
  windowLeft: string | null;
  canReply: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [pending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  /*
    A file goes up from the browser straight into the school's out/ folder
    (0680's storage policy), not through the server action, whose body is
    capped far below a video. The action then checks the window and sends.
  */
  const sendFile = async (file: File) => {
    if (file.size > 100 * 1024 * 1024) {
      toast.error(`${file.name} is larger than 100 MB.`);
      return;
    }
    setUploading(true);
    try {
      const path = `${schoolId}/out/${Math.random().toString(36).slice(2, 10)}-${safeFileName(file.name)}`;
      const { error } = await createClient()
        .storage.from('whatsapp-media')
        .upload(path, file, { contentType: file.type || undefined, upsert: false });
      if (error) {
        toast.error(`Could not upload ${file.name}: ${error.message}`);
        return;
      }
      const result = await sendWhatsappFile({
        to,
        path,
        name: file.name,
        mime: file.type || null,
        size: file.size,
        caption: text.trim(),
      });
      if (toastResult(result, `${file.name} sent.`)) {
        setText('');
        router.refresh();
      }
    } finally {
      setUploading(false);
      if (picker.current) picker.current.value = '';
    }
  };

  if (!canReply) {
    return (
      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
        You can read this conversation. Replying needs permission to send messages.
      </p>
    );
  }

  if (!windowLeft) {
    return (
      <div className="flex items-start gap-2 border-t border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
        <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <p>
          The 24-hour reply window is closed. WhatsApp only allows an approved template until the parent
          writes again. Send one from{' '}
          <a href="/communication/compose" className="text-primary-strong underline-offset-4 hover:underline">
            New Message
          </a>
          .
        </p>
      </div>
    );
  }

  const send = () => {
    const body = text.trim();
    if (!body || pending) return;
    startTransition(async () => {
      const result = await replyOnWhatsapp({ to, body });
      if (toastResult(result, 'Reply sent.')) {
        setText('');
        router.refresh();
      }
    });
  };

  return (
    <form
      className="border-t border-border bg-card px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="flex items-end gap-2">
        <label htmlFor="wa-reply" className="sr-only">
          Reply
        </label>
        <input
          ref={picker}
          type="file"
          className="sr-only"
          aria-label="Attach a file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void sendFile(file);
          }}
        />
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-10 shrink-0 rounded-full"
          disabled={pending || uploading}
          onClick={() => picker.current?.click()}
          aria-label="Attach a file"
          title="Send a photo, document, voice note or video (the text box becomes its caption)"
        >
          {uploading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Paperclip className="size-4" aria-hidden />}
        </Button>
        <textarea
          id="wa-reply"
          rows={1}
          value={text}
          maxLength={4096}
          disabled={pending}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends, Shift+Enter starts a new line — WhatsApp's own keys.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          placeholder="Type a reply"
          className="max-h-40 min-h-10 flex-1 resize-none rounded-full border border-input bg-background px-4 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 field-sizing-content"
        />
        <Button
          type="submit"
          size="icon"
          className="size-10 shrink-0 rounded-full"
          disabled={pending || !text.trim()}
          aria-label="Send reply"
        >
          <SendHorizontal className="size-4" aria-hidden />
        </Button>
      </div>
      <p className="mt-1 flex items-center gap-1 px-2 text-[11px] text-muted-foreground">
        <Clock className="size-3" aria-hidden /> You can reply for {windowLeft} more. Enter to send, Shift+Enter for a new
        line.
      </p>
    </form>
  );
}
