'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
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
import { signIn, type SchoolBranding } from '@/features/auth/actions';
import { SavedAccounts } from '@/features/auth/saved-accounts';
import { SchoolWelcome, useAnnounceSchool } from '@/features/auth/school-identity';
import { loginSchema, type LoginInput } from '@/features/auth/schema';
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
 * One way in: a username and a password. The one-time-code route, the Google
 * button and the OTP activation / recovery links were taken off this screen on
 * request (2026-12-12); `/activate` and `/forgot-password` still exist as
 * routes, they are just no longer linked from here.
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

      <PasswordForm banner={banner} next={landing} />

      <div className="space-y-1">
        <p className="flex items-center justify-center gap-1.5 text-xs text-white/85 [@media(max-width:639.98px)_and_(max-height:760px)]:hidden">
          <ShieldCheck className="size-3.5 text-emerald-300" aria-hidden />
          No public sign-up. Your school issues accounts.
        </p>
        <LegalConsent />
      </div>
    </div>
  );
}

/**
 * What signing in agrees to, and where to read it.
 *
 * It is the last thing on the card, under the form.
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

function PasswordForm({ banner, next }: { banner: React.ReactNode; next: string | null }) {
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

        {/* Still sent as `identifier`: `signIn` resolves an email, a username or
            a parent's mobile number, so whatever the school issued works here. */}
        <TextField
          control={form.control}
          name="identifier"
          label="Username"
          placeholder="Enter your username"
          required
          autoComplete="username"
          description="Parents: use your mobile number."
        />

        <PasswordField control={form.control} />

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
 * The "Forgot password?" and "Activate with OTP" links that sat under this
 * field were removed with the rest of the OTP routes (see the header).
 *
 * The toggle is `aria-pressed` rather than a checkbox: it does not change what
 * is submitted, only what is on screen. It stays in the tab order — somebody
 * checking a typo they cannot see is exactly who needs to reach it — and it
 * labels itself with the action it will perform, not the state it is in.
 */
function PasswordField({ control }: { control: Control<LoginInput> }) {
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
        </FormItem>
      )}
    />
  );
}
