'use client';

import { Loader2, ShieldCheck } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import { saveExamApproval } from '@/features/exams/approval-actions';
import {
  EXAM_APPROVAL_MODES,
  EXAM_APPROVAL_MODE_HINTS,
  EXAM_APPROVAL_MODE_LABELS,
  RC_PUBLISH_MODES,
  RC_PUBLISH_MODE_HINTS,
  RC_PUBLISH_MODE_LABELS,
  type ExamApprovalSettings,
} from '@/features/exams/approval-settings';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExamApprovalMode, RcPublishMode } from '@/types/database';

export interface ApproverChoice {
  id: string;
  name: string;
  isAdmin: boolean;
}

/**
 * Who keys a mark, and who signs it off — the settings half of 0563.
 *
 * ── Why "who keys" is stated and not configured ───────────────────────────
 * The entry rule is the school's own timetable read back: the subject teacher a
 * class-subject is mapped to, and the class teacher of a section. Making that a
 * setting would be inviting a school to disagree with its own mapping screen,
 * and then asking which of the two is right. So it is described here, with a
 * link to the screen that actually decides it.
 *
 * ── Why the approver list is offered only in one mode ─────────────────────
 * A list that stays on screen under `class_teacher` is a list somebody fills in
 * and then wonders why nobody was told. It appears with the mode that uses it.
 */
