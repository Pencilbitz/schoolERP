'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, CheckCircle2, KeyRound, Loader2, MailCheck, MessageSquare, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import {
  completePasswordReset,
  resendPasswordResetCode,
  startPasswordReset,
  verifyActivationCode,
  verifyPasswordResetCode,
  type PasswordResetChallenge,
} from '@/features/auth/password-reset-actions';
import {
  activationVerifySchema,
  type ActivationVerifyInput,
  passwordResetCompleteSchema,
  passwordResetStartSchema,
  passwordResetVerifySchema,
  type PasswordResetCompleteInput,
  type PasswordResetStartInput,
  type PasswordResetVerifyInput,
} from '@/features/auth/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * Recovering a password, in three steps, on whichever channel reaches you.
 *
 * -- What this screen used to be ----------------------------------------------
 * One email field and a mailed link. That worked for the minority of accounts
 * created by somebody typing a real address, and for nobody else: a parent
 * signs in with their mobile number and a teacher with an employee id, and both
 * of them got the same reassuring "if an account exists we have sent a link"
 * and no link, because their address is a synthetic `.staff.local` string that
 * exists only so the auth server has something unique to key a user on.
 *
 * So the first field is now the SAME field sign-in asks for, and the code goes
 * to whichever of the two it turns out to be.
 *
 * -- Why all three steps live in one component --------------------------------
 * Because the thing being carried between them is a challenge id and a ticket,
 * neither of which belongs in a URL: a reset link in browser history is exactly
 * what the ticket exists to avoid. Held in state, the whole flow dies with the
 * tab, which is the correct lifetime for it.
 */
/**
 * Where "Back to sign in" and "Go to sign in" lead. `/login` normally; but when
 * the flow was opened from "Add another account" the browser is still signed in,
 * and `/login` would bounce it to its dashboard — so it goes back to that form.
 */
const ReturnTo = createContext('/login');

export function PasswordResetFlow({
  start = 'identify',
  returnTo = '/login',
}: {
  start?: 'identify' | 'activate';
  returnTo?: string;
}) {
  return (
    <ReturnTo.Provider value={returnTo}>
      <PasswordResetSteps start={start} />
    </ReturnTo.Provider>
  );
}

function PasswordResetSteps({ start }: { start: 'identify' | 'activate' }) {
  /*
    Which way in. `identify` asks for a code (Forgot password); `activate` is
    for somebody who already HAS one — the OTP the school sent when it created
    their login — and asks for it straight away (2026-12-02).
  */
  const [entry, setEntry] = useState<'identify' | 'activate'>(start);
  /*
    The challenge id `/activate` resolved, which the password step needs. Kept
    apart from `challenge` because there is no masked hint or channel to show:
    the person already has the code in hand.
  */
  const [activated, setActivated] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<PasswordResetChallenge | null>(null);
  /*
    The proof, and how long it lasts.

    The minutes come back from `verifyPasswordResetCode` rather than being a
    constant here: the window is topped up at verification, so a code proved in
    its first minute still has most of its ten and one proved at the end has a
    fresh five. The password step used to say "this step expires with the code",
    which was true and was the defect — see `resetTicketExpiryFrom`.
  */
  const [ticket, setTicket] = useState<{ value: string; expiresInMinutes: number } | null>(null);
  const [done, setDone] = useState(false);

  if (done) return <Finished activation={entry === 'activate'} />;

  if (activated && ticket) {
    return (
      <ChoosePasswordStep
        challengeId={activated}
        ticket={ticket.value}
        expiresInMinutes={ticket.expiresInMinutes}
        activation
        onDone={() => setDone(true)}
      />
    );
  }

  if (entry === 'activate') {
    return (
      <ActivateStep
        onVerified={(challengeId, value, expiresInMinutes) => {
          setActivated(challengeId);
          setTicket({ value, expiresInMinutes });
        }}
        onForgot={() => setEntry('identify')}
      />
    );
  }

  if (challenge && ticket) {
    return (
      <ChoosePasswordStep
        challengeId={challenge.challengeId!}
        ticket={ticket.value}
        expiresInMinutes={ticket.expiresInMinutes}
        onDone={() => setDone(true)}
      />
    );
  }

  // The mailed link is a whole flow of its own, ending in somebody's inbox
  // rather than on this screen. It has no code to enter, so it stops here.
  if (challenge?.channel === 'link') return <LinkSent hint={challenge.hint} />;

  if (challenge) {
    return (
      <EnterCodeStep
        challenge={challenge}
        onVerified={(value, expiresInMinutes) => setTicket({ value, expiresInMinutes })}
        onBack={() => setChallenge(null)}
      />
    );
  }

  return <IdentifyStep onSent={setChallenge} onHaveCode={() => setEntry('activate')} />;
}

