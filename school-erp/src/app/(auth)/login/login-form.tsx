'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Hash,
  KeyRound,
  Loader2,
  MailCheck,
  MessageSquare,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm, type Control } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { TextField } from '@/components/shared/text-field';
import {
  requestSignInCode,
  resendSignInCode,
  signIn,
  verifySignInCode,
  type SchoolBranding,
} from '@/features/auth/actions';
import { GoogleButton } from '@/features/auth/google-button';
import { SavedAccounts } from '@/features/auth/saved-accounts';
import { SchoolWelcome, useAnnounceSchool } from '@/features/auth/school-identity';
import {
  loginSchema,
  signInCodeRequestSchema,
  signInCodeVerifySchema,
  type LoginInput,
  type SignInCodeRequestInput,
  type SignInCodeVerifyInput,
} from '@/features/auth/schema';
import { useTransition } from '@/hooks/use-transition';
import type { SavedAccount } from '@/lib/auth/account-types';
import { isMasterCode } from '@/lib/auth/master-code';
import { getDeviceId } from '@/lib/device';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Credentials, and nothing else.
 *
 * ── The school code is gone from this screen ───────────────────────────────
 * It used to be the first field, and it asked the wrong person. On a tenant
 * subdomain the address already names the school, so the field could only ever
 * be re-typed or got wrong. On the common address it is worse: nobody is issued
 * a second code when a second school adds them, and a parent typing their
 * mobile number has never been given one at all — so the field turned "sign in"
 * into a quiz about something the system already knows.
 *
 * What replaced it is `listDoors()`: the credentials identify the person, and
 * the person's own memberships name every school they could have meant. See
 * `signIn` and `choose-school`.
 *
 * ── The crest still appears, from the address ──────────────────────────────
 * `hostSchool` is resolved server-side from the Host header and handed down, so
 * a school with a vanity address gets its name, logo and locality on the page
 * before a key is pressed. On the common address it is null and the shell draws
 * its plain self, which is right for everybody rather than wrong about whose
 * school this is.
 *
 * Two ways in share the screen: a password, or a one-time code emailed to the
 * account. The OTP path only works for accounts with a real mailbox.
 */
/**
 * Where a successful sign-in lands, given what the request that bounced here
 * asked for.
 *
 * The destination the ACTION resolved is the default and wins in three cases:
 *
 *   * `/choose-school` — the session is not standing anywhere yet. Honouring an
 *     intent before a door is chosen would enter one on this person's behalf,
 *     and a parent-and-teacher at the same school is exactly who gets asked.
 *   * `/master` — an operator belongs to no school, and no tenant path is a
 *     destination for them.
 *   * `/setup` — the very first administrator, who has no school yet; there is
 *     nothing behind any in-app path to go to.
 *
 * `next` has already been checked for being a PATH by the page that handed it
 * down. Whether this person may open it is the middleware's question, re-asked
 * on arrival exactly as it would be for an address typed into the bar — so a
 * stale or mismatched intent produces the ordinary redirect rather than a
 * refusal somebody has to interpret.
 */
function landAfter(resolved: string, next: string | null): string {
  if (!next) return resolved;
  if (resolved === '/choose-school' || resolved === '/master' || resolved === '/setup') {
    return resolved;
  }
  return next;
}

