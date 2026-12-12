'use client';

import { createClient } from '@/lib/supabase/client';

import {
  fileProblem,
  LEAVE_BUCKET,
  leaveFilePath,
  type LeaveKindFolder,
} from './storage';

/**
 * Put documents on a leave application, from the browser.
 *
 * ── Why the bytes never go through a server action ─────────────────────────
 * Three reasons, and the third is specific to this module. A 10 MB body inside
 * an RSC action payload is slow and is capped. Migration 0593's storage policy
 * is written in terms of the SIGNED-IN CALLER, so uploading on their own client
 * is what makes that policy the thing authorising the upload rather than
 * decoration around a privileged write. And the parent portal cannot reach an
 * `/api` route at all, so the direct Storage call is the only path that works
 * on every surface this feature has to serve.
 *
 * ── Object first, row second ───────────────────────────────────────────────
 * The order is the part worth writing once. The reverse leaves a row pointing
 * at nothing, which renders as a broken download; this way a failure leaves an
 * orphan object, and `recordLeaveFile` removes it on the way out.
 */
export interface LeaveUploadOutcome {
  uploaded: number;
  /** One sentence per document that did not make it, already written for a reader. */
  problems: string[];
}

export async function uploadLeaveFiles(
  files: readonly File[],
  opts: {
    schoolId: string;
    kind: LeaveKindFolder;
    requestId: string;
    /**
     * Records the row once the object is up.
     *
     * Supplied by the caller rather than imported here so this module stays
     * usable from the portal, where the action is reached through a different
     * elevation path than on a staff screen.
     */
    record: (input: {
      kind: LeaveKindFolder;
      requestId: string;
      storagePath: string;
      label: string;
      mimeType: string | null;
      sizeBytes: number | null;
    }) => Promise<{ ok: boolean; error?: string }>;
  },
): Promise<LeaveUploadOutcome> {
  if (files.length === 0) return { uploaded: 0, problems: [] };

  const supabase = createClient();
  const problems: string[] = [];
  let uploaded = 0;

  for (const file of files) {
    /*
     * Each document is judged on its own and a bad one does not stop the rest.
     * Somebody attaching three photographs of a certificate and one 30 MB
     * video should get the three, plus a sentence about the video — not
     * nothing, and not a silent three.
     */
    const problem = fileProblem(file);
    if (problem) {
      problems.push(problem);
      continue;
    }

    const path = leaveFilePath({
      schoolId: opts.schoolId,
      kind: opts.kind,
      requestId: opts.requestId,
      fileName: file.name,
    });

    const { error } = await supabase.storage.from(LEAVE_BUCKET).upload(path, file, {
      contentType: file.type || undefined,
      upsert: false,
    });

    if (error) {
      // The policy's own message is unreadable — "new row violates row-level
      // security policy" — so it is said in terms of what the reader can do.
      problems.push(
        `${file.name} could not be uploaded. ${
          /row-level security|not authorized/i.test(error.message)
            ? 'Documents can be added only while the application is still waiting for a decision.'
            : error.message
        }`,
      );
      continue;
    }

    const recorded = await opts.record({
      kind: opts.kind,
      requestId: opts.requestId,
      storagePath: path,
      label: file.name,
      mimeType: file.type || null,
      sizeBytes: file.size,
    });

    if (!recorded.ok) {
      problems.push(recorded.error ?? `${file.name} was uploaded but could not be attached.`);
      continue;
    }

    uploaded += 1;
  }

  return { uploaded, problems };
}
