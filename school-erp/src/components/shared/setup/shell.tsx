'use client';

import { Loader2, type AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/**
 * The furniture a setup screen is built from.
 *
 * Admission setup is seven separate decisions on one page, and before this file
 * each of them drew its own card header, its own switch row and its own save
 * button. Seven near-copies is how a page ends up with four different ways of
 * saying "on" — so the shapes live here once and every card on the screen is
 * assembled from them.
 *
 * It moved out of `features/admission` when Students grew the same seven-step
 * treatment: none of these shapes knows what an admission is, and two modules
 * drawing their own "card with an icon, a sentence and a save row" is how the
 * app ends up with two visual languages for the same act.
 */

const TONES = {
  primary: 'bg-primary-subtle text-primary-subtle-foreground',
  info: 'bg-info-subtle text-info-strong',
  warning: 'bg-warning-subtle text-warning-foreground',
  success: 'bg-success-subtle text-success-strong',
  muted: 'bg-muted text-muted-foreground',
} as const;

export type SetupTone = keyof typeof TONES;

/** A settings card: icon, plain title, one line of help, content, save row. */
export function SetupCard({
  icon: Icon,
  title,
  description,
  tone = 'primary',
  badge,
  children,
  footer,
  className,
}: {
  icon: AppIcon;
  title: string;
  description: ReactNode;
  tone?: SetupTone;
  badge?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader className="border-b">
        <div className="flex items-start gap-3">
          <span
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-lg',
              TONES[tone],
            )}
            aria-hidden
          >
            <Icon className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {title}
              {badge}
            </CardTitle>
            <CardDescription className="max-w-2xl leading-relaxed">{description}</CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">{children}</CardContent>

      {footer && <CardFooter className="border-t">{footer}</CardFooter>}
    </Card>
  );
}

/**
 * The save row, identical on every card.
 *
 * The button is disabled until something has actually changed, so "Save" being
 * available is itself the signal that there is something to save — and the line
 * beside it changes with the state rather than repeating the button.
 */
export function SaveRow({
  onSave,
  formId,
  dirty,
  pending,
  label = 'Save changes',
  hint,
}: {
  onSave?: () => void;
  /**
   * Submits the `<form>` with this id instead of calling `onSave`.
   *
   * The portal card is a react-hook-form, and its save button sits in the card
   * footer — outside the `<form>` element, which stops at the end of the card
   * body. `form="…"` is how a button reaches its form from elsewhere in the
   * document, and it keeps the footer identical on all six cards rather than
   * one of them growing a save button in a different place.
   */
  formId?: string;
  dirty: boolean;
  pending: boolean;
  label?: string;
  /** Shown once there are changes — what saving will and will not do. */
  hint?: ReactNode;
}) {
  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2">
      <Button
        type={formId ? 'submit' : 'button'}
        form={formId}
        onClick={formId ? undefined : onSave}
        disabled={!dirty || pending}
      >
        {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
        {label}
      </Button>
      <p className="text-xs text-muted-foreground">
        {pending ? 'Saving…' : dirty ? (hint ?? 'You have unsaved changes.') : 'Everything is saved.'}
      </p>
    </div>
  );
}

/** A section heading inside a card, for cards that hold more than one subject. */
export function SetupSection({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('space-y-3', className)}>
      <div className="space-y-0.5">
        <h3 className="eyebrow">{title}</h3>
        {description && (
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}

/** One switch and the sentence that explains it. Used in lists and on its own. */
export function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
  icon: Icon,
  badge,
  highlight = false,
  className,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  icon?: AppIcon;
  badge?: ReactNode;
  /** Tints the row when on — for the one switch a card is really about. */
  highlight?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-start gap-3 p-3.5 transition-colors',
        highlight && 'rounded-lg border',
        highlight && checked && 'border-primary/40 bg-primary-subtle/40',
        className,
      )}
    >
      {Icon && (
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors',
            checked ? 'bg-primary-subtle text-primary-strong' : 'bg-muted text-muted-foreground',
          )}
          aria-hidden
        >
          <Icon className="size-4.5" />
        </span>
      )}

      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {label}
          {badge}
        </p>
        {description && (
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
        )}
      </div>

      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={label}
        className="mt-0.5 shrink-0"
      />
    </div>
  );
}

/** A boxed note — the thing a reader needs to know before touching the switch. */
export function Callout({
  tone = 'info',
  icon: Icon,
  children,
  className,
}: {
  tone?: 'info' | 'warning' | 'muted';
  icon?: AppIcon;
  children: ReactNode;
  className?: string;
}) {
  const tones = {
    info: 'border-info/30 bg-info-subtle/50 text-foreground',
    warning: 'border-warning/40 bg-warning-subtle/60 text-foreground',
    muted: 'border-border bg-muted/40 text-muted-foreground',
  } as const;

  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-lg border p-3 text-xs leading-relaxed',
        tones[tone],
        className,
      )}
    >
      {Icon && <Icon className="mt-px size-4 shrink-0 opacity-80" aria-hidden />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
