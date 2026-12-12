'use server';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { loadRemarksEntry, loadRemarkVoices } from '@/features/exams/remarks-entry';
import type { PhotoRoll } from '@/features/exams/photo-roll-schema';
import { createClient } from '@/lib/supabase/server';

/**
 * The children one picture voice is filed against, for one roll.
 *
 * ── Why the roll comes from the server and the MATCHING does not ──────────
 * The page needs names, admission numbers and whatever picture is already
 * filed — which only the database has. Matching a folder of files to those
 * children is then pure string work on a list the browser is holding, so it
 * happens there: asking the server to resolve numbers it has just sent would
 * be a round trip to learn what is already on screen.
 */
export async function loadPhotoRoll(input: {
  examId: string;
  classId: string;
  sectionId?: string;
  remarkKey: string;
}): Promise<ActionResult<PhotoRoll>> {
  try {
    await requirePage('exams');

    const supabase = await createClient();
    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, status, remark_types')
      .eq('id', input.examId)
      .maybeSingle();

    if (!exam) return fail('That assessment no longer exists.');

    const voices = await loadRemarkVoices(exam.remark_types);
    const entry = await loadRemarksEntry({
      examId: exam.id,
      classId: input.classId,
      sectionParam: input.sectionId,
      typeParam: input.remarkKey,
      voices,
    });

    /*
      `loadRemarksEntry` falls back to another voice when the one asked for is
      not on this assessment. A picture page that silently loaded the Class
      teacher's roll instead would file drawings under a written remark, so the
      fallback is caught rather than used.
    */
    if (entry.voice?.key !== input.remarkKey || !entry.voice.isImage) {
      return fail(`${exam.name} does not collect that picture.`);
    }

    return ok<PhotoRoll>({
      examName: exam.name,
      status: exam.status,
      voiceLabel: entry.voice.label,
      sections: entry.sections.map((row) => ({ id: row.id, name: row.name })),
      rows: entry.imageRows,
      filed: entry.imageRows.filter((row) => row.url).length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadPhotoRoll' });
  }
}

/**
 * The trail for a folder of pictures.
 *
 * ── Why the client asks for this rather than a route writing it ───────────
 * The upload itself goes straight from the browser to the storage bucket, one
 * file at a time — there is no server step for an audit row to ride along on.
 * So the page reports the outcome once the run is over, and it reports the
 * COUNTS rather than the files: a row per picture is forty lines saying the
 * same thing, and the question this answers is "who put these here".
 *
 * Nothing here is trusted as a permission: `requirePage('exams', 'edit')` is
 * the gate, and the pictures were already refused or accepted by the bucket's
 * own policy before this is called.
 */
export async function recordPhotoImport(input: {
  examId: string;
  classId: string;
  sectionId?: string;
  voiceLabel: string;
  saved: number;
  failed: number;
}): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');

    const supabase = await createClient();
    const [{ data: klass }, { data: section }] = await Promise.all([
      supabase.from('classes').select('name').eq('id', input.classId).maybeSingle(),
      input.sectionId
        ? supabase.from('sections').select('name').eq('id', input.sectionId).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    await recordAudit({
      action: 'update',
      entityType: 'exam_remark_photos',
      entityId: input.examId,
      entityLabel: [klass?.name, section?.name].filter(Boolean).join(' · ') || 'that class',
      summary: `Filed ${input.saved} picture${input.saved === 1 ? '' : 's'} into “${
        input.voiceLabel
      }” from a folder${input.failed > 0 ? `, ${input.failed} failed` : ''}`,
    });

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'recordPhotoImport' });
  }
}
