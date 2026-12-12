'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { format as formatDate } from 'date-fns';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { FieldGroup, SelectField } from '@/components/shared/form-fields';
import {
  CURRENCY_OPTIONS,
  DATE_FORMAT_OPTIONS,
  LOCALE_OPTIONS,
  MONTH_OPTIONS,
  TIMEZONE_OPTIONS,
  WEEK_START_OPTIONS,
} from '@/features/settings/constants';
import { updateLocalisation } from '@/features/settings/actions';
import { localisationSchema, type LocalisationInput } from '@/features/settings/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { SchoolSettingsRow } from '@/types/database';

export function LocalisationForm({
  settings,
  canEdit,
  /**
   * Render time, from the server.
   *
   * The worked examples below are all functions of "now", and `new Date()` in a
   * client component gives the server one answer and the browser another a
   * moment later — a hydration mismatch on a screen whose entire job is to show
   * what a date looks like. One timestamp, decided once, formats identically on
   * both sides.
   */
  now,
}: {
  settings: SchoolSettingsRow | null;
  canEdit: boolean;
  now: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<LocalisationInput>({
    resolver: zodResolver(localisationSchema),
    values: {
      timezone: settings?.timezone ?? 'Asia/Kolkata',
      locale: settings?.locale ?? 'en-IN',
      date_format: settings?.date_format ?? 'dd/MM/yyyy',
      currency: settings?.currency ?? 'INR',
      week_start: settings?.week_start ?? 1,
      session_start_month: settings?.session_start_month ?? 4,
    },
  });

  const values = form.watch();

  function onSubmit(input: LocalisationInput) {
    startTransition(async () => {
      const result = await updateLocalisation(input);
      if (handleActionResult(form, result, { successMessage: 'Localisation saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <FieldGroup columns={2}>
          <SelectField
            control={form.control}
            name="timezone"
            label="Timezone"
            description="Changing this does not move records that were already saved."
            options={TIMEZONE_OPTIONS}
            disabled={!canEdit}
            required
          />
          <SelectField
            control={form.control}
            name="locale"
            label="Language"
            description="This currently controls date and number formatting. Screen translation will follow later."
            options={LOCALE_OPTIONS}
            disabled={!canEdit}
            required
          />
          <SelectField
            control={form.control}
            name="date_format"
            label="Date format"
            options={DATE_FORMAT_OPTIONS}
            disabled={!canEdit}
            required
          />
          <SelectField
            control={form.control}
            name="currency"
            label="Currency"
            description="The symbol is set automatically to match."
            options={CURRENCY_OPTIONS}
            disabled={!canEdit}
            required
          />
          <SelectField
            control={form.control}
            name="week_start"
            label="Week starts on"
            description="Used by attendance registers and timetables."
            options={WEEK_START_OPTIONS}
            disabled={!canEdit}
            required
          />
          <SelectField
            control={form.control}
            name="session_start_month"
            label="Academic year starts in"
            description="The month a new session rolls over."
            options={MONTH_OPTIONS}
            disabled={!canEdit}
            required
          />
        </FieldGroup>

        <WorkedExamples values={values} now={now} />

        {canEdit && (
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save localisation
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}

/**
 * The same six choices, said back as the things they produce.
 *
 * Six dropdowns are six abstractions. `dd/MM/yyyy` and `MM/dd/yyyy` are one
 * character apart in a list and a fortnight apart on a transfer certificate,
 * and the only reliable way to pick between them is to see the date. So every
 * field here has an answer underneath it, recomputed as it changes — which also
 * makes a bad combination self-evident: a Tamil locale with a dollar currency
 * prints `$1,28,450.50` right there, before it is saved.
 */
function WorkedExamples({ values, now }: { values: LocalisationInput; now: string }) {
  const at = new Date(now);
  const { locale, currency, timezone } = values;

  return (
    <div className="rounded-lg border bg-surface p-4">
      <p className="mb-3 text-sm font-medium">With these settings</p>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
        <Example label="Today's date" value={safely(() => formatDate(at, values.date_format))} />
        <Example
          label="A fee amount"
          value={safely(() =>
            new Intl.NumberFormat(locale, {
              style: 'currency',
              currency,
              maximumFractionDigits: 2,
            }).format(128450.5),
          )}
        />
        <Example
          label="A roll count"
          value={safely(() => new Intl.NumberFormat(locale).format(1284))}
        />
        <Example
          label="Local time now"
          value={safely(() =>
            new Intl.DateTimeFormat(locale, {
              timeZone: timezone,
              hour: 'numeric',
              minute: '2-digit',
              timeZoneName: 'short',
            }).format(at),
          )}
        />
        <Example
          label="Academic year"
          value={safely(() => sessionWindow(at, Number(values.session_start_month), locale))}
        />
        <Example
          label="The register's week"
          value={<WeekStrip locale={locale} start={Number(values.week_start)} />}
        />
      </dl>
    </div>
  );
}

function Example({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * `Intl` throws a RangeError on a locale or currency it does not hold, and a
 * browser that is missing one of the Indian language packs would otherwise take
 * the whole settings screen down at the moment somebody selected it. A sample
 * that cannot be produced is a real answer — show it as one.
 */
function safely(produce: () => string): string {
  try {
    return produce();
  } catch {
    return 'Not available in this browser';
  }
}

/** Mon–Sun rotated to begin on the chosen day, named in the chosen language. */
function WeekStrip({ locale, start }: { locale: string; start: number }) {
  // 2024-01-07 is a Sunday, so adding the weekday index lands on that weekday
  // regardless of what today happens to be.
  const days = Array.from({ length: 7 }, (_, offset) => {
    const day = new Date(Date.UTC(2024, 0, 7 + ((start + offset) % 7)));
    return safely(() =>
      new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(day),
    );
  });

  return (
    <span className="flex flex-wrap gap-1">
      {days.map((day, index) => (
        <span
          key={`${day}-${index}`}
          className={cn(
            'rounded px-1.5 py-0.5 text-xs',
            index === 0 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
          )}
        >
          {day}
        </span>
      ))}
    </span>
  );
}

/** "Apr 2026 – Mar 2027" for the session this date falls in. */
function sessionWindow(at: Date, startMonth: number, locale: string): string {
  const month = at.getMonth() + 1;
  const startYear = month >= startMonth ? at.getFullYear() : at.getFullYear() - 1;

  const name = (year: number, monthIndex: number) =>
    new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(Date.UTC(year, monthIndex, 1)),
    );

  // The last month of the session is the one before it starts again, which
  // rolls into the next calendar year unless the session starts in January.
  const endMonthIndex = (startMonth + 10) % 12;
  const endYear = startMonth === 1 ? startYear : startYear + 1;

  return `${name(startYear, startMonth - 1)} – ${name(endYear, endMonthIndex)}`;
}
