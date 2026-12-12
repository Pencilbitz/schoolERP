'use client';

import {
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheckBig,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Sparkles,
  UserRound,
  UserRoundCog,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { DESIGNATION_GROUPS, OTHER_DESIGNATION } from '@/features/marketing/designations';

import { CONTACT_EMAIL } from './contact';

/**
 * "Book a demo", as a form that records the enquiry on the server.
 *
 * ── Why this is the one client component on the page ──────────────────────
 * `(marketing)` ships no JavaScript anywhere else, and that is deliberate — it
 * is the one page a stranger loads cold. This breaks the rule knowingly and as
 * narrowly as possible: the trigger, the dialog and the form are a single
 * island, and every other section of the landing page stays a server component.
 *
 * ── ⚠️ This used to hand the enquiry to WhatsApp. It no longer does ───────
 * The button composed a `wa.me` link and opened it, which meant the enquiry was
 * only ever a message somebody still had to press send on — and an enquirer who
 * closed that tab had made no contact at all while believing they had. The form
 * now posts to `/api/enquiry` and that write IS the submission: the button says
 * "Submit", it waits for the server, and it says so plainly if the save failed.
 *
 * Nothing here opens WhatsApp any more, and nothing should be added back that
 * does. The footer of the site still carries a bare `wa.me` link for somebody
 * who would rather just message the number, which is a different thing: that is
 * a channel offered, not an enquiry pretending to have been filed.
 *
 * ── Why the failure is shown rather than swallowed ────────────────────────
 * It was best-effort while WhatsApp was the real route — a failed save cost
 * nothing because the message still got composed. With the hand-off gone the
 * save is the only record there is, so a silent failure would be the exact
 * disappearance this form was changed to prevent. The dialog therefore stays
 * open on an error with everything the enquirer typed still in it, and offers
 * the mail address as a way round us.
 *
 * ── Why `<dialog>` and not the app's Radix dialog ─────────────────────────
 * Because the native element already is a modal: `showModal()` gives focus
 * containment, Escape, inertness of the page behind it and a `::backdrop`, with
 * no library. Importing the app's dialog would pull the Radix runtime onto the
 * one page whose whole argument is that it does not carry one.
 *
 * The same reasoning governs the controls inside it. The role picker is a
 * native `<select>` with `<optgroup>`s rather than a styled listbox: on a phone
 * — which is what the screenshot of this dialog was taken on — the native
 * control opens the platform's own wheel, which is both faster to use and
 * impossible to get wrong, and it costs nothing to download.
 */

/** A field's leading glyph and how wide it sits in the two-column body. */
interface Field {
  name: string;
  label: string;
  placeholder: string;
  icon: LucideIcon;
  required: boolean;
  /** Full-width on the `sm` grid. Short answers pair up; addresses do not. */
  wide?: boolean;
  type?: string;
  autoComplete?: string;
  inputMode?: 'tel' | 'email';
}

/**
 * What a demo enquiry asks for, in the order the dialog asks it.
 *
 * The role is NOT in here — it is a `<select>` and renders separately, between
 * the name and the phone number. Its position in the sequence is the point:
 * who you are follows your name, and both come before how to reach you.
 */
const FIELDS: readonly Field[] = [
  {
    name: 'school',
    label: 'School name',
    placeholder: 'Greenwood International School',
    icon: Building2,
    required: true,
    wide: true,
    autoComplete: 'organization',
  },
  {
    name: 'person',
    label: 'Your name',
    placeholder: "Enter your name",
    icon: UserRound,
    required: true,
    autoComplete: 'name',
  },
  {
    name: 'phone',
    label: 'Phone number',
    placeholder: '98765 43210',
    icon: Phone,
    required: true,
    type: 'tel',
    autoComplete: 'tel',
    inputMode: 'tel',
  },
  {
    name: 'email',
    label: 'Email',
    placeholder: 'Optional',
    icon: Mail,
    required: false,
    type: 'email',
    autoComplete: 'email',
    inputMode: 'email',
  },
  {
    name: 'address',
    label: 'Address',
    placeholder: "Enter your town and district",
    icon: MapPin,
    required: true,
    wide: true,
    autoComplete: 'street-address',
  },
];

/** The one input shape, so seven fields cannot drift into seven of them. */
const CONTROL_CLASS =
  'w-full rounded-xl border border-slate-900/10 bg-white py-2.5 pr-3.5 pl-10 text-sm text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition placeholder:text-slate-400 hover:border-slate-900/20 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15 focus:outline-none';

/**
 * What the dialog is doing right now.
 *
 * Four states and not a boolean, because "nothing has happened yet" and "it
 * worked" need different screens, and "it failed" needs the form still on the
 * page with the answers in it. `saving` exists to disable the button: this is
 * the one write on the site with no session behind it, so a double-click is a
 * duplicate lead in the bucket that somebody then rings twice.
 */
type Status = 'idle' | 'saving' | 'error' | 'done';

export function WalkthroughButton({ className }: { className?: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formId = useId();
  const [opened, setOpened] = useState(false);

  /*
    The chosen role is held in state for ONE reason: "Other" reveals a free-text
    box beside it. Everything else in this form is uncontrolled and read out of
    `FormData` at submit, which is what keeps the island small — this is the
    single answer whose value changes what is on the screen.
  */
  const [designation, setDesignation] = useState('');
  const other = designation === OTHER_DESIGNATION;

  const [status, setStatus] = useState<Status>('idle');
  const saving = status === 'saving';
  const done = status === 'done';

  /*
    Opening takes two steps, and they cannot be collapsed into one.

    `showModal()` is the only thing that makes a dialog MODAL — rendering it
    with the `open` attribute instead produces the same markup with no
    backdrop, no focus containment and no Escape. But it has to be called on a
    mounted element, and the dialog is not mounted until `opened` flips. Calling
    it straight after `setOpened(true)` in the same handler finds
    `dialogRef.current` still `null`, and the dialog mounts CLOSED: present in
    the DOM, seven inputs and all, and invisible.

    So the state change requests the dialog and this effect opens it on the
    render where it exists.
  */
  useEffect(() => {
    if (opened) dialogRef.current?.showModal();
  }, [opened]);

  function open() {
    setOpened(true);
  }

  function close() {
    dialogRef.current?.close();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(
      [...data.entries()].map(([key, value]) => [key, String(value)]),
    );

    /*
      "Other" is a prompt, not an answer. What the enquirer typed beside it is
      the designation, and the literal word "Other" is only kept as a fallback
      for somebody who picked it and left the box empty — which is possible,
      because that box cannot be `required` without trapping anybody who selects
      Other, changes their mind and picks a real role while the empty box is
      still mounted. The scratch field never reaches the server.
    */
    if (values.designation === OTHER_DESIGNATION) {
      values.designation = values.designationOther?.trim() || OTHER_DESIGNATION;
    }
    delete values.designationOther;

    setStatus('saving');

    /*
      The save is the submission now, so its outcome decides what the enquirer
      sees. Both arms of this matter:

      - A thrown `fetch` is offline, a blocked request, or DNS — the request
        never reached us.
      - A completed `fetch` with a bad status is the route refusing the body
        (422 on a field the browser let through) or failing to write (500).

      Neither may be treated as a submission. `ok` is checked explicitly
      because `fetch` only rejects on a network failure: a 500 arrives as a
      perfectly resolved promise, and forgetting that is how a form shows a
      tick for a lead that was never stored.
    */
    try {
      const response = await fetch('/api/enquiry', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(values),
      });

      setStatus(response.ok ? 'done' : 'error');
    } catch {
      setStatus('error');
    }
  }

  return (
    <>
      <button type="button" onClick={open} className={className}>
        Book a demo
        <ArrowRight aria-hidden className="size-4" />
      </button>

      {/*
        The dialog is only mounted once it has been opened. It holds seven
        inputs and renders nothing until somebody asks for it, so keeping it out
        of the first paint keeps the landing page's initial HTML the size it was.
      */}
      {opened ? (
        <dialog
          ref={dialogRef}
          aria-labelledby={`${formId}-title`}
          /*
            Unmounting is the reset. The dialog's own state — every uncontrolled
            input — dies with it, and these two live a level up, so they have to
            be put back by hand: without this, somebody who submits, closes and
            opens the dialog again is shown the confirmation for the enquiry
            they already made rather than an empty form.
          */
          onClose={() => {
            setOpened(false);
            setStatus('idle');
            setDesignation('');
          }}
          /*
            A click on the dialog ELEMENT is a click on the backdrop: the
            backdrop is painted by the element itself, and anything inside is a
            click on a child. Comparing the target to the element is therefore
            the whole test — no ref juggling, no measuring where the pointer
            landed.
          */
          onClick={(event) => {
            if (event.target === dialogRef.current) close();
          }}
          /*
            `m-auto` is NOT redundant. A modal `<dialog>` is centred by the UA
            stylesheet with `position: absolute; inset: 0; margin: auto` — and
            Tailwind's preflight zeroes margins across the board, which takes
            the `auto` with it and drops the dialog into the top-left corner of
            the viewport. This puts it back.

            `overflow-hidden` is load-bearing too: the header is a gradient that
            runs to the element's edge, and without it the colour squares off
            the two top corners the radius just rounded.
          */
          className="m-auto w-[min(42rem,calc(100vw-1.5rem))] overflow-hidden rounded-3xl border border-slate-900/[0.08] bg-white p-0 text-slate-900 shadow-[0_50px_140px_-40px_rgba(15,23,42,0.5)] backdrop:bg-slate-900/50 backdrop:backdrop-blur-sm"
        >
          {/*
            A flex column with the cap on it, and only the middle scrolls. The
            whole form used to be one scrolling box, which on a phone meant the
            heading left the screen as soon as you reached the third field and
            the button was never visible until you got to the end — so the thing
            that tells you what you are filling in and the thing that submits it
            were both reachable only by scrolling. Pinning both is what makes a
            seven-field form feel short.
          */}
          <form onSubmit={submit} className="flex max-h-[88dvh] flex-col">
            <header className="relative shrink-0 overflow-hidden bg-gradient-to-br from-emerald-600 via-emerald-600 to-teal-600 px-6 py-6 text-white sm:px-8">
              {/* Two soft lights over the gradient, so the band has depth rather
                  than reading as a flat block of brand colour. Purely decorative
                  and therefore inert to the pointer and to assistive tech. */}
              <div
                aria-hidden
                className="pointer-events-none absolute -top-16 -right-10 size-48 rounded-full bg-white/15 blur-2xl"
              />
              <div
                aria-hidden
                className="pointer-events-none absolute -bottom-20 -left-12 size-44 rounded-full bg-teal-300/20 blur-2xl"
              />

              <div className="relative flex items-start justify-between gap-4">
                <div>
                  <p className="flex items-center gap-2 text-[11px] font-medium tracking-[0.14em] text-emerald-50/90 uppercase">
                    <Sparkles aria-hidden className="size-3.5" />
                    See how SchoolRadar works
                  </p>
                  <h2
                    id={`${formId}-title`}
                    className="mt-2 text-2xl font-semibold tracking-tight"
                  >
                    Book a demo
                  </h2>
                  <p className="mt-2 max-w-sm text-sm leading-relaxed text-emerald-50/90">
                    {done
                      ? "We have your request."
                      : "Fill in your details. We will call you. We can then choose a time to show you how the site works."}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={close}
                  aria-label="Close"
                  className="-m-1 shrink-0 rounded-full border border-white/25 bg-white/10 p-2 text-white transition hover:bg-white/20"
                >
                  <X aria-hidden className="size-4" />
                </button>
              </div>
            </header>

            {/*
              The body scrolls; `min-h-0` is what allows it to. A flex child's
              default `min-height: auto` refuses to shrink below its content, so
              without it the form grows past `max-h-[88dvh]`, the header and the
              footer leave the viewport, and the overflow never engages.
            */}
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8">
              {/*
                The fields are REPLACED on success rather than hidden behind an
                overlay or left sitting under a banner. A form still on screen
                reads as a form still to be sent, and the one thing this screen
                has to say without ambiguity is that there is nothing further to
                do — that is the whole reason the WhatsApp hand-off went.
              */}
              {done ? (
                <Saved />
              ) : (
                <>
                  {/*
                    The error sits ABOVE the fields, not beside the button. It
                    is the first thing on a screen that has just scrolled itself
                    back to the top, and it has to be read before the button is
                    pressed a second time.
                  */}
                  {status === 'error' ? <SaveFailed /> : null}

                  <div className="grid gap-4 sm:grid-cols-2">
                    {FIELDS.map((field) => (
                      <FieldBox
                        key={field.name}
                        id={`${formId}-${field.name}`}
                        field={field}
                        /*
                          The role picker is spliced in after the name rather than
                          listed in `FIELDS`, because it is a different control. The
                          sequence — name, role, phone — is the thing being
                          preserved, and it is easier to read here than encoded as a
                          sort key.
                        */
                        after={
                          field.name === 'person' ? (
                            <RoleField
                              formId={formId}
                              value={designation}
                              onChange={setDesignation}
                              other={other}
                            />
                          ) : null
                        }
                      />
                    ))}

                    <Labelled
                      htmlFor={`${formId}-remark`}
                      label="Remark"
                      icon={MessageSquare}
                      className="sm:col-span-2"
                    >
                      <textarea
                        id={`${formId}-remark`}
                        name="remark"
                        rows={3}
                        placeholder="Number of students, tools you need and a good time to call"
                        className={`${CONTROL_CLASS} resize-y pt-2.5`}
                      />
                    </Labelled>
                  </div>
                </>
              )}
            </div>

            <footer className="shrink-0 border-t border-slate-900/[0.06] bg-slate-50/80 px-6 py-5 sm:px-8">
              {/*
                One button in two jobs: it submits the form, and once there is
                nothing left to submit it becomes the way out. The `type` is
                what switches — a `button` inside a form does nothing on click
                unless it is told to, so the handler is all that runs.
              */}
              <button
                type={done ? 'button' : 'submit'}
                onClick={done ? close : undefined}
                /*
                  Disabled only while the request is in flight. This is the one
                  write on the site with no session behind it and no id to
                  de-duplicate on, so a second click during those few hundred
                  milliseconds is a second lead in the bucket and a second phone
                  call to somebody who asked once.
                */
                disabled={saving}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 px-6 py-3.5 text-sm font-semibold text-white shadow-[0_16px_36px_-14px_rgba(5,150,105,0.9)] transition hover:from-emerald-500 hover:to-teal-500 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:from-emerald-600 disabled:hover:to-teal-600"
              >
                {saving ? (
                  <Loader2 aria-hidden className="size-4 animate-spin" />
                ) : (
                  <Check aria-hidden className="size-4" />
                )}
                {saving ? 'Saving…' : done ? 'Close' : 'Submit'}
              </button>

              <p className="mt-3 text-center text-xs leading-relaxed text-slate-500">
                {done
                  ? "We will call or message you soon."
                  : "Only our team can see the details you share here."}
              </p>
            </footer>
          </form>
        </dialog>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* The pieces one field is made of                                             */
/* -------------------------------------------------------------------------- */

/**
 * A label, its glyph, and the control under it.
 *
 * The glyph sits INSIDE the control rather than beside the label, which is why
 * every control in this dialog carries `pl-10`: an icon in the label line and a
 * second one in the box is two visual anchors for one question. The wrapper is
 * `relative` so the absolutely-placed glyph has something to sit against.
 */
function Labelled({
  htmlFor,
  label,
  icon: Icon,
  optional,
  className,
  children,
}: {
  htmlFor: string;
  label: string;
  icon: LucideIcon;
  optional?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label
        htmlFor={htmlFor}
        className="block text-[11px] font-semibold tracking-[0.08em] text-slate-600 uppercase"
      >
        {label}
        {optional ? (
          <span className="ml-2 text-[0.7rem] font-normal tracking-normal text-slate-400 normal-case">
            optional
          </span>
        ) : null}
      </label>

      <div className="relative mt-2">
        <Icon
          aria-hidden
          className="pointer-events-none absolute top-3 left-3.5 size-4 text-slate-400"
        />
        {children}
      </div>
    </div>
  );
}

/** One plain text input, plus anything that has to follow it in the grid. */
function FieldBox({
  id,
  field,
  after,
}: {
  id: string;
  field: Field;
  after?: React.ReactNode;
}) {
  return (
    <>
      <Labelled
        htmlFor={id}
        label={field.label}
        icon={field.icon}
        optional={!field.required}
        className={field.wide ? 'sm:col-span-2' : undefined}
      >
        <input
          id={id}
          name={field.name}
          type={field.type ?? 'text'}
          required={field.required}
          placeholder={field.placeholder}
          autoComplete={field.autoComplete}
          inputMode={field.inputMode}
          className={CONTROL_CLASS}
        />
      </Labelled>
      {after}
    </>
  );
}

/**
 * Who the enquirer is at the school.
 *
 * ── Why the list is closed ────────────────────────────────────────────────
 * See `features/marketing/designations.ts`. In short: a free-text role column
 * cannot be sorted, and this one is read in a spreadsheet.
 *
 * ── Why "Other" reveals a box instead of just being saved ─────────────────
 * Because "Other" on its own is the least useful answer on the form — it says
 * the list was wrong and nothing else. The box costs one line of state and
 * turns a dead value into the words the enquirer would have typed anyway.
 */
function RoleField({
  formId,
  value,
  onChange,
  other,
}: {
  formId: string;
  value: string;
  onChange: (next: string) => void;
  other: boolean;
}) {
  return (
    <>
      <Labelled htmlFor={`${formId}-designation`} label="Your role" icon={UserRoundCog}>
        {/*
          `appearance-none` strips the platform arrow so the chevron below can
          match the rest of the dialog — and `pr-10` is what keeps a long option
          like "Headmaster / Headmistress" from running underneath it.
        */}
        <select
          id={`${formId}-designation`}
          name="designation"
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={`${CONTROL_CLASS} appearance-none pr-10 ${value ? '' : 'text-slate-400'}`}
        >
          {/*
            Disabled, so it cannot be chosen back; `value=""` so `required`
            counts it as empty and the browser refuses the submit with its own
            message rather than saving "Select your role" as somebody's job.
          */}
          <option value="" disabled>
            Select your role
          </option>
          {DESIGNATION_GROUPS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <ChevronDown
          aria-hidden
          className="pointer-events-none absolute top-3 right-3.5 size-4 text-slate-400"
        />
      </Labelled>

      {other ? (
        <Labelled
          htmlFor={`${formId}-designation-other`}
          label="Tell us your role"
          icon={UserRoundCog}
          className="sm:col-span-2"
        >
          <input
            id={`${formId}-designation-other`}
            name="designationOther"
            /* Deliberately NOT `required` — see the note at the submit handler. */
            placeholder="Correspondent, trustee, coordinator…"
            maxLength={120}
            autoFocus
            className={CONTROL_CLASS}
          />
        </Labelled>
      ) : null}
    </>
  );
}

/**
 * What stands where the form was, once the enquiry is stored.
 *
 * `role="status"` because this replaces the content of an open dialog without
 * moving focus — a sighted reader sees the swap, and without the live region a
 * screen-reader user presses Submit and is told nothing at all.
 */
function Saved() {
  return (
    <div role="status" className="py-6 text-center">
      <span className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60">
        <CircleCheckBig aria-hidden className="size-7" />
      </span>

      <h3 className="mt-5 text-lg font-semibold tracking-tight text-slate-900">
        Thank you. We have your request.
      </h3>

      <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-600">
        {`Our team will call you to choose a time.`}
      </p>
    </div>
  );
}

/**
 * Said when the save did not happen.
 *
 * It offers the mail address rather than only apologising, because this panel
 * is shown to somebody who has just typed seven answers and has no other way to
 * reach us from this page — and a failure with no way round it is how an
 * interested school becomes one that went elsewhere.
 *
 * `assertive` and not `polite`: the submit they just made did not happen, and
 * waiting for a pause in the output to mention it invites a second press.
 */
function SaveFailed() {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="mb-5 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/70 px-4 py-3.5 text-sm text-rose-900"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-rose-600" />
      <p className="leading-relaxed">
        {'We could not save your request. Try Submit again or email '}
        <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold underline underline-offset-2">
          {CONTACT_EMAIL}
        </a>
        {' for help.'}
      </p>
    </div>
  );
}
