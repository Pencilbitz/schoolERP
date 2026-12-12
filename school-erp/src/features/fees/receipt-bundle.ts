import 'server-only';

import {
  loadReceiptForPrint,
  loadReceiptTemplate,
  receiptBody,
  receiptStack,
  receiptStackCache,
  templateReceiptBody,
  type ReceiptStackEntry,
  type ReceiptTemplate,
} from '@/features/fees/receipt-print';

/**
 * A day's collection as one document.
 *
 * ── What this is for ───────────────────────────────────────────────────────
 * The counter can already print any single receipt, and the day book can
 * already export the day as a spreadsheet. Neither is what a school actually
 * does at close of day: the file that goes to the auditor, to the trust office,
 * or into the cabinet is the RECEIPTS — the paper a parent was handed — for one
 * day or one range of days, in order, as a single PDF.
 *
 * Doing that a press at a time is sixty pop-ups, blocked from about the third
 * onward, and no way to tell which ones came out.
 *
 * ── Why the ids come from the day book ─────────────────────────────────────
 * Not from a query of its own. The day book already decides what a "day" is
 * (`paid_on` in the school's own calendar, not `created_at` on the server's),
 * which receipts fall in a range, and which of them are cancelled. A second
 * query here would be a second answer to that question, and the first time the
 * two disagreed the bundle would be missing a receipt the screen above it had
 * just listed.
 */

/**
 * How many receipts one file may hold.
 *
 * Not a guess about volume — a bound on how long a clerk waits and how much a
 * headless Chrome is asked to lay out in the sixty seconds `/api/documents/pdf`
 * is given. Two hundred receipts is a busy admission week at a large school;
 * beyond that the honest answer is to narrow the range, which is one field on
 * the screen this is reached from.
 */
export const RECEIPT_BUNDLE_LIMIT = 200;

/**
 * How many receipts are rendered at once.
 *
 * Each one is several round trips of its own — the receipt, the student, the
 * allocations, the tenders, the settings — so strictly one after another is a
 * request that times out somewhere around the fortieth. Six rather than two
 * hundred because these all land on one database that is also serving the
 * counter, and a batch job is never the most important thing running.
 */
const BUNDLE_CONCURRENCY = 6;

export interface ReceiptBundle {
  html: string;
  count: number;
  /** Receipts that could not be rendered, named by number where there is one. */
  missing: string[];
  /**
   * How many distinct school designs the stack spans.
   *
   * Carried out so the caller can warn. A designed receipt's stylesheet is
   * confined to `.tpl-scope` by the sanitiser, which makes it safe beside the
   * built-in layout but not beside a SECOND design — both scopes have the same
   * name. One design, or none, is the case at nearly every school.
   */
  designs: number;
}

/** One rendered receipt, plus which design produced it. */
type Rendered = ReceiptStackEntry & { designId: string | null };

export async function renderReceiptBundle(
  receiptIds: string[],
  options: { title: string; autoPrint: boolean },
): Promise<ReceiptBundle> {
  const entries: ReceiptStackEntry[] = [];
  const missing: string[] = [];
  const designs = new Set<string>();

  /*
   * Which design applies is a question about a CLASS and a HEAD, not about a
   * receipt — so a day's worth of receipts asks it a handful of times rather
   * than two hundred. The promise is memoised rather than the answer, so six
   * receipts of the same class rendering at once share one lookup instead of
   * racing to make six.
   */
  const templates = new Map<string, Promise<ReceiptTemplate | null>>();

  /*
   * And the same for the answers that are the same for the whole stack.
   *
   * The school's letterhead and the fee settings that decide how tax prints
   * were being fetched once per receipt — four hundred round trips on a full
   * bundle, for two rows. Held for this document only, so a stack cannot print
   * an address the school corrected between two bundles.
   */
  const shared = receiptStackCache();

  for (let at = 0; at < receiptIds.length; at += BUNDLE_CONCURRENCY) {
    const batch = receiptIds.slice(at, at + BUNDLE_CONCURRENCY);

    const rendered = await Promise.all(
      batch.map(async (id): Promise<{ name: string; entry: Rendered | null }> => {
        const data = await loadReceiptForPrint(id, undefined, shared);
        // Deleted between the day book being drawn and Download being pressed,
        // or reaching past what this session may read. Named, not skipped.
        if (!data) return { name: id, entry: null };

        const key = `${data.classId ?? ''}|${data.primaryFeeTypeId ?? ''}`;
        let pending = templates.get(key);
        if (!pending) {
          pending = loadReceiptTemplate(data);
          templates.set(key, pending);
        }
        const template = await pending;

        return {
          name: data.receiptNo || id,
          entry: template
            ? {
                body: templateReceiptBody(data, template),
                stock: false,
                pageSize: template.page_size,
                designId: template.id,
              }
            : { body: receiptBody(data), stock: true, pageSize: null, designId: null },
        };
      }),
    );

    for (const row of rendered) {
      if (!row.entry) {
        missing.push(row.name);
        continue;
      }
      const { designId, ...entry } = row.entry;
      if (designId) designs.add(designId);
      entries.push(entry);
    }
  }

  const stack = receiptStack(entries, options);

  return { html: stack.html, count: stack.count, missing, designs: designs.size };
}
