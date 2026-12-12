'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, Loader2, Lock, LogIn, Mail } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import { landAfter, SignInNotice } from '@/app/(auth)/login/login-form';
import { signIn } from '@/features/auth/actions';
import { GoogleButton } from '@/features/auth/google-button';
import { SavedAccounts } from '@/features/auth/saved-accounts';
import { loginSchema, type LoginInput } from '@/features/auth/schema';
import { useTransition } from '@/hooks/use-transition';
import type { SavedAccount } from '@/lib/auth/account-types';
import { getDeviceId } from '@/lib/device';
import { handleActionResult } from '@/lib/forms';

import styles from './signin.module.css';

/** "Remember me" keeps the identifier on this device. Never the password. */
const REMEMBER_KEY = 'school-erp.remembered-login';

export function SignInForm({
  accounts,
  initialError,
  next,
}: {
  accounts: SavedAccount[];
  initialError?: string;
  next: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [visible, setVisible] = useState(false);
  const [remember, setRemember] = useState(false);

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '' },
    mode: 'onTouched',
  });
  const { errors } = form.formState;
  const formRef = useRef<HTMLDivElement>(null);

  // The desktop page never scrolls. When saved accounts and error messages make
  // the card taller than the window, the card shrinks to fit instead.
  useEffect(() => {
    const content = formRef.current;
    const card = content?.parentElement;
    if (!content || !card) return;

    function fit() {
      if (!card) return;
      const desktop = window.matchMedia('(min-width: 1024px)').matches;
      const ratio = (window.innerHeight - 24) / card.offsetHeight;
      card.style.scale = desktop && ratio < 1 ? String(ratio) : '';
    }

    const observer = new ResizeObserver(fit);
    observer.observe(content);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(REMEMBER_KEY) ?? 'null') as {
        identifier: string;
      } | null;
      if (!saved) return;
      form.setValue('identifier', saved.identifier);
      // Storage exists only in the browser, so this cannot be initial state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRemember(true);
    } catch {
      // Storage blocked or unreadable: the form simply starts empty.
    }
  }, [form]);

  function onSubmit(values: LoginInput) {
    startTransition(async () => {
      const deviceId = getDeviceId() ?? undefined;
      const data = handleActionResult(form, await signIn({ ...values, deviceId }));
      if (!data) return;
      try {
        if (remember) {
          window.localStorage.setItem(
            REMEMBER_KEY,
            JSON.stringify({ identifier: values.identifier }),
          );
        } else {
          window.localStorage.removeItem(REMEMBER_KEY);
        }
      } catch {
        // Storage blocked: signing in still goes ahead.
      }
      router.replace(landAfter(data.redirectTo, next));
    });
  }

  return (
    <div ref={formRef} className={styles.form}>
      <div>
        <h2 className={styles.title}>Sign in</h2>
        <p className={styles.subtitle}>Access your School ERP account</p>
      </div>

      {initialError && <SignInNotice reason={initialError} />}
      <div className={styles.saved}>
        <SavedAccounts accounts={accounts} divider={false} />
      </div>

      <form className={styles.fields} onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <div>
          <label className={styles.label} htmlFor="signin-identifier">
            Email, username or mobile <span aria-hidden>*</span>
          </label>
          <div className={styles.field}>
            <Mail aria-hidden />
            <input
              id="signin-identifier"
              type="text"
              autoComplete="username"
              placeholder="Enter your email, username or mobile"
              aria-invalid={Boolean(errors.identifier)}
              {...form.register('identifier')}
            />
          </div>
          {errors.identifier && (
            <p role="alert" className={styles.error}>
              {errors.identifier.message}
            </p>
          )}
        </div>

        <div>
          <label className={styles.label} htmlFor="signin-password">
            Password <span aria-hidden>*</span>
          </label>
          <div className={styles.field}>
            <Lock aria-hidden />
            <input
              id="signin-password"
              type={visible ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Enter your password"
              aria-invalid={Boolean(errors.password)}
              {...form.register('password')}
            />
            <button
              type="button"
              onClick={() => setVisible((shown) => !shown)}
              aria-label={visible ? 'Hide password' : 'Show password'}
            >
              {visible ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
            </button>
          </div>
          {errors.password && (
            <p role="alert" className={styles.error}>
              {errors.password.message}
            </p>
          )}
        </div>

        <div className={styles.row}>
          <label>
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            Remember me
          </label>
          <Link href="/forgot-password">Forgot password?</Link>
        </div>

        {errors.root && (
          <p role="alert" className={styles.error}>
            {errors.root.message}
          </p>
        )}

        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <LogIn aria-hidden />}
          {pending ? 'Signing in…' : 'Sign In'}
        </button>
      </form>

      <p className={styles.or}>or</p>
      <GoogleButton className={styles.google} label="Continue with Google" />

      <p className={styles.legal}>
        By signing in you agree to our <Link href="/terms">Terms</Link> and{' '}
        <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </div>
  );
}
