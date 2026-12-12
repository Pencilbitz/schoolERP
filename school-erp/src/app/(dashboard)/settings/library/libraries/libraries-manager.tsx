'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Archive, ArchiveRestore, Pencil } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { archiveLibrary, restoreLibrary } from '@/features/library/actions';
import { toastResult } from '@/lib/forms';
import type { LibraryRow } from '@/types/database';

const DAY_ABBREVIATIONS: Record<number, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  7: 'Sun',
};

function workingDaysLabel(days: number[]): string {
  if (days.length === 0) return 'No working days set';
  if (days.length === 7) return 'Every day';
  return [...days]
    .sort((a, b) => a - b)
    .map((d) => DAY_ABBREVIATIONS[d] ?? '?')
    .join(', ');
}

interface StaffOption {
  id: string;
  first_name: string;
  last_name: string | null;
}

export function LibrariesManager({
  libraries,
  staff,
  canEdit,
}: {
  libraries: LibraryRow[];
  staff: StaffOption[];
  canEdit: boolean;
}) {
  const router = useRouter();

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);

  const columns = useMemo<ColumnDef<LibraryRow, unknown>[]>(() => {
    const base: ColumnDef<LibraryRow, unknown>[] = [
      {
        accessorKey: 'library_name',
        header: 'Library',
        meta: 'Library',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.library_name}</p>
            <p className="font-mono text-xs text-muted-foreground">{row.original.library_code}</p>
          </div>
        ),
      },
      {
        accessorKey: 'branch',
        header: 'Branch',
        meta: 'Branch',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.branch ?? '—'}</span>
        ),
      },
      {
        id: 'librarian',
        header: 'Librarian',
        meta: 'Librarian',
        enableSorting: false,
        cell: ({ row }) => {
          const librarian = row.original.librarian_id ? staffById.get(row.original.librarian_id) : null;
          return (
            <span className="text-sm text-muted-foreground">
              {librarian ? [librarian.first_name, librarian.last_name].filter(Boolean).join(' ') : '—'}
            </span>
          );
        },
      },
      {
        id: 'contact',
        header: 'Contact',
        meta: 'Contact',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-0 text-sm text-muted-foreground">
            <p className="truncate">{row.original.contact_number ?? '—'}</p>
            <p className="truncate">{row.original.email ?? '—'}</p>
          </div>
        ),
      },
      {
        id: 'hours',
        header: 'Hours',
        meta: 'Hours',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {row.original.opening_time?.slice(0, 5) ?? '—'} – {row.original.closing_time?.slice(0, 5) ?? '—'}
          </span>
        ),
      },
      {
        id: 'working_days',
        header: 'Working days',
        meta: 'Working days',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {workingDaysLabel(row.original.working_days)}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={row.original.status === 'inactive' ? 'outline' : 'default'}>
            {row.original.status === 'inactive' ? 'Inactive' : 'Active'}
          </Badge>
        ),
      },
    ];

    if (!canEdit) return base;

    return [
      ...base,
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const library = row.original;
          const isArchived = library.archived_at !== null;
          return (
            <div className="flex justify-end gap-1">
              <Button
                asChild
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={`Edit ${library.library_name}`}
              >
                <Link href={`/settings/library/libraries/${library.id}`}>
                  <Pencil className="size-3.5" aria-hidden />
                </Link>
              </Button>
              {!isArchived ? (
                <ConfirmDialog
                  trigger={
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      aria-label={`Archive ${library.library_name}`}
                    >
                      <Archive className="size-3.5" aria-hidden />
                    </Button>
                  }
                  title={`Archive "${library.library_name}"?`}
                  description="It no longer appears when you add books, members or locations, but it is kept because existing records refer to it. You can restore it later."
                  confirmLabel="Archive"
                  onConfirm={async () => {
                    toastResult(await archiveLibrary(library.id), 'Library archived.');
                    router.refresh();
                  }}
                />
              ) : (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label={`Restore ${library.library_name}`}
                  onClick={async () => {
                    toastResult(await restoreLibrary(library.id), 'Library restored.');
                    router.refresh();
                  }}
                >
                  <ArchiveRestore className="size-3.5" aria-hidden />
                </Button>
              )}
            </div>
          );
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, staffById]);

  return (
    <DataTable
      columns={columns}
      data={libraries}
      getRowId={(row) => row.id}
      searchPlaceholder="Search libraries…"
      emptyTitle="No libraries yet"
      emptyDescription="Add the first library this school runs — its name, code, and when it's open."
    />
  );
}