/* -------------------------------------------------------------------------- */
/* Have a code already — the OTP the school sent                              */
/* -------------------------------------------------------------------------- */

/**
 * Username (or mobile, or email) and the OTP, on one screen.
 *
 * For somebody whose login the school has just created: they were sent an OTP
 * they never asked for, so there is no "send me a code" step — they type what
 * they sign in with and the six digits, and go straight to choosing a password.
 * See `verifyActivationCode`.
 */
function ActivateStep({
  onVerified,
  onForgot,
}: {
  onVerified: (challengeId: string, ticket: string, expiresInMinutes: number) => void;
  onForgot: () => void;
}) {
  const [pending, startTransition] = useTransition();

  const form = useForm<ActivationVerifyInput>({
    resolver: zodResolver(activationVerifySchema),
    defaultValues: { identifier: '', code: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: ActivationVerifyInput) {
    startTransition(async () => {
      // A refused code is the person's typo or an old SMS, not a rule of the
      // school's: "Cannot be done yet" (the generic refusal title) reads as if
      // the account were not ready.
      const data = handleActionResult(form, await verifyActivationCode(values), {
        title: 'OTP not accepted',
      });
      if (data) onVerified(data.challengeId, data.ticket, data.expiresInMinutes);
    });
  }

  return (
    <div className="space-y-[var(--auth-gap)]">
      <Header
        title="Activate your account"
        lead="Your school sent you a 6-digit OTP by SMS or email. Enter it here with your username, mobile number or email, then choose your password."
      />

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-[var(--auth-gap)]" noValidate>
          <TextField
            control={form.control}
            name="identifier"
            label="Username, mobile number or email"
            required
            autoComplete="username"
            placeholder="90000 00001, EMP001 or you@school.edu"
          />
          <TextField
            control={form.control}
            name="code"
            label="6-digit OTP"
            placeholder="000000"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
          />

          <Button type="submit" size="lg" className="h-[var(--auth-field)] w-full" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Verify OTP
          </Button>
        </form>
      </Form>

      <div className="flex items-center justify-between">
        <BackToSignIn />
        <Button type="button" variant="ghost" size="sm" onClick={onForgot}>
          No OTP? Send me one
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 1 — who are you                                                       */
/* -------------------------------------------------------------------------- */

function IdentifyStep({
  onSent,
  onHaveCode,
}: {
  onSent: (value: PasswordResetChallenge) => void;
  onHaveCode: () => void;
}) {
  const [pending, startTransition] = useTransition();

  const form = useForm<PasswordResetStartInput>({
    resolver: zodResolver(passwordResetStartSchema),
    defaultValues: { identifier: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: PasswordResetStartInput) {
    startTransition(async () => {
      const result = await startPasswordReset(values);
      const data = handleActionResult(form, result);
      if (data) onSent(data);
    });
  }

  return (
    <div className="space-y-[var(--auth-gap)]">
      <Header
        title="Reset your password"
        lead="Enter the email address or mobile number on your account. We will send a 6-digit code to it."
      />

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-[var(--auth-gap)]" noValidate>
          <TextField
            control={form.control}
            name="identifier"
            label="Email address or mobile number"
            required
            autoComplete="username"
            placeholder="you@school.edu or 90000 00001"
            description="Enter whichever of the two you sign in with. A username or employee ID cannot receive a code."
          />

          <Button type="submit" size="lg" className="h-[var(--auth-field)] w-full" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Send me a code
          </Button>
        </form>
      </Form>

      <div className="flex items-center justify-between">
        <BackToSignIn />
        <Button type="button" variant="ghost" size="sm" onClick={onHaveCode}>
          <KeyRound className="size-3.5" aria-hidden />
          I already have an OTP
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 2 — prove it                                                          */
/* -------------------------------------------------------------------------- */

function EnterCodeStep({
  challenge,
  onVerified,
  onBack,
}: {
  challenge: PasswordResetChallenge;
  onVerified: (ticket: string, expiresInMinutes: number) => void;
  onBack: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [resending, setResending] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);

  const form = useForm<PasswordResetVerifyInput>({
    resolver: zodResolver(passwordResetVerifySchema),
    defaultValues: { challengeId: challenge.challengeId ?? '', code: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: PasswordResetVerifyInput) {
    startTransition(async () => {
      const data = handleActionResult(form, await verifyPasswordResetCode(values), {
        title: 'OTP not accepted',
      });
      if (data) onVerified(data.ticket, data.expiresInMinutes);
    });
  }

  async function resend() {
    setResending(true);
    setResendNote(null);
    try {
      const result = await resendPasswordResetCode(challenge.challengeId);
      setResendNote(result.ok ? 'A new code is on its way.' : result.error);
    } finally {
      setResending(false);
    }
  }

  const sms = challenge.channel === 'sms';

  return (
    <div className="space-y-[var(--auth-gap)]">
      <Header
        title="Enter the code"
        lead={`It expires in ${challenge.expiresInMinutes} minutes and can be used once.`}
      />

      <Notice
        icon={sms ? MessageSquare : MailCheck}
        title={sms ? 'Sent by SMS' : 'Sent by email'}
        /*
          The masked destination is the whole point of this panel: somebody who
          has three addresses needs to know which one to go and look in, and
          somebody who mistyped a digit finds out here rather than after two
          minutes of waiting.
        */
        detail={`If an account matches, a 6-digit code is on its way to ${challenge.hint}.`}
      />

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-[var(--auth-gap)]" noValidate>
          <TextField
            control={form.control}
            name="code"
            label="6-digit code"
            placeholder="000000"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
          />

          <Button type="submit" size="lg" className="h-[var(--auth-field)] w-full" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Verify code
          </Button>

          {resendNote && (
            <p className="text-xs text-white/70" role="status">
              {resendNote}
            </p>
          )}

          <div className="flex items-center justify-between">
            <Button type="button" variant="ghost" size="sm" onClick={onBack}>
              <ArrowLeft className="size-4" aria-hidden />
              Use something else
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={resend} disabled={resending}>
              {resending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              Resend code
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 3 — the new password                                                  */
/* -------------------------------------------------------------------------- */

function ChoosePasswordStep({
  challengeId,
  ticket,
  expiresInMinutes,
  activation = false,
  onDone,
}: {
  challengeId: string;
  ticket: string;
  expiresInMinutes: number;
  /** A new login choosing its first password, rather than a reset. */
  activation?: boolean;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();

  const form = useForm<PasswordResetCompleteInput>({
    resolver: zodResolver(passwordResetCompleteSchema),
    defaultValues: { challengeId, ticket, password: '', confirmPassword: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: PasswordResetCompleteInput) {
    startTransition(async () => {
      if (handleActionResult(form, await completePasswordReset(values)) !== undefined) onDone();
    });
  }

  return (
    <div className="space-y-[var(--auth-gap)]">
      <Header
        title={activation ? 'Choose your password' : 'Choose a new password'}
        lead={
          activation
            ? 'You will sign in with your username and this password from now on.'
            : 'Pick something you have not used on this account before.'
        }
      />

      <Notice
        icon={ShieldCheck}
        title={activation ? 'OTP verified' : 'Code verified'}
        detail={`Set the password now — this step expires in ${expiresInMinutes} ${
          expiresInMinutes === 1 ? 'minute' : 'minutes'
        }.`}
      />

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-[var(--auth-gap)]" noValidate>
          <TextField
            control={form.control}
            name="password"
            label={activation ? 'Password' : 'New password'}
            type="password"
            required
            autoComplete="new-password"
            description="At least 8 characters."
          />
          <TextField
            control={form.control}
            name="confirmPassword"
            label={activation ? 'Confirm password' : 'Confirm new password'}
            type="password"
            required
            autoComplete="new-password"
          />

          <Button type="submit" size="lg" className="h-[var(--auth-field)] w-full" disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {activation ? 'Set password' : 'Update password'}
          </Button>
        </form>
      </Form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The two endings                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Deliberately NOT a redirect into the app.
 *
 * The reset never minted a session — that is the whole design, see migration
 * 0491 — so there is nothing to land in. Sending somebody to `/dashboard` here
 * would bounce them straight back to sign-in with no explanation, which reads
 * as the reset having failed. Signing in with the password they just chose is
 * also the only proof that it is the one they meant.
 */
function Finished({ activation = false }: { activation?: boolean }) {
  const router = useRouter();
  const returnTo = useContext(ReturnTo);

  return (
    <div className="space-y-[var(--auth-gap)] text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300">
        <CheckCircle2 className="size-6" aria-hidden />
      </span>
      <Header
        title={activation ? 'Your account is ready' : 'Password updated'}
        lead={
          activation
            ? 'Sign in with your username (or mobile number) and the password you just chose.'
            : 'Sign in with your new password. Any password you were using before has stopped working.'
        }
        centred
      />
      <Button
        size="lg"
        className="h-[var(--auth-field)] w-full"
        onClick={() => router.replace(returnTo)}
      >
        Go to sign in
      </Button>
    </div>
  );
}

/**
 * The fallback ending, for an account that belongs to no school.
 *
 * There is no tenant gateway to carry a code for a platform operator, so the
 * server falls back to Supabase's own mailer and a recovery LINK — which lands
 * on `/reset-password`, not here. See `startPasswordReset`.
 */
function LinkSent({ hint }: { hint: string }) {
  return (
    <div className="space-y-[var(--auth-gap)] text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300">
        <MailCheck className="size-6" aria-hidden />
      </span>
      <Header
        title="Check your inbox"
        lead={`We have sent a link to ${hint}. Open it to choose a new password.`}
        centred
      />
      <BackToSignIn centred />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared furniture                                                           */
/* -------------------------------------------------------------------------- */

/**
 * An h2, not an h1, and white rather than `muted-foreground`.
 *
 * The shell's wordmark is this page's h1 — two of them leaves a screen reader
 * with two documents and no hierarchy — and the card is dark at every theme
 * setting, which is why the type here is set the same way `login-form` sets it
 * rather than against the default foreground tokens.
 */
function Header({ title, lead, centred }: { title: string; lead: string; centred?: boolean }) {
  return (
    <div className={`space-y-[var(--auth-gap-sm)] ${centred ? 'text-center' : ''}`}>
      <h2 className="text-[length:var(--auth-title)] leading-[1.15] font-medium tracking-tight text-white">
        {title}
      </h2>
      <p className="text-sm leading-relaxed text-white/90">{lead}</p>
    </div>
  );
}

function Notice({
  icon: Icon,
  title,
  detail,
}: {
  icon: typeof MailCheck;
  title: string;
  detail: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-white/12 bg-white/[0.06] p-3 text-left">
      <Icon className="mt-0.5 size-5 shrink-0 text-emerald-300" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-white">{title}</p>
        <p className="text-xs leading-relaxed text-white/75">{detail}</p>
      </div>
    </div>
  );
}

function BackToSignIn({ centred }: { centred?: boolean }) {
  const returnTo = useContext(ReturnTo);

  return (
    <div className={centred ? 'flex justify-center' : undefined}>
      <Link
        href={returnTo}
        className="inline-flex items-center gap-1.5 rounded text-sm text-white/75 transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        Back to sign in
      </Link>
    </div>
  );
}
