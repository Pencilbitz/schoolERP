import {
  ArrowLeft,
  CalendarClock,
  FilePen,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
} from '@/components/icon-set';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import type { PortalConfig } from '@/features/admission/portal/config';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The branded frame every portal page sits in.
 *
 * ── Who this page is for, and what that decided ────────────────────────────
 * A parent on a phone, often on a shared one, frequently not confident with
 * forms and sometimes not confident in English. Everything below follows from
 * that rather than from a taste for decoration:
 *
 *   · The school's own crest and name are the largest thing at the top, because
 *     the first question anybody has about a form they were sent a link to is
 *     whose form it is. It comes from the record the school controls — never
 *     from the URL, which anybody can write.
 *
 *   · There is one column and it is narrow. Two columns on a phone is one
 *     column with half the words missing.
 *
 *   · The chrome is quiet and the content is not. The aurora and the glass pane
 *     are the dashboard's own vocabulary — see globals.css — used here for the
 *     one thing they are good at: making a single card obviously the thing to
 *     look at on an otherwise empty screen.
 *
 * A server component, because it renders nothing interactive: the whole frame
 * arrives in the first response, which matters on the phone-on-a-bus this is
 * designed for.
 */
export function PortalShell({
  config,
  base,
  title,
  intro,
  children,
  footerLink,
  /**
   * Drawn across the top of the card. The apply form puts its step ladder here
   * so the parent can see how much is left before they start typing — a form
   * whose length is unknown is a form that gets abandoned in the middle.
   */
  rail,
  /** A line beside the title: the reference, the stage, whatever names the page. */
  eyebrow,
  /**
   * Which of the two public doors this page is, drawn as a pair of tabs above
   * the card. Omitted on a page that is neither — the application form, which
   * carries its own way back.
   */
  door,
  /**
   * Whether the apply door is open. False once the closing date has passed,
   * when the status page is still reachable and the form is not.
   */
  accepting = true,
}: {
  config: PortalConfig;
  base: string;
  title: string;
  /** Shown under the title. The school's own words when it has supplied them. */
  intro?: string | null;
  children: ReactNode;
  footerLink?: { href: string; label: string };
  rail?: ReactNode;
  eyebrow?: ReactNode;
  door?: 'apply' | 'status';
  accepting?: boolean;
}) {
  return (
    <div className="aurora relative flex min-h-dvh flex-col">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pt-6 pb-10 sm:px-6 sm:pt-10">
        {/* ---- Whose form this is ----------------------------------------- */}
        <header className="flex items-start gap-3.5">
          {config.logoUrl ? (
            <Image
              src={config.logoUrl}
              alt=""
              width={64}
              height={64}
              className="size-14 shrink-0 rounded-xl border border-border bg-white object-contain p-1.5 shadow-sm sm:size-16"
              unoptimized
            />
          ) : (
            <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-primary text-2xl font-bold text-primary-foreground shadow-sm sm:size-16">
              {config.schoolName.slice(0, 1).toUpperCase()}
            </span>
          )}

          <div className="min-w-0 flex-1 pt-0.5">
            <h1 className="text-xl leading-tight font-bold tracking-tight text-balance sm:text-2xl">
              {config.schoolName}
            </h1>
            <div className="mt-1 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
              {config.board && <span className="font-medium">{config.board}</span>}
              {config.address && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="size-3" aria-hidden />
                  {config.address}
                </span>
              )}
              {config.phone && (
                <a
                  href={`tel:${config.phone}`}
                  className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                >
                  <Phone className="size-3" aria-hidden />
                  {config.phone}
                </a>
              )}
            </div>
          </div>
        </header>

        {/* ---- The two doors ----------------------------------------------- */}
        {/* A school's admission link does two jobs, and which one a parent
            wants depends entirely on whether they have applied yet. Both used
            to be one line of 12px grey at the very bottom of the page, under
            the form, after the privacy note — so a parent who had applied in
            June and came back in July to see what had happened met a blank
            application form and no visible way to anything else. Most of them
            filled it in again; the rest telephoned.

            So both doors are at the top, the same size as each other, before
            the title. Nobody has to know which page they are on to leave it. */}
        {/* Both or neither. Once the closing date has passed the form is gone
            and the status page is the only page there is, and a switch whose
            only half is the page you are standing on is chrome that answers
            nothing. */}
        {door && accepting && (
          <nav aria-label="Admission" className="mt-5 grid grid-cols-2 gap-2 sm:mt-7">
            <PortalDoor
              href={base}
              icon={FilePen}
              label="Apply for admission"
              here={door === 'apply'}
            />
            <PortalDoor
              href={`${base}/status`}
              icon={Search}
              label="Check my application"
              here={door === 'status'}
              // Only on the door the parent does not already know how to open.
              // "With your mobile number" is the answer to the question that
              // stops them — there is no reference to find and no password.
              hint={door === 'status' ? undefined : 'With your mobile number'}
            />
          </nav>
        )}

        {/* ---- The card ---------------------------------------------------- */}
        {/* Sized by what is on it, not by the window.

            It carried `flex-1`, which was doing the footer's job: the column is
            `min-h-dvh`, so stretching the card was what kept the reassurance
            line at the bottom of the screen. The cost was paid by the short
            steps — step one of the apply form is 455px of questions inside a
            692px card, and a parent on a laptop met a third of a page of empty
            white under the Next button and could not tell whether something had
            failed to load. The footer pins itself with `mt-auto` now, and the
            card ends where the questions end. */}
        {/* `overflow-clip`, not `overflow-hidden`. Both keep the rail's fill
            inside the pane's rounded corners, but `hidden` makes this box a
            scroll container, and a scroll container is the one thing that
            silently kills `position: sticky` for everything inside it — which
            is what `PortalActions` below is. The same note is on `.aurora` in
            globals.css, for the same reason. */}
        <main className={cn('glass overflow-clip', door && accepting ? 'mt-2' : 'mt-5 sm:mt-7')}>
          {rail && <div className="border-b border-border/60 bg-surface/40 px-5 py-4 sm:px-8">{rail}</div>}

          <div className="p-5 sm:p-8">
            <div className="mb-6">
              {eyebrow && <div className="mb-1.5">{eyebrow}</div>}
              <h2 className="text-lg font-semibold tracking-tight text-balance sm:text-xl">
                {title}
              </h2>

              {(config.sessionName || config.closesOn) && (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                  {config.sessionName && <span>Admissions for {config.sessionName}</span>}
                  {config.closesOn && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-warning-subtle px-2 py-0.5 text-xs font-medium text-warning-foreground ring-1 ring-warning/40 ring-inset">
                      <CalendarClock className="size-3.5" aria-hidden />
                      Last date {formatDate(config.closesOn)}
                    </span>
                  )}
                </p>
              )}

              {intro && (
                <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
                  {intro}
                </p>
              )}
            </div>

            {children}
          </div>
        </main>

        {/* ---- The footer, which is also a reassurance --------------------- */}
        <footer className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-5 text-xs text-muted-foreground sm:mt-auto">
          {footerLink ? (
            <Link
              href={footerLink.href}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              {footerLink.label}
            </Link>
          ) : (
            <span />
          )}
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="size-3.5 text-success-strong" aria-hidden />
            Sent to {config.schoolName} only.{' '}
            <Link href={base} className="underline-offset-4 hover:underline">
              Start again
            </Link>
          </span>
        </footer>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * One of the two doors.
 *
 * A tab and not a link: the same size, the same shape and the same weight as
 * the other one, because which of them a parent wants is not a thing the page
 * can guess. The one they are standing in is filled rather than removed — a
 * switch with one visible half is a button, and a button beside nothing does
 * not read as a choice between two places.
 *
 * `aria-current="page"` rather than a disabled control: the door you are
 * already through is still a legitimate link, and a screen reader is told which
 * one it is instead of finding one of the pair missing.
 */
