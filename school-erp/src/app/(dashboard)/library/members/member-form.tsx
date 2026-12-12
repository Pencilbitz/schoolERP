'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { createLibraryMember } from '@/features/library/actions';
import type { MemberFormLookups } from '@/features/library/member-form-data';
import {
  LIBRARY_MEMBER_STATUS_LABELS,
  LIBRARY_MEMBER_STATUSES,
  LIBRARY_MEMBER_TYPE_LABELS,
  LIBRARY_MEMBER_TYPES,
  libraryMemberSchema,
  type LibraryMemberInput,
} from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { schoolToday } from '@/lib/school-time';

export function MemberForm({ lookups }: { lookups: MemberFormLookups }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LibraryMemberInput>({
    resolver: zodResolver(libraryMemberSchema),
    defaultValues: {
      member_type: 'student',
      member_id: '',
      membership_type_id: '',
      status: 'active',
      issued_at: schoolToday(),
      blocked_reason: '',
    },
  });

  const memberType = form.watch('member_type');
  const status = form.watch('status');

  const personOptions =
    memberType === 'student'
      ? lookups.students.map((s) => ({
          value: s.id,
          label: `${[s.first_name, s.last_name].filter(Boolean).join(' ')} — ${
            [s.class_name, s.section].filter(Boolean).join(' ') || 'No class'
          }${s.admission_no ? ` (${s.admission_no})` : ''}`,
        }))
      : lookups.staff.map((s) => ({
          value: s.id,
          label: `${[s.first_name, s.last_name].filter(Boolean).join(' ')}${
            s.designation ? ` — ${s.designation}` : ''
          }${s.employee_no ? ` (${s.employee_no})` : ''}`,
        }));

  function onSubmit(values: LibraryMemberInput) {
    startTransition(async () => {
      const result = await createLibraryMember(values);
      handleActionResult(form, result, { successMessage: 'Member added.' });
      if (result.ok) {
        router.push(`/library/members/${result.data.id}`);
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>New member</CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup columns={2}>
              <SelectField
                control={form.control}
                name="member_type"
                label="Member type"
                options={LIBRARY_MEMBER_TYPES.map((t) => ({ value: t, label: LIBRARY_MEMBER_TYPE_LABELS[t] }))}
                onValueChange={() => form.setValue('member_id', '')}
              />
              <SelectField
                control={form.control}
                name="member_id"
                label={memberType === 'student' ? 'Student' : 'Staff member'}
                required
                options={personOptions}
                description={
                  personOptions.length === 0
                    ? `Every active ${memberType} already has a membership.`
                    : undefined
                }
              />
              <SelectField
                control={form.control}
                name="membership_type_id"
                label="Membership type"
                required
                options={lookups.membershipTypes.map((t) => ({ value: t.id, label: t.name }))}
              />
              <TextField control={form.control} name="issued_at" label="Issued on" type="date" />
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                options={LIBRARY_MEMBER_STATUSES.map((s) => ({ value: s, label: LIBRARY_MEMBER_STATUS_LABELS[s] }))}
              />
              {status === 'blocked' && (
                <TextAreaField
                  control={form.control}
                  name="blocked_reason"
                  label="Reason blocked"
                  rows={2}
                  className="sm:col-span-2"
                />
              )}
            </FieldGroup>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => router.push('/library/members')} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || lookups.membershipTypes.length === 0}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Add member
              </Button>
            </div>
            {lookups.membershipTypes.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Add a membership type first, under Settings → Library → Membership Types.
              </p>
            )}
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
