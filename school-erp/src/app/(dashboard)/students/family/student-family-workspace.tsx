'use client';

import { Briefcase, Users } from '@/components/icon-set';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import {
  clearStudentFamilyDecisions,
  decideStudentFamily,
  recheckStudentFamily,
} from '@/features/students/family/actions';
import { FamilyMatchBoard } from '@/features/family/match-board';
import type { FamilyBoardData, FamilyKind } from '@/features/family/types';
import { cn } from '@/lib/utils';

/**
 * The student end of the family board.
 *
 * The admission board answers "which of this season's applicants are from
 * families we already have". This answers the same question about the children
 * already on the roll — the ones typed straight into the student list, uploaded
 * in bulk, or carried over when the school went live. The admission matchers
 * cannot see any of them, because none of them was ever an admission record.
 *
 * ── Why there is no "apply from a family" tab here ────────────────────────
 * Because the answer to "this family has another child" for an enrolled roll is
 * an ADMISSION, and that tab already exists on the admission board. Offering a
 * second route that created a student row directly would be a way to enrol a
 * child without an admission number, a fee record or a single one of the checks
 * the admission desk exists to make.
 *
 * ── Why the empty board is normal here and not on the admission one ───────
 * Nothing computes these matches on a write — see 0260 for why a trigger on
 * `students` would make every bulk upload pay for a scan of the roll. So a
 * school that has never pressed Check every record has an empty board, and the
 * empty state says so rather than implying no families were found.
 */

const OFF_TEXT: Record<FamilyKind, { title: string; detail: string }> = {
  sibling: {
    title: 'Sibling matching is switched off',
    detail:
      'Nothing is matched and nothing is stored while it is off. It is the same switch the admission desk uses — Settings → Admission setup — because a school answers "recognise families for us" once, about families.',
  },
  staff_child: {
    title: 'Staff-child matching is switched off',
    detail:
      'Nothing is matched and nothing is stored while this is off. It is the same setting the admission desk uses, under Settings, Admission setup.',
  },
};

const EMPTY_TEXT: Record<FamilyKind, string> = {
  sibling:
    'Nothing has been matched yet. Nothing here runs on its own — press Check every record to look across the whole roll for children who share a mobile, an email or a parent’s name. Run it again after a bulk upload.',
  staff_child:
    'Nothing has been matched yet. Press Check every record to look for children whose father or mother appears on the staff list. If it finds nobody, the staff records may be missing the mobile and spouse name there is anything to match on.',
};

export function StudentFamilyWorkspace({
  board,
  canEdit,
}: {
  board: FamilyBoardData;
  canEdit: boolean;
}) {
  const [kind, setKind] = useState<FamilyKind>('sibling');

  const rows = kind === 'sibling' ? board.siblings : board.staffChildren;
  const enabled = kind === 'sibling' ? board.siblingsEnabled : board.staffChildrenEnabled;

  // The count that earns a badge is the count of things nobody has answered.
  // Total would climb as work is done, which is the wrong direction for a
  // number somebody is trying to clear.
  const waiting = (list: typeof board.siblings) => list.filter((row) => !row.decision).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <KindButton
          active={kind === 'sibling'}
          onClick={() => setKind('sibling')}
          icon={<Users className="size-4" aria-hidden />}
          label="Siblings"
          detail="Two children on the roll from one family"
          count={waiting(board.siblings)}
          off={!board.siblingsEnabled}
        />
        <KindButton
          active={kind === 'staff_child'}
          onClick={() => setKind('staff_child')}
          icon={<Briefcase className="size-4" aria-hidden />}
          label="Staff children"
          detail="A child whose father or mother works here"
          count={waiting(board.staffChildren)}
          off={!board.staffChildrenEnabled}
        />
      </div>

      <FamilyMatchBoard
        // Remounting on the kind change throws away a selection made against
        // the other list — ticked rows whose keys are no longer on screen would
        // otherwise be answered by the next bulk press.
        key={kind}
        kind={kind}
        rows={rows}
        canEdit={canEdit}
        enabled={enabled}
        dropped={board.dropped[kind]}
        subject={{ column: 'Student', href: (id) => `/students/${id}` }}
        onDecide={async (keys, decision) => {
          const result = await decideStudentFamily({ keys, decision });
          return result.ok
            ? { ok: true, affected: result.data.affected, missing: result.data.missing }
            : { ok: false, error: result.error };
        }}
        onUndo={async (keys) => {
          const result = await clearStudentFamilyDecisions({ keys });
          return result.ok
            ? { ok: true, affected: result.data.affected }
            : { ok: false, error: result.error };
        }}
        onRecheck={async () => {
          const result = await recheckStudentFamily(kind);
          return result.ok
            ? { ok: true, found: result.data.found }
            : { ok: false, error: result.error };
        }}
        offTitle={OFF_TEXT[kind].title}
        offDetail={OFF_TEXT[kind].detail}
        emptyDescription={EMPTY_TEXT[kind]}
      />
    </div>
  );
}

function KindButton({
  active,
  onClick,
  icon,
  label,
  detail,
  count,
  off,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  detail: string;
  count: number;
  off: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-w-[15rem] flex-1 items-start gap-2.5 rounded-lg border p-3 text-left transition-colors',
        active ? 'border-primary/50 bg-primary-subtle/40' : 'hover:bg-accent',
      )}
      aria-pressed={active}
    >
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {label}
          {off ? (
            <Badge variant="outline">Off</Badge>
          ) : (
            count > 0 && <Badge variant="info">{count} to answer</Badge>
          )}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}
