'use client';

/*
 * `'use client'` is new here, and it is a correction rather than a change of
 * behaviour.
 *
 * This module has always been browser-only: it calls `toast` and sets errors on
 * a react-hook-form instance, and every one of its importers is already a
 * `'use client'` module. Without the directive, G2.2 reads it as a server module
 * and is right to: a server component that imported it would receive a client
 * REFERENCE for the notice renderer rather than the function, which fails at
 * call time with no type error to warn anybody
 * ([[use-client-const-export-is-a-reference]]).
 */

import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';

import { notifyActionFailure, type NotifyOptions } from '@/components/feedback/notice';
import type { ActionResult } from '@/lib/actions/types';

/**
 * The two funnels every form and row menu already calls — which is why the
 * richer failure popup landed here rather than at 240 call sites.
 *
 * A failure arrives carrying its `kind` and, when something was logged, its
 * reference (see `lib/actions/types`). `notifyActionFailure` turns those into a
 * titled notice that says whether anything was saved and what to do next, in
 * staff words on a staff route and family words in the portal.
 * Added 2026-09-29.
 */


export type ResultOptions = { successMessage?: string } & Pick<NotifyOptions, 'onRetry' | 'title'>;

export function handleActionResult<TValues extends FieldValues, TData>(
  formOrResult: UseFormReturn<TValues> | ActionResult<TData>,
  resultOrOptions?: ActionResult<TData> | ResultOptions,
  optionsObj: ResultOptions = {},
): TData | undefined {
  let form: UseFormReturn<TValues> | undefined;
  let result: ActionResult<TData>;
  let options: ResultOptions = optionsObj;

  if (formOrResult && typeof formOrResult === 'object' && 'ok' in formOrResult) {
    // 2-arg signature: handleActionResult(result, options)
    result = formOrResult as ActionResult<TData>;
    options = (resultOrOptions as ResultOptions) ?? {};
  } else {
    // 3-arg signature: handleActionResult(form, result, options)
    form = formOrResult as UseFormReturn<TValues>;
    result = resultOrOptions as ActionResult<TData>;
  }

  if (!result) {
    notifyActionFailure({ kind: 'unknown' });
    return undefined;
  }

  if (result.ok) {
    if (options.successMessage) toast.success(options.successMessage);
    return result.data;
  }

  if (result.fieldErrors && form) {
    for (const [field, messages] of Object.entries(result.fieldErrors)) {
      if (messages?.length) {
        form.setError(field as Path<TValues>, { type: 'server', message: messages[0] });
      }
    }
  }

  notifyActionFailure(
    // With a form in hand the fields are already marked, so the notice keeps
    // the action's own summary sentence. Without one, the field messages ARE
    // the only place the detail can go.
    {
      error: result.error || joinFieldErrors(result.fieldErrors) || '',
      fieldErrors: result.fieldErrors,
      kind: result.kind,
      reference: result.reference,
    },
    { onRetry: options.onRetry, title: options.title },
  );
  return undefined;
}

/** Same contract for actions invoked outside a form (row menus, bulk actions). */
export function toastResult<TData>(
  result: ActionResult<TData> | undefined | null,
  successMessage?: string,
  options: Pick<NotifyOptions, 'onRetry' | 'title'> = {},
): TData | undefined {
  if (!result) {
    // No result at all: the action never returned. That is a transport failure —
    // a dropped connection or an action that threw outside its own try — and
    // `unknown` is the notice that says "nothing was saved" without guessing.
    notifyActionFailure({ kind: 'unknown' }, options);
    return undefined;
  }

  if (result.ok) {
    if (successMessage) toast.success(successMessage);
    return result.data;
  }

  notifyActionFailure(
    {
      error: result.error || joinFieldErrors(result.fieldErrors) || '',
      fieldErrors: result.fieldErrors,
      kind: result.kind,
      reference: result.reference,
    },
    options,
  );
  return undefined;
}

function joinFieldErrors(fieldErrors?: Record<string, string[]>): string {
  if (!fieldErrors) return '';
  return Object.values(fieldErrors).flat().filter(Boolean).join('. ');
}

/** Strips '' to null so optional text inputs don't write empty strings. */
export function emptyToNull<T extends Record<string, unknown>>(values: T): T {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value === '' ? null : value]),
  ) as T;
}
