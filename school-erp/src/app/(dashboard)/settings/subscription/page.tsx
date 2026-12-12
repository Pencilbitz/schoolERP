import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  BellRing,
  CalendarDays,
  CircleCheck,
  Gauge,
  HardDrive,
  Layers,
  LayoutGrid,
  Mail,
  MessageSquare,
  ReceiptIndianRupee,
  Send,
  ShieldCheck,
  TriangleAlert,
  UserCog,
  Users,
} from '@/components/icon-set';

import { CalendarClock } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/shared/states';
import { HueHeader, HuePanel, HueTile } from '@/components/shared/hue-panel';
import { requirePage } from '@/lib/auth/session';
import { getSchoolInvoiceLedger, type SchoolInvoiceLedger } from '@/features/settings/billing';
import { getSubscriptionSummary, getTenantSettings } from '@/features/settings/queries';
import { wash } from '@/lib/hue';
import { PAGE_LABELS, type PageKey } from '@/lib/auth/permissions';
import { formatCurrency, formatDate, formatNumber, titleCase } from '@/lib/format';

import { InvoicesPanel } from './invoices-panel';
import { cn } from '@/lib/utils';
import type { SubscriptionPlanRow, SubscriptionStatus } from '@/types/database';

export const metadata: Metadata = { title: 'Subscription & usage' };

/**
 * What the school is subscribed to, and how much of it is left.
 *
 * ── What this screen is for ───────────────────────────────────────────────
 * Nobody opens it to admire a plan name. They open it with one of three
 * questions — "when does this renew", "are we about to run out of something",
 * and "what would the next plan up give us" — and the page is laid out as those
 * three answers in that order: a tile row that states the position, three
 * panels that measure the headroom, and a comparison table at the foot.
 *
 * The version this replaces answered the first question in a sentence and the
 * other two not at all. Its four usage cards drew SMS, email, storage and
 * "active users", where active users came from `tenant_usage` — a table this
 * product does not write yet, so the tile read 0 on every tenant — and compared
 * that nought against `max_staff`, which is a limit on employed staff and not
 * on people signed in. Three of the four numbers a school could act on (roll
 * against the student ceiling, staff against the staff ceiling, how far through
 * the paid term it is) were absent, and the whole plan catalogue was fetched by
 * the query and then dropped on the floor.
 *
 * ── Standing entitlements and metered allowances are two different things ──
 * Students, staff and storage are a CEILING: exceed them and the account is
 * over its plan until somebody buys more or removes something. SMS, email and
 * push are an ALLOWANCE that resets on the 1st. Drawn in one row of identical
 * bars — which is what the old page did — "94% of storage" and "94% of this
 * month's SMS" read as the same kind of urgent, and only one of them is.
 * They get a panel each, and each panel says which kind it is.
 *
 * ── Server-only, on purpose ───────────────────────────────────────────────
 * Not one control here writes anything: billing is the provider's, and the
 * screen says so. So there is no client boundary and no bundle — the coloured
 * chrome comes from `components/shared/hue-panel`, which is server-rendered for
 * the same reason, and the icons come straight from `@/components/icon-set` rather than
 * through the `'use client'` barrel. See `components/icons.ts` for that rule.
 */

/**
 * The screen's colour.
 *
 * 152 is the `success` bucket's hue in `nav-icon`, and `PRIMARY_NAV` gives this
 * entry `tone: 'success'` — so the card that leads here from the control panel
 * and the card at the top of this page are the same green. Landing on a page
 * painted in a colour the tile you clicked did not wear is a small thing that
 * makes a hub feel like a set of unrelated screens.
 */
const HUE = 152;

/** Past-due and suspended are the two a school must act on; they wear red. */
const STATUS_TONE: Record<
  SubscriptionStatus,
  'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'outline'
> = {
  trial: 'warning',
  active: 'success',
  past_due: 'destructive',
  suspended: 'destructive',
  cancelled: 'outline',
};

const STATUS_WORDS: Record<SubscriptionStatus, string> = {
  trial: 'On trial',
  active: 'Active',
  past_due: 'Payment overdue',
  suspended: 'Suspended',
  cancelled: 'Cancelled',
};

