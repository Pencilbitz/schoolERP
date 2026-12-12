import 'server-only';

import type { createAdminClient } from '@/lib/supabase/server';
import { springEdgeWhatsappKeyFor } from '@/lib/messaging/send';
import { SPRINGEDGE_BASE } from '@/lib/messaging/whatsapp';
import { sharedWhatsappAccount } from '@/lib/messaging/whatsapp-routing';
import { HELPDESK_BUCKET, safeFileName, ticketFilePath } from '@/features/helpdesk/storage';

/**
 * Files on WhatsApp (0680).
 *
 * ── A parent's file ────────────────────────────────────────────────────────
 * WhatsApp keeps a file a few days, so the webhook copies it into our own
 * `whatsapp-media` bucket straight away. How to fetch it is the provider's
 * business, so every way we know is tried, in order:
 *   1. a link in the webhook's own description of the file (`url` / `link`);
 *   2. with a Meta system-user token saved for files (0700): Meta's own link,
 *      or `GET graph.facebook.com/{media id}` for a fresh one;
 *   3. the provider's own calls with its key (Spring Edge documents
 *      `wbs.springedge.com/v3/{id}` and `/v3/downloadMedia/{id}`).
 * A file that arrives later (token saved, "Try again") is attached to the
 * ticket it was sent for.
 * Whatever fails is recorded on the message (`media_error`) and the
 * conversation says so, rather than showing a file that is not there.
 *
 * ── A file to a parent ─────────────────────────────────────────────────────
 * WhatsApp fetches what it sends from a public link, so a file leaves as a
 * signed link to its copy in storage, good for a week.
 */

type Admin = ReturnType<typeof createAdminClient>;

export const WHATSAPP_MEDIA_BUCKET = 'whatsapp-media';
/** Long enough for WhatsApp to fetch it, and for a parent to tap it later. */
export const SEND_LINK_SECONDS = 7 * 24 * 60 * 60;
const VIEW_LINK_SECONDS = 60 * 60;
const MAX_BYTES = 100 * 1024 * 1024;
/** Spring Edge's documented media host (wbs.springedge.com/v3). */
const SPRINGEDGE_V3 = 'https://wbs.springedge.com/v3';
/** Meta's media lookup, for a file whose link needs Meta's own token (0700). */
const META_GRAPH = 'https://graph.facebook.com/v21.0';

const TIMEOUT_MS = 20_000;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
};

