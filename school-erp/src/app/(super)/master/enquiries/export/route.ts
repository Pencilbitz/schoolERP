import { buildEnquiryWorkbook, listEnquiries } from '@/features/marketing/enquiries';
import { requireModule } from '@/lib/platform/auth';

/**
 * The enquiries as a `.xlsx` download.
 *
 * `requireModule()` is repeated here even though this sits under the console
 * layout, and that is not belt-and-braces — a route handler is NOT wrapped by
 * the layout above it. The layout guards the pages; this file is its own
 * entry point and would otherwise serve every lead to anybody who guessed the
 * address.
 */
export async function GET() {
  await requireModule('support', 'view');

  const rows = await listEnquiries();
  const workbook = await buildEnquiryWorkbook(rows);
  const stamp = new Date().toISOString().slice(0, 10);

  return new Response(new Uint8Array(workbook), {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="schoolradar-enquiries-${stamp}.xlsx"`,
      /* Always rebuilt: a cached copy would be missing the newest lead. */
      'cache-control': 'no-store',
    },
  });
}
