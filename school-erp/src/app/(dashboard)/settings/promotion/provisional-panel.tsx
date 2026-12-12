'use client';

import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states';
import { clearProvisionalPromotions, loadProvisional } from '@/features/promotion/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

import { Notice } from './notice';
import { ALL_CLASSES, RegisterFilter } from './register-filter';
import {
  SelectionHeader,
  SelectionList,
  matchesSearch,
  useRowSelection,
  type SelectableStudent,
} from './selection-list';
import type { ClassRecord, SessionRecord } from './types';

export function ProvisionalPanel({
  sessions,
  classes,
  defaultSessionId,
  canEdit,
}: {
  sessions: SessionRecord[];
  classes: ClassRecord[];
  defaultSessionId: string;
  canEdit: boolean;
}) {
  const router = useRouter();

  const [sessionId, setSessionId] = useState(defaultSessionId);
  const [className, setClassName] = useState(ALL_CLASSES);
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [pending, startTransition] = useTransition();
  const [oneUp, setOneUp] = useState<SelectableStudent | null>(null);

  const query = useQuery({
    queryKey: ['provisional', sessionId, className],
    enabled: Boolean(sessionId),
    queryFn: async () => {
      const result = await loadProvisional({
        sessionId,
        className: className === ALL_CLASSES ? undefined : className,
      });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });

  const students = query.data ?? [];

  const allRows: SelectableStudent[] = students.map((student) => ({
    id: student.id,
    name: student.name,
    meta: [
      student.admission_no,
      student.class_name,
      student.section && `Section ${student.section}`,
      student.provisional_reason,
    ]
      .filter(Boolean)
      .join(' · '),
  }));

  const rows = allRows.filter((row) => matchesSearch(row, search));

  // Nothing is ticked to start with. Clearing a condition is a decision taken
  // per child on evidence — a screen that arrives with the whole register
  // ticked invites one click to declare every condition met.
  const selection = useRowSelection(
    rows.map((row) => row.id),
    `${sessionId}|${className}`,
  );

  function clear(studentIds: string[]) {
    startTransition(async () => {
      const result = await clearProvisionalPromotions({
        studentIds,
        note: note.trim() ? note : undefined,
      });

      if (result.ok) {
        toastResult(
          result,
          `${result.data.cleared} provisional ${
            result.data.cleared === 1 ? 'promotion' : 'promotions'
          } cleared.`,
        );
        setOneUp(null);
        selection.clear();
        await query.refetch();
        router.refresh();
      } else {
        toastResult(result);
      }
    });
  }

  return (
    <div className="space-y-4">
      <RegisterFilter
        idPrefix="provisional"
        sessions={sessions}
        classes={classes}
        sessionId={sessionId}
        onSessionChange={setSessionId}
        className={className}
        onClassChange={setClassName}
      />

      {canEdit && allRows.length > 0 && (
        <Card className="gap-2 py-4">
          <div className="space-y-2 px-4 sm:px-5">
            <Label htmlFor="clearance-note" className="text-sm">
              Clearance note (optional)
            </Label>
            <Textarea
              id="clearance-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={300}
              rows={2}
              placeholder="Re-evaluation result received, and Term 3 dues settled…"
            />
            <p className="text-xs text-muted-foreground">
              Kept against whichever students you clear next, as the record of why the condition was
              lifted. {note.length}/300
            </p>
          </div>
        </Card>
      )}

      {query.isPending ? (
        <LoadingState label="Loading students who moved up with conditions…" />
      ) : query.isError ? (
        <ErrorState
          title="The register could not be loaded"
          description={query.error.message}
          onRetry={() => query.refetch()}
        />
      ) : allRows.length === 0 ? (
        <EmptyState
          icon={BadgeCheck}
          title="No students moved up with open conditions"
          description={
            className === ALL_CLASSES
              ? 'Every promotion into this session is final, or has already been cleared.'
              : 'No student in this class is still carrying a condition.'
          }
        />
      ) : (
        <>
          <Notice tone="info" icon={BadgeCheck}>
            The school record keeps the original move and adds today&apos;s date as the day the condition was cleared.
          </Notice>

          <SelectionHeader
            total={rows.length}
            selectedCount={selection.selectedIds.length}
            onToggleAll={selection.toggleAll}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search by name, class or condition…"
            unfilteredTotal={allRows.length}
          >
            {canEdit && (
              <ConfirmDialog
                trigger={
                  <Button disabled={selection.selectedIds.length === 0 || pending}>
                    {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    <BadgeCheck className="size-4" aria-hidden />
                    Clear {selection.selectedIds.length}
                  </Button>
                }
                title={`Clear ${selection.selectedIds.length} provisional promotions?`}
                description={
                  <>
                    These students leave this list. Their records keep the original move and show that the school cleared the conditions today.
                  </>
                }
                confirmLabel="Clear promotions"
                onConfirm={() => clear(selection.selectedIds)}
              />
            )}
          </SelectionHeader>

          {rows.length === 0 ? (
            <EmptyState
              title="No student matches that search"
              description={`Nobody in this register matches “${search}”.`}
            />
          ) : (
            <SelectionList
              rows={rows}
              isSelected={selection.isSelected}
              onToggle={selection.toggle}
              rowAction={
                canEdit
                  ? (row) => (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => setOneUp(row)}
                      >
                        Clear
                      </Button>
                    )
                  : undefined
              }
            />
          )}
        </>
      )}

      <ConfirmDialog
        open={oneUp !== null}
        onOpenChange={(open) => !open && setOneUp(null)}
        title={`Clear ${oneUp?.name ?? ''}'s provisional promotion?`}
        description="Only this student is cleared. Their promotion stops being conditional and they leave this register."
        confirmLabel="Clear promotion"
        onConfirm={() => clear(oneUp ? [oneUp.id] : [])}
      />
    </div>
  );
}