export function ApprovalPolicyForm({
  settings,
  configured,
  candidates,
  canEdit,
}: {
  settings: ExamApprovalSettings;
  configured: boolean;
  /** Everybody holding `exams:approve` — the only people who can be named. */
  candidates: ApproverChoice[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<ExamApprovalMode>(settings.mode);
  const [approvers, setApprovers] = useState<Set<string>>(new Set(settings.approver_ids));
  const [selfApproval, setSelfApproval] = useState(settings.allow_self_approval);
  const [lockOnApproval, setLockOnApproval] = useState(settings.lock_on_approval);
  const [publishMode, setPublishMode] = useState<RcPublishMode>(settings.rc_publish_mode);

  const dirty =
    mode !== settings.mode ||
    selfApproval !== settings.allow_self_approval ||
    lockOnApproval !== settings.lock_on_approval ||
    publishMode !== settings.rc_publish_mode ||
    approvers.size !== settings.approver_ids.length ||
    settings.approver_ids.some((id) => !approvers.has(id));

  const save = () =>
    start(async () => {
      const result = await saveExamApproval({
        mode,
        approver_ids: [...approvers],
        allow_self_approval: selfApproval,
        lock_on_approval: lockOnApproval,
        rc_publish_mode: publishMode,
      });
      if (toastResult(result, 'Approval policy saved.')) router.refresh();
    });

  return (
    <div className="space-y-5">
      <section className="panel">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3">
          <h2 className="text-sm font-semibold">Who may key a mark</h2>
          <p className="text-xs text-muted-foreground">
            Read from the timetable, not set here.
          </p>
        </div>

        <ul className="divide-y divide-border border-t border-border text-sm">
          <Rule
            who="A subject teacher"
            what="keys the subjects they are mapped to, for the classes and sections they are mapped for."
          />
          <Rule
            who="A class teacher"
            what="keys every subject of the sections they hold — their own and their assistants'."
          />
          <Rule
            who="An administrator, and anybody with the Approve permission on Examinations"
            what="keys any class. This is the exam cell: the people who key from paper slips for the whole school."
          />
        </ul>

        <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
          Change who teaches what on{' '}
          <a href="/academics/subject-teacher-mapping" className="underline">
            Subject Teacher Mapping
          </a>
          , and who holds a section on{' '}
          <a href="/academics/sections" className="underline">
            Classes &amp; Sections
          </a>
          . The database enforces the same three rules, so a mark keyed past this
          screen is refused rather than saved.
        </p>
      </section>

      <section className="panel">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3">
          <h2 className="text-sm font-semibold">Who signs them off</h2>
          <p className="text-xs text-muted-foreground">
            {configured
              ? 'The school has chosen.'
              : 'Not chosen yet — running with no approval step.'}
          </p>
        </div>

        <div className="space-y-2 border-t border-border p-4">
          {EXAM_APPROVAL_MODES.map((option) => (
            <button
              key={option}
              type="button"
              disabled={!canEdit || pending}
              onClick={() => setMode(option)}
              aria-pressed={mode === option}
              className={cn(
                'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                mode === option
                  ? 'border-primary bg-primary-subtle/40'
                  : 'border-border hover:bg-accent/40',
                !canEdit && 'cursor-not-allowed opacity-70',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                  mode === option ? 'border-primary' : 'border-input',
                )}
                aria-hidden
              >
                {mode === option && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  {EXAM_APPROVAL_MODE_LABELS[option]}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {EXAM_APPROVAL_MODE_HINTS[option]}
                </span>
              </span>
            </button>
          ))}
        </div>

        {mode === 'named_staff' && (
          <div className="border-t border-border p-4">
            <p className="mb-2 text-sm font-medium">Who signs, for the whole school</p>
            {candidates.length === 0 ? (
              <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-xs">
                Nobody in this school holds the Approve permission on Examinations, so there
                is nobody to name. Give a role that permission under Settings
                › Roles &amp; Permissions first. Otherwise every submitted
                batch would wait for a person the server will refuse.
              </p>
            ) : (
              <div className="space-y-1">
                {candidates.map((person) => (
                  <Tickable
                    key={person.id}
                    on={approvers.has(person.id)}
                    disabled={!canEdit || pending}
                    onToggle={() =>
                      setApprovers((current) => {
                        const next = new Set(current);
                        if (next.has(person.id)) next.delete(person.id);
                        else next.add(person.id);
                        return next;
                      })
                    }
                  >
                    <span className="min-w-0">
                      <span className="truncate">{person.name}</span>
                      {person.isAdmin && (
                        <span className="ml-2 text-xs text-muted-foreground">Administrator</span>
                      )}
                    </span>
                  </Tickable>
                ))}
              </div>
            )}
          </div>
        )}

        {mode !== 'none' && (
          <div className="space-y-1 border-t border-border p-4">
            <Tickable
              on={selfApproval}
              disabled={!canEdit || pending}
              onToggle={() => setSelfApproval((value) => !value)}
            >
              <span className="min-w-0">
                <span className="block text-sm">Someone may approve marks they entered themselves</span>
                <span className="block text-xs text-muted-foreground">
                  {mode === 'class_teacher'
                    ? 'Leave this on for a class teacher who also teaches a subject to their own class. If you switch it off, that batch is left with nobody who may sign it.'
                    : 'Switch off if the named staff also key marks and you want a second pair of eyes.'}
                </span>
              </span>
            </Tickable>

            <Tickable
              on={lockOnApproval}
              disabled={!canEdit || pending}
              onToggle={() => setLockOnApproval((value) => !value)}
            >
              <span className="min-w-0">
                <span className="block text-sm">Seal the marks when they are approved</span>
                <span className="block text-xs text-muted-foreground">
                  Approved marks are frozen either way. Sealing records the stronger state, so
                  a report can tell &ldquo;signed off&rdquo; from &ldquo;sealed&rdquo;.
                </span>
              </span>
            </Tickable>
          </div>
        )}

      </section>

      {/*
        ── Who may release a card (0578) ──────────────────────────────────────
        A different question from signing the marks, and asked at the other end
        of the same process — so it sits under it rather than beside it. The
        default is what every school ran before the control existed.
      */}
      <section className="panel">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3">
          <h2 className="text-sm font-semibold">Who releases the report cards</h2>
          <p className="text-xs text-muted-foreground">
            Releasing is what makes a card visible to a family.
          </p>
        </div>

        <div className="space-y-2 border-t border-border p-4">
          {RC_PUBLISH_MODES.map((option) => (
            <button
              key={option}
              type="button"
              disabled={!canEdit || pending}
              onClick={() => setPublishMode(option)}
              aria-pressed={publishMode === option}
              className={cn(
                'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                publishMode === option
                  ? 'border-primary bg-primary-subtle/40'
                  : 'border-border hover:bg-accent/40',
                !canEdit && 'cursor-not-allowed opacity-70',
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                  publishMode === option ? 'border-primary' : 'border-input',
                )}
                aria-hidden
              >
                {publishMode === option && <span className="size-2 rounded-full bg-primary" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  {RC_PUBLISH_MODE_LABELS[option]}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                  {RC_PUBLISH_MODE_HINTS[option]}
                </span>
              </span>
            </button>
          ))}
        </div>

        {canEdit && (
          <div className="flex items-center justify-end gap-3 border-t border-border px-4 py-3">
            {dirty && <span className="text-xs text-muted-foreground">Unsaved</span>}
            <Button size="sm" disabled={pending || !dirty} onClick={save}>
              {pending ? (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <ShieldCheck className="mr-1.5 size-4" />
              )}
              Save policy
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

function Rule({ who, what }: { who: string; what: string }) {
  return (
    <li className="px-4 py-3">
      <span className="font-medium">{who}</span>{' '}
      <span className="text-muted-foreground">{what}</span>
    </li>
  );
}