export function LoginForm({
  initialError,
  accounts = [],
  mode = 'signin',
  hostSchool = null,
  next = null,
}: {
  initialError?: string;
  /**
   * Logins this browser is already holding. Rendered above the form so the
   * common case — coming back to an account that was signed out of five minutes
   * ago — costs one tap instead of a school code and a password.
   */
  accounts?: SavedAccount[];
  /**
   * `add` is the same form reached from inside a session, at `/add-account`.
   * Only the wording differs: the credentials, the school lookup and the three
   * synthetic domains are identical, and signing in simply lands the browser in
   * the new account with the previous one saved behind it.
   */
  mode?: 'signin' | 'add';
  /**
   * The school this ADDRESS belongs to, resolved from the Host header on the
   * server. Null on the common address — see the header above.
   */
  hostSchool?: SchoolBranding | null;
  /**
   * The path the request that bounced here was trying to reach, already
   * checked for being a path and not a URL by the page above.
   *
   * Null on an ordinary visit to `/login`, and always null in `add` mode: the
   * point of adding an account is to be standing in the new one, not to be
   * carried into a page the previous account was on its way to.
   */
  next?: string | null;
}) {
  const [method, setMethod] = useState<'password' | 'otp'>('password');
  const landing = mode === 'add' ? null : next;

  // The shell's left column draws the same school at four times the size; this
  // hands it the answer so the crest and the banner never disagree.
  const announce = useAnnounceSchool();
  useEffect(() => announce(hostSchool), [hostSchool, announce]);

  const banner = <SchoolWelcome school={hostSchool} />;

  return (
    <div className="space-y-[var(--auth-gap)]">
      {/*
        An h2, not an h1: the shell's wordmark is this page's h1, and two of
        them leaves a screen reader with two documents and no hierarchy.

        There is no eyebrow over it any more. It read "Welcome back" in tracked
        caps above a heading saying "Sign in" — the same greeting twice, and a
        pill of chrome between the top of the card and the first thing on it
        worth reading. The heading starts the card now.

        ── The line under it stopped restating the field ──────────────────────
        It read "Use your email, username or mobile number", and directly beneath
        it the field's own label read "Email, username or mobile" and that
        field's hint read "Whatever your school issued you." Three consecutive
        lines, each saying the same thing in slightly different words, before a
        single character had been typed.

        The label is the one that has to carry it — it is what a screen reader
        announces and what the eye lands on when the form is being filled — so
        this line answers a different question instead: whose screen this is.
        Somebody arriving at a school's sign-in page does not know whether it is
        meant for staff only, and the answer costs a sentence.

        On a school's own address the school is named by the welcome strip at
        the top of the form (`SchoolWelcome`), so this line keeps answering the
        audience question rather than printing the name a second time. Only
        the platform door still names itself here.

        The three named are the three the code actually resolves: `signIn` maps
        a username to `staff`, `student` and `parent` synthetic addresses, and
        each has a route group behind it. Say teachers instead of students and
        the line is both wrong and shorter than the truth — teachers are staff,
        students are not.
      */}
      <div className="space-y-[var(--auth-gap-sm)]">
        <h2 className="text-[length:var(--auth-title)] leading-[1.15] font-medium tracking-tight text-white">
          {mode === 'add' ? 'Add another account' : 'Sign in'}
        </h2>
        {/* On a phone with the school's welcome strip under it, this line is
            the one to drop: the strip already says whose door this is. */}
        <p
          className={cn(
            'text-sm leading-relaxed text-white/90',
            hostSchool && !isMasterCode(hostSchool.code) && 'hidden sm:block',
          )}
        >
          {mode === 'add'
            ? 'Sign in to add another account. You can switch back to this one from the menu.'
            : hostSchool && isMasterCode(hostSchool.code)
              ? `Sign in to ${hostSchool.name}`
              : 'Staff, students and parents sign in here.'}
        </p>
      </div>

      {initialError && <SignInNotice reason={initialError} />}

      {/* Not in `add` mode: every one of these is already in the switcher, and
          offering them here would be a second way to do what the menu just
          did. */}
      {mode === 'signin' && <SavedAccounts accounts={accounts} />}

      {method === 'password' ? (
        <>
          <PasswordForm banner={banner} next={landing} adding={mode === 'add'} />

          {/*
            The one-time-code route is kept, as a link rather than the tab pair
            it used to be. The design has one way in and this is a working way
            in for anyone whose password has gone — dropping it to match a
            picture would have removed a sign-in method from people already
            using it.

            It no longer says "email code". The code now goes to an address OR
            a mobile number, and naming only the half most of these accounts do
            not have was the thing that made the route look inapplicable to the
            people it serves best.
          */}
          {/*
            The other two ways in share one row: the card is wide enough for
            two buttons side by side, and stacking them (plus the shield line
            that used to sit between them) was what made the card scroll on
            an ordinary laptop. The Google button stays labelled as the
            SchoolRadar team's own door, so nobody from a school takes it for
            theirs; not in `add` mode, where the one-time code stands alone.
          */}
          <div className={mode === 'signin' ? 'grid grid-cols-2 gap-2' : ''}>
            <button
              type="button"
              onClick={() => setMethod('otp')}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-white/25 bg-white/5 text-sm font-medium text-white transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none"
            >
              <Hash className="size-4 text-emerald-300" aria-hidden />
              {/* "Use a" drops on a phone so the pair fits one row there. */}
              <span>
                <span className="hidden sm:inline">Use a o</span>
                <span className="sm:hidden">O</span>ne-time code
              </span>
            </button>
            {mode === 'signin' && <GoogleButton />}
          </div>
        </>
      ) : (
        <>
          <OtpForm banner={banner} next={landing} />
          <p className="text-center text-sm text-white/90">
            <button
              type="button"
              onClick={() => setMethod('password')}
              className="rounded underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Use a password instead
            </button>
          </p>
        </>
      )}

      <div className="space-y-1">
        {method === 'password' && (
          <p className="flex items-center justify-center gap-1.5 text-xs text-white/85 [@media(max-width:639.98px)_and_(max-height:760px)]:hidden">
            <ShieldCheck className="size-3.5 text-emerald-300" aria-hidden />
            No public sign-up. Your school issues accounts.
          </p>
        )}
        <LegalConsent />
      </div>
    </div>
  );
}