export default async function SubscriptionPage() {
  await requirePage('subscription');

  const [{ subscription, plan, usage, plans, students, staff }, settings, ledger] =
    await Promise.all([getSubscriptionSummary(), getTenantSettings(), getSchoolInvoiceLedger()]);

  const header = (aside?: ReactNode, tiles?: ReactNode) => (
    <HueHeader
      hue={HUE}
      icon={<Gauge className="size-5" />}
      title="Subscription & usage"
      description="See your school plan. Check what it includes and how much you used. Ask your provider to change your bill. This page only shows what you used."
      aside={aside}
    >
      {tiles}
    </HueHeader>
  );

  if (!subscription) {
    return (
      <div className="space-y-5">
        {header()}
        <EmptyState
          icon={CalendarClock}
          title="No subscription on record"
          description="This school has no plan yet. Ask your provider to set up a plan. You can then check what you used against the plan limit."
        />
        {/*
          Still shown when there is no subscription row.

          The two are not the same record: invoices are raised from the
          purchase order, and the subscription row is only what this screen
          meters usage against. A school whose row is missing would otherwise
          be told it has nothing — while it holds invoices it owes money on.
        */}
        {ledger.invoices.length > 0 && <BillingLedger hue={HUE} ledger={ledger} />}
      </div>
    );
  }

  const onTrial = subscription.status === 'trial';
  const endsOn = onTrial ? subscription.trial_ends_on : subscription.renews_on;
  const daysLeft = daysUntil(endsOn);

  /* The money actually agreed. `amount` is what was signed; it is 0 on a trial
     and on a courtesy account, and the plan's list price is the fallback rather
     than the truth — so the two are labelled differently below. */
  const yearly = subscription.billing_cycle === 'yearly';
  const listPrice = plan ? (yearly ? plan.price_yearly : plan.price_monthly) : 0;
  const price = subscription.amount > 0 ? subscription.amount : listPrice;
  const per = yearly ? 'year' : 'month';

  /* Storage lives on `school_settings`, not on `tenant_usage`: it is a standing
     total that the app recomputes, not something metered per month. */
  const storageUsed = Math.round(settings?.storage_used_mb ?? 0);
  const storageLimit = plan?.storage_quota_mb ?? settings?.storage_quota_mb ?? null;

  /* Without a plan there are no entitlements to draw against — and saying
     "no limit" there would be the exact opposite of the truth. A tenant with
     nothing assigned is not unlimited; it is unpriced, and the words say so. */
  const unassigned = plan ? undefined : 'No plan assigned — your provider sets the limits';

  const standing: Allowance[] = [
    {
      icon: Users,
      label: 'Students on roll',
      used: students,
      limit: plan?.max_students ?? null,
      note: unassigned,
    },
    {
      icon: UserCog,
      label: 'Staff on the books',
      used: staff,
      limit: plan?.max_staff ?? null,
      note: unassigned,
    },
    { icon: HardDrive, label: 'Files stored', used: storageUsed, limit: storageLimit, unit: 'MB' },
  ];

  const metered: Allowance[] = [
    {
      icon: MessageSquare,
      label: 'SMS credits used',
      used: usage?.sms_count ?? 0,
      limit: plan?.sms_quota ?? null,
      note: unassigned,
    },
    {
      icon: Mail,
      label: 'Email sent',
      used: usage?.email_count ?? 0,
      limit: plan?.email_quota ?? null,
      note: unassigned,
    },
    {
      icon: BellRing,
      label: 'App notifications',
      used: usage?.push_count ?? 0,
      limit: null,
      note: 'Never charged, because notifications inside the app are free on every plan',
    },
  ];

  /* The one number the tile row leads on, because it is the one that gets
     somebody to act: whichever standing entitlement is closest to its ceiling. */
  const tightest = standing
    .filter((row) => row.limit !== null && row.limit > 0)
    .sort((a, b) => share(b) - share(a))[0];

  return (
    <div className="space-y-5">
      {header(
        <span className="inline-flex flex-wrap items-center justify-end gap-2">
          <Badge variant={STATUS_TONE[subscription.status]}>
            {STATUS_WORDS[subscription.status]}
          </Badge>
          {endsOn && (
            <span>
              {onTrial ? 'Trial ends' : 'Renews'} {formatDate(endsOn)}
            </span>
          )}
        </span>,
        <>
          <HueTile
            hue={HUE}
            tinted
            icon={<ShieldCheck className="size-5" />}
            value={plan?.name ?? 'No plan yet'}
            label={plan ? 'your plan' : 'nothing assigned'}
            hint={
              plan
                ? price > 0
                  ? `${formatCurrency(price)} per ${per}`
                  : `billed ${subscription.billing_cycle} · no charge on record`
                : 'your provider assigns one'
            }
          />
          <HueTile
            hue={HUE}
            icon={<CalendarDays className="size-5" />}
            value={daysLeft === null ? '—' : countdown(daysLeft)}
            label={onTrial ? 'left in the trial' : endsOn ? 'until it renews' : 'no renewal date'}
            hint={endsOn ? formatDate(endsOn) : 'nothing scheduled'}
          />
          <HueTile
            hue={HUE}
            icon={<Users className="size-5" />}
            value={formatNumber(students)}
            label="students on roll"
            hint={
              plan?.max_students == null
                ? 'no ceiling on this plan'
                : `of ${formatNumber(plan.max_students)} allowed`
            }
          />
          <HueTile
            hue={HUE}
            icon={<Gauge className="size-5" />}
            value={tightest ? `${Math.round(share(tightest) * 100)}%` : '—'}
            label={tightest ? `of ${tightest.label.toLowerCase()} used` : 'nothing is capped'}
            hint={tightest ? 'your tightest limit' : 'this plan sets no ceilings'}
          />
        </>,
      )}

      <div className="grid gap-4 lg:grid-cols-3 2xl:grid-fill-3">
        <HuePanel
          hue={HUE}
          icon={<ReceiptIndianRupee className="size-4" />}
          title="The agreement"
          hint="As your provider has it on file"
        >
          <dl className="divide-y divide-border">
            <Fact label="Plan" value={plan?.name ?? 'None assigned'} />
            <Fact label="Status" value={STATUS_WORDS[subscription.status]} />
            <Fact label="Billing cycle" value={titleCase(subscription.billing_cycle)} />
            <Fact
              label={subscription.amount > 0 ? 'Agreed amount' : 'List price'}
              value={price > 0 ? `${formatCurrency(price)} / ${per}` : 'No charge on record'}
            />
            <Fact label="Started" value={formatDate(subscription.started_on)} />
            {subscription.trial_ends_on && (
              <Fact label="Trial ends" value={formatDate(subscription.trial_ends_on)} />
            )}
            {subscription.renews_on && (
              <Fact label="Renews" value={formatDate(subscription.renews_on)} />
            )}
            {subscription.cancelled_on && (
              <Fact label="Cancelled" value={formatDate(subscription.cancelled_on)} />
            )}
          </dl>
        </HuePanel>

        <HuePanel
          hue={HUE}
          icon={<ShieldCheck className="size-4" />}
          title="Headroom on this plan"
          hint="These are limits. They do not reset, so exceeding one needs a bigger plan."
        >
          <ul className="space-y-4">
            {standing.map((row) => (
              <Quota key={row.label} {...row} />
            ))}
          </ul>
        </HuePanel>

        <HuePanel
          hue={HUE}
          icon={<Send className="size-4" />}
          title="Sent this month"
          hint="An allowance. It starts again on the 1st."
        >
          <ul className="space-y-4">
            {metered.map((row) => (
              <Quota key={row.label} {...row} />
            ))}
          </ul>
          {!usage && (
            /* `tenant_usage` carries one row per school per month and is written
               by the metering as messages go out. No row means nothing has been
               sent this month — which is a real answer, not a missing one, and
               saying so beats three bars at nought with no explanation. */
            <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
              Your school has sent no messages this month. The count starts when you send the first message.
            </p>
          )}
        </HuePanel>
      </div>

      {plan && (
        <HuePanel
          hue={HUE}
          icon={<LayoutGrid className="size-4" />}
          title="What this plan unlocks"
          hint={
            plan.modules.includes('*')
              ? 'Every module in the product, including ones added later'
              : `${plan.modules.length} ${plan.modules.length === 1 ? 'module' : 'modules'}`
          }
        >
          {plan.modules.includes('*') ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CircleCheck className="size-4 shrink-0 text-success-strong" aria-hidden />
              Everything. A module released after you signed is included without
              anybody changing this plan.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {plan.modules.map((key) => (
                <Badge key={key} variant="secondary" className="font-normal">
                  {/* An entitlement whose page key has since been renamed prints
                      as the raw key rather than vanishing — a module that
                      disappears quietly is a module a school loses without
                      anybody deciding to take it away. */}
                  {PAGE_LABELS[key as PageKey] ?? key}
                </Badge>
              ))}
            </div>
          )}
        </HuePanel>
      )}

      {/*
        The money, below the entitlements.

        Deliberately after the usage panels rather than at the top: this screen
        is opened far more often with "are we about to run out of something"
        than with "what do we owe", and an invoice table above the fold would
        bury the three meters that answer the commoner question. The outstanding
        figure is in the ledger strip, which is the part somebody scanning for
        it will find.
      */}
      <BillingLedger hue={HUE} ledger={ledger} />

      {plans.length > 0 && (
        <HuePanel
          hue={HUE}
          icon={<Layers className="size-4" />}
          title="Every plan, compared"
          hint="Your provider makes the change. This is here so you know what to ask for"
          bodyClassName="p-0 sm:p-0"
        >
          <PlanComparison
            plans={plans}
            currentId={plan?.id ?? null}
            cycle={subscription.billing_cycle}
            students={students}
            staff={staff}
            storageUsed={storageUsed}
          />
        </HuePanel>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Allowances                                                                  */
/* -------------------------------------------------------------------------- */

interface Allowance {
  icon: typeof Users;
  label: string;
  used: number;
  /** `null` is unlimited — the column is nullable and means exactly that. */
  limit: number | null;
  unit?: string;
  /**
   * Replaces the words under an UNCAPPED row.
   *
   * Because "no limit" is read as generosity, and there are two other reasons a
   * row can have no ceiling: nobody has sold this school a plan yet, and the
   * thing is not metered by the product at all. Both are worth saying; neither
   * is the same promise.
   */
  note?: string;
}

/**
 * How much of an allowance is gone, as a fraction.
 *
 * Zero for anything uncapped, so an unlimited row can never win "tightest
 * limit" and send somebody to a ceiling that does not exist.
 */
function share({ used, limit }: Allowance): number {
  if (limit === null || limit <= 0) return 0;
  return used / limit;
}

/**
 * One allowance, as a labelled bar.
 *
 * ── The three states a limit can be in ────────────────────────────────────
 * `null` is unlimited — the database's nullable quota columns mean it and the
 * Enterprise plan uses it. `0` is not "an allowance of none": every quota column
 * is NOT NULL DEFAULT 0, so nought is what a plan that was never asked about SMS
 * carries, and drawing it as a permanently full red bar would tell a school it
 * is over a limit nobody set. Both print their words instead of a bar.
 *
 * An uncapped row still occupies the track's height, so the rows in a panel line
 * up — but it draws a dashed hairline rather than an empty meter. They looked
 * identical at first, and that was the one confusion this component exists to
 * prevent: "0 of 51,200 MB used" and "no limit at all" are opposite facts, and
 * an empty grey bar is how both of them were being said.
 */
function Quota({ icon: Icon, label, used, limit, unit, note }: Allowance) {
  const capped = limit !== null && limit > 0;
  const pct = capped ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const over = capped && used > limit;
  const tight = capped && !over && pct >= 85;

  const suffix = unit ? ` ${unit}` : '';

  return (
    <li className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2 text-sm">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{label}</span>
        </span>
        <span className="shrink-0 text-sm tabular-nums">
          <span className="font-semibold">
            {formatNumber(used)}
            {suffix}
          </span>
          {capped && (
            <span className="text-muted-foreground">
              {' / '}
              {formatNumber(limit)}
              {suffix}
            </span>
          )}
        </span>
      </div>

      {capped ? (
        <span
          className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${label}: ${pct}% of the limit used`}
        >
          <span
            className={cn(
              'h-full rounded-full',
              over ? 'bg-destructive' : tight ? 'bg-warning' : 'bg-success',
            )}
            style={{ width: `${pct}%` }}
          />
        </span>
      ) : (
        <span className="block h-1.5 w-full border-b border-dashed border-border" aria-hidden />
      )}

      <p
        className={cn(
          'text-xs',
          over ? 'font-medium text-destructive' : 'text-muted-foreground',
        )}
      >
        {!capped
          ? (note ?? (limit === null ? 'No limit on this plan' : 'Not metered on this plan'))
          : over
            ? `Over by ${formatNumber(used - limit)}${suffix} — your provider will ask you to move up`
            : `${formatNumber(limit - used)}${suffix} left${tight ? ' — nearly full' : ''}`}
      </p>
    </li>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right text-sm font-medium">{value}</dd>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The catalogue                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Every plan on sale, with the school's own marked and the ones it no longer
 * fits in called out.
 *
 * ── Why the fit warnings matter more than the prices ──────────────────────
 * A school reading this table is deciding what to ask for, and the question
 * that decides it is not "which is cheapest" but "which of these still holds
 * us". A row that a tenant with 1,600 students silently cannot take is the one
 * they will ring up about, and the answer — "your roll is over that plan's
 * ceiling" — is arithmetic this page already has in front of it.
 *
 * Horizontally scrollable in its own box rather than letting the page scroll:
 * nine columns do not fit a phone, and a settings page whose whole body slides
 * sideways is the bug that reads as broken CSS.
 */
function PlanComparison({
  plans,
  currentId,
  cycle,
  students,
  staff,
  storageUsed,
}: {
  plans: SubscriptionPlanRow[];
  currentId: string | null;
  cycle: 'monthly' | 'half_yearly' | 'yearly';
  students: number;
  staff: number;
  storageUsed: number;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[52rem] text-sm">
        <thead>
          <tr className="border-b border-border text-left">
            <Th>Plan</Th>
            <Th align="right">Monthly</Th>
            <Th align="right">Yearly</Th>
            <Th align="right">Students</Th>
            <Th align="right">Staff</Th>
            <Th align="right">Storage</Th>
            <Th align="right">SMS credits / month</Th>
            <Th align="right">Email / month</Th>
            <Th align="right">Modules</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {plans.map((row) => {
            const mine = row.id === currentId;
            const saving = savingPercent(row);
            const misfits = [
              row.max_students !== null && students > row.max_students
                ? `your ${formatNumber(students)} students`
                : null,
              row.max_staff !== null && staff > row.max_staff
                ? `your ${formatNumber(staff)} staff`
                : null,
              storageUsed > row.storage_quota_mb
                ? `your ${formatNumber(storageUsed)} MB of files`
                : null,
            ].filter(Boolean) as string[];

            return (
              <tr key={row.id} style={mine ? wash(HUE) : undefined}>
                <td className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{row.name}</span>
                    {mine && (
                      <Badge variant="success" className="shrink-0">
                        Your plan
                      </Badge>
                    )}
                  </div>
                  {row.description && (
                    <p className="mt-0.5 max-w-xs text-xs text-muted-foreground">
                      {row.description}
                    </p>
                  )}
                  {misfits.length > 0 && (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-warning-foreground">
                      <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                      <span>
                        {misfits.join(' and ')} would not fit
                        {mine ? ' — you are over this plan' : ''}
                      </span>
                    </p>
                  )}
                </td>
                <Money amount={row.price_monthly} bold={cycle === 'monthly' && mine} />
                <td
                  className={cn(
                    'px-4 py-3 text-right tabular-nums sm:px-5',
                    cycle === 'yearly' && mine && 'font-semibold',
                  )}
                >
                  {formatCurrency(row.price_yearly)}
                  {saving !== null && (
                    <span className="block text-xs font-normal text-success-strong">
                      save {saving}%
                    </span>
                  )}
                </td>
                <Cap value={row.max_students} />
                <Cap value={row.max_staff} />
                <Cap value={row.storage_quota_mb} unit=" MB" />
                <Cap value={row.sms_quota} zero="Not included" />
                <Cap value={row.email_quota} zero="Not included" />
                <td className="px-4 py-3 text-right tabular-nums sm:px-5">
                  {row.modules.includes('*') ? 'Every one' : formatNumber(row.modules.length)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Th({ children, align = 'left' }: { children: ReactNode; align?: 'left' | 'right' }) {
  return (
    <th
      className={cn(
        'px-4 py-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground sm:px-5',
        align === 'right' && 'text-right',
      )}
    >
      {children}
    </th>
  );
}

function Money({ amount, bold }: { amount: number; bold: boolean }) {
  return (
    <td
      className={cn('px-4 py-3 text-right tabular-nums sm:px-5', bold && 'font-semibold')}
    >
      {formatCurrency(amount)}
    </td>
  );
}

/** A ceiling cell. `null` is unlimited; `0` is a quota nobody set. */
function Cap({
  value,
  unit = '',
  zero,
}: {
  value: number | null;
  unit?: string;
  zero?: string;
}) {
  return (
    <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap sm:px-5">
      {value === null ? (
        <span className="text-muted-foreground">Unlimited</span>
      ) : value === 0 && zero ? (
        <span className="text-muted-foreground">{zero}</span>
      ) : (
        `${formatNumber(value)}${unit}`
      )}
    </td>
  );
}

/* -------------------------------------------------------------------------- */
/* Dates and money                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Whole days from today until an ISO date. Negative once it is past.
 *
 * Both ends are built from LOCAL date parts rather than parsed as instants:
 * `new Date('2026-09-27')` is midnight UTC, which in IST is half past five on
 * the 27th — so a naive subtraction from local midnight loses or gains a day
 * depending on the hour the page is opened. See the `toISOString` note in the
 * project's date handling.
 */
function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return null;

  const target = new Date(year, month - 1, day);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

/** A day count as a tile value — "today", "3 days", "2 days ago". */
function countdown(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 0) return `${formatNumber(days)} days`;
  if (days === -1) return 'Yesterday';
  return `${formatNumber(-days)} days ago`;
}

/**
 * How much cheaper a year is than twelve months, rounded.
 *
 * Null when either price is nought — a discount against nothing is not a
 * discount, and "save 100%" on a free plan is a claim nobody made.
 */
function savingPercent(plan: SubscriptionPlanRow): number | null {
  if (plan.price_monthly <= 0 || plan.price_yearly <= 0) return null;
  const full = plan.price_monthly * 12;
  if (plan.price_yearly >= full) return null;
  return Math.round(((full - plan.price_yearly) / full) * 100);
}

/**
 * What has been billed, what has been paid, and what is still owed.
 *
 * A strip of four facts above the table, because the table answers "which
 * invoice" and these answer "how much" — and a bursar checking whether the
 * school is square should not have to add a column up to find out.
 *
 * `overdue` is drawn in red only when it is non-zero. A permanent red zero
 * teaches people to ignore the colour, which is the one thing it has to do.
 */
function BillingLedger({ hue, ledger }: { hue: number; ledger: SchoolInvoiceLedger }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <HueTile
          hue={hue}
          icon={<ReceiptIndianRupee className="size-5" />}
          value={formatCurrency(ledger.billedTotal)}
          label="Billed to date"
          hint={`${formatNumber(ledger.invoices.length)} invoice${ledger.invoices.length === 1 ? '' : 's'}`}
        />
        <HueTile
          hue={hue}
          icon={<CircleCheck className="size-5" />}
          value={formatCurrency(ledger.paidTotal)}
          label="Paid"
          hint={ledger.billedTotal > 0
            ? `${Math.round((ledger.paidTotal / ledger.billedTotal) * 100)}% of what was billed`
            : undefined}
        />
        <HueTile
          hue={hue}
          icon={<CalendarClock className="size-5" />}
          value={formatCurrency(ledger.outstandingTotal)}
          label="Outstanding"
          hint={
            ledger.nextDue?.dueDate
              ? `Next due ${formatDate(ledger.nextDue.dueDate)}`
              : 'Nothing owing'
          }
          tinted={ledger.outstandingTotal > 0}
        />
        <HueTile
          hue={ledger.overdueTotal > 0 ? 0 : hue}
          icon={<TriangleAlert className="size-5" />}
          value={formatCurrency(ledger.overdueTotal)}
          label="Overdue"
          hint={
            ledger.overdueCount > 0
              ? `${formatNumber(ledger.overdueCount)} past its due date`
              : 'Nothing past due'
          }
          tinted={ledger.overdueTotal > 0}
        />
      </div>

      <InvoicesPanel hue={hue} invoices={ledger.invoices} seller={ledger.seller} />
    </div>
  );
}
