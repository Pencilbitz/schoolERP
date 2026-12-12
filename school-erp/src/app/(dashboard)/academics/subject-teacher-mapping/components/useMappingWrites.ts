'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import {
  setAllocationTeachers,
  setSectionClassTeachers,
} from '@/features/academic-setup/teacher-mapping-actions';
import type { MappingRow } from '@/features/academic-setup/teacher-mapping-types';
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * Every write the three views make, in one place.
 *
 * The views used to each hold their own `startTransition` / `try` / `toast`
 * dance around a pair of actions that threw rather than returned — so a refusal
 * from the database arrived as "Failed to assign teacher" and the actual reason
 * went to the console. These go through the `ActionResult` contract the rest of
 * the product uses, which means the sentence the server wrote is the sentence
 * the user reads.
 *
 * ── Why a set rather than an add and a remove ─────────────────────────────
 * `setTeachers` sends the whole list of who teaches this subject. Two clicks
 * in quick succession then cannot interleave into a half-applied state, and
 * pressing the same button twice changes nothing the second time.
 */
export function useMappingWrites() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const run = useCallback(
    (work: () => Promise<ActionResult<unknown>>, success: string) => {
      startTransition(async () => {
        const result = await work();
        if (result.ok) {
          toast.success(success);
          router.refresh();
        } else {
          notifyActionFailure(result);
        }
      });
    },
    [router],
  );

  const setTeachers = useCallback(
    (
      allocationId: string,
      primaryStaffId: string | null,
      assistantStaffIds: string[],
      success = 'Subject teachers updated',
    ) => {
      run(
        () =>
          setAllocationTeachers({
            class_subject_id: allocationId,
            primary_staff_id: primaryStaffId,
            assistant_staff_ids: assistantStaffIds,
          }),
        success,
      );
    },
    [run],
  );

  const setClassTeachers = useCallback(
    (
      sectionId: string,
      classTeacherId: string | null,
      assistantClassTeacherId: string | null,
      success = 'Class teacher updated',
    ) => {
      run(
        () =>
          setSectionClassTeachers({
            section_id: sectionId,
            class_teacher_id: classTeacherId,
            assistant_class_teacher_id: assistantClassTeacherId,
          }),
        success,
      );
    },
    [run],
  );

  return { pending, run, setTeachers, setClassTeachers };
}

/* -------------------------------------------------------------------------- */
/* The small set arithmetic every view was doing by hand                      */
/* -------------------------------------------------------------------------- */

/** This row's teachers, with one more person leading the subject. */
export function withPrimary(row: MappingRow, staffId: string) {
  return {
    primary: staffId,
    // Somebody promoted from co-teacher stops being listed twice — the unique
    // index would otherwise refuse the whole save.
    assistants: row.assistants.map((person) => person.id).filter((id) => id !== staffId),
  };
}

/** This row's teachers, with one more person assisting on the subject. */
export function withAssistant(row: MappingRow, staffId: string) {
  const primary = row.primary[0]?.id ?? null;
  return {
    // Adding the subject teacher as their own co-teacher is a mis-click, not an
    // instruction: they are moved rather than duplicated.
    primary: primary === staffId ? null : primary,
    assistants: [...new Set([...row.assistants.map((person) => person.id), staffId])],
  };
}

/** This row's teachers, without one person, whichever role they held. */
export function withoutTeacher(row: MappingRow, staffId: string) {
  return {
    primary: row.primary[0]?.id === staffId ? null : (row.primary[0]?.id ?? null),
    assistants: row.assistants.map((person) => person.id).filter((id) => id !== staffId),
  };
}