/**
 * What signing in agrees to, and where to read it.
 *
 * ── Why it is outside the method branch ────────────────────────────────────
 * Both ways in are a sign-in: a password and an emailed code are the same act
 * with different proof, and consent attached to only one of them would be
 * consent nobody entering by the other door was ever shown. So it sits under
 * the branch and is the last thing on the card whichever route is on screen.
 *
 * Both pages are already written and public — `/terms` and `/privacy` under
 * `(marketing)` — and they are the same two links the landing page's footer
 * carries, so this is a route into documents that exist rather than a promise
 * of some. They open in place: a new tab would leave a half-typed password
 * behind a window somebody then has to find their way back to.
 *
 * It is the quietest type on the card on purpose. Nobody is being asked to
 * make a decision here — they are being told what the button above already
 * means — and anything louder would compete with the button itself.
 */
function LegalConsent() {
  return (
    <p className="text-center text-xs leading-relaxed text-white/75">
      By signing in you agree to our{' '}
      <Link
        href="/terms"
        className="rounded font-medium whitespace-nowrap text-emerald-300 underline underline-offset-4 transition-colors hover:text-emerald-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Terms &amp; Conditions
      </Link>{' '}
      and{' '}
      <Link
        href="/privacy"
        className="rounded font-medium whitespace-nowrap text-emerald-300 underline underline-offset-4 transition-colors hover:text-emerald-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Privacy Policy
      </Link>
      .
    </p>
  );
}

/**
 * Why sign-in was refused, said once.
 *
 * Three of these arrive as a query parameter after a redirect, so the sentence
 * has to stand on its own — the person reading it has just been bounced here
 * from somewhere else and has no other context on screen.
 */
const SIGN_IN_NOTICES: Record<string, string> = {
  deactivated: 'Your account has been deactivated. Please contact your administrator.',
  idle: 'You were signed out after 2 hours of inactivity. Please sign in again.',
  // A Google account that is neither a school's user nor on the SchoolRadar
  // team's list (0707).
  nolink:
    'That account is not linked to any school here. Sign in with the details your school issued you, or ask them to invite you.',
  oauth: 'That sign-in did not complete. Please try again.',
  // 0707: a company Google account the CRM has not added, or has turned off.
  staff_not_listed:
    'Your SchoolRadar account is not on the team access list yet. Ask your manager to add you in the CRM.',
  staff_blocked: 'Your SchoolRadar team access has been turned off. Ask your manager in the CRM.',
};

