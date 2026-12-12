'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { updatePassword } from '@/features/auth/actions';
import { resetPasswordSchema, type ResetPasswordInput } from '@/features/auth/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * Reached from the recovery link. Supabase has already exchanged the token for
 * a session by the time this renders, so the update runs against the caller.
 */
export default function ResetPasswordPage() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: '', confirmPassword: '' },
  });

  function onSubmit(values: ResetPasswordInput) {
    startTransition(async () => {
      const result = await updatePassword(values);
      if (handleActionResult(form, result, { successMessage: 'Password updated.' }) !== undefined) {
        router.replace('/dashboard');
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="text-sm text-muted-foreground">
          Pick something you have not used on this account before.
        </p>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <TextField
            control={form.control}
            name="password"
            label="New password"
            type="password"
            required
            autoComplete="new-password"
          />
          <TextField
            control={form.control}
            name="confirmPassword"
            label="Confirm new password"
            type="password"
            required
            autoComplete="new-password"
          />
          <Button type="submit" className="w-full" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Update password
          </Button>
        </form>
      </Form>
    </div>
  );
}
