'use client';

import { useEffect, useRef, useState } from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';

/**
 * A half-filled form that survives the page being reloaded.
 *
 * ── Why this is not a nicety ───────────────────────────────────────────────
 * The form is filled in on a phone, by somebody who is also doing something
 * else. A call arrives, the browser reclaims the tab, the keyboard closes the
 * page — and the twelve answers already typed are gone. What the school sees is
 * an abandoned enquiry; what happened is an interruption.
 *
 * ── Where it is kept, and why not a cookie or the server ───────────────────
 * `localStorage`, keyed on the school and the form. Not a cookie: a cookie is
 * sent to the server on every request, and a half-typed address has no business
 * travelling anywhere. Not the server: there is no account to attach a draft
 * to, and inventing one — a row for every stranger who starts typing — is a
 * table of abandoned children's names that nobody ever deletes.
 *
 * ── What is deliberately NOT kept ──────────────────────────────────────────
 * Nothing is written until the parent has actually typed something, and the
 * draft is cleared the moment the form is submitted. A shared phone at a common
 * service centre is the ordinary case for this product, and a draft left behind
 * after a successful submission is the previous family's details prefilled into
 * the next family's form.
 *
 * The draft also expires. A week is long enough to come back to a form on a
 * Saturday and short enough that a browser is not carrying a child's date of
 * birth around for a year.
 */

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Written and read as one object so a partial write cannot half-restore. */
interface Draft<TValues> {
  savedAt: number;
  values: TValues;
}

export interface DraftState {
  /** True once values from a previous visit have been put back on the form. */
  restored: boolean;
  /** Forget the draft — called on submit, and when the parent says start again. */
  clear: () => void;
  /** When the restored draft was written, for the "picked up where you left off" line. */
  savedAt: Date | null;
}

export function useFormDraft<TValues extends FieldValues>(
  key: string | null,
  form: UseFormReturn<TValues>,
  /**
   * Keys never written to the draft. The apply form has none; the finish-later
   * form has the reference and the phone, which identify a record and are
   * already in the page that opened it.
   */
  omit: readonly string[] = [],
): DraftState {
  const [restored, setRestored] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // Set as soon as the draft has been read, so the save effect below cannot
  // write an empty form over a good draft during the first render.
  const ready = useRef(false);

  /* ---- Restore, once, after mount ------------------------------------- */
  //
  // `set-state-in-effect` is disabled deliberately, not worked around. The rule
  // is right about the usual case — state derived from props does not belong in
  // an effect — and this is the exception it names: a read from an external
  // store, `localStorage`, which does not exist on the server.
  //
  // It cannot move into render or into a lazy `useState` initialiser, because
  // both run during SSR where `window` is absent, and a value that differs
  // between the server's HTML and the client's first render is a hydration
  // mismatch. So it happens once, after mount, and the one render it costs is
  // the price of the form coming back at all.
  //
  useEffect(() => {
    if (!key) return;

    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const draft = JSON.parse(raw) as Draft<TValues>;
        const age = Date.now() - (draft.savedAt ?? 0);

        if (age >= 0 && age < MAX_AGE_MS && draft.values) {
          // `reset` rather than a loop of `setValue`: the second re-renders once
          // per field, which on a form of thirty inputs is visible as a stutter.
          form.reset({ ...form.getValues(), ...draft.values }, { keepDefaultValues: true });
          // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
          setRestored(true);
          setSavedAt(new Date(draft.savedAt));
        } else {
          window.localStorage.removeItem(key);
        }
      }
    } catch {
      // A draft that will not parse is a draft from an older version of this
      // form. Dropping it silently is right: there is nothing the parent could
      // do about it, and a warning about storage is not what they came for.
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* storage disabled entirely — nothing to clean up */
      }
    }

    ready.current = true;
    // `form` is stable for the life of the component; re-running this on every
    // render would restore the draft over what the parent has just typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /* ---- Save, as they type --------------------------------------------- */
  useEffect(() => {
    if (!key) return;

    const subscription = form.watch((values) => {
      if (!ready.current) return;

      const kept = Object.fromEntries(
        Object.entries(values as Record<string, unknown>).filter(
          ([field]) => !omit.includes(field),
        ),
      );

      // Nothing typed yet: an empty draft is not worth a storage write, and
      // writing one on mount would resurrect a form the parent had cleared.
      if (!hasAnswer(kept)) return;

      try {
        window.localStorage.setItem(
          key,
          JSON.stringify({ savedAt: Date.now(), values: kept } satisfies Draft<unknown>),
        );
      } catch {
        // Private browsing, or a full quota. The form still works; it simply
        // stops being recoverable, which is exactly where it was before.
      }
    });

    return () => subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function clear() {
    setRestored(false);
    setSavedAt(null);
    if (!key) return;
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* storage disabled — there was never a draft to remove */
    }
  }

  return { restored, clear, savedAt };
}

/**
 * Whether anything has actually been answered.
 *
 * `false` and `0` count — an unticked box that was deliberately unticked and a
 * zero somebody typed are both answers. Only absent values and empty strings
 * are not, and an object (the custom-field bag) is judged by its contents
 * rather than by existing, which it always does.
 */
function hasAnswer(values: Record<string, unknown>): boolean {
  return Object.values(values).some((value) => {
    if (value === undefined || value === null) return false;
    if (typeof value === 'string') return value.trim() !== '';
    if (typeof value === 'object') return hasAnswer(value as Record<string, unknown>);
    return true;
  });
}

/**
 * The key one school's form is cached under.
 *
 * The school id is in it because a phone at a common service centre fills in
 * forms for several schools in an afternoon, and one school's half-typed
 * address must not appear on another's form. The version suffix is what lets a
 * future change to the form's shape invalidate every draft at once rather than
 * restoring answers into fields that have moved.
 */
export function draftKey(schoolId: string, form: 'apply' | 'continue'): string {
  return `admission-portal:v1:${form}:${schoolId}`;
}