function SignInNotice({ reason }: { reason: string }) {
  const message = SIGN_IN_NOTICES[reason];
  if (!message) return null;

  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{message}</span>
    </div>
  );
}

function PasswordForm({
  banner,
  next,
  adding,
}: {
  banner: React.ReactNode;
  next: string | null;
  adding: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: LoginInput) {
    startTransition(async () => {
      // Identifies this browser in the device list. Absent when storage is
      // blocked, which must not stop anyone signing in.
      const deviceId = getDeviceId() ?? undefined;
      const data = handleActionResult(form, await signIn({ ...values, deviceId }));
      if (data) router.replace(landAfter(data.redirectTo, next));
    });
  }

  return (
    <Form {...form}>
      {/* Input height and fill are set once by the auth shell's card, so every
          screen inside it — sign-in, add-account, forgot-password — has the
          same field. They used to be restated per form and had already drifted
          by one screen. */}
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-[var(--auth-gap)]"
        noValidate
      >
        {banner}

        <TextField
          control={form.control}
          name="identifier"
          label="Email, username or mobile"
          placeholder="you@school.edu"
          required
          autoComplete="username"
          description="Parents: use your mobile number."
        />

        <PasswordField control={form.control} adding={adding} />

        {/*
          The one filled control on the screen, and everything about it says so:
          a mint gradient rather than the flat token fill, a jade glow under it,
          and a sheen that crosses it every six seconds. It is the only element
          on the page allowed to be this loud.

          The gradient is set as a background IMAGE over the variant's
          background COLOUR rather than replacing it, so the disabled and
          focus-ring behaviour of the shared Button is untouched.

          The sheen and the arrow are both `aria-hidden` decoration, and both
          stop under `prefers-reduced-motion`.
        */}
        <Button
          type="submit"
          size="lg"
          className="group relative mt-1 h-[var(--auth-field)] w-full overflow-hidden rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 text-base font-semibold text-emerald-950 shadow-[0_10px_30px_-10px_rgba(16,185,129,0.85)] transition-shadow hover:from-emerald-300 hover:to-teal-200 hover:shadow-[0_14px_40px_-10px_rgba(16,185,129,0.95)]"
          disabled={pending}
        >
          {!pending && (
            <span
              aria-hidden
              className="auth-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent"
            />
          )}
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <ArrowRight
              className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
              aria-hidden
            />
          )}
          {pending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </Form>
  );
}

/**
 * The password, with an eye on it.
 *
 * ── Why this is not `TextField type="password"` ────────────────────────────
 * It was, and the reveal is the reason it no longer is: `TextField` renders one
 * input and nothing beside it, and a control that has to sit INSIDE the field
 * needs the field's own box to position against. Rather than teach every field
 * in the app about trailing controls for the sake of one screen, this one
 * screen composes the primitives directly — the same `FormField`/`Input` pair
 * `TextField` itself is built from, so the label, error and focus ring behave
 * identically.
 *
 * ── Where "Forgot password?" sits, and why it moved back ───────────────────
 * It has been in both places. It began as a right-aligned row under the field,
 * moved up onto the label row to save that line of the card, and is now back
 * under the field as a tinted button — asked for, and the better answer for who
 * actually needs it: somebody whose password has gone is not reading the label
 * row, they are looking for a way out, and four words of quiet grey beside the
 * word "Password" is not it.
 *
 * Two consequences of having it there, both accepted deliberately. It costs a
 * line of the card, which is the one this screen's height scale has to absorb.
 * And it puts a tab stop between the password and the Sign in button — so it is
 * a `Link` that looks like a button rather than a second submit, it is set
 * BELOW the field's error message so a rejected password still speaks first,
 * and it stays visually quieter than the mint Sign in button beneath it: the
 * way out of the screen must not out-shout the way through it.
 *
 * The toggle is `aria-pressed` rather than a checkbox: it does not change what
 * is submitted, only what is on screen. It stays in the tab order — somebody
 * checking a typo they cannot see is exactly who needs to reach it — and it
 * labels itself with the action it will perform, not the state it is in.
 */
