'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { Check, Loader2, Plus, ShieldCheck, Trash2 } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { saveLeaveApprovalChain } from '@/features/leave/actions';
import type { ApprovalLevelView, ApprovalScope } from '@/features/leave/config/queries';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

type Strategy =
  | 'reporting_head'
  | 'department_head'
  | 'named_department_head'
  | 'role'
  | 'staff'
  | 'hr';

interface LevelDraft {
  strategy: Strategy;
  roleId: string;
  staffId: string;
  targetDepartmentId: string;
  onUnresolved: 'skip' | 'block';
}

const STRATEGIES: { value: Strategy; label: string; needs: 'role' | 'staff' | 'dept' | null }[] = [
  { value: 'reporting_head', label: 'Their reporting head', needs: null },
  { value: 'department_head', label: 'Their department head', needs: null },
  { value: 'named_department_head', label: 'The head of a chosen department', needs: 'dept' },
  { value: 'role', label: 'Everyone holding a role', needs: 'role' },
  { value: 'staff', label: 'One named person', needs: 'staff' },
  { value: 'hr', label: 'HR — anyone who may approve leave', needs: null },
];

export interface ApprovalsPanelProps {
  levels: ApprovalLevelView[];
  departments: { id: string; name: string }[];
  staff: { id: string; name: string; employeeNo: string | null }[];
  roles: { id: string; name: string }[];
  canEdit: boolean;
}

/**
 * Who signs leave off, and whose requests they sign.
 *
 * ── Three scopes, narrowest wins ─────────────────────────────────────────────
 * A school chain covers everybody. A department chain replaces it for that
 * department. One person's own chain replaces both. That is the same rule the
 * numbers follow on Assign Leave, deliberately — a school should not have to
 * hold two different precedence rules in mind to read its own configuration.
 *
 * A narrower chain REPLACES the broader one rather than adding to it. If it
 * added, "send the Principal's leave straight to the trust" would be impossible
 * to say: it would always drag the school chain along behind it.
 *
 * ── Why the whole chain saves at once ────────────────────────────────────────
 * The levels are an order, not a set. Saving one row at a time means deciding
 * what "level 2 changed" means when somebody has really moved level 3 up, and
 * the answers to that are all wrong in different ways. The editor holds the
 * whole list and writes it in one go, renumbered from 1.
 */
