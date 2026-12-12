'use client';

import { useQuery } from '@tanstack/react-query';
import { History, Loader2, Undo2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states';
import { loadPromotedInto, revertPromotions } from '@/features/promotion/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

import { Notice } from './notice';
import { ALL_CLASSES, RegisterFilter } from './register-filter';
import { describeRevert } from './revert-copy';
import { SchoolRevertDialog } from './school-revert-dialog';
import {
  SelectionHeader,
  SelectionList,
  matchesSearch,
  useRowSelection,
  type SelectableStudent,
} from './selection-list';
import type { ClassRecord, SessionRecord } from './types';

/** "Grade 1 – Section C", or just the class for a child who had no section. */
function placeOf(place: { class_name: string | null; section: string | null }): string {
  const className = place.class_name ?? 'their old class';
  return place.section ? `${className} – Section ${place.section}` : className;
}

export function PromotedPanel({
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
  const [search, setSearch] = useState('');
  const [pending, startTransition] = useTransition();
  const [oneUp, setOneUp] = useState<SelectableStudent | null>(null);

  const query = useQuery({
    queryKey: ['promoted-into', sessionId, className],
    enabled: Boolean(sessionId),
    queryFn: async () => {
      const result = await loadPromotedInto({
        sessionId,
        className: className === ALL_CLASSES ? undefined : className,
      });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });

  const students = query.data?.students ?? [];
  const truncated = query.data?.truncated ?? false;
  const kindOf = new Map(students.map((student) => [student.id, student]));

  const sessionNameOf = (id: string | null | undefined) =>
    sessions.find((s) => s.id === id)?.name ?? 'the previous year';

  /*
   * Where undoing one child sends them, on the row itself. Since a promotion
   * can fold section C into A, the class and section a child sits in now no
   * longer tell you where they go back to — so the list says it outright,
   * before the Undo button is in reach.
   */
  const allRows: SelectableStudent[] = students.map((student) => ({
    id: student.id,
    name: student.name,
    meta: [
      student.admission_no,
      student.class_name,
      student.section && `Section ${student.section}`,
      student.back_to && `Goes back to ${placeOf(student.back_to)}`,
    ]
      .filter(Boolean)
      .join(' · '),
  }));

  const oneUpStudent = oneUp ? kindOf.get(oneUp.id) : undefined;

  const rows = allRows.filter((row) => matchesSearch(row, search));

  // Nothing ticked by default: this list deletes records.
  const selection = useRowSelection(
    rows.map((row) => row.id),
    `${sessionId}|${className}`,
  );

  function undo(studentIds: string[]) {
    startTransition(async () => {
      const result = await revertPromotions({ studentIds });

      if (!result.ok) {
        toastResult(result);
        return;
      }

      // A batch where nothing could move is reported as a warning, not a
      // success: the call did complete, but answering "0 undone" with a green
      // tick reads as though the undo worked.
      const message = describeRevert(result.data);
      if (result.data.reverted === 0) toast.warning(message);
      else toast.success(message);

      setOneUp(null);
      selection.clear();
      await query.refetch();
      router.refresh();
    });
  }

  const sessionName = sessions.find((s) => s.id === sessionId)?.name ?? 'this year';

  return (
    <div className="space-y-4">
      {/* The whole-school counterpart of the list below, on the same year as
          the year picker under it. */}
      {canEdit && (
        <Card className="flex-row flex-wrap items-center gap-3 border-destructive/25 px-4 py-3.5 sm:px-5">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive-subtle text-destructive"
            aria-hidden
          >
            <Undo2 className="size-4" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-sm font-medium">Undo the whole school&apos;s promotion</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Every student promoted into {sessionName} goes back to the class and section they had
              before. You see every class first, and anyone who already has attendance, fees or
              marks in {sessionName} is kept where they are.
            </p>
          </div>
          <SchoolRevertDialog
            sessionId={sessionId}
            sessionName={sessionName}
            sessions={sessions}
            classOrder={classes.filter((c) => c.academic_session_id === sessionId).map((c) => c.name)}
            disabled={!sessionId}
            onReverted={() => {
              selection.clear();
              void query.refetch();
              router.refresh();
            }}
          />
        </Card>
      )}

      <RegisterFilter
        idPrefix="promoted"
        sessions={sessions}
        classes={classes}
        sessionId={sessionId}
        onSessionChange={setSessionId}
        className={className}
        onClassChange={setClassName}
      />

      <Notice tone="destructive">
        Undoing a promotion <strong>deletes</strong> the record it created in this session, and reopens the one it was made from. A
        child who has picked up attendance, a receipt, marks or any other
        record in this year is refused and left where they are. That way an
        undo cannot quietly take those with it.
      </Notice>

      {query.isPending ? (
        <LoadingState label="Loading promoted students…" />
      ) : query.isError ? (
        <ErrorState
          title="The register could not be loaded"
          description={query.error.message}
          onRetry={() => query.refetch()}
        />
      ) : allRows.length === 0 ? (
        <EmptyState
          icon={History}
          title="No student was promoted into this academic year"
          description="Students admitted directly into a year are not listed here, because they have no promotion to undo."
        />
      ) : (
        <>
          <SelectionHeader
            total={rows.length}
            selectedCount={selection.selectedIds.length}
            onToggleAll={selection.toggleAll}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search by name, admission number or class…"
            unfilteredTotal={allRows.length}
          >
            {canEdit && (
              <ConfirmDialog
                trigger={
                  <Button
                    variant="destructive"
                    disabled={selection.selectedIds.length === 0 || pending}
                  >
                    {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    <Undo2 className="size-4" aria-hidden />
                    Undo {selection.selectedIds.length}
                  </Button>
                }
                title={`Undo ${selection.selectedIds.length} promotions?`}
                description={
                  <>
                    Their records in this session are deleted and their previous-year records reopen
                    for editing. Anyone already holding attendance, fees, marks or documents in this
                    year is skipped and reported back.
                  </>
                }
                confirmLabel="Undo promotions"
                destructive
                onConfirm={() => undo(selection.selectedIds)}
              />
            )}
          </SelectionHeader>

          {truncated && (
            <Notice tone="info">
              Only the first {allRows.length} promoted students are listed. Pick a class above to see
              everyone in it — or use <strong>Undo whole school promotion</strong> to send them all
              back at once.
            </Notice>
          )}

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
              rowBadge={(row) => {
                const student = kindOf.get(row.id);
                if (student?.promotion_kind !== 'provisional') return null;
                return (
                  <Badge
                    variant={student.provisional_cleared_at ? 'success' : 'warning'}
                    className="shrink-0"
                  >
                    {student.provisional_cleared_at ? 'Conditions cleared' : 'Provisional'}
                  </Badge>
                );
              }}
              rowAction={
                canEdit
                  ? (row) => (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() => setOneUp(row)}
                      >
                        Undo
                      </Button>
                    )
                  : undefined
              }
            />
          )}
        </>
      )}

      {/* Names both ends of the move — where the child is now and exactly
          where they land — because after a section merge those differ. */}
      <ConfirmDialog
        open={oneUp !== null}
        onOpenChange={(open) => !open && setOneUp(null)}
        title={`Undo ${oneUp?.name ?? ''}'s promotion?`}
        description={
          oneUpStudent?.back_to ? (
            <>
              They go back to <strong>{placeOf(oneUpStudent.back_to)}</strong> in{' '}
              {sessionNameOf(oneUpStudent.back_to.session_id)}. Their{' '}
              {placeOf(oneUpStudent)} record in {sessionName} is deleted. If they already hold
              any record in {sessionName} — attendance, fees, marks — the undo is refused and
              nothing changes.
            </>
          ) : (
            "Their record in this academic year is deleted and their previous year's record is reopened for editing. If they already hold any record in this year, the undo is refused."
          )
        }
        confirmLabel="Undo promotion"
        destructive
        onConfirm={() => undo(oneUp ? [oneUp.id] : [])}
      />
    </div>
  );
}