function PasswordField({ control, adding }: { control: Control<LoginInput>; adding: boolean }) {
  // From /add-account the recovery screens must come back there, not to /login,
  // which sends a signed-in browser to its dashboard.
  const from = adding ? '?from=add-account' : '';

  const [visible, setVisible] = useState(false);

  return (
    <FormField
      control={control}
      name="password"
      render={({ field }) => (
        <FormItem>
          <FormLabel>
            Password
            <span className="text-destructive" aria-hidden>
              *
            </span>
          </FormLabel>

          {/* `FormControl` wraps the INPUT, not this positioning div. It is a
              Slot: it hands its child the id the label points at, plus
              `aria-invalid` and `aria-describedby`. Wrapped around the div
              instead, all three land on the div — the label then points at
              nothing focusable and the field stops announcing its own error,
              which is also why a rejected password had no red border. */}
          <div className="relative">
            <FormControl>
              <Input
                {...field}
                type={visible ? 'text' : 'password'}
                autoComplete="current-password"
                value={field.value ?? ''}
                className="pr-11"
              />
            </FormControl>
            <button
              type="button"
              onClick={() => setVisible((shown) => !shown)}
              aria-pressed={visible}
              aria-label={visible ? 'Hide password' : 'Show password'}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {visible ? (
                <EyeOff className="size-4" aria-hidden />
              ) : (
                <Eye className="size-4" aria-hidden />
              )}
            </button>
          </div>

          <FormMessage />

          {/* Right-aligned rather than full width: a full-width button here
              would be the same shape as the Sign in button directly under it,
              and two identical slabs read as two ways of signing in. */}
          <div className="flex items-center justify-between gap-2 pt-1">
            {/* For a NEW login: the school sent an OTP, and this is where it
                is used to choose the first password (2026-12-02). */}
            <Link
              href={`/activate${from}`}
              className="rounded text-xs font-medium text-white/75 underline-offset-4 transition-colors hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              New account? Activate with OTP
            </Link>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="rounded-full border-emerald-400/35 bg-emerald-400/10 font-medium text-emerald-200 hover:border-emerald-300/60 hover:bg-emerald-400/20 hover:text-emerald-100"
            >
              <Link href={`/forgot-password${from}`}>
                <KeyRound aria-hidden />
                Forgot password?
              </Link>
            </Button>
          </div>
        </FormItem>
      )}
    />
  );
}

/**
 * Two steps in one component: request a code, then enter it.
 *
 * -- What changed, and why -------------------------------------------------
 * This used to ask for an email address and hand it to Supabase's own email
 * OTP. That refused by name every account with a synthetic `.staff.local` /
 * `.student.local` / `.parent.local` address — which is most of them — so the
 * one group most likely to have forgotten a password, parents signing in with
 * a mobile number, could not use it at all. Meanwhile `/forgot-password`, one
 * click away, reached them perfectly well by SMS.
 *
 * It now takes the same identifier that screen takes, and the server decides
 * whether that is an address or a number and sends the code accordingly.
 *
 * The challenge id is held in state rather than put in the URL: a code and the
 * challenge it belongs to in browser history is a code somebody else can find.
 */
function OtpForm({ banner, next }: { banner: React.ReactNode; next: string | null }) {
  const [sent, setSent] = useState<SignInChallenge | null>(null);

  if (sent) {
    return <OtpVerifyStep sent={sent} next={next} onBack={() => setSent(null)} />;
  }

  return <OtpRequestStep banner={banner} onSent={setSent} />;
}

interface SignInChallenge {
  challengeId: string;
  channel: 'sms' | 'email';
  hint: string;
  expiresInMinutes: number;
}