function PortalDoor({
  href,
  icon: Icon,
  label,
  hint,
  here,
}: {
  href: string;
  icon: typeof Search;
  label: string;
  hint?: string;
  here: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={here ? 'page' : undefined}
      className={cn(
        'flex min-h-12 items-center gap-2 rounded-xl px-3 py-2 transition-colors sm:px-4',
        here
          ? 'bg-primary text-primary-foreground shadow-sm'
          : 'bg-card/70 text-foreground ring-1 ring-border ring-inset hover:bg-card hover:ring-primary/40',
      )}
    >
      <Icon
        className={cn('size-4 shrink-0', here ? 'opacity-90' : 'text-primary-strong')}
        aria-hidden
      />
      <span className="min-w-0">
        <span className="block text-xs leading-tight font-semibold text-balance sm:text-sm">
          {label}
        </span>
        {hint && (
          <span className="mt-0.5 block text-[0.7rem] leading-tight text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
    </Link>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The ladder across the top of the card: which step we are on, and how many
 * there are.
 *
 * The count is the point. "Step 2 of 3" is a promise that this ends, and it is
 * the single thing that most reduces abandonment on a long form — which is why
 * it is drawn even when there is only one step left to go.
 *
 * ── Two drawings of one fact ───────────────────────────────────────────────
 * On a phone the ladder was the wrong shape. Four named rungs wrap onto three
 * lines at 390px, so the first thing a parent saw was a third of a screen of
 * chrome — and they still had to read chips to learn something a sentence says
 * better. Below `sm` it is that sentence: the number, the name of the section
 * they are in, and a segmented bar showing how much of the form is behind
 * them. The rungs come back at the width where they fit on one line.
 *
 * Going back survives the change. A finished segment is a button on the phone
 * exactly as a finished rung is on a laptop, padded out to something a thumb
 * can actually hit rather than left at the six pixels it is drawn as.
 */
export function StepRail({
  steps,
  current,
  onGoTo,
}: {
  steps: { key: string; title: string }[];
  /** Zero-based. Anything at or past `steps.length` reads as finished. */
  current: number;
  /** Provided only where going back is safe — never on a submitted form. */
  onGoTo?: (index: number) => void;
}) {
  const total = steps.length;
  const done = Math.min(current, total);
  const here = steps[Math.min(current, total - 1)];

  return (
    <div>
      {/* ---- Phone ---------------------------------------------------- */}
      <div className="sm:hidden">
        <p className="eyebrow">
          {current >= total ? 'Finished' : `Step ${current + 1} of ${total}`}
        </p>
        {here && (
          <p className="mt-0.5 text-base leading-tight font-semibold tracking-tight text-balance">
            {here.title}
          </p>
        )}

        <ol className="mt-2.5 flex gap-1.5">
          {steps.map((step, index) => {
            const isDone = index < done;
            const isHere = index === current;
            const clickable = Boolean(onGoTo) && isDone;
            const Tag = clickable ? 'button' : 'span';

            return (
              <li key={step.key} className="flex-1">
                <Tag
                  {...(clickable
                    ? {
                        type: 'button' as const,
                        onClick: () => onGoTo?.(index),
                        // The segment is 6px of paint inside a 24px target.
                        // The label is what a screen reader gets instead of a
                        // button with no words in it.
                        'aria-label': `Go back to ${step.title}`,
                      }
                    : {})}
                  aria-current={isHere ? 'step' : undefined}
                  className="-my-1.5 block w-full py-1.5"
                >
                  <span
                    className={cn(
                      'block h-1.5 rounded-full transition-colors',
                      isHere && 'bg-primary',
                      isDone && 'bg-success-strong',
                      !isHere && !isDone && 'bg-muted',
                    )}
                  />
                </Tag>
              </li>
            );
          })}
        </ol>
      </div>

      {/* ---- Laptop --------------------------------------------------- */}
      <ol className="hidden flex-wrap items-center gap-x-1.5 gap-y-2 sm:flex">
        {steps.map((step, index) => {
          const isDone = index < done;
          const isHere = index === current;
          const clickable = Boolean(onGoTo) && isDone;

          const Tag = clickable ? 'button' : 'span';

          return (
            <li key={step.key} className="flex items-center gap-1.5">
              <Tag
                {...(clickable
                  ? { type: 'button' as const, onClick: () => onGoTo?.(index) }
                  : {})}
                aria-current={isHere ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-xs font-medium transition-colors',
                  isHere && 'bg-primary text-primary-foreground shadow-sm',
                  isDone && 'bg-success-subtle text-success-strong',
                  !isHere && !isDone && 'text-muted-foreground',
                  clickable && 'hover:bg-success-subtle/70',
                )}
              >
                <span
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-semibold',
                    isHere && 'bg-primary-foreground/20',
                    isDone && 'bg-success-strong text-white',
                    !isHere && !isDone && 'bg-muted',
                  )}
                  aria-hidden
                >
                  {isDone ? '✓' : index + 1}
                </span>
                {step.title}
              </Tag>

              {index < steps.length - 1 && (
                <span className="h-px w-3 bg-border sm:w-5" aria-hidden />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The buttons that end a step, kept where a thumb can reach them.
 *
 * ── Why it is stuck to the bottom ──────────────────────────────────────────
 * A section of this form is taller than a phone, often twice over. The button
 * that moves it on sat at the end of that scroll, and a parent who has answered
 * the last question they can see and finds no button does not scroll
 * hopefully — they decide the form is broken, and the office gets the
 * telephone call this portal exists to remove.
 *
 * So the bar rides the bottom of the window for as long as the form is on
 * screen, and comes to rest at the foot of the card when the parent reaches it.
 * It is never absent and never has to be hunted for.
 *
 * ── The same bar, two sizes ────────────────────────────────────────────────
 * Below `sm` the buttons are the full width of the card and 48px tall, and the
 * one that carries on is above the one that goes back — a 40px pill floating
 * beside a 360px card is a button you have to aim at, and aiming is what a
 * parent filling this in on a bus cannot do.
 *
 * ── The note ───────────────────────────────────────────────────────────────
 * One short line, above the buttons rather than beside them. "Nothing is sent
 * until the last step" is the sentence that stops somebody abandoning a form
 * half-way for fear of having half-submitted it, and beside a full-width button
 * there is nowhere for it to be.
 */
export function PortalActions({
  onBack,
  backLabel = 'Back',
  note,
  inset = 'card',
  children,
}: {
  /** Omitted on the first step, where there is nothing behind. */
  onBack?: () => void;
  backLabel?: string;
  /** A line above the buttons: what this does, or what it does not do yet. */
  note?: ReactNode;
  /**
   * Which padding the bar has to escape to reach the edge it pins itself to:
   * `card` for the shell's own `p-5 sm:p-8`, `panel` for a `p-5` section
   * sitting inside it. Getting it wrong leaves a hairline of card beside the
   * bar, which reads as a rendering fault rather than as a margin.
   */
  inset?: 'card' | 'panel';
  /** The one button that carries on. Sized by the bar, not by the caller. */
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'sticky bottom-0 z-20 border-t border-border/70 bg-card/85 pt-3.5 backdrop-blur-md',
        'pb-[max(0.875rem,env(safe-area-inset-bottom))]',
        inset === 'card'
          ? '-mx-5 -mb-5 px-5 sm:-mx-8 sm:-mb-8 sm:px-8 sm:pt-4 sm:pb-4'
          : '-mx-5 -mb-5 px-5',
      )}
    >
      {note && (
        <p className="mb-2.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">{note}</p>
      )}

      {/* Sized here rather than at each call site, because a portal button that
          is 40px on one step and 48px on the next is a form that looks assembled
          from two different screens. `data-slot` catches a `Button` and an
          `asChild` link alike. */}
      <div
        className={cn(
          'flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:gap-3',
          '[&_[data-slot=button]]:h-12 [&_[data-slot=button]]:w-full [&_[data-slot=button]]:text-base',
          'sm:[&_[data-slot=button]]:h-10 sm:[&_[data-slot=button]]:w-auto sm:[&_[data-slot=button]]:text-sm',
        )}
      >
        {onBack && (
          <Button type="button" variant="outline" size="lg" onClick={onBack}>
            <ArrowLeft className="size-4" aria-hidden />
            {backLabel}
          </Button>
        )}
        {children}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Field sizing for a form filled in with a thumb.
 *
 * The shared inputs are 36px tall, which is right on a screen driven by a
 * pointer and a row under the 44px every touch guideline asks for. Rather than
 * change them for the whole product, the portal — the one form in here whose
 * users are overwhelmingly on a phone and overwhelmingly not practised — asks
 * for taller controls on small screens and takes the product's own size back at
 * `sm`, where the pointer returns.
 *
 * Matched on `data-slot` so it reaches the input, the select and the textarea
 * without touching a checkbox, a radio or the file input on the documents
 * panel, which are not text boxes and are not sized like them.
 */
export const PORTAL_CONTROLS = cn(
  '[&_[data-slot=input]]:h-11 [&_[data-slot=select-trigger]]:h-11',
  '[&_[data-slot=select-trigger]]:text-base [&_[data-slot=textarea]]:min-h-20',
  'sm:[&_[data-slot=input]]:h-9 sm:[&_[data-slot=select-trigger]]:h-9',
  'sm:[&_[data-slot=select-trigger]]:text-sm sm:[&_[data-slot=textarea]]:min-h-16',
);

/* -------------------------------------------------------------------------- */

/**
 * Put the parent in front of the first thing that is wrong.
 *
 * Refusing to advance is only half an answer. A step is longer than a phone, so
 * the box that is wrong is very often above or below what is on screen, and the
 * parent is left with a button that does nothing and no reason given — which is
 * the same experience as a broken form and gets treated as one.
 *
 * Two frames, not none: `trigger()` resolves as soon as validation has run, and
 * React has not yet painted the `aria-invalid` this looks for. One frame gets
 * the commit, the second gets the layout it produced.
 *
 * `preventScroll` on the focus because the smooth scroll is already on its way;
 * letting focus scroll as well lands the field hard against the top of the
 * window and cancels the animation half-done.
 */
export function revealFirstProblem(scope?: HTMLElement | null) {
  if (typeof window === 'undefined') return;

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const root: ParentNode = scope ?? document;
      const field = root.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (!field) return;

      field.scrollIntoView({ behavior: 'smooth', block: 'center' });
      field.focus({ preventScroll: true });
    });
  });
}
