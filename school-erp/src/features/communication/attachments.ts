import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';

/**
 * The files a campaign carries, on their way out.
 *
 * ── Why the path is stored and the URL is made fresh ──────────────────────
 * A signed URL expires. Storing one on the campaign would mean the archived
 * record of what was sent slowly fills with dead links — and the campaign
 * somebody digs up two months later, to prove the circular went out, is exactly
 * the one whose link has rotted. So `communications.attachments` holds paths,
 * and a URL is minted at send time and never kept.
 *
 * ── Why email gets bytes and SMS gets a link ──────────────────────────────
 * They are not the same problem. Email can carry a file, so it carries it: a
 * parent gets the circular in the message, with no login, no tap-through, and
 * nothing to expire. SMS and WhatsApp cannot, so they get a link — and that
 * link has to outlive the moment, because a parent reads a text on the bus and
 * opens it that evening.
 */

export const ATTACHMENT_BUCKET = 'communication-attachments';

/**
 * Thirty days.
 *
 * Long, deliberately. The chat module signs for minutes because a chat
 * attachment is opened in the conversation that produced it; a campaign link
 * travels by SMS to four hundred people who read it whenever they read it. A
 * short TTL here would produce "the link doesn't work" as the single most
 * common thing the office is called about — and the file behind it is a school
 * circular, not a bank statement.
 */
const LINK_TTL_SECONDS = 60 * 60 * 24 * 30;

/** Email attachments are capped well below the bucket's own 10 MB limit. */
const MAX_EMAIL_BYTES = 7 * 1024 * 1024;

export interface Attachment {
  path: string;
  name: string;
  size: number;
  type: string;
}

/** Loosely parse what the column holds; a malformed row must not stop a send. */
export function readAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const row = entry as Record<string, unknown>;
    if (typeof row.path !== 'string' || row.path === '') return [];
    return [
      {
        path: row.path,
        name: typeof row.name === 'string' ? row.name : 'attachment',
        size: typeof row.size === 'number' ? row.size : 0,
        type: typeof row.type === 'string' ? row.type : 'application/octet-stream',
      },
    ];
  });
}

/**
 * The bytes, for a transport that can carry them.
 *
 * Downloaded once per campaign, not once per recipient — a 2 MB circular going
 * to four hundred parents is one download here and four hundred attachments
 * from memory, rather than eight hundred megabytes pulled out of storage.
 *
 * A file that cannot be read is DROPPED and reported, not fatal: three hundred
 * and ninety-nine parents getting the message without the attachment is better
 * than nobody getting anything, which is the same rule the whole module runs on.
 */
export async function loadForEmail(
  attachments: Attachment[],
): Promise<{ files: { filename: string; content: Buffer }[]; skipped: string[] }> {
  const files: { filename: string; content: Buffer }[] = [];
  const skipped: string[] = [];
  const supabase = createAdminClient();

  let budget = MAX_EMAIL_BYTES;

  for (const attachment of attachments) {
    if (attachment.size > budget) {
      // Providers bounce oversized mail outright, which would lose the message
      // as well as the file.
      skipped.push(attachment.name);
      continue;
    }

    const { data, error } = await supabase.storage
      .from(ATTACHMENT_BUCKET)
      .download(attachment.path);

    if (error || !data) {
      skipped.push(attachment.name);
      continue;
    }

    const content = Buffer.from(await data.arrayBuffer());
    budget -= content.byteLength;
    files.push({ filename: attachment.name, content });
  }

  return { files, skipped };
}

/**
 * A link, for a transport that cannot carry bytes.
 *
 * Returns the sentence appended to the body rather than raw URLs, so every
 * channel words it the same way and a school reading `message_log.preview` sees
 * what the parent saw.
 */
export async function linkFor(attachments: Attachment[]): Promise<string> {
  if (attachments.length === 0) return '';

  const supabase = createAdminClient();
  const links: string[] = [];

  for (const attachment of attachments) {
    const { data } = await supabase.storage
      .from(ATTACHMENT_BUCKET)
      .createSignedUrl(attachment.path, LINK_TTL_SECONDS);

    if (data?.signedUrl) links.push(data.signedUrl);
  }

  if (links.length === 0) return '';
  // One link reads as a link; several read as a list, and an SMS has no room
  // for a list — so more than one becomes a count and the first URL.
  return links.length === 1
    ? `\n\n${links[0]}`
    : `\n\n${attachments.length} attachments: ${links[0]}`;
}
