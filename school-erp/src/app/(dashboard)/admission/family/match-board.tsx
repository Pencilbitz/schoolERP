'use client';

import {
  clearFamilyDecisions,
  decideFamilyMatches,
  recheckFamilyMatches,
} from '@/features/admission/family/actions';
import { FamilyMatchBoard } from '@/features/family/match-board';
import type { FamilyCandidate, FamilyKind } from '@/features/family/types';

/**
 * The admission end of the shared board.
 *
 * Everything visible lives in `features/family/match-board`; this supplies the
 * three server actions and the two words that differ. The student board (0260)
 * is the same three lines against its own actions, which is the point — a
 * registrar who has learned to clear one has learned to clear both.
 */

const OFF_TEXT: Record<FamilyKind, { title: string; detail: string }> = {
  sibling: {
    title: 'Sibling matching is switched off',
    detail:
      'Nothing is matched and nothing is stored while it is off. Switch it on under Settings → Admission setup, and every record already taken is matched at once.',
  },
  staff_child: {
    title: 'Staff-child matching is switched off',
    detail:
      'Nothing is matched and nothing is stored while it is off. Switch it on under Settings → Admission setup, and every record already taken is matched at once.',
  },
};

const EMPTY_TEXT: Record<FamilyKind, string> = {
  sibling:
    'No application shares a mobile, an email or a parent’s name with a child already enrolled here. Check again after admitting this week’s students.',
  staff_child:
    'No application names a parent who is on the staff list. Check again after a new appointment. Or put the mobile number and the spouse’s name on the staff records, so there is something to match on.',
};

export function MatchBoard({
  kind,
  rows,
  canEdit,
  enabled,
  dropped,
}: {
  kind: FamilyKind;
  rows: FamilyCandidate[];
  canEdit: boolean;
  enabled: boolean;
  dropped: number;
}) {
  return (
    <FamilyMatchBoard
      kind={kind}
      rows={rows}
      canEdit={canEdit}
      enabled={enabled}
      dropped={dropped}
      subject={{ column: 'Applicant', href: (id) => `/admission/${id}` }}
      onDecide={async (keys, decision) => {
        const result = await decideFamilyMatches({ keys, decision });
        return result.ok
          ? { ok: true, affected: result.data.affected, missing: result.data.missing }
          : { ok: false, error: result.error };
      }}
      onUndo={async (keys) => {
        const result = await clearFamilyDecisions({ keys });
        return result.ok
          ? { ok: true, affected: result.data.affected }
          : { ok: false, error: result.error };
      }}
      onRecheck={async () => {
        const result = await recheckFamilyMatches(kind);
        return result.ok ? { ok: true, found: result.data.found } : { ok: false, error: result.error };
      }}
      offTitle={OFF_TEXT[kind].title}
      offDetail={OFF_TEXT[kind].detail}
      emptyDescription={EMPTY_TEXT[kind]}
    />
  );
}
