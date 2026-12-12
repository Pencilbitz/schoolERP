'use client';

import { Building2, Eye, GraduationCap, Loader2, PenLine, Plus, School, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState } from '@/components/shared/states';
import { notifyActionFailure } from '@/components/feedback/notice';
import { removeMonitor, saveMonitor, updateMonitor } from '@/features/chat/actions';
import type { ChatMonitorWithNames, ScopeOption } from '@/features/chat/moderation-queries';
import { useTransition } from '@/hooks/use-transition';

/**
 * Who watches which conversations.
 *
 * Three tables rather than two since 0383, and every assignment now carries two
 * switches beyond "is it on":
 *
 *   * **Direct chats** — whether the assignment reaches the one-to-one
 *     conversations of the people inside its scope, not only the scope's own
 *     group. On by default, because the group is a noticeboard and the DMs are
 *     what a school is actually asking about.
 *   * **Can step in** — whether this monitor may also SEND into what they
 *     watch. Off by default: reading a conversation to be sure nothing is
 *     wrong and speaking into someone else's conversation are two different
 *     permissions, and a school should never hand out the second by accident.
 *
 * Administrators are absent from all three tables on purpose. Their reach is
 * not stored as rows (0383) — rows can be deleted, by exactly the person who
 * holds this screen — so it is stated rather than listed.
 */
export function ChatMonitorsWorkspace({
  monitors,
  sections,
  departments,
  staff,
  canEdit,
}: {
  monitors: ChatMonitorWithNames[];
  sections: ScopeOption[];
  departments: ScopeOption[];
  staff: { id: string; fullName: string }[];
  canEdit: boolean;
}) {
  const bySectionId = new Map<string, ChatMonitorWithNames[]>();
  const byDepartmentId = new Map<string, ChatMonitorWithNames[]>();
  const schoolWide: ChatMonitorWithNames[] = [];
  for (const m of monitors) {
    if (m.scope_kind === 'section' && m.section_id) {
      bySectionId.set(m.section_id, [...(bySectionId.get(m.section_id) ?? []), m]);
    } else if (m.scope_kind === 'department' && m.department_id) {
      byDepartmentId.set(m.department_id, [...(byDepartmentId.get(m.department_id) ?? []), m]);
    } else if (m.scope_kind === 'school') {
      schoolWide.push(m);
    }
  }

  return (
    <div className="space-y-6">
      <Card className="border-amber-300/60 dark:border-amber-800/60">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <School className="size-4 text-amber-600" aria-hidden />
            School-wide monitors
          </CardTitle>
          <CardDescription>
            Every conversation in the school — groups and one-to-one chats alike.
            Administrators already have this without being listed here. Add
            someone only when the job is oversight but the account is not an
            administrator.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {/* Same wrapper the scope tables use — without it a phone clips the picker instead of scrolling to it. */}
          <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-56">Scope</TableHead>
                <TableHead>Monitors</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <ScopeRow
                scope={{ id: 'school', label: 'The whole school' }}
                scopeKind="school"
                assigned={schoolWide}
                staff={staff}
                canEdit={canEdit}
              />
            </TableBody>
          </Table>
          </div>
        </CardContent>
      </Card>

      <ScopeTable
        title="Class monitors"
        description="The class group. Unless the Direct chats setting is off, it also includes the one-to-one conversations of the students, their guardians, the class teacher, and anyone who teaches the class."
        icon={<GraduationCap className="size-4 text-blue-600" aria-hidden />}
        scopeKind="section"
        scopes={sections}
        assignedByScope={bySectionId}
        staff={staff}
        canEdit={canEdit}
      />
      <ScopeTable
        title="Department monitors"
        description="A department's group, and the one-to-one conversations of the staff in it."
        icon={<Building2 className="size-4 text-purple-600" aria-hidden />}
        scopeKind="department"
        scopes={departments}
        assignedByScope={byDepartmentId}
        staff={staff}
        canEdit={canEdit}
      />
    </div>
  );
}

