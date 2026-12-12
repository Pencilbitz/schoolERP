'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft, ChevronRight, Loader2, Search, Smartphone } from '@/components/icon-set';
import { useForm } from 'react-hook-form';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Form } from '@/components/ui/form';
import { TextField } from '@/components/shared/form-fields';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGE_LABELS,
} from '@/features/admission/constants';
import { lookupApplications } from '@/features/admission/portal/actions';
import { ApplicationJourney } from '@/features/admission/portal/journey';
import {
  portalStatusSchema,
  type PortalStatusInput,
} from '@/features/admission/portal/schema';
import type { PortalConfig } from '@/features/admission/portal/config';
import { PORTAL_CONTROLS } from '@/features/admission/portal/shell';
import { formatDate } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';
import { PortalSignedIn } from '@/features/admission/portal/identity';
import {
  recallApplicant,
  recallPhone,
  rememberApplicant,
  rememberPhone,
  signOutOfPortal,
} from '@/features/admission/portal/session';
import type { PortalApplicationSummary } from '@/types/database';

/**
 * "Where has my application got to?"
 *
 * The whole reason the portal exists, per the business requirement it answers:
 * every status enquiry used to be a phone call to a person who was with a
 * walk-in.
 *
 * ── One box ────────────────────────────────────────────────────────────────
 * It used to ask for the reference number AND the mobile, and the pair was the
 * stronger key. It went because of who is on the other end of it. A parent who
 * applied three weeks ago has the number the school would ring; the slip with
 * the reference on it is in a drawer, or was a screenshot on a phone that has
 * since been wiped. Asking for both put back exactly the telephone call this
 * screen exists to remove.
 *
 * What that costs, and the three things that bound it, are written out in
 * migration 0247 rather than left implicit here.
 *
 * ── One number, several children ───────────────────────────────────────────
 * Siblings share a parent's mobile, so the answer is a list rather than a
 * record. The parent picks the child by name — which is why the name is shown
 * in full here and only a first name comes back from the older, link-based
 * lookup: this is somebody holding the number the school would ring.
 */
