'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { updateLibraryMember } from '@/features/library/actions';
import {
  LIBRARY_MEMBER_STATUS_LABELS,
  LIBRARY_MEMBER_STATUSES,
  libraryMemberUpdateSchema,
  type LibraryMemberUpdateInput,
} from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { LibraryMemberRow } from '@/types/database';

export function EditMembershipForm({
  member,
  membershipTypes,
  canEdit,
}: {
  member: LibraryMemberRow;
  membershipTypes: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LibraryMemberUpdateInput>({
    resolver: zodResolver(libraryMemberUpdateSchema),
    values: {
      membership_type_id: member.membership_type_id,
      status: member.status,
      issued_at: member.issued_at,
      blocked_reason: member.blocked_reason ?? '',
    },
  });

  const status = form.watch('status');

  function onSubmit(values: LibraryMemberUpdateInput) {
    startTransition(async () => {
      const result = await updateLibraryMember(member.id, values);
      handleActionResult(form, result, { successMessage: 'Membership updated.' });
      if (result.ok) router.refresh();
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <FieldGroup columns={2}>
          <SelectField
            control={form.control}
            name="membership_type_id"
            label="Membership type"
            required
            options={membershipTypes.map((t) => ({ value: t.id, label: t.name }))}
            disabled={!canEdit}
          />
          <TextField control={form.control} name="issued_at" label="Issued on" type="date" disabled={!canEdit} />
          <SelectField
            control={form.control}
            name="status"
            label="Status"
            options={LIBRARY_MEMBER_STATUSES.map((s) => ({ value: s, label: LIBRARY_MEMBER_STATUS_LABELS[s] }))}
            disabled={!canEdit}
          />
          {status === 'blocked' && (
            <TextAreaField
              control={form.control}
              name="blocked_reason"
              label="Reason blocked"
              rows={2}
              className="sm:col-span-2"
              disabled={!canEdit}
            />
          )}
        </FieldGroup>

        {canEdit && (
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save changes
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
