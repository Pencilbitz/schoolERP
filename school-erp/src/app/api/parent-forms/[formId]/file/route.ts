import { NextResponse } from 'next/server';

import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { loadFormResponses } from '@/features/parent-forms/responses';
import { buildDownloadName } from '@/features/parent-forms/naming';
import { signedDownloadUrl } from '@/features/parent-forms/files';

/**
 * One uploaded file, under the child's name.
 *
 * ── Why the path is looked up rather than trusted ──────────────────────────
 * The obvious handler signs whatever `?path=` it is given. Storage RLS would
 * still refuse another tenant's object, so that is not a data leak — but it
 * would happily serve a file from a DIFFERENT form in the same school under
 * THIS form's naming, which is a quieter and nastier bug: a certificate saved
 * under the wrong child's name is worse than one that fails to download.
 *
 * So the path is matched against the form's own answers, and the name is built
 * from the child that answer actually belongs to.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ formId: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!can({ role: session.role, permissions: session.permissions }, 'communication', 'view')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const path = new URL(request.url).searchParams.get('path');
  if (!path) return NextResponse.json({ error: 'No file asked for.' }, { status: 400 });

  const { formId } = await params;
  const bundle = await loadFormResponses(formId);
  if (!bundle) return NextResponse.json({ error: 'That form no longer exists.' }, { status: 404 });

  const fileQuestions = bundle.questions.filter((q) => q.kind === 'file');

  for (const row of bundle.rows) {
    // The same rule the ZIP uses, so a file opened from the table and the same
    // file pulled out of the archive arrive with identical names.
    const total = fileQuestions.reduce(
      (sum, q) => sum + (row.answers.get(q.id)?.files ?? []).length,
      0,
    );

    for (const question of fileQuestions) {
      const files = row.answers.get(question.id)?.files ?? [];
      const index = files.findIndex((file) => file.path === path);
      if (index === -1) continue;

      const name = buildDownloadName({
        owner: {
          studentName: row.studentName,
          admissionNo: row.admissionNo,
          className: row.className,
        },
        questionLabel: question.label,
        originalName: files[index].name,
        index: index + 1,
        disambiguate: total > 1,
      });

      const url = await signedDownloadUrl(path, name);
      if (!url) return NextResponse.json({ error: 'That file could not be read.' }, { status: 404 });
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.json({ error: 'That file is not part of this form.' }, { status: 404 });
}
