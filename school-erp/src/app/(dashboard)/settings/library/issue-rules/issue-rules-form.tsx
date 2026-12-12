'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { FieldGroup, SwitchField, TextField } from '@/components/shared/form-fields';
import { saveLibraryIssueRules } from '@/features/library/actions';
import { libraryIssueRulesSchema, type LibraryIssueRulesInput } from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { LibraryIssueRulesRow } from '@/types/database';

export function IssueRulesForm({
  rules,
  canEdit,
}: {
  rules: LibraryIssueRulesRow | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LibraryIssueRulesInput>({
    resolver: zodResolver(libraryIssueRulesSchema),
    values: {
      default_max_books: rules?.default_max_books ?? 2,
      default_loan_period_days: rules?.default_loan_period_days ?? 14,
      renewal_allowed: rules?.renewal_allowed ?? true,
      max_renewal_count: rules?.max_renewal_count ?? 1,
      reservation_allowed: rules?.reservation_allowed ?? true,
      overdue_restriction: rules?.overdue_restriction ?? true,
      pending_fine_restriction: rules?.pending_fine_restriction ?? true,
      reference_only_restriction: rules?.reference_only_restriction ?? true,
    },
  });

  function onSubmit(values: LibraryIssueRulesInput) {
    startTransition(async () => {
      const result = await saveLibraryIssueRules(values);
      handleActionResult(form, result, { successMessage: 'Issue rules saved.' });
      // See the note in library-setup-form.tsx: the action returns `ok(null)`
      // on success, so gating the refresh on that return value would skip it.
      if (result.ok) router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Default circulation rules</CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="default_max_books"
                label="Default max books"
                type="number"
                min={0}
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="default_loan_period_days"
                label="Default loan period (days)"
                type="number"
                min={1}
                disabled={!canEdit}
              />
              <TextField
                control={form.control}
                name="max_renewal_count"
                label="Max renewal count"
                type="number"
                min={0}
                disabled={!canEdit}
              />
            </FieldGroup>

            <FieldGroup title="Restrictions" columns={2}>
              <SwitchField
                control={form.control}
                name="renewal_allowed"
                label="Renewal allowed"
                disabled={!canEdit}
              />
              <SwitchField
                control={form.control}
                name="reservation_allowed"
                label="Reservation allowed"
                disabled={!canEdit}
              />
              <SwitchField
                control={form.control}
                name="overdue_restriction"
                label="Block issue on overdue"
                description="Refuse a new issue while the member holds an overdue book."
                disabled={!canEdit}
              />
              <SwitchField
                control={form.control}
                name="pending_fine_restriction"
                label="Block issue on pending fine"
                description="Refuse a new issue while the member owes an unpaid fine."
                disabled={!canEdit}
              />
              <SwitchField
                control={form.control}
                name="reference_only_restriction"
                label="Enforce reference-only books"
                description="A book marked reference-only can never be issued out, only read in the library."
                disabled={!canEdit}
              />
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
      </CardContent>
    </Card>
  );
}
