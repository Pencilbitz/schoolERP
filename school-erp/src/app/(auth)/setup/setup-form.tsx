'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, LogOut } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { TextAreaField, TextField } from '@/components/shared/form-fields';
import { createSchool, signOut } from '@/features/auth/actions';
import { schoolSetupSchema, type SchoolSetupInput } from '@/features/auth/schema';
import { guardFormAction, useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

export function SchoolSetupForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<SchoolSetupInput>({
    resolver: zodResolver(schoolSetupSchema),
    defaultValues: { name: '', code: '', board: '', address: '', phone: '', email: '' },
  });

  function onSubmit(values: SchoolSetupInput) {
    startTransition(async () => {
      const result = await createSchool(values);
      if (handleActionResult(form, result, { successMessage: 'School created.' })) {
        router.replace('/dashboard');
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Set up your school</h1>
        <p className="text-sm text-muted-foreground">
          Set up an account for your school. Choose a short school code. Staff use this code to sign in.
        </p>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <TextField
            control={form.control}
            name="name"
            label="School name"
            placeholder="Springfield Public School"
            required
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="code"
              label="School code"
              placeholder="SPS01"
              required
              description="Used at sign-in."
            />
            <TextField control={form.control} name="board" label="Board" placeholder="CBSE" />
          </div>
          <TextAreaField
            control={form.control}
            name="address"
            label="Address"
            placeholder="Street, city, state, PIN"
            rows={2}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={form.control} name="phone" label="Phone" type="tel" />
            <TextField control={form.control} name="email" label="Email" type="email" />
          </div>

          <Button type="submit" className="w-full" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Create school
          </Button>
        </form>
      </Form>

      <form action={guardFormAction(signOut)}>
        <Button type="submit" variant="ghost" size="sm" className="w-full text-muted-foreground">
          <LogOut className="size-4" aria-hidden />
          Sign out
        </Button>
      </form>
    </div>
  );
}