export function LeaveApprovalsPanel({
  levels,
  departments,
  staff,
  roles,
  canEdit,
}: ApprovalsPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [scope, setScope] = useState<ApprovalScope>('school');
  const [target, setTarget] = useState('');
  const [draft, setDraft] = useState<LevelDraft[] | null>(null);

  /** Which departments and people already have a chain of their own. */
  const configured = useMemo(() => {
    const out = { department: new Set<string>(), staff: new Set<string>() };
    for (const row of levels) {
      if (row.scope === 'department' && row.scopeDepartmentId)
        out.department.add(row.scopeDepartmentId);
      if (row.scope === 'staff' && row.scopeStaffId) out.staff.add(row.scopeStaffId);
    }
    return out;
  }, [levels]);

  /** The chain currently on screen, from the server unless it is being edited. */
  const saved = useMemo(
    () =>
      levels
        .filter(
          (row) =>
            row.scope === scope &&
            (scope !== 'department' || row.scopeDepartmentId === target) &&
            (scope !== 'staff' || row.scopeStaffId === target),
        )
        .sort((a, b) => a.level - b.level),
    [levels, scope, target],
  );

  const needsTarget = scope !== 'school';
  const ready = !needsTarget || target !== '';

  function startEditing() {
    setDraft(
      saved.map((row) => ({
        strategy: row.strategy as Strategy,
        roleId: row.roleId ?? '',
        staffId: row.staffId ?? '',
        targetDepartmentId: row.targetDepartmentId ?? '',
        onUnresolved: row.onUnresolved,
      })),
    );
  }

  function patch(index: number, next: Partial<LevelDraft>) {
    setDraft((current) =>
      current ? current.map((row, i) => (i === index ? { ...row, ...next } : row)) : current,
    );
  }

  function save() {
    if (!draft) return;
    startTransition(async () => {
      const result = await saveLeaveApprovalChain({
        scope,
        scope_department_id: scope === 'department' ? target : null,
        scope_staff_id: scope === 'staff' ? target : null,
        levels: draft.map((row) => ({
          strategy: row.strategy,
          role_id: row.roleId || null,
          staff_id: row.staffId || null,
          target_department_id: row.targetDepartmentId || null,
          on_unresolved: row.onUnresolved,
        })),
      });

      const message =
        draft.length === 0
          ? 'Chain cleared — these requests follow the broader chain again.'
          : `${draft.length} level(s) saved.`;
      if (toastResult(result, message) !== undefined) {
        setDraft(null);
        router.refresh();
      }
    });
  }

  const shown = draft ?? saved;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Approval levels</CardTitle>
          <CardDescription>
            Who signs a leave request off, in order. One chain for the school, and — where a
            department or a person needs something different — a chain of their own that replaces
            it. A level that resolves to nobody is skipped, not stalled.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="chain-scope">Whose requests</Label>
              <Select
                value={scope}
                onValueChange={(next) => {
                  setScope(next as ApprovalScope);
                  setTarget('');
                  setDraft(null);
                }}
              >
                <SelectTrigger id="chain-scope">
                  <SelectValue>
                    {scope === 'school'
                      ? 'Everybody'
                      : scope === 'department'
                        ? 'One department'
                        : 'One person'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="school">Everybody</SelectItem>
                  <SelectItem value="department">One department</SelectItem>
                  <SelectItem value="staff">One person</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {needsTarget && (
              <div className="grid gap-1.5">
                <Label htmlFor="chain-target">{scope === 'department' ? 'Department' : 'Person'}</Label>
                <Select
                  value={target}
                  onValueChange={(next) => {
                    setTarget(next);
                    setDraft(null);
                  }}
                >
                  <SelectTrigger id="chain-target">
                    <SelectValue placeholder="Choose">
                      {scope === 'department'
                        ? departments.find((row) => row.id === target)?.name
                        : staff.find((row) => row.id === target)?.name}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(scope === 'department' ? departments : staff).map((row) => (
                      <SelectItem key={row.id} value={row.id}>
                        {row.name}
                        {(scope === 'department'
                          ? configured.department.has(row.id)
                          : configured.staff.has(row.id))
                          ? ' — has its own chain'
                          : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {!ready ? (
            <p className="rounded-lg border border-dashed px-3 py-8 text-center text-sm text-muted-foreground">
              Choose {scope === 'department' ? 'a department' : 'an employee'} to see the chain
              their requests travel.
            </p>
          ) : (
            <div className="space-y-2">
              {shown.length === 0 && (
                <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                  {scope === 'school' ? (
                    <>
                      No chain for the school. Requests go to the applicant&rsquo;s reporting head —
                      the fallback, so nothing is approved on arrival by accident.
                    </>
                  ) : (
                    <>No chain of their own, so they follow the broader one.</>
                  )}
                </p>
              )}

              {shown.map((row, index) => {
                const strategy = ('strategy' in row ? row.strategy : '') as Strategy;
                const spec = STRATEGIES.find((s) => s.value === strategy);
                const editing = draft !== null;

                return (
                  <div
                    key={index}
                    className="grid gap-2 rounded-none border bg-card p-3 sm:grid-cols-[2rem_1fr_auto]"
                  >
                    <span className="mt-1 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-muted-foreground">
                      {index + 1}
                    </span>

                    {editing ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Select
                          value={strategy}
                          onValueChange={(next) =>
                            patch(index, {
                              strategy: next as Strategy,
                              roleId: '',
                              staffId: '',
                              targetDepartmentId: '',
                            })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue>{spec?.label}</SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {STRATEGIES.map((s) => (
                              <SelectItem key={s.value} value={s.value}>
                                {s.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        {spec?.needs === 'role' && (
                          <Select
                            value={(row as LevelDraft).roleId}
                            onValueChange={(next) => patch(index, { roleId: next })}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Which role">
                                {roles.find((r) => r.id === (row as LevelDraft).roleId)?.name}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {roles.map((r) => (
                                <SelectItem key={r.id} value={r.id}>
                                  {r.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}

                        {spec?.needs === 'staff' && (
                          <Select
                            value={(row as LevelDraft).staffId}
                            onValueChange={(next) => patch(index, { staffId: next })}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Who signs">
                                {staff.find((r) => r.id === (row as LevelDraft).staffId)?.name}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {staff.map((r) => (
                                <SelectItem key={r.id} value={r.id}>
                                  {r.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}

                        {spec?.needs === 'dept' && (
                          <Select
                            value={(row as LevelDraft).targetDepartmentId}
                            onValueChange={(next) => patch(index, { targetDepartmentId: next })}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="Which department">
                                {
                                  departments.find(
                                    (r) => r.id === (row as LevelDraft).targetDepartmentId,
                                  )?.name
                                }
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {departments.map((r) => (
                                <SelectItem key={r.id} value={r.id}>
                                  {r.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}

                        <Select
                          value={(row as LevelDraft).onUnresolved}
                          onValueChange={(next) =>
                            patch(index, { onUnresolved: next as 'skip' | 'block' })
                          }
                        >
                          <SelectTrigger>
                            <SelectValue>
                              {(row as LevelDraft).onUnresolved === 'block'
                                ? 'Refuse if nobody resolves'
                                : 'Skip if nobody resolves'}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="skip">Skip if nobody resolves</SelectItem>
                            <SelectItem value="block">Refuse if nobody resolves</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {(row as ApprovalLevelView).approver}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {spec?.label}
                          {(row as ApprovalLevelView).onUnresolved === 'block'
                            ? ' · refuses if nobody resolves'
                            : ' · skipped if nobody resolves'}
                        </p>
                      </div>
                    )}

                    {editing && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setDraft((current) =>
                            current ? current.filter((_, i) => i !== index) : current,
                          )
                        }
                      >
                        <Trash2 className="size-4 text-destructive" aria-hidden />
                        <span className="sr-only">Remove level {index + 1}</span>
                      </Button>
                    )}
                  </div>
                );
              })}

              {canEdit && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {draft === null ? (
                    <Button size="sm" variant="outline" onClick={startEditing}>
                      <ShieldCheck className="size-4" aria-hidden />
                      {saved.length === 0 ? 'Set a chain' : 'Edit chain'}
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={draft.length >= 10}
                        onClick={() =>
                          setDraft([
                            ...draft,
                            {
                              strategy: 'reporting_head',
                              roleId: '',
                              staffId: '',
                              targetDepartmentId: '',
                              onUnresolved: 'skip',
                            },
                          ])
                        }
                      >
                        <Plus className="size-4" aria-hidden />
                        Add level
                      </Button>
                      <Button size="sm" onClick={save} disabled={pending}>
                        {pending ? (
                          <Loader2 className="size-4 animate-spin" aria-hidden />
                        ) : (
                          <Check className="size-4" aria-hidden />
                        )}
                        Save chain
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                        Cancel
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* What else is configured, so an override is never a surprise. */}
          {(configured.department.size > 0 || configured.staff.size > 0) && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
              <span>Own chains:</span>
              {[...configured.department].map((id) => (
                <Badge key={id} variant="outline">
                  {departments.find((row) => row.id === id)?.name ?? 'Removed department'}
                </Badge>
              ))}
              {[...configured.staff].map((id) => (
                <Badge key={id} variant="secondary">
                  {staff.find((row) => row.id === id)?.name ?? 'Former employee'}
                </Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