function OtpRequestStep({
  banner,
  onSent,
}: {
  banner: React.ReactNode;
  onSent: (value: SignInChallenge) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [schools, setSchools] = useState<{ id: string; name: string }[] | null>(null);

  const form = useForm<SignInCodeRequestInput>({
    resolver: zodResolver(signInCodeRequestSchema),
    defaultValues: { identifier: '' },
    mode: 'onTouched',
  });

  function send(values: SignInCodeRequestInput) {
    startTransition(async () => {
      const data = handleActionResult(form, await requestSignInCode(values));
      if (!data) return;
      // Linked to several schools (or both sides of one): nothing was sent.
      if ('chooseSchool' in data) {
        setSchools(data.chooseSchool);
        return;
      }
      onSent(data);
    });
  }

  function onSubmit(values: SignInCodeRequestInput) {
    send({ identifier: values.identifier });
  }

  if (schools) {
    return (
      <div className="space-y-[var(--auth-gap)]">
        {banner}
        <div className="space-y-1">
          <p className="text-sm font-medium">Which school?</p>
          <p className="text-xs text-muted-foreground">
            This number is linked to more than one school or account. Choose one and we will send
            the code from it.
          </p>
        </div>
        <div className="space-y-2">
          {schools.map((school) => (
            <Button
              key={school.id}
              type="button"
              variant="outline"
              size="lg"
              className="h-auto min-h-[var(--auth-field)] w-full justify-start whitespace-normal text-left"
              disabled={pending}
              onClick={() => send({ identifier: form.getValues('identifier'), schoolId: school.id })}
            >
              {school.name}
            </Button>
          ))}
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setSchools(null)}>
          <ArrowLeft className="size-4" aria-hidden />
          Use something else
        </Button>
      </div>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-[var(--auth-gap)]"
        noValidate
      >
        {banner}

        <TextField
          control={form.control}
          name="identifier"
          label="Email address or mobile number"
          placeholder="you@school.edu or 90000 00001"
          required
          autoComplete="username"
          description="Enter your email address or mobile number so we can send you a code."
        />

        <Button type="submit" size="lg" className="h-[var(--auth-field)] w-full" disabled={pending}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Send me a code
        </Button>
      </form>
    </Form>
  );
}

function OtpVerifyStep({
  sent,
  next,
  onBack,
}: {
  sent: SignInChallenge;
  next: string | null;
  onBack: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [resending, setResending] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);

  const form = useForm<SignInCodeVerifyInput>({
    resolver: zodResolver(signInCodeVerifySchema),
    defaultValues: { challengeId: sent.challengeId, code: '' },
    mode: 'onTouched',
  });

  function onSubmit(values: SignInCodeVerifyInput) {
    startTransition(async () => {
      const data = handleActionResult(
        form,
        await verifySignInCode({ ...values, deviceId: getDeviceId() }),
      );
      if (data) router.replace(landAfter(data.redirectTo, next));
    });
  }

  async function resend() {
    setResending(true);
    setResendNote(null);
    try {
      const result = await resendSignInCode(sent.challengeId);
      setResendNote(result.ok ? 'A new code is on its way.' : result.error);
    } finally {
      setResending(false);
    }
  }

  const sms = sent.channel === 'sms';

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-[var(--auth-gap)]"
        noValidate
      >
        <div className="flex items-start gap-3 rounded-lg border bg-surface p-3">
          {sms ? (
            <MessageSquare className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
          ) : (
            <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
          )}
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-medium">{sms ? 'Check your messages' : 'Check your email'}</p>
            {/*
              The masked destination, not the whole one: somebody with three
              addresses needs to know which to open, and somebody who mistyped
              a digit finds out here rather than after two minutes of waiting.
            */}
            <p className="truncate text-xs text-muted-foreground">
              If an account matches, a code is on its way to {sent.hint}. It expires in{' '}
              {sent.expiresInMinutes} minutes.
            </p>
          </div>
        </div>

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
          Sign in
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
  );
}
