'use client';

import { FEE_RAIL, FEE_TILE, FEE_WASH } from '@/features/fees/colour';
import type { FeeColour } from '@/types/database';
import {
  CheckCircle2,
  Eye,
  Info,
  Loader2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * The five pieces every tab on this screen repeats.
 *
 * ── The lede ──────────────────────────────────────────────────────────────
 * Each tab opened straight onto a card called "How this school takes money"
 * with no statement of what the tab as a whole is for. The tab strip's hint
 * line does some of that work, but it is six words and it disappears on a
 * narrow screen — and the person who needs it most is the one who arrived here
 * from a search result rather than by clicking the tab.
 *
 * ── The note ──────────────────────────────────────────────────────────────
 * Four files were hand-rolling the same coloured callout with the same border,
 * background and icon spacing, in four slightly different ways. One component
 * with four tones keeps them identical, and gives the tone a name at the call
 * site so a reader can tell "be careful" from "here is where that lives".
 *
 * ── The footer ────────────────────────────────────────────────────────────
 * Three forms had three hand-rolled save rows, and none of them told the user
 * whether there was anything to save. A settings screen with a permanently
 * enabled Save button teaches people to press it on the way out "just in case",
 * which is how a school ends up with an audit-log entry for every visit.
 *
 * It sticks to the bottom of the window. These tabs are long — a person who
 * flips a switch in the first card had to scroll past five more to find the
 * button, and the commonest way to lose a setting is to leave without pressing
 * it. Sticky, the answer to "did that save?" is always on screen.
 *
 * ── The card and the rule list ────────────────────────────────────────────
 * See `SettingsCard` and `SettingsRules` below. Between them they are the whole
 * visual grammar of this screen: a card is a decision, the rules inside it are
 * the switches that decision is made of.
 *
 * The read-only state is stated rather than implied. Every field on a tab a
 * viewer cannot edit is greyed, which on its own reads as "this is broken" or
 * "wait for it to load" — the one thing it does not read as is "your role does
 * not include this".
 */
export function SettingsLede({
  icon: Icon,
  title,
  canEdit,
  children,
}: {
  icon: LucideIcon;
  title: string;
  canEdit: boolean;
  children: React.ReactNode;
}) {
  return (
    // `--surface` is the token for an inset panel. The lede is not a card — it
    // introduces the cards — so it takes the second surface rather than the
    // card colour, and reads as the page speaking rather than as another rule.
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="flex items-start gap-3.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground">
          <Icon className="size-4.5" aria-hidden />
        </span>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          <p className="text-sm text-pretty text-muted-foreground">{children}</p>
        </div>
      </div>

      {!canEdit && (
        <p className="mt-3 flex items-start gap-2 rounded-md border border-border bg-card p-2.5 text-xs font-medium text-muted-foreground">
          <Eye className="mt-px size-3.5 shrink-0" aria-hidden />
          You can read these settings, but not change them. Either your role does not include
          editing Fees, or this academic year is closed.
        </p>
      )}
    </div>
  );
}

/**
 * A coloured note under a rule: what it means, what is missing, what to watch.
 *
 * `info` points somewhere. `warning` says a combination has a cost. `danger`
 * says the school is stopped or about to be. `success` confirms a rule is on
 * and doing something.
 */
const NOTE_TONES = {
  info: { box: 'border-info/45 bg-info-subtle/45 text-info-strong', icon: Info },
  warning: {
    box: 'border-warning/40 bg-warning-subtle/45 text-warning-strong',
    icon: TriangleAlert,
  },
  danger: {
    box: 'border-destructive/45 bg-destructive-subtle/40 text-destructive',
    icon: TriangleAlert,
  },
  success: { box: 'border-success/45 bg-success-subtle/45 text-success-strong', icon: CheckCircle2 },
} as const;

export function SettingsNote({
  tone = 'info',
  icon,
  className,
  children,
}: {
  tone?: keyof typeof NOTE_TONES;
  /** Overrides the tone's own icon where a more specific one reads better. */
  icon?: LucideIcon;
  className?: string;
  children: React.ReactNode;
}) {
  const preset = NOTE_TONES[tone];
  const Icon = icon ?? preset.icon;

  return (
    <p
      className={cn(
        'flex items-start gap-2.5 rounded-lg border p-3 text-sm text-pretty',
        preset.box,
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * A card, with the tone in the icon rather than in the pane.
 *
 * ── Why a chip and not a 16px grey glyph ──────────────────────────────────
 * Every card on this screen used to open with a muted 16px icon set in the
 * title line, which at that size and that colour is punctuation: it separates
 * the title from the card above it and carries nothing else. A 36px chip in the
 * card's own tone is a landmark — a person coming back to change one thing
 * finds the card by its colour and never reads the other five titles.
 *
 * ── Why the tone is nearly always neutral ─────────────────────────────────
 * Rule 1 in `globals.css`: emerald carries identity and amber carries
 * attention, and the brand colour is never used to mean "look here". So a card
 * that is merely a group of settings takes the muted chip, `primary` marks the
 * one card on a tab that is doing something right now, and `warning` and
 * `danger` are kept for the cards that genuinely stop the school. If every card
 * were toned, the tone would say nothing.
 *
 * `active` is the same idea applied to the pane: a card whose rule is currently
 * ON gets its tone on the border, so "this school has locked the counter" is
 * visible from the top of the page rather than from the switch.
 */
const CARD_TONES = {
  neutral: { chip: 'bg-muted text-muted-foreground', edge: 'border-border' },
  primary: { chip: 'bg-primary-subtle text-primary-subtle-foreground', edge: 'border-primary/45' },
  warning: { chip: 'bg-warning-subtle text-warning-strong', edge: 'border-warning/50' },
  danger: { chip: 'bg-destructive-subtle text-destructive', edge: 'border-destructive/45' },
} as const;

export function SettingsCard({
  icon: Icon,
  title,
  description,
  tone = 'neutral',
  accent,
  /** Tones the pane's edge too — for a rule that is switched on right now. */
  active = false,
  badge,
  className,
  children,
}: {
  icon: LucideIcon;
  title: React.ReactNode;
  description?: React.ReactNode;
  tone?: keyof typeof CARD_TONES;
  accent?: FeeColour;
  active?: boolean;
  badge?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const preset = CARD_TONES[tone];
  const colour = tone === 'danger' ? 'rose' : tone === 'warning' ? 'amber' : accent;

  return (
    <Card className={cn(
      colour && 'relative overflow-hidden pt-0',
      active && preset.edge,
      className,
    )}>
      <CardHeader className={cn(colour && 'border-b border-border/70 pt-4 pb-4', colour && FEE_WASH[colour])}>
        {colour && (
          <span className={cn('absolute inset-y-0 left-0 w-1', FEE_RAIL[colour])} aria-hidden />
        )}
        <div className="flex items-start gap-3.5">
          <span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-xl',
              colour ? FEE_TILE[colour] : preset.chip,
            )}
          >
            <Icon className="size-4.5" aria-hidden />
          </span>
          <div className="min-w-0 space-y-1.5">
            <CardTitle className="flex flex-wrap items-center gap-2 leading-snug">
              {title}
              {badge}
            </CardTitle>
            {description && (
              <CardDescription className="text-pretty">{description}</CardDescription>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}

/**
 * The switches inside a card, as one divided list instead of stacked boxes.
 *
 * Every rule used to be its own bordered, rounded box inside a bordered,
 * rounded card — a frame drawn around a frame, sixteen times down the tab. The
 * inner border was carrying no information the card's own edge did not already
 * carry, and it cost a gap between every pair of rules.
 *
 * One border round the group and a hairline between the rules says the same
 * thing in less ink, and buys back the vertical space rule 3 asks for: this is
 * an ERP, and the person reading it wants the next rule on the screen rather
 * than below the fold. `RULE_ROW` is what each `SwitchField` passes to undo its
 * own box — `cn` is tailwind-merge, so the row's classes win.
 */
export const RULE_ROW = 'rounded-none border-0 px-3.5 py-3';

export function SettingsRules({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'divide-y divide-border overflow-hidden rounded-lg border border-border',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SettingsFooter({
  canEdit,
  pending,
  dirty,
  label,
}: {
  canEdit: boolean;
  pending: boolean;
  /** Whether anything on the form has actually been touched. */
  dirty: boolean;
  label: string;
}) {
  if (!canEdit) return null;

  return (
    // Negative margin then padding so the blurred bar reaches the full width of
    // the tab rather than leaving a strip of scrolling content down each side.
    <div className="sticky bottom-0 z-20 -mx-2 mt-2 border-t border-border bg-background/95 px-2 py-3 shadow-[0_-6px_16px_-12px_rgb(0_0_0/0.35)] backdrop-blur">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          className={cn(
            'flex items-center gap-1.5 text-xs',
            dirty ? 'font-medium text-warning-strong' : 'text-muted-foreground',
          )}
          // Announced when it changes, so a keyboard user tabbing through
          // switches hears that there is now something to save without having to
          // find the button to check.
          role="status"
        >
          {dirty ? (
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
          )}
          {dirty ? 'You have changes that are not saved yet' : 'Everything here is saved'}
        </p>
        <Button type="submit" disabled={pending || !dirty}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {label}
        </Button>
      </div>
    </div>
  );
}
