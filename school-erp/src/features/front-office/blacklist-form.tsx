'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, ShieldAlert } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { addBlacklistEntry } from '@/features/front-office/actions';
import { blacklistSchema, type BlacklistInput } from '@/features/front-office/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

export function BlacklistForm({ onSuccess }: { onSuccess?: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<BlacklistInput>({
    resolver: zodResolver(blacklistSchema),
    defaultValues: {
      name: '',
      id_proof_no: '',
      reason: '',
      visitor_id: null,
    },
  });

  const onSubmit = (data: BlacklistInput) => {
    startTransition(async () => {
      const result = await addBlacklistEntry(data);
      // `handleActionResult` takes the FORM first, so field-level errors can be
      // put back on the inputs, and returns the data on success — it has never
      // taken success/error callbacks.
      const created = handleActionResult(form, result, {
        successMessage: 'Added to the blacklist.',
      });
      if (!created) return;
      onSuccess?.();
      router.refresh();
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
        <TextField
          control={form.control}
          name="name"
          label="Name"
          placeholder="e.g. John Doe"
          disabled={pending}
        />
        <TextField
          control={form.control}
          name="id_proof_no"
          label="ID Proof Number (Optional)"
          placeholder="e.g. ADHR1234"
          description="Exact matches on ID proof will block registration."
          disabled={pending}
        />
        <TextField
          control={form.control}
          name="reason"
          label="Reason for Blacklisting"
          placeholder="Why is this person restricted?"
          disabled={pending}
        />

        <div className="flex justify-end pt-4">
          <Button type="submit" variant="destructive" disabled={pending} className="w-full">
            {pending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <ShieldAlert className="mr-2 h-4 w-4" aria-hidden />
            )}
            Add to Blacklist
          </Button>
        </div>
      </form>
    </Form>
  );
}
