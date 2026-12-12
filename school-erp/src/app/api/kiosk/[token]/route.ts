import { randomUUID } from 'node:crypto';

import { after, NextResponse } from 'next/server';

import { createAdminClient } from '@/lib/supabase/server';
import { kioskDb } from '@/features/face/kiosk/db';
import { KIOSK_PHOTO_BUCKET } from '@/features/face/kiosk/queries';
import { hashKioskToken, kioskBuild, looksLikeKioskToken } from '@/features/face/kiosk/token';
import {
  SCAN_DETAIL_KEYS,
  type KioskAnswer,
  type KioskResult,
  type ScanDetail,
} from '@/features/face/kiosk/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** 192 numbers, the descriptor `mobilefacenet-192@1` produces. */
const DESCRIPTOR_LENGTH = 192;
/** The kiosk sends a photo downscaled to 480 px; anything far larger is not one of ours. */
const MAX_PHOTO_BYTES = 600_000;

const NO_STORE = { 'Cache-Control': 'no-store' };

function answer(body: KioskAnswer, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function parseDescriptor(raw: FormDataEntryValue | null): number[] | null {
  if (typeof raw !== 'string' || raw.length > 20_000) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      Array.isArray(value) &&
      value.length === DESCRIPTOR_LENGTH &&
      value.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      return value as number[];
    }
  } catch {
    // Falls through to null.
  }
  return null;
}

/** The numbers about the picture — and only those, whatever was sent. */
function parseDetail(raw: FormDataEntryValue | null): Partial<ScanDetail> | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || typeof value !== 'object') return null;
    const kept: Partial<ScanDetail> = {};
    for (const name of SCAN_DETAIL_KEYS) {
      const n = value[name];
      if (typeof n === 'number' && Number.isFinite(n)) kept[name] = Math.round(n * 1000) / 1000;
    }
    return Object.keys(kept).length ? kept : null;
  } catch {
    return null;
  }
}

