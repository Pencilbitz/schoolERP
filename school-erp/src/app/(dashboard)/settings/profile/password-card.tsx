'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Loader2 } from '@/components/icon-set';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { updatePassword } from '@/features/auth/actions';
import { resetPasswordSchema, type ResetPasswordInput } from '@/features/auth/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * Change your own password, without losing it first.
 *
 * `updatePassword` has existed since the reset flow was built and could only be
 * reached by asking for a reset email — so somebody who KNEW their password and
 * simply wanted a different one had to pretend they had forgotten it, wait for
 * an email, and follow a link. This is the same action with a way in.
 *
 * ── Why it does not ask for the current password ───────────────────────────
 * Supabase's `updateUser` re-authenticates from the live session, so the person
 * typing has already proved who they are — by being signed in as them. Asking
 * again would be a field this form could not actually verify: it would be
 * checked by nothing, and a check that cannot fail teaches people the box is
 * decoration.
 *
 * The real protection is the session, and the session is what an administrator
 * revokes under Security when a device is lost.
 */
export function PasswordCard() {
  const [pending, startTransition] = useTransition();

  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: '', confirmPassword: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: ResetPasswordInput) {
    startTransition(async () => {
      const result = handleActionResult(form, await updatePassword(values));
      if (result) {
        toast.success('Password changed. It applies the next time you sign in.');
        form.reset({ password: '', confirmPassword: '' });
      }
    });
  }

  return (
    // The anchor the account menu points at, so "Change password" lands on this
    // card rather than at the top of a page it is halfway down.
    <Card id="password" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4 text-primary-strong" aria-hidden />
          Change password
        </CardTitle>
        <CardDescription>
          You are already signed in as yourself, so this does not ask for your old one. If you
          cannot sign in at all, use the forgotten-password link on the sign-in screen instead.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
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
            </div>

            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Change password
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
