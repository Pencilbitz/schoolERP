'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AtSign, Loader2, MailCheck } from '@/components/icon-set';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { requestEmailChange } from '@/features/auth/actions';
import { emailChangeSchema, type EmailChangeInput } from '@/features/auth/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * Change the address this account signs in with.
 *
 * ── Why the old address keeps working until the new one answers ────────────
 * Nothing changes when this form is submitted. The account keeps its current
 * address until somebody opens the link sent to the new one, and that ordering
 * is the whole safety of it: a typo, or an address the person cannot actually
 * reach, costs them a confirmation they never receive rather than the account
 * they were trying to secure.
 *
 * ── Why the screen says "check both inboxes" ───────────────────────────────
 * A confirmation may go to the CURRENT address as well as the new one — which
 * is what stops somebody who has walked up to an unlocked laptop from quietly
 * moving the account to their own inbox. Being told to watch one inbox when two
 * need watching is how a change stalls with nobody knowing why, so the screen
 * says both and lets the second one be a pleasant surprise.
 */
export function EmailCard({ email }: { email: string | null }) {
  const [pending, startTransition] = useTransition();
  const [sentTo, setSentTo] = useState<string | null>(null);

  const form = useForm<EmailChangeInput>({
    resolver: zodResolver(emailChangeSchema),
    defaultValues: { email: '', confirmEmail: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: EmailChangeInput) {
    startTransition(async () => {
      const result = handleActionResult(form, await requestEmailChange(values));
      if (result) {
        setSentTo(result.email);
        form.reset({ email: '', confirmEmail: '' });
      }
    });
  }

  return (
    <Card id="email" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <AtSign className="size-4 text-primary-strong" aria-hidden />
          Sign-in email
        </CardTitle>
        <CardDescription>
          {email ? (
            <>
              You sign in with <span className="font-medium text-foreground">{email}</span>. It
              keeps working until a new address is confirmed.
            </>
          ) : (
            'This account has no email address on it yet.'
          )}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {sentTo ? (
          <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success-subtle/50 p-4">
            <MailCheck className="mt-0.5 size-5 shrink-0 text-success-strong" aria-hidden />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium text-success-strong">
                Confirmation sent to {sentTo}
              </p>
              <p className="text-sm text-muted-foreground">
                Open the link in that message to finish the change. Check {email} too — a
                confirmation may be waiting there as well, and the change is not complete until
                every link sent has been opened.
              </p>
              <p className="text-sm text-muted-foreground">
                Until then, keep signing in with{' '}
                <span className="font-medium text-foreground">{email}</span>.
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="mt-1 -ml-2"
                onClick={() => setSentTo(null)}
              >
                Use a different address
              </Button>
            </div>
          </div>
        ) : (
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  control={form.control}
                  name="email"
                  label="New email address"
                  type="email"
                  required
                  autoComplete="email"
                />
                {/* Typed twice, like a password, and for the same reason: a typo
                    in an address nobody can read back to you is a confirmation
                    that never arrives. It is the only check available — nothing
                    can know an address exists until it has sent to it. */}
                <TextField
                  control={form.control}
                  name="confirmEmail"
                  label="Confirm new address"
                  type="email"
                  required
                  autoComplete="off"
                />
              </div>

              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Send confirmation
              </Button>
            </form>
          </Form>
        )}
      </CardContent>
    </Card>
  );
}
