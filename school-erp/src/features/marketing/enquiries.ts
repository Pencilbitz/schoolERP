import 'server-only';

import ExcelJS from 'exceljs';
import { z } from 'zod';

import { createAdminClient } from '@/lib/supabase/server';

/**
 * Demo enquiries from the public site, kept so they are not lost.
 *
 * ── Why these are kept at all ─────────────────────────────────────────────
 * This is the enquiry. There is nowhere else it exists.
 *
 * The form used to hand the enquiry to WhatsApp, which COMPOSES — it does not
 * send; a human still had to press the button — so every enquirer who filled in
 * the fields, pressed Open WhatsApp and then closed the tab vanished without
 * trace, silent on both sides: they believed they had made contact and the
 * business never saw it. The hand-off was removed for exactly that reason, and
 * this bucket took its place as the record rather than as a safety net beside
 * one. A write that fails here is a lead lost, and the form says so on screen.
 *
 * ── Why Supabase Storage and not a table ──────────────────────────────────
 * Because a table would need DDL, and DDL is not reachable in this checkout:
 * there is no `psql` and no direct connection string, and the only path that
 * remains — `supabase db push` — would apply roughly thirty unrelated pending
 * migrations to a live database, including other people's in-flight work. One
 * JSON object per enquiry in a private bucket needs no schema change, and the
 * Storage API is reachable with the service-role key that already exists.
 *
 * ── Why one object per enquiry, rather than appending to one spreadsheet ──
 * An append would be read-modify-write, and two enquiries arriving together
 * would silently lose one of them — the second read starts before the first
 * write lands, so whichever uploads last overwrites the other. One immutable
 * object per enquiry cannot collide: the key carries a timestamp and a random
 * suffix, and nothing is ever rewritten. The spreadsheet is built on the way
 * out instead, in `buildEnquiryWorkbook`.
 */

/** The private bucket the enquiries live in. */
const BUCKET = 'enquiries';

/**
 * What the public form may send.
 *
 * The caps are not ceremony. This endpoint is unauthenticated and reachable by
 * anybody, so every field is bounded before it reaches storage — otherwise a
 * single request can write a megabyte of whatever it likes into the bucket.
 * `.max()` on each string is what keeps an open door from being an open bucket.
 */
export const enquirySchema = z.object({
  school: z.string().trim().min(1, 'School name is needed').max(200),
  person: z.string().trim().min(1, 'Your name is needed').max(120),
  /*
    Not an `z.enum(DESIGNATIONS)`, deliberately. The dialog offers a closed list
    and one of its entries is "Other", which reveals a free-text box whose words
    are what arrives here — so the value is only USUALLY one of the options, and
    an enum would reject exactly the enquirer the escape hatch exists for. The
    cap is what this field is actually defended by, the same as every other one.
  */
  designation: z.string().trim().min(1, 'Tell us your role').max(120),
  phone: z.string().trim().min(1, 'Phone number is needed').max(40),
  address: z.string().trim().min(1, 'Address is needed').max(400),
  /*
    `.or(z.literal(''))` rather than `.optional()`, because an empty text input
    posts an empty STRING, not an absent key — `z.string().email().optional()`
    rejects `''` and the form would fail on a field the person deliberately left
    blank. The same trap bit the leave forms; see `zod-nullable-is-not-optional`.
  */
  email: z.string().trim().max(200).email('That email does not look right').or(z.literal('')),
  remark: z.string().trim().max(2000).or(z.literal('')),
});

export type EnquiryInput = z.infer<typeof enquirySchema>;

export type Enquiry = Omit<EnquiryInput, 'designation'> & {
  /** The storage key, which doubles as a stable id for the row. */
  key: string;
  /** ISO instant the server accepted it. Never taken from the client. */
  receivedAt: string;
  /*
    Optional on the way OUT though it is required on the way IN, because the
    objects already in the bucket were written before this field existed and
    nothing rewrites them. Every reader below therefore falls back rather than
    assuming — an old lead must still list and still export.
  */
  designation?: string;
};

/**
 * Make sure the bucket is there.
 *
 * Idempotent, and deliberately tolerant: a second caller racing the first gets
 * "already exists" back, which is a success for our purposes, not a failure.
 * Doing it here rather than in a one-off script means a fresh environment —
 * a new Supabase project, a reviewer's own — works on first submission instead
 * of throwing until somebody remembers to run a setup step.
 */
