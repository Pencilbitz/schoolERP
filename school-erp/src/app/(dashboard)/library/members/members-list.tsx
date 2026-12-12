'use client';

import { Plus } from '@/components/icons';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  LIBRARY_MEMBER_STATUS_LABELS,
  LIBRARY_MEMBER_TYPE_LABELS,
} from '@/features/library/schema';
import type { LibraryMemberCatalogueRow } from '@/types/database';

const ALL = '__all__';
const STATUS_TONE: Record<string, 'success' | 'secondary' | 'destructive'> = {
  active: 'success',
  inactive: 'secondary',
  blocked: 'destructive',
};

export function MembersList({
  members,
  membershipTypes,
  canEdit,
}: {
  members: LibraryMemberCatalogueRow[];
  membershipTypes: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const [memberType, setMemberType] = useState(ALL);
  const [membershipType, setMembershipType] = useState(ALL);
  const [status, setStatus] = useState(ALL);

  const filtered = useMemo(
    () =>
      members.filter((m) => {
        if (memberType !== ALL && m.member_type !== memberType) return false;
        if (membershipType !== ALL && m.membership_type_id !== membershipType) return false;
        if (status !== ALL && m.status !== status) return false;
        return true;
      }),
    [members, memberType, membershipType, status],
  );

  const columns = useMemo<ColumnDef<LibraryMemberCatalogueRow, unknown>[]>(
    () => [
      {
        accessorKey: 'display_name',
        header: 'Member',
        meta: 'Member',
        cell: ({ row }) => (
          <Link href={`/library/members/${row.original.id}`} className="block min-w-0 hover:underline">
            <p className="truncate font-medium">{row.original.display_name ?? 'Unknown person'}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.identifier ?? '—'}
              {row.original.member_type === 'student' &&
                (row.original.class_name || row.original.section) &&
                ` · ${[row.original.class_name, row.original.section].filter(Boolean).join(' ')}`}
              {row.original.member_type === 'staff' && row.original.designation && ` · ${row.original.designation}`}
            </p>
          </Link>
        ),
      },
      {
        id: 'member_type',
        header: 'Type',
        meta: 'Type',
        cell: ({ row }) => LIBRARY_MEMBER_TYPE_LABELS[row.original.member_type],
      },
      {
        accessorKey: 'membership_type_name',
        header: 'Membership type',
        meta: 'Membership type',
      },
      {
        accessorKey: 'issued_at',
        header: 'Issued on',
        meta: 'Issued on',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.issued_at}</span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant={STATUS_TONE[row.original.status] ?? 'secondary'}>
            {LIBRARY_MEMBER_STATUS_LABELS[row.original.status]}
          </Badge>
        ),
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={filtered}
      getRowId={(row) => row.id}
      searchPlaceholder="Search by name or admission/employee no…"
      emptyTitle={members.length === 0 ? 'No members yet' : 'No members match these filters'}
      emptyDescription={
        members.length === 0
          ? 'Enrol a student or staff member into the library.'
          : 'Clear a filter to see more members.'
      }
      emptyAction={
        members.length === 0 && canEdit ? (
          <Button asChild size="sm">
            <Link href="/library/members/new">
              <Plus className="size-4" aria-hidden />
              Add member
            </Link>
          </Button>
        ) : undefined
      }
      toolbar={() => (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={memberType} onValueChange={setMemberType}>
            <SelectTrigger size="sm" className="w-36">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Type: All</SelectItem>
              <SelectItem value="student">Student</SelectItem>
              <SelectItem value="staff">Staff</SelectItem>
            </SelectContent>
          </Select>
          <Select value={membershipType} onValueChange={setMembershipType}>
            <SelectTrigger size="sm" className="w-44">
              <SelectValue placeholder="Membership type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Membership: All</SelectItem>
              {membershipTypes.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger size="sm" className="w-36">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Status: All</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="inactive">Inactive</SelectItem>
              <SelectItem value="blocked">Blocked</SelectItem>
            </SelectContent>
          </Select>
          {canEdit && (
            <Button asChild size="sm">
              <Link href="/library/members/new">
                <Plus className="size-4" aria-hidden />
                Add member
              </Link>
            </Button>
          )}
        </div>
      )}
    />
  );
}