function ScopeTable({
  title,
  description,
  icon,
  scopeKind,
  scopes,
  assignedByScope,
  staff,
  canEdit,
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
  scopeKind: 'section' | 'department';
  scopes: ScopeOption[];
  assignedByScope: Map<string, ChatMonitorWithNames[]>;
  staff: { id: string; fullName: string }[];
  canEdit: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {icon}
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {scopes.length === 0 ? (
          <EmptyState icon={Eye} title="Nothing to show yet" className="border-0 bg-transparent" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-56">Scope</TableHead>
                  {/*
                    The picker used to be a third column, pinned to the right
                    edge — which on a wide screen put six hundred pixels of
                    nothing between "No monitor assigned" and the control that
                    fixes it, and made the eye travel the width of the table on
                    every one of twenty-three rows. It belongs next to the
                    thing it adds to.
                  */}
                  <TableHead>Monitors</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {scopes.map((scope) => (
                  <ScopeRow
                    key={scope.id}
                    scope={scope}
                    scopeKind={scopeKind}
                    assigned={assignedByScope.get(scope.id) ?? []}
                    staff={staff}
                    canEdit={canEdit}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ScopeRow({
  scope,
  scopeKind,
  assigned,
  staff,
  canEdit,
}: {
  scope: ScopeOption;
  scopeKind: 'section' | 'department' | 'school';
  assigned: ChatMonitorWithNames[];
  staff: { id: string; fullName: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<string>('');
  const [pending, startTransition] = useTransition();

  const assignedIds = new Set(assigned.map((m) => m.monitor_profile_id));
  const candidates = staff.filter((s) => !assignedIds.has(s.id));

  function add() {
    if (!picked) return;
    startTransition(async () => {
      const result = await saveMonitor({
        monitorProfileId: picked,
        scopeKind,
        sectionId: scopeKind === 'section' ? scope.id : undefined,
        departmentId: scopeKind === 'department' ? scope.id : undefined,
        // The defaults a school almost always wants: see what is being said,
        // do not speak unless somebody says you may.
        includeDirect: scopeKind !== 'school',
        canIntervene: false,
      });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setPicked('');
      router.refresh();
    });
  }

  function remove(id: string) {
    startTransition(async () => {
      const result = await removeMonitor(id);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      router.refresh();
    });
  }

  function patch(id: string, change: { isActive?: boolean; includeDirect?: boolean; canIntervene?: boolean }) {
    startTransition(async () => {
      const result = await updateMonitor({ id, ...change });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      router.refresh();
    });
  }

  return (
    <TableRow>
      <TableCell className="align-top font-medium">{scope.label}</TableCell>
      <TableCell className="align-top">
        <div className="flex flex-wrap items-start gap-2">
        {assigned.length === 0 ? (
          <span className="py-1.5 text-sm text-muted-foreground">No monitor assigned</span>
        ) : (
          <div className="flex flex-wrap gap-2">
            {assigned.map((m) => (
              <div
                key={m.id}
                className="flex flex-col gap-1.5 rounded-none border border-border/80 bg-card px-2.5 py-2 shadow-xs"
              >
                <div className="flex items-center gap-1.5">
                  <Switch
                    checked={m.is_active}
                    disabled={!canEdit || pending}
                    onCheckedChange={(checked) => patch(m.id, { isActive: checked })}
                    className="scale-75"
                    aria-label={`${m.monitorName ?? 'Monitor'} active`}
                  />
                  <span className={m.is_active ? 'text-xs font-bold' : 'text-xs text-muted-foreground line-through'}>
                    {m.monitorName ?? 'Unknown'}
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => remove(m.id)}
                      disabled={pending}
                      className="ml-1 text-muted-foreground hover:text-destructive"
                      aria-label={`Remove ${m.monitorName ?? 'monitor'}`}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-1">
                  {/* Paired, never wrapped. Radix renders a switch as a
                      `<button>`, a button is a labelable element, and a
                      `<label>` that WRAPS one forwards the click back at it —
                      the two re-fire at each other until the main thread stops
                      answering, which reads as a dead page rather than an
                      error. The text is a sibling `<label htmlFor>` instead:
                      it forwards exactly once and still names the switch. */}
                  {scopeKind !== 'school' && (
                    <div className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                      <Switch
                        id={`monitor-${m.id}-direct`}
                        checked={m.include_direct}
                        disabled={!canEdit || pending}
                        onCheckedChange={(checked) => patch(m.id, { includeDirect: checked })}
                        className="scale-[0.6]"
                      />
                      <label htmlFor={`monitor-${m.id}-direct`}>Direct chats</label>
                    </div>
                  )}
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                    <Switch
                      id={`monitor-${m.id}-intervene`}
                      checked={m.can_intervene}
                      disabled={!canEdit || pending}
                      onCheckedChange={(checked) => patch(m.id, { canIntervene: checked })}
                      className="scale-[0.6]"
                    />
                    <label htmlFor={`monitor-${m.id}-intervene`}>Can step in</label>
                  </div>
                  {m.can_intervene && (
                    <Badge variant="outline" className="gap-1 border-amber-300 px-1.5 py-0 text-[9px] text-amber-700 dark:border-amber-800 dark:text-amber-300">
                      <PenLine className="size-2.5" aria-hidden />
                      writes
                    </Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {canEdit && (
          <div className="flex gap-1.5">
            <Select value={picked} onValueChange={setPicked}>
              <SelectTrigger className="h-9 w-40">
                <SelectValue placeholder="Pick staff…">
                  {picked ? (candidates.find((s) => s.id === picked)?.fullName ?? 'Pick staff…') : 'Pick staff…'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {candidates.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={add} disabled={!picked || pending} aria-label={`Add a monitor to ${scope.label}`}>
              {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
            </Button>
          </div>
        )}
        </div>
      </TableCell>
    </TableRow>
  );
}
