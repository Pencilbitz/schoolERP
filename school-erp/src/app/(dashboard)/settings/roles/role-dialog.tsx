'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { createRole, updateRole } from '@/features/access/actions';
import { roleSchema, type RoleInput } from '@/features/access/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { RoleScope } from '@/types/database';

/**
 * Name and describe a role. Shared by the roster and the detail screen, because
 * "rename this role" is asked from both and two dialogs is two places for the
 * scope note below to fall out of date.
 */
export function RoleDialog({
  open,
  record,
  scope,
  onClose,
  /** Where to land after a role is created. The roster opens it; the detail screen stays put. */
  onCreated,
}: {
  open: boolean;
  record: { id: string; name: string; description: string | null; scope: RoleScope } | null;
  /** Which list opened this. A new role is created in the scope you are looking at. */
  scope: RoleScope;
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<RoleInput>({
    resolver: zodResolver(roleSchema),
    values: {
      name: record?.name ?? '',
      description: record?.description ?? '',
      // An existing role keeps its own scope; `updateRole` ignores the field
      // either way, because a role that changed vocabulary would keep grants
      // that now mean something else.
      scope: record?.scope ?? scope,
    },
  });

  /*
   * `handleActionResult` returns the action's DATA, not a boolean, and
   * `updateRole` succeeds with `null` — so the obvious `if (handleActionResult(…))`
   * reads a successful rename as a failure and leaves the dialog open with a
   * green toast behind it. The two calls are written out separately: it is the
   * only way `result.data.id` narrows for the create branch anyway.
   */
  function onSubmit(values: RoleInput) {
    startTransition(async () => {
      if (record) {
        const result = await updateRole(record.id, values);
        handleActionResult(form, result, { successMessage: 'Role updated.' });
        if (!result.ok) return;
        onClose();
        router.refresh();
        return;
      }

      const result = await createRole(values);
      handleActionResult(form, result, { successMessage: 'Role created.' });
      if (!result.ok) return;
      onClose();
      if (onCreated) onCreated(result.data.id);
      else router.refresh();
    });
  }

  const isParent = (record?.scope ?? scope) === 'parent';

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {record ? 'Edit role' : isParent ? 'New parent role' : 'New staff role'}
          </DialogTitle>
          <DialogDescription>
            {isParent
              ? 'A parent role decides what a family sees in the portal. It starts with nothing granted.'
              : 'A staff role is ticked against the dashboard’s modules. It starts with nothing granted — open it next and say what it may reach.'}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="name"
              label="Role name"
              placeholder={isParent ? 'Parent (fees hidden)' : 'Front Desk'}
              required
            />
            <TextAreaField
              control={form.control}
              name="description"
              label="Description"
              placeholder="What this role is for"
              rows={2}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
