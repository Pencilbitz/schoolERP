'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { signOut, updatePassword } from '@/features/auth/actions';
import { resetPasswordSchema, type ResetPasswordInput } from '@/features/auth/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

export function ChangePasswordForm({ next }: { next: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [leaving, startLeaving] = useTransition();

  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: '', confirmPassword: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: ResetPasswordInput) {
    startTransition(async () => {
      const result = await updatePassword(values);
      if (
        handleActionResult(form, result, { successMessage: 'Password changed.' }) !== undefined
      ) {
        router.replace(next);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <KeyRound className="size-5 text-primary-strong" aria-hidden />
          Choose your own password
        </h1>
        <p className="text-sm text-muted-foreground">
          The school set the password you just used. Pick a new one that only you know before you
          carry on. At least 8 characters.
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
          <Button type="submit" className="w-full" disabled={pending || leaving}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save and continue
          </Button>
        </form>
      </Form>

      <Button
        type="button"
        variant="ghost"
        className="w-full"
        disabled={pending || leaving}
        onClick={() => startLeaving(() => signOut())}
      >
        {leaving && <Loader2 className="size-4 animate-spin" aria-hidden />}
        Sign out instead
      </Button>
    </div>
  );
}
