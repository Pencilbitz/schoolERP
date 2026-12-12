'use client';

import { Briefcase, Users } from '@/components/icon-set';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { FamilyBoardData, FamilyKind } from '@/features/family/types';
import { cn } from '@/lib/utils';
import { ApplyPanel } from './apply-panel';
import { MatchBoard } from './match-board';

/**
 * Two questions about one thing, and they are not the same question.
 *
 * **Siblings** and **staff children** are the two ways a family is already
 * known to a school, and the office thinks of them separately: one is answered
 * by the student roll, the other by the staff room. They are the outer choice.
 *
 * Inside each, the two tabs are the two directions the work runs:
 *
 *   * **Matches** — the school has the applications and wants to know which
 *     families it already holds. Read, answer, done.
 *   * **Apply from a family** — the school has the family in front of it and
 *     wants an application. Choose, type the children, done.
 *
 * They are one screen because a clerk holding a parent at the counter moves
 * between them in one conversation: "your daughter's form matched your son —
 * confirm that — and you said there is a third child starting next year?"
 */

export function FamilyWorkspace({
  board,
  classes,
  sectionsByClass,
  canEdit,
}: {
  board: FamilyBoardData;
  classes: string[];
  sectionsByClass: Record<string, string[]>;
  canEdit: boolean;
}) {
  const [kind, setKind] = useState<FamilyKind>('sibling');

  const rows = kind === 'sibling' ? board.siblings : board.staffChildren;
  const enabled = kind === 'sibling' ? board.siblingsEnabled : board.staffChildrenEnabled;

  // The count that earns a badge is the count of things nobody has answered.
  // Total would go up as work is done, which is the wrong direction for a
  // number somebody is trying to clear.
  const waiting = (list: typeof board.siblings) => list.filter((row) => !row.decision).length;
  const siblingWaiting = waiting(board.siblings);
  const staffWaiting = waiting(board.staffChildren);

  return (
    <div className="space-y-4">
      {/* ---- Which kind of family ----------------------------------------- */}
      <div className="flex flex-wrap gap-2">
        <KindButton
          active={kind === 'sibling'}
          onClick={() => setKind('sibling')}
          icon={<Users className="size-4" aria-hidden />}
          label="Siblings"
          detail="A brother or sister already on the roll"
          count={siblingWaiting}
          off={!board.siblingsEnabled}
        />
        <KindButton
          active={kind === 'staff_child'}
          onClick={() => setKind('staff_child')}
          icon={<Briefcase className="size-4" aria-hidden />}
          label="Staff children"
          detail="A father or mother who works here"
          count={staffWaiting}
          off={!board.staffChildrenEnabled}
        />
      </div>

      {/* ---- Answering, or applying ---------------------------------------- */}
      <Tabs defaultValue="matches" className="space-y-4">
        <TabsList>
          <TabsTrigger value="matches">
            Matches found
            {rows.filter((row) => !row.decision).length > 0 && (
              <Badge variant="info" className="ml-2">
                {rows.filter((row) => !row.decision).length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="apply">Apply from a family</TabsTrigger>
        </TabsList>

        <TabsContent value="matches">
          <MatchBoard
            // Remounting on the kind change throws away a selection made against
            // the other list — ticked rows whose keys are no longer on screen
            // would otherwise be confirmed by the next bulk press.
            key={kind}
            kind={kind}
            rows={rows}
            canEdit={canEdit}
            enabled={enabled}
            dropped={board.dropped[kind]}
          />
        </TabsContent>

        <TabsContent value="apply">
          <ApplyPanel
            key={kind}
            kind={kind}
            classes={classes}
            sectionsByClass={sectionsByClass}
            canEdit={canEdit}
          />
        </TabsContent>
      </Tabs>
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
