import { NextResponse } from 'next/server';

import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { collectUploads, loadFormResponses } from '@/features/parent-forms/responses';
import { safeSegment, zipFormUploads } from '@/features/parent-forms/files';

/**
 * Every file a family uploaded to this form, in one ZIP, each named after the
 * child who sent it.
 *
 * This is the half of the feature that saves the actual afternoon. See the head
 * of `features/parent-forms/files.ts` for why the renaming happens here rather
 * than at upload.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * Zipping downloads every object through this process. A form with four hundred
 * photographs is a few minutes of work, not seconds, and the platform default
 * would cut it off partway and hand the browser a truncated archive that still
 * opens — which is the worst possible failure for a backup of somebody's
 * certificates.
 */
export const maxDuration = 300;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ formId: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!can({ role: session.role, permissions: session.permissions }, 'communication', 'export')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const { formId } = await params;
  const bundle = await loadFormResponses(formId);
  if (!bundle) return NextResponse.json({ error: 'That form no longer exists.' }, { status: 404 });

  const entries = collectUploads(bundle);
  if (entries.length === 0) {
    return NextResponse.json({ error: 'No files have been uploaded to this form yet.' }, { status: 404 });
  }

  const { buffer, included, skipped } = await zipFormUploads(entries);

  const name = safeSegment(bundle.form.title).slice(0, 60) || 'form';

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${name}-files.zip"`,
      /*
       * The skipped count travels in a header rather than in the body, because
       * the body is the ZIP. Without it a download that quietly dropped four
       * unreadable objects is indistinguishable from a complete one, and
       * nobody finds out until the file is needed.
       */
      'x-files-included': String(included),
      'x-files-skipped': String(skipped.length),
    },
  });
}
