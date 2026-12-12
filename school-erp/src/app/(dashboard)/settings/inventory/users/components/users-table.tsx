'use client';

import { useState, useMemo } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { approveInventoryUser, deleteInventoryUser } from '@/features/inventory/actions/inventory-users';
import { UserFormModal } from './user-form-modal';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MoreHorizontal, Edit, Trash2, CheckCircle } from '@/components/icon-set';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export function InventoryUsersTable({
  users,
  canEdit,
}: {
  users: any[];
  canEdit: boolean;
}) {
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  
  const [deletingUser, setDeletingUser] = useState<any | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const columns = useMemo<ColumnDef<any, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Name',
        meta: 'Name',
        cell: ({ row }) => (
          <div className="font-medium">{row.original.name}</div>
        ),
      },
      {
        accessorKey: 'email',
        header: 'Email / Phone',
        meta: 'Contact Info',
        cell: ({ row }) => (
          <div className="text-sm text-muted-foreground">
            {row.original.email || '—'}<br/>
            {row.original.phone || '—'}
          </div>
        ),
      },
      {
        accessorKey: 'role',
        header: 'Role',
        meta: 'Role',
        cell: ({ row }) => <Badge variant="outline">{row.original.role}</Badge>,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => {
          const status = row.original.status;
          return (
            <Badge variant={status === 'active' ? 'default' : status === 'pending' ? 'secondary' : 'destructive'}>
              {status}
            </Badge>
          );
        },
      },
      {
        accessorKey: 'created_at',
        header: 'Created',
        meta: 'Created Date',
        cell: ({ row }) => <div className="text-muted-foreground">{formatDate(row.original.created_at)}</div>,
      },
      {
        id: 'actions',
        cell: ({ row }) => {
          if (!canEdit) return null;
          
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-8 w-8 p-0">
                  <span className="sr-only">Open menu</span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Actions</DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => {
                    setEditingUser(row.original);
                    setIsModalOpen(true);
                  }}
                >
                  <Edit className="mr-2 h-4 w-4" /> Edit
                </DropdownMenuItem>
                
                {row.original.status === 'pending' && (
                  <DropdownMenuItem
                    onClick={async () => {
                      toastResult(await approveInventoryUser(row.original.id), 'User approved.');
                    }}
                  >
                    <CheckCircle className="mr-2 h-4 w-4 text-green-600" /> Approve
                  </DropdownMenuItem>
                )}
                
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => setDeletingUser(row.original)}
                >
                  <Trash2 className="mr-2 h-4 w-4" /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [canEdit],
  );

  return (
    <>
      <div className="flex justify-end mb-4">
        {canEdit && (
          <Button onClick={() => { setEditingUser(null); setIsModalOpen(true); }}>
            Create User
          </Button>
        )}
      </div>

      <DataTable
        columns={columns}
        data={users}
        searchPlaceholder="Search inventory users..."
        emptyTitle="No inventory users yet"
        emptyDescription="Create specialized users to manage inventory and approvals."
        getRowId={(row) => row.id}
      />

      {isModalOpen && (
        <UserFormModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          initialData={editingUser}
        />
      )}

      <AlertDialog open={!!deletingUser} onOpenChange={(open) => !open && setDeletingUser(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the inventory user account for {deletingUser?.name}.
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSubmitting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isSubmitting}
              onClick={async (e) => {
                e.preventDefault();
                setIsSubmitting(true);
                if (deletingUser) {
                  const result = await deleteInventoryUser(deletingUser.id);
                  toastResult(result, 'User deleted successfully');
                  if (!result.error) {
                    setDeletingUser(null);
                  }
                }
                setIsSubmitting(false);
              }}
            >
              {isSubmitting ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
