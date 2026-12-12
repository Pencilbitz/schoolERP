'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { createCrudActions } from '@/lib/actions/crud';
import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { studentDocumentTypeSchema } from '@/features/students/schema';

/**
 * Whether this school makes somebody approve an exit.
 *
 * ── No default in the schema ────────────────────────────────────────────────
 * `z.boolean()` rather than `z.boolean().default(true)`, for the same reason
 * `portal_enabled` has none: a partial save that fell back to a default would
 * silently switch a control back on — or off — for a school that had decided
 * otherwise. The form always posts the value it is showing.
 */
const studentSettingsSchema = z.object({
  exit_approval_required: z.boolean(),
  /**
   * Who decides an exit, when one has to be decided. Absent means "leave the
   * route as it is" — the card omits it when approval is switched off, or when
   * the caller may not change the route, so a toggle save never clears a name.
   * An empty list is a real answer: anyone with the approve grant.
   */
  exit_approver_ids: z.array(z.uuid()).max(20).optional(),
});

export async function saveStudentSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = studentSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    /* ---- The named approver, written before the switch ------------------ */
    //
    // Route first: if the second write fails, the school is left with a name
    // and its old switch — never with approval newly on and routed to anyone
    // holding the grant when it had asked for one person.
    const approverIds = parsed.data.exit_approver_ids;
    if (approverIds !== undefined) {
      // `approval_routes` writes are bound to the settings grant by RLS (0087),
      // so this says so in a sentence instead of letting the policy refuse it.
      if (!(await canEditNow(session, 'settings'))) {
        return fail(
          'Choosing who approves an exit needs the edit permission on Settings.',
          undefined,
          { kind: 'permission' },
        );
      }

      const [{ data: candidates, error: candidatesError }, { data: current }] =
        await Promise.all([
          supabase.rpc('approval_candidates', {
            p_school_id: session.schoolId,
            p_page_key: 'students',
          }),
          supabase
            .from('approval_routes')
            .select('approver_ids')
            .eq('school_id', session.schoolId)
            .eq('action_key', 'student_exit')
            .maybeSingle(),
        ]);
      if (candidatesError) return failed(candidatesError, { action: 'saveStudentSettings' });

      // A person without the approve grant can be named but never decide, so
      // every request would wait on them forever. Somebody already on the route
      // is let through, so a toggle save does not fail over a name the school
      // set before that person lost the grant — the card flags those itself.
      const allowed = new Set([
        ...(candidates ?? []).map((row) => row.id),
        ...(current?.approver_ids ?? []),
      ]);
      if (approverIds.some((id) => !allowed.has(id))) {
        return fail(
          'Only somebody holding the approve permission on Students can be named.',
          undefined,
          { kind: 'validation' },
        );
      }

      const { error: routeError } = await supabase.from('approval_routes').upsert(
        {
          school_id: session.schoolId,
          action_key: 'student_exit',
          approver_ids: approverIds,
        },
        { onConflict: 'school_id,action_key' },
      );
      if (routeError) return failed(routeError, { action: 'saveStudentSettings' });

      revalidatePath('/settings/approvals');
    }

    const { error } = await supabase.from('student_settings').upsert(
      {
        school_id: session.schoolId,
        exit_approval_required: parsed.data.exit_approval_required,
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'saveStudentSettings' });

    revalidatePath('/settings/student-exits');
    // The register draws the buttons this decides — an exit raised after the
    // switch moves goes straight to approved, and the screen has to say so.
    revalidatePath('/students/exits');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveStudentSettings' });
  }
}

/* -------------------------------------------------------------------------- */
/* The student document checklist. See 0253.                                  */
/*                                                                            */
/* Gated on `students`, not `admissions` — that is the whole point of the      */
/* split. The clerk who maintains this list is the one who chases the          */
/* paperwork, and until now they had to be given the admission counter's       */
/* grant to add a line to their own.                                          */
/*                                                                            */
/* The database refuses a name already on the admission checklist, and does so */
/* with a sentence rather than a constraint code, so `describeError` hands it  */
/* to the form unchanged.                                                     */
/* -------------------------------------------------------------------------- */

const documentTypeCrud = createCrudActions({
  table: 'student_document_types',
  page: 'students',
  schema: studentDocumentTypeSchema,
  // The one screen that reads the list itself. A child's file reads it too but
  // is a dynamic route rendered per request, so there is no cached page there
  // to invalidate — the same reason the admission checklist does not name it.
  revalidate: ['/settings/student-documents'],
  label: 'document',
});

export async function createStudentDocumentType(input: unknown) {
  return documentTypeCrud.create(input);
}

export async function updateStudentDocumentType(id: string, input: unknown) {
  return documentTypeCrud.update(id, input);
}

export async function deleteStudentDocumentType(id: string) {
  return documentTypeCrud.remove(id);
}
