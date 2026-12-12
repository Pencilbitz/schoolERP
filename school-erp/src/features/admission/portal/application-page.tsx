'use client';

import { ArrowLeft, Loader2, Smartphone } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import { lookupApplications } from '@/features/admission/portal/actions';
import { FullApplicationForm } from '@/features/admission/portal/journey';
import { PORTAL_CONTROLS } from '@/features/admission/portal/shell';
import { portalBase } from '@/features/admission/portal/paths';
import {
  portalStatusSchema,
  type PortalStatusInput,
} from '@/features/admission/portal/schema';
import { PortalSignedIn } from '@/features/admission/portal/identity';
import {
  recallApplicant,
  rememberApplicant,
  rememberPhone,
  signOutOfPortal,
} from '@/features/admission/portal/session';
import type { PortalConfig } from '@/features/admission/portal/config';
import { handleActionResult } from '@/lib/forms';

/**
 * The application form on its own page.
 *
 * ── Why it is a page and not a panel ───────────────────────────────────────
 * The form is the whole record — sixty inputs on a busy school's arrangement.
 * Unfolding that underneath the stage ladder made a screen nobody could find
 * their way down, and gave the parent no way back except scrolling. A route has
 * a back button, an address, and a place in history.
 *
 * ── What happens on a refresh ──────────────────────────────────────────────
 * Nothing is lost, and this is the point of the two stores behind it:
 *
 *   who you are   `session.ts` — the reference and the number, in
 *                 `sessionStorage`, put there when the status page found the
 *                 application. Neither travels in the URL, because a link
 *                 carrying a phone number is a link that gets forwarded.
 *
 *   what you typed `draft.ts` — every keystroke, in `localStorage`, for a week.
 *
 * So the page comes back exactly as it was: same application, same answers,
 * same section. A parent interrupted by a phone call reopens the link and
 * carries on.
 *
 * ── When it cannot remember ────────────────────────────────────────────────
 * A new tab, a cleared browser, or a link opened directly. Then it asks for the
 * mobile number — one box, the same one the status page asks for — rather than
 * bouncing to another screen and making them start over.
 */
export function PortalApplicationPage({
  config,
  code,
}: {
  config: PortalConfig;
  code?: string;
}) {
  const router = useRouter();
  const [who, setWho] = useState<{ reference: string; phone: string } | null>(null);
  const [ready, setReady] = useState(false);

  // After mount, and deliberately in an effect: `sessionStorage` does not exist
  // on the server, so this cannot run in render or in a lazy `useState`
  // initialiser — a value that differs between the server's HTML and the
  // client's first render is a hydration mismatch. It is a read from an
  // external store, which is the case `set-state-in-effect` exists to allow.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
    setWho(recallApplicant(config.schoolId));
    setReady(true);
  }, [config.schoolId]);

  const form = useForm<PortalStatusInput>({
    resolver: zodResolver(portalStatusSchema),
    defaultValues: { phone: '' },
  });

  async function findMe(values: PortalStatusInput) {
    const list = handleActionResult(form, await lookupApplications(values, code));
    if (!list) return;

    // The one that can still be filled in. A parent with two children applying
    // reaches the right form by picking on the status page; arriving here cold
    // means there is one application in play, and guessing between two would be
    // worse than sending them back to choose.
    const open = list.filter((entry) => entry.can_continue);

    if (open.length !== 1) {
      router.push(`${portalBase(code)}/status`);
      return;
    }

    const chosen = { reference: open[0].reference, phone: values.phone };
    rememberApplicant(config.schoolId, chosen);
    rememberPhone(config.schoolId, values.phone);
    setWho(chosen);
  }

  /**
   * Out from here too, and not only from the status page.
   *
   * This is a page a parent can be handed the link to directly, and a form
   * holding somebody's whole record is the last screen that should have no way
   * off it. It lands on the status page, which — now signed out — is the number
   * box, so the door out and the door back in are the same place.
   */
  function signOut() {
    signOutOfPortal(config.schoolId);
    setWho(null);
    router.push(`${portalBase(code)}/status`);
  }

  const statusHref = `${portalBase(code)}/status`;

  if (!ready) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Opening your application…
      </p>
    );
  }

  if (!who) {
    return (
      <div className="space-y-5">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(findMe)} className="space-y-4">
            <div className="rounded-xl border-2 border-primary/25 bg-primary-subtle/40 p-5">
              <p className="flex items-center gap-2 text-sm font-semibold text-primary-subtle-foreground">
                <Smartphone className="size-4" aria-hidden />
                Enter the mobile number you gave the school
              </p>
              <p className="mt-1 mb-4 text-sm text-muted-foreground">
                We will open your application form. There is nothing else to remember.
              </p>

              <TextField
                control={form.control}
                name="phone"
                label="Mobile number"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="10 digits"
                required
                className={PORTAL_CONTROLS}
              />

              <Button
                type="submit"
                size="lg"
                className="mt-4 h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting && (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                )}
                Open my application form
              </Button>
            </div>
          </form>
        </Form>

        <Button asChild variant="ghost" size="sm">
          <Link href={statusHref}>
            <ArrowLeft className="size-4" aria-hidden />
            Check my application instead
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PortalSignedIn phone={who.phone} onSignOut={signOut} />

      <Button asChild variant="ghost" size="sm">
        <Link href={statusHref}>
          <ArrowLeft className="size-4" aria-hidden />
          Back to my application
        </Link>
      </Button>

      <FullApplicationForm
        config={config}
        code={code}
        reference={who.reference}
        phone={who.phone}
        // Submitted: back to the page that shows what the school now has. The
        // parent came here to do one thing, and the answer to "did it work?"
        // is the stage ladder, not this form again.
        onSaved={async () => {
          router.push(statusHref);
          router.refresh();
        }}
        onClose={() => router.push(statusHref)}
      />
    </div>
  );
}
