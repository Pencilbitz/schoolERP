/**
 * Put a real file on a DEMO campaign — storage AND the row.
 *
 * ── Why this is a script and not SQL ──────────────────────────────────────
 * `communications.attachments` is a jsonb list of `{path, name, size, type}`,
 * and the path has to point at an object that EXISTS in the
 * `communication-attachments` bucket. SQL can write the list; it cannot put
 * the bytes there — `storage.objects` is guarded by a trigger and the Storage
 * API is the only door. A row naming a file the bucket does not have is worse
 * than no row: every screen offers an attachment and every tap fails.
 *
 * ── What it seeds, and why ────────────────────────────────────────────────
 * No campaign in ANY tenant on this database has ever carried an attachment,
 * so the composer's upload path had never been read back by anything. The
 * staff mailbox can open them now, and this gives it something to open.
 *
 *   node scripts/seed-comms-attachment-demo.mjs
 *
 * Re-runnable: the object is written with `upsert` and the row is only
 * patched where it has no attachments yet.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
    }),
);

const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: school } = await sb.from('schools').select('id').eq('code', 'DEMO').single();
if (!school) throw new Error('no DEMO school on this database');

/* A one-page PDF, written by hand. Small enough to live in this file, and a
 * real PDF so the system viewer opens it rather than refusing it — which is
 * the whole thing being tested. */
const pdf = Buffer.from(
  `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj
4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>endobj
5 0 obj<</Length 128>>stream
BT /F1 20 Tf 60 760 Td (Staff meeting - Monday, 4 pm) Tj ET
BT /F1 12 Tf 60 720 Td (1. Term 3 timetable) Tj ET
endstream
endobj
trailer<</Root 1 0 R>>`,
  'latin1',
);

const path = `${school.id}/seed-staff-meeting-agenda.pdf`;
const { error: upErr } = await sb.storage
  .from('communication-attachments')
  .upload(path, pdf, { contentType: 'application/pdf', upsert: true });
if (upErr) throw upErr;
console.log(`uploaded ${path} (${pdf.length} bytes)`);

const file = {
  path,
  name: 'Staff meeting agenda.pdf',
  size: pdf.length,
  type: 'application/pdf',
};

// Onto the sent staff notice: it is the row that shows up in the staff Inbox
// AND on the Notice board, so one file proves both doors at once.
for (const title of ['Staff room: the new leave form', 'Staff meeting — Monday, 4 pm']) {
  const { data: rows, error } = await sb
    .from('communications')
    .update({ attachments: [file] })
    .eq('school_id', school.id)
    .eq('title', title)
    .or('attachments.is.null,attachments.eq.[]')
    .select('id, title');
  if (error) throw error;
  console.log(rows.length ? `  attached to "${title}"` : `  "${title}" already has files (or is absent)`);
}