export function StatusLookup({
  config,
  code,
  schoolPhone,
}: {
  config: PortalConfig;
  code?: string;
  schoolPhone: string | null;
}) {
  const [phone, setPhone] = useState<string | null>(null);
  const [found, setFound] = useState<PortalApplicationSummary[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const form = useForm<PortalStatusInput>({
    resolver: zodResolver(portalStatusSchema),
    defaultValues: { phone: '' },
  });

  /* ---- Still signed in? ------------------------------------------------- */
  /**
   * The number is the sign-in, so a number already in this tab means the parent
   * is already through the door and must not be asked for it again. They were:
   * the lookup lived in React state alone, so opening the application form and
   * pressing Back — or simply reloading — put the same empty box in front of
   * somebody who had typed their number thirty seconds earlier.
   *
   * The list is fetched rather than cached. It carries each child's stage, and
   * a stage is the one thing on this page that must never be a remembered copy
   * of what was true when the tab was opened. One call answers both questions:
   * which children, and whether the one they were reading is still among them.
   */
  useEffect(() => {
    const saved = recallPhone(config.schoolId);
    if (!saved) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- external store
      setReady(true);
      return;
    }

    let alive = true;

    void (async () => {
      const result = await lookupApplications({ phone: saved }, code);
      if (!alive) return;

      if (result.ok && result.data.length > 0) {
        setPhone(saved);
        setFound(result.data);

        // The child they were last reading, if the school still lists them.
        const last = recallApplicant(config.schoolId);
        if (last && result.data.some((entry) => entry.reference === last.reference)) {
          setChosen(last.reference);
        } else if (result.data.length === 1) {
          setChosen(result.data[0].reference);
          rememberApplicant(config.schoolId, {
            reference: result.data[0].reference,
            phone: saved,
            studentName: result.data[0].student_name,
          });
        }
      } else {
        // A number the school no longer has anything under, or a limit hit.
        // Either way this tab is not signed in to anything, and leaving the
        // number behind would retry the same failing call on every visit.
        signOutOfPortal(config.schoolId);
      }

      setReady(true);
    })();

    return () => {
      alive = false;
    };
  }, [config.schoolId, code]);

  async function onSubmit(values: PortalStatusInput) {
    setFound(null);
    setChosen(null);

    const list = handleActionResult(form, await lookupApplications(values, code));
    if (!list) return;

    setFound(list);

    // Nothing under that number: the parent has almost certainly mistyped a
    // digit or used the other number in the family, so the box stays on screen
    // with the warning under it. Signing them in to an empty answer would give
    // them a page whose only exit is Sign out.
    if (list.length === 0) return;

    setPhone(values.phone);
    rememberPhone(config.schoolId, values.phone);

    // One application and nothing to choose between: open it. Making somebody
    // tap a list of one is a step that exists only because the code has a list.
    if (list.length === 1) {
      setChosen(list[0].reference);
      // Remembered for the application form's own page, so following that link
      // does not ask for the number a second time. See `session.ts` — it is a
      // convenience, never an authority.
      rememberApplicant(config.schoolId, {
        reference: list[0].reference,
        phone: values.phone,
        studentName: list[0].student_name,
      });
    }
  }

  /** Out, and everything with it. See `signOutOfPortal`. */
  function signOut() {
    signOutOfPortal(config.schoolId);
    setPhone(null);
    setFound(null);
    setChosen(null);
    form.reset({ phone: '' });
    toast.success('Signed out. Your application is safe with the school.');
  }

  /* ---- Coming back to a tab that is already signed in -------------------- */
  if (!ready) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Opening your application…
      </p>
    );
  }

  /* ---- One application, opened -------------------------------------------- */
  if (chosen && phone) {
    return (
      <div className="space-y-5">
        <PortalSignedIn phone={phone} onSignOut={signOut} />

        {(found?.length ?? 0) > 1 && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setChosen(null)}>
            <ArrowLeft className="size-4" aria-hidden />
            All applications on this number
          </Button>
        )}

        <ApplicationJourney
          config={config}
          code={code}
          reference={chosen}
          phone={phone}
          schoolPhone={schoolPhone}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {phone ? (
        <PortalSignedIn phone={phone} onSignOut={signOut} />
      ) : (
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="rounded-xl border-2 border-primary/25 bg-primary-subtle/40 p-5">
              <p className="flex items-center gap-2 text-sm font-semibold text-primary-subtle-foreground">
                <Smartphone className="size-4" aria-hidden />
                Enter the mobile number you gave the school
              </p>
              <p className="mt-1 mb-4 text-sm text-muted-foreground">
                That is all you need. There is no reference number to find and no password to
                remember.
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
                // Full width and thumb-height on a phone: this is the only button
                // on the screen and the whole reason the parent opened the link.
                className="mt-4 h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Search className="size-4" aria-hidden />
                )}
                Show my application
              </Button>
            </div>
          </form>
        </Form>
      )}

      {found?.length === 0 && (
        <div className="rounded-lg border border-warning/30 bg-warning-subtle p-4 text-sm">
          <p className="font-medium text-warning-foreground">
            Nothing has been applied for with that number yet.
          </p>
          <p className="mt-1 text-muted-foreground">
            Check the digits, or try the other number in the family.
            {schoolPhone && ` If it still does not appear, call the school on ${schoolPhone}.`}
          </p>
        </div>
      )}

      {found && found.length > 1 && (
        <div>
          <p className="mb-2 text-sm font-medium">
            {found.length} applications are filed against this number.
          </p>
          <ul className="divide-y rounded-none border bg-card">
            {found.map((entry) => (
              <li key={entry.reference}>
                <button
                  type="button"
                  onClick={() => {
                    setChosen(entry.reference);
                    rememberApplicant(config.schoolId, {
                      reference: entry.reference,
                      phone: phone ?? '',
                      studentName: entry.student_name,
                    });
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{entry.student_name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {entry.class_applied && <span>{entry.class_applied}</span>}
                      {entry.submitted_on && <span>Applied {formatDate(entry.submitted_on)}</span>}
                    </span>
                  </span>

                  <span className="flex shrink-0 items-center gap-2">
                    <Badge variant={entry.outcome ? 'default' : 'secondary'}>
                      {entry.outcome
                        ? ADMISSION_OUTCOME_LABELS[entry.outcome]
                        : ADMISSION_STAGE_LABELS[entry.stage]}
                    </Badge>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