/** A name for the file: the parent's own for a document, else its kind and an extension. */
export function mediaFileName(type: string, media: Record<string, unknown> | null): string {
  const given = typeof media?.filename === 'string' ? media.filename : null;
  if (given) return safeFileName(given);
  const mime = String(media?.mime_type ?? '').split(';')[0].trim().toLowerCase();
  const ext = EXTENSIONS[mime] ?? (mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin');
  const kind = type === 'audio' && media?.voice ? 'voice-note' : type;
  return `${kind}.${ext}`;
}

type Fetched = { bytes: ArrayBuffer; type: string | null };

async function download(
  url: string,
  headers: Record<string, string>,
  method: 'GET' | 'POST' = 'GET',
): Promise<Fetched | string> {
  try {
    const response = await fetch(url, { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return `${response.status} from ${new URL(url).host}`;
    const type = response.headers.get('content-type');
    if (type?.includes('text/html')) return `a web page, not a file, from ${new URL(url).host}`;
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_BYTES) return 'larger than 100 MB';
    const bytes = await response.arrayBuffer();
    return bytes.byteLength > MAX_BYTES ? 'larger than 100 MB' : { bytes, type };
  } catch (caught) {
    return caught instanceof Error ? caught.message : 'could not be fetched';
  }
}

/** A JSON answer's `url`, or null when the answer was the file itself / not JSON. */
function linkIn(got: Fetched): string | null | 'unreadable' {
  if (!got.type?.includes('json')) return null;
  try {
    const json = JSON.parse(new TextDecoder().decode(got.bytes)) as { url?: unknown };
    return typeof json.url === 'string' ? json.url : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

function secretIn(secrets: unknown, key: string): string | null {
  const value = (secrets as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The Meta system-user token for files (0700): the school's own WhatsApp
 * account's, else the shared account's, else `WHATSAPP_META_TOKEN`.
 */
export async function metaMediaToken(admin: Admin, schoolId: string | null): Promise<string | null> {
  if (schoolId) {
    const { data: own } = await admin
      .from('school_integrations')
      .select('secrets')
      .eq('school_id', schoolId)
      .eq('kind', 'whatsapp')
      .maybeSingle();
    if (own) {
      const token = secretIn(own.secrets, 'meta_media_token');
      if (token) return token;
    }
  }
  const { data: shared } = await admin.from('platform_integrations').select('secrets').eq('kind', 'whatsapp').maybeSingle();
  return secretIn(shared?.secrets, 'meta_media_token') ?? (process.env.WHATSAPP_META_TOKEN?.trim() || null);
}

/**
 * Copy one incoming file into storage and note where it went (or why not).
 * If it was sent for a ticket, it is attached there too. Never throws.
 */
export async function keepInboundMedia(
  admin: Admin,
  inbound: {
    id: string;
    schoolId: string | null;
    type: string;
    mediaId: string | null;
    media: Record<string, unknown> | null;
    /** The business number it came in on: Spring Edge's v3 media calls want it. */
    phoneNumberId?: string | null;
  },
): Promise<string | null> {
  const note = (fields: { media_path?: string | null; media_error?: string | null }) =>
    admin.from('whatsapp_inbound').update(fields).eq('id', inbound.id);

  try {
    const [key, metaToken] = await Promise.all([
      (async () =>
        (inbound.schoolId ? await springEdgeWhatsappKeyFor(inbound.schoolId) : null) ??
        (await sharedWhatsappAccount(admin))?.key ??
        null)(),
      metaMediaToken(admin, inbound.schoolId),
    ]);
    const asMeta = metaToken ? { authorization: `Bearer ${metaToken}` } : null;
    const asSpringEdge = key ? { apikey: key } : null;

    const tried: string[] = [];
    let file: Fetched | null = null;
    const id = inbound.mediaId ? encodeURIComponent(inbound.mediaId) : null;
    const pn = inbound.phoneNumberId ? `?phone_number_id=${encodeURIComponent(inbound.phoneNumberId)}` : '';
    const link = ['url', 'link'].map((f) => inbound.media?.[f]).find((v): v is string => typeof v === 'string' && /^https:\/\//.test(v));

    // In order: Meta's own link with Meta's token (what works once a token is
    // saved); Meta's media lookup by id; then what the provider may answer.
    const steps: { label: string; url: string; headers: Record<string, string> | null; method?: 'POST' }[] = [
      ...(link ? [{ label: 'link (Meta token)', url: link, headers: asMeta }] : []),
      ...(id ? [{ label: 'Meta lookup', url: `${META_GRAPH}/${id}`, headers: asMeta }] : []),
      ...(link ? [{ label: 'link', url: link, headers: asSpringEdge ?? {} }] : []),
      ...(id
        ? [
            { label: 'media lookup', url: `${SPRINGEDGE_BASE}/${id}${pn}`, headers: asSpringEdge },
            { label: 'v3 media lookup', url: `${SPRINGEDGE_V3}/${id}${pn}`, headers: asSpringEdge },
            { label: 'v3 download', url: `${SPRINGEDGE_V3}/downloadMedia/${id}${pn}`, headers: asSpringEdge, method: 'POST' as const },
          ]
        : []),
    ];
    if (!asMeta && link) tried.push('no Meta token saved for files');

    for (const step of steps) {
      if (file) break;
      if (!step.headers) continue;
      const got = await download(step.url, step.headers, step.method);
      if (typeof got === 'string') {
        tried.push(`${step.label}: ${got}`);
        continue;
      }
      const next = linkIn(got);
      if (next === null) {
        file = got;
      } else if (next === 'unreadable') {
        tried.push(`${step.label}: no link in the answer`);
      } else {
        const linked = await download(next, step.headers);
        if (typeof linked === 'string') tried.push(`${step.label} link: ${linked}`);
        else file = linked;
      }
    }

    if (!file) {
      await note({ media_error: `Not downloaded — ${tried.join('; ') || 'no link or id to fetch it by'}` });
      return null;
    }

    const name = mediaFileName(inbound.type, inbound.media);
    const path = `${inbound.schoolId ?? 'held'}/in/${inbound.id}-${name}`;
    const mime =
      (typeof inbound.media?.mime_type === 'string' ? inbound.media.mime_type.split(';')[0] : null) ??
      file.type ??
      'application/octet-stream';
    const { error } = await admin.storage
      .from(WHATSAPP_MEDIA_BUCKET)
      .upload(path, file.bytes, { contentType: mime, upsert: true });
    if (error) {
      await note({ media_error: `Could not be stored — ${error.message}` });
      return null;
    }
    await note({ media_path: path, media_error: null });

    // Sent for a ticket before the file could be fetched: attach it now (0700).
    const { data: row } = await admin
      .from('whatsapp_inbound')
      .select('school_id, ticket_id, ticket_attached_at')
      .eq('id', inbound.id)
      .maybeSingle();
    if (row?.school_id && row.ticket_id && !row.ticket_attached_at) {
      await attachInboundToTicket(admin, {
        schoolId: row.school_id,
        ticketId: row.ticket_id,
        inboundIds: [inbound.id],
        uploadedBy: null,
      });
    }
    return path;
  } catch (caught) {
    console.error('WhatsApp media could not be kept', caught);
    await note({ media_error: 'Could not be fetched.' });
    return null;
  }
}

/**
 * Fetch again every parent file of the last 7 days that did not come through
 * (0700) — run when a Meta token for files is saved. WhatsApp keeps files for
 * about that long. Returns how many came through now.
 */
export async function retryHeldMedia(admin: Admin, schoolId?: string): Promise<{ tried: number; received: number }> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  let query = admin
    .from('whatsapp_inbound')
    .select('id, school_id, message_type, media_id, media, phone_number_id')
    .is('media_path', null)
    .not('media_id', 'is', null)
    .gte('received_at', since)
    .order('received_at', { ascending: false })
    .limit(200);
  if (schoolId) query = query.eq('school_id', schoolId);
  const { data: rows } = await query;
  let received = 0;
  for (const row of rows ?? []) {
    const path = await keepInboundMedia(admin, {
      id: row.id,
      schoolId: row.school_id,
      type: row.message_type,
      mediaId: row.media_id,
      media: (row.media ?? null) as Record<string, unknown> | null,
      phoneNumberId: row.phone_number_id,
    });
    if (path) received += 1;
  }
  return { tried: rows?.length ?? 0, received };
}

/** Signed links to look at stored files, by path. Missing ones are left out. */
export async function viewLinks(admin: Admin, paths: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const { data } = await admin.storage.from(WHATSAPP_MEDIA_BUCKET).createSignedUrls(unique, VIEW_LINK_SECONDS);
  return new Map((data ?? []).flatMap((row) => (row.path && row.signedUrl ? [[row.path, row.signedUrl]] : [])));
}

/**
 * Attach a parent's WhatsApp files to a ticket: each is copied into the
 * helpdesk's bucket, where the ticket's own access rules guard it, and listed
 * on the ticket like any upload. Returns how many were attached.
 */
export async function attachInboundToTicket(
  admin: Admin,
  input: { schoolId: string; ticketId: string; inboundIds: string[]; uploadedBy: string | null },
): Promise<number> {
  if (input.inboundIds.length === 0) return 0;
  // Remember the ticket on every one, so a file not downloaded yet is
  // attached when it arrives (0700). One already attached is left alone.
  await admin
    .from('whatsapp_inbound')
    .update({ ticket_id: input.ticketId })
    .eq('school_id', input.schoolId)
    .in('id', input.inboundIds)
    .is('ticket_attached_at', null);
  const { data: rows } = await admin
    .from('whatsapp_inbound')
    .select('id, message_type, media, media_path, ticket_attached_at')
    .eq('school_id', input.schoolId)
    .in('id', input.inboundIds);

  let attached = 0;
  for (const row of rows ?? []) {
    if (!row.media_path || row.ticket_attached_at) continue;
    try {
      const { data: blob } = await admin.storage.from(WHATSAPP_MEDIA_BUCKET).download(row.media_path);
      if (!blob) continue;
      const media = (row.media ?? null) as Record<string, unknown> | null;
      const label = mediaFileName(row.message_type, media);
      const path = ticketFilePath({ schoolId: input.schoolId, ticketId: input.ticketId, fileName: label });
      const mime = blob.type || (typeof media?.mime_type === 'string' ? media.mime_type : null);
      const { error } = await admin.storage
        .from(HELPDESK_BUCKET)
        .upload(path, blob, { contentType: mime ?? undefined, upsert: false });
      if (error) continue;
      const { error: rowError } = await admin.from('ticket_attachments').insert({
        school_id: input.schoolId,
        ticket_id: input.ticketId,
        note_id: null,
        label: `${label} (WhatsApp)`,
        storage_path: path,
        mime_type: mime,
        size_bytes: blob.size,
        uploaded_by: input.uploadedBy,
      });
      if (rowError) {
        await admin.storage.from(HELPDESK_BUCKET).remove([path]);
        continue;
      }
      await admin.from('whatsapp_inbound').update({ ticket_attached_at: new Date().toISOString() }).eq('id', row.id);
      attached += 1;
    } catch (caught) {
      console.error('WhatsApp file could not be attached to the ticket', caught);
    }
  }
  // Counted as attached once it is on its way: the parent is told "N files".
  return Math.max(attached, (rows ?? []).length);
}

/** A week-long link WhatsApp can fetch a stored file from, or null. */
export async function sendLink(admin: Admin, bucket: string, path: string): Promise<string | null> {
  const { data } = await admin.storage.from(bucket).createSignedUrl(path, SEND_LINK_SECONDS);
  return data?.signedUrl ?? null;
}