/** A JPEG starts FF D8 FF. Anything else is not the screen's photo, whatever it says it is. */
async function isJpeg(photo: Blob): Promise<boolean> {
  const head = new Uint8Array(await photo.slice(0, 3).arrayBuffer());
  return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

/**
 * Two small calls from the open screen.
 *
 * Plain: a wake-up, sent when somebody steps up. It touches no data and
 * checks nothing but the link's shape — its only job is that the scan which
 * follows finds this function warm and the connection already open.
 *
 * `?alive=1`: the screen reporting in, every two minutes. The office's page
 * shows the kiosk as open from it, and the answer tells the screen whether its
 * link still works, whether the school's face attendance is on, and which build
 * of the website is live. 410 means switched off; any other failure says
 * nothing about the link.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikeKioskToken(token)) return new Response(null, { status: 404, headers: NO_STORE });

  const search = new URL(request.url).searchParams;
  if (!search.has('alive')) return new Response(null, { status: 204, headers: NO_STORE });

  const hash = hashKioskToken(token);
  const admin = kioskDb(createAdminClient());
  const { data: alive, error } = await admin.rpc('kiosk_alive', {
    p_token_hash: hash,
    p_version: (search.get('v') ?? '').slice(0, 60),
  });
  if (error) {
    console.error('kiosk_alive:', error.message);
    return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
  }
  if (alive !== true) return NextResponse.json({ ok: false }, { status: 410, headers: NO_STORE });

  // Whether the school's face attendance is on. A failure here is not the
  // link's: the screen is told it is open and carries on as it was.
  const info = await admin.rpc('kiosk_info', { p_token_hash: hash });
  const row = (info.data ?? null) as Record<string, unknown> | null;
  const enabled = info.error ? null : row ? row.enabled === true : null;

  return NextResponse.json({ ok: true, build: kioskBuild(), enabled }, { headers: NO_STORE });
}

/**
 * One scan from a face kiosk (0646 §20).
 *
 * Public to the middleware and to the world: the link's key is the kiosk's
 * only credential, checked in `kiosk_punch` against a stored SHA-256.
 * Everything that matters — whose face it is (1:N, against the school's
 * approved faces), in or out, whether to ask first, the rate limit — is
 * decided there, with the service role, and the answer here carries a name or
 * nothing. Never a score, never an id.
 *
 * The photograph is saved after the answer has gone (`after`), into the
 * recognised person's own folder in the private `face-captures` bucket, and
 * only for a punch. A face that was not recognised leaves no photograph
 * behind.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikeKioskToken(token)) {
    return answer({ result: 'off', message: 'This kiosk link is not valid.' }, 404);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return answer({ result: 'error', message: 'The scan could not be read.' }, 400);
  }

  const descriptor = parseDescriptor(form.get('descriptor'));
  const facesFound = Math.trunc(Number(form.get('facesFound') ?? 1));
  const model = String(form.get('model') ?? '').slice(0, 60) || null;
  const scanId = String(form.get('scanId') ?? '').slice(0, 64) || null;
  const photo = form.get('photo');
  // A screen that can ask "Punch OUT now?", and one answering yes.
  const canAsk = form.get('asks') === '1';
  const confirmed = form.get('confirm') === '1';
  const detail = parseDetail(form.get('detail'));

  if (!descriptor) return answer({ result: 'no_face' });

  const hash = hashKioskToken(token);
  const admin = kioskDb(createAdminClient());
  const { data, error } = await admin.rpc('kiosk_punch', {
    p_token_hash: hash,
    p_descriptor: descriptor,
    p_model: model,
    p_faces_found: Number.isFinite(facesFound) ? Math.max(0, Math.min(facesFound, 20)) : 1,
    // The kiosk does not test for a live face, so it does not claim to have.
    p_liveness_passed: null,
    p_client_scan_id: scanId,
    p_can_ask: canAsk,
    p_out_confirmed: confirmed,
    p_detail: detail,
  });

  if (error) {
    if (error.hint === 'kiosk_off') {
      // Two refusals share the hint: the link is switched off, or the school's
      // face attendance is. The first is for good; the second the screen
      // waits out, because the same link works again the moment it is on.
      const info = await admin.rpc('kiosk_info', { p_token_hash: hash });
      const row = (info.data ?? null) as Record<string, unknown> | null;
      if (!info.error && row && row.enabled !== true) {
        return answer({ result: 'paused', message: error.message }, 409);
      }
      return answer({ result: 'off', message: error.message }, 410);
    }
    if (error.hint === 'kiosk_busy') {
      return answer({ result: 'busy', message: error.message }, 429);
    }
    console.error('kiosk_punch:', error.message);
    return answer({ result: 'error', message: 'The server could not record that. Try again.' }, 500);
  }

  const row = (data ?? {}) as Record<string, unknown>;
  const known: KioskResult[] = [
    'punched',
    'recent',
    'ask_out',
    'no_match',
    'unsure',
    'no_face',
    'duplicate',
  ];
  const result = known.includes(row.result as KioskResult) ? (row.result as KioskResult) : 'error';

  if (
    result === 'punched' &&
    // The same scan again: its photo is already on its way.
    row.replayed !== true &&
    photo instanceof Blob &&
    photo.size > 0 &&
    photo.size <= MAX_PHOTO_BYTES &&
    typeof row.school_id === 'string' &&
    typeof row.staff_id === 'string' &&
    typeof row.punch_id === 'string'
  ) {
    // `<school>/<staff>/…` — the folder `kiosk_attach_photo` insists on.
    const path = `${row.school_id}/${row.staff_id}/kiosk-${randomUUID()}.jpg`;
    const punchId = row.punch_id;
    after(async () => {
      if (!(await isJpeg(photo))) return;
      const store = kioskDb(createAdminClient());
      const { error: uploadFailed } = await store.storage
        .from(KIOSK_PHOTO_BUCKET)
        .upload(path, photo, { contentType: 'image/jpeg', upsert: false });
      if (uploadFailed) {
        console.error('kiosk photo upload:', uploadFailed.message);
        return;
      }
      const { error: attachFailed } = await store.rpc('kiosk_attach_photo', {
        p_token_hash: hash,
        p_punch: punchId,
        p_path: path,
      });
      if (attachFailed) {
        console.error('kiosk_attach_photo:', attachFailed.message);
        // A photo pinned to nothing is a face kept for no reason.
        await store.storage.from(KIOSK_PHOTO_BUCKET).remove([path]);
      }
    });
  }

  // The person standing at the screen sees who it decided they are: name,
  // staff number, and today's times. Never the score, never an id.
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
  return answer({
    result,
    name: text(row.name) ?? undefined,
    employeeNo: text(row.employee_no),
    punchType: text(row.punch_type) ?? undefined,
    punchedAt: text(row.punched_at) ?? undefined,
    firstInAt: text(row.first_in),
    lastOutAt: text(row.last_out),
    nextFrom: text(row.next_from),
    endsAt: text(row.ends_at),
  });
}
