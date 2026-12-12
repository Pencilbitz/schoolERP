'use client';

import {
  fileProblem,
  HELPDESK_BUCKET,
  ticketFilePath,
} from '@/features/helpdesk/storage';
import { createClient } from '@/lib/supabase/client';

/**
 * Put files on a ticket, from the browser.
 *
 * ── Why the bytes never go through a server action ─────────────────────────
 * Two reasons, and the second is the important one. A 10 MB body inside an RSC
 * action payload is slow and is capped. And migration 0548's storage policy is
 * written in terms of the SIGNED-IN CALLER — uploading on their own client is
 * what makes that policy the thing authorising the upload, rather than
 * decoration around a service-role write that would have accepted anything.
 *
 * ── Shared because two screens do it and a third is coming ─────────────────
 * The attachment panel does it for an open ticket; the raise form does it for a
 * ticket one second old. Same order, same failure handling — and the order is
 * the part worth writing once: object first, row second. The reverse leaves a
 * row pointing at nothing, which renders as a broken download link; this way a
 * failure leaves an orphan, and the caller removes it.
 */
export interface TicketUploadOutcome {
  uploaded: number;
  /** One sentence per file that did not make it, already written for a reader. */
  problems: string[];
}

export async function uploadTicketFiles(
  files: readonly File[],
  opts: {
    schoolId: string;
    ticketId: string;
    internal?: boolean;
    /**
     * Records the row once the object is up. Different on each surface — the
     * staff desk may file something as internal; a family may not — so the
     * caller supplies it rather than this module deciding.
     */
    record: (input: {
      ticketId: string;
      storagePath: string;
      label: string;
      mimeType: string | null;
      sizeBytes: number | null;
      internal?: boolean;
    }) => Promise<{ ok: boolean; error?: string }>;
  },
): Promise<TicketUploadOutcome> {
  if (files.length === 0) return { uploaded: 0, problems: [] };

  const supabase = createClient();
  const problems: string[] = [];
  let uploaded = 0;

  for (const file of files) {
    /*
     * Each file is judged on its own and a bad one does not stop the rest.
     * Somebody attaching four photographs and one 30 MB video should get the
     * four, plus a sentence about the video — not nothing, and not a silent
     * four.
     */
    const problem = fileProblem(file);
    if (problem) {
      problems.push(problem);
      continue;
    }

    const path = ticketFilePath({
      schoolId: opts.schoolId,
      ticketId: opts.ticketId,
      fileName: file.name,
      internal: opts.internal,
    });

    const { error } = await supabase.storage.from(HELPDESK_BUCKET).upload(path, file, {
      contentType: file.type || undefined,
      upsert: false,
    });

    if (error) {
      // The policy's own message is unreadable — "new row violates row-level
      // security policy" — so it is said in terms of what the reader can do.
      problems.push(
        `${file.name} could not be uploaded. ${
          /row-level security|not authorized/i.test(error.message)
            ? 'You may not attach files to this ticket.'
            : error.message
        }`,
      );
      continue;
    }

    const recorded = await opts.record({
      ticketId: opts.ticketId,
      storagePath: path,
      label: file.name,
      mimeType: file.type || null,
      sizeBytes: file.size,
      internal: opts.internal,
    });

    if (!recorded.ok) {
      problems.push(recorded.error ?? `${file.name} was uploaded but could not be attached.`);
      continue;
    }

    uploaded += 1;
  }

  return { uploaded, problems };
}