async function ensureBucket(admin: ReturnType<typeof createAdminClient>) {
  const { error } = await admin.storage.createBucket(BUCKET, { public: false });

  if (!error) return;

  const message = error.message.toLowerCase();
  if (message.includes('already exists') || message.includes('duplicate')) return;

  throw new Error(`Could not open the enquiries bucket: ${error.message}`);
}

/** Store one enquiry. Returns the key it was written under. */
export async function saveEnquiry(input: EnquiryInput): Promise<string> {
  const admin = createAdminClient();
  await ensureBucket(admin);

  const receivedAt = new Date().toISOString();

  /*
    The timestamp leads the key so that Storage's own lexicographic listing is
    already in arrival order, and the random tail makes two enquiries in the
    same millisecond impossible to collide. `:` is not legal in an object key on
    every backend, so the ISO instant is flattened.
  */
  const key = `${receivedAt.replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.json`;

  const record: Enquiry = { ...input, key, receivedAt };

  const { error } = await admin.storage
    .from(BUCKET)
    .upload(key, JSON.stringify(record, null, 2), {
      contentType: 'application/json',
      upsert: false,
    });

  if (error) throw new Error(`Could not save the enquiry: ${error.message}`);

  return key;
}

/** Every enquiry, newest first. */
export async function listEnquiries(): Promise<Enquiry[]> {
  const admin = createAdminClient();

  const { data, error } = await admin.storage
    .from(BUCKET)
    .list('', { limit: 1000, sortBy: { column: 'name', order: 'desc' } });

  /*
    A bucket that does not exist yet is not an error to a reader — it is an
    empty list. The alternative is that the console page explodes on a fresh
    environment until the first enquiry happens to be submitted.
  */
  if (error) return [];
  if (!data?.length) return [];

  const files = data.filter((entry) => entry.name.endsWith('.json'));

  const rows = await Promise.all(
    files.map(async (entry) => {
      const { data: blob, error: downloadError } = await admin.storage
        .from(BUCKET)
        .download(entry.name);

      if (downloadError || !blob) return null;

      try {
        const parsed = JSON.parse(await blob.text()) as Enquiry;
        return { ...parsed, key: entry.name };
      } catch {
        /* A single unreadable object must not take the whole page down. */
        return null;
      }
    }),
  );

  return rows
    .filter((row): row is Enquiry => row !== null)
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

/** The same enquiries as a real `.xlsx`. */
export async function buildEnquiryWorkbook(rows: readonly Enquiry[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  const sheet = workbook.addWorksheet('Enquiries');

  sheet.columns = [
    { header: 'Received', key: 'receivedAt', width: 22 },
    { header: 'School name', key: 'school', width: 34 },
    { header: 'Contact name', key: 'person', width: 24 },
    { header: 'Designation / role', key: 'designation', width: 26 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'Address', key: 'address', width: 38 },
    { header: 'Email', key: 'email', width: 28 },
    { header: 'Remark', key: 'remark', width: 56 },
  ];

  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  for (const row of rows) {
    sheet.addRow({
      /*
        Written as a STRING in the reader's own clock, not as a Date. Excel has
        no timezone: handed a Date it renders the underlying instant against
        whatever the opening machine is set to, so the same file shows different
        times to two people. A formatted string says one thing to everybody.
      */
      receivedAt: new Date(row.receivedAt).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }),
      school: defuse(row.school),
      person: defuse(row.person),
      /* `?? ''` and not `row.designation!` — see the type above. */
      designation: defuse(row.designation ?? ''),
      phone: defuse(row.phone),
      address: defuse(row.address),
      email: defuse(row.email),
      remark: defuse(row.remark),
    });
  }

  sheet.getColumn('remark').alignment = { wrapText: true, vertical: 'top' };

  return (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
}

/**
 * Stop a cell from being read as a formula.
 *
 * Every value in this sheet was typed by an anonymous stranger on the public
 * internet, and a cell that begins `=`, `+`, `-` or `@` is executed by Excel
 * when the file is opened — which is how a lead form turns into a way to run
 * something on the sales team's laptop. Prefixing an apostrophe makes Excel
 * store it as text; the apostrophe is not shown in the cell.
 */
function defuse(value: string) {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
