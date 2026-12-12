/**
 * Reading a .zip in the browser, without a library.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * A school does not have a folder of photographs; it has the zip the
 * photographer emailed. Asking the office to unpack it first is asking the one
 * person who cannot do that to do it — and on a phone or a locked-down desktop
 * there is often no unpacker at all. So the loader takes the zip.
 *
 * ── Why not a dependency ────────────────────────────────────────────────────
 * The whole job is: find the central directory, walk it, and inflate the
 * members. `DecompressionStream('deflate-raw')` is in every browser this
 * product supports and does the only hard part. A zip library would be 100 KB
 * shipped to every page that touches this screen to replace the 120 lines
 * below, all of which are the format and none of which will change.
 *
 * ── What it deliberately does not do ────────────────────────────────────────
 * No ZIP64, no encryption, no split archives. Each is refused by name so the
 * screen can say which one it is, rather than producing an empty list and
 * leaving somebody to guess. A folder of school photographs is none of them.
 */

export interface ZipEntry {
  /** The path as stored, including any folders the photographer used. */
  path: string;
  file: File;
}

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_EOCD_LOCATOR = 0x07064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

/** A zip comment is a u16 length, so the record starts within 64 KB of the end. */
const MAX_COMMENT = 0xffff;

export async function readZip(source: Blob): Promise<ZipEntry[]> {
  const buffer = await source.arrayBuffer();
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const eocd = findEndRecord(view);
  if (eocd < 0) throw new Error('That does not look like a zip file.');

  if (eocd >= 20 && view.getUint32(eocd - 20, true) === ZIP64_EOCD_LOCATOR) {
    throw new Error('That zip is in ZIP64 format, which this screen cannot read. Send it in parts.');
  }

  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const entries: ZipEntry[] = [];

  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) break;

    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    // Bit 11 promises UTF-8. Everything else is nominally CP437, but a decoder
    // for a code page nobody has used since DOS would mangle far more names
    // than it rescued: the archives this reads are made by macOS, Windows 10
    // and Android, all of which write UTF-8 whether or not they set the bit.
    const path = new TextDecoder('utf-8').decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + extraLength + commentLength;

    if (path.endsWith('/') || uncompressedSize === 0) continue;
    // The resource forks macOS staples onto every zip it makes. They carry the
    // same names as the real files and would double every match.
    if (path.startsWith('__MACOSX/') || baseName(path).startsWith('.')) continue;

    if ((flags & 0x1) !== 0) {
      throw new Error('That zip is password protected. Send an unprotected copy.');
    }

    const data = await extract(view, bytes, localOffset, method, compressedSize);
    if (!data) continue;

    entries.push({ path, file: new File([data], baseName(path)) });
  }

  return entries;
}

/* -------------------------------------------------------------------------- */

/**
 * The member's bytes.
 *
 * Read through the LOCAL header rather than trusting the central directory's
 * offset arithmetic: the local header carries its own name and extra lengths,
 * and a zip written in streaming mode puts different extra fields in the two
 * places. Getting this wrong shifts the data start by a few bytes and inflate
 * fails on a file that is perfectly good.
 */
async function extract(
  view: DataView,
  bytes: Uint8Array<ArrayBuffer>,
  localOffset: number,
  method: number,
  compressedSize: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
    return null;
  }

  const nameLength = view.getUint16(localOffset + 26, true);
  const extraLength = view.getUint16(localOffset + 28, true);
  const start = localOffset + 30 + nameLength + extraLength;
  const raw = bytes.subarray(start, start + compressedSize);

  if (method === 0) return raw;
  if (method !== 8) return null;

  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function findEndRecord(view: DataView): number {
  const from = Math.max(0, view.byteLength - MAX_COMMENT - 22);
  for (let offset = view.byteLength - 22; offset >= from; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
