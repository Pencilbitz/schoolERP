'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CalendarCheck,
  Check,
  IndianRupee,
  Loader2,
  Megaphone,
  RotateCcw,
  Users,
} from '@/components/icon-set';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { FieldGroup, SelectField } from '@/components/shared/form-fields';
import { THEME_PRESETS } from '@/features/settings/constants';
import { updateTheme } from '@/features/settings/actions';
import { themeSchema, type ThemeInput } from '@/features/settings/schema';
import { useTransition } from '@/hooks/use-transition';
import { DEFAULT_THEME, themePreviewCss } from '@/lib/brand-theme';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { SchoolTheme } from '@/types/database';

const RADIUS_OPTIONS = [
  { value: '0rem', label: 'Square' },
  { value: '0.25rem', label: 'Slight' },
  { value: '0.5rem', label: 'Rounded (default)' },
  { value: '0.75rem', label: 'Soft' },
  { value: '1rem', label: 'Pill' },
];

const MODE_OPTIONS = [
  { value: 'system', label: 'Follow the device' },
  { value: 'light', label: 'Start in light' },
  { value: 'dark', label: 'Start in dark' },
];

/** The class the live preview's tokens are scoped to. */
const PREVIEW = 'brand-preview';

export function ThemeForm({
  theme,
  canEdit,
  schoolName,
  logoUrl,
}: {
  theme: SchoolTheme;
  canEdit: boolean;
  schoolName: string;
  logoUrl: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ThemeInput>({
    resolver: zodResolver(themeSchema),
    values: {
      primary: theme.primary ?? DEFAULT_THEME.primary,
      accent: theme.accent ?? DEFAULT_THEME.accent,
      radius: (theme.radius as ThemeInput['radius']) ?? DEFAULT_THEME.radius,
      mode: theme.mode ?? DEFAULT_THEME.mode,
    },
  });

  const primary = form.watch('primary');
  const accent = form.watch('accent');
  const radius = form.watch('radius');

  /**
   * The preview's own tokens, recomputed on every keystroke.
   *
   * A `<style>` element rather than an inline `style` object, because the
   * preview has to be right in BOTH themes and one element can only carry one
   * set of values — see `themePreviewCss`, which emits the light rung and the
   * `.dark` rung together.
   */
  const previewCss = themePreviewCss({ primary, accent, radius }, `.${PREVIEW}`);

  function onSubmit(values: ThemeInput) {
    startTransition(async () => {
      const result = await updateTheme(values);
      if (handleActionResult(form, result, { successMessage: 'Theme saved.' })) {
        router.refresh();
      }
    });
  }

  function reset() {
    form.setValue('primary', DEFAULT_THEME.primary, { shouldDirty: true });
    form.setValue('accent', DEFAULT_THEME.accent, { shouldDirty: true });
    form.setValue('radius', DEFAULT_THEME.radius, { shouldDirty: true });
  }

  return (
    <Form {...form}>
      <style dangerouslySetInnerHTML={{ __html: previewCss }} />
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
        {canEdit && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">Palette</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={reset}
                className="h-7 px-2 text-xs text-muted-foreground"
              >
                <RotateCcw className="size-3.5" aria-hidden />
                Reset to default
              </Button>
            </div>

            {/* Each preset draws its own two colours rather than naming them.
                "Violet" is a word; the pair of chips is the decision. */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-fill-3">
              {THEME_PRESETS.map((preset) => {
                const active = primary === preset.primary && accent === preset.accent;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      form.setValue('primary', preset.primary, { shouldDirty: true });
                      form.setValue('accent', preset.accent, { shouldDirty: true });
                    }}
                    aria-pressed={active}
                    className={cn(
                      'group flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-all hover:bg-accent',
                      active
                        ? 'border-primary bg-primary-subtle ring-2 ring-primary/25'
                        : 'border-border',
                    )}
                  >
                    <span className="flex shrink-0 -space-x-1.5" aria-hidden>
                      <span
                        className="size-5 rounded-full border-2 border-card"
                        style={{ backgroundColor: preset.primary }}
                      />
                      <span
                        className="size-5 rounded-full border-2 border-card"
                        style={{ backgroundColor: preset.accent }}
                      />
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{preset.label}</span>
                    {active && <Check className="size-4 shrink-0 text-primary-strong" aria-hidden />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <FieldGroup columns={2}>
          <ColourField control={form.control} name="primary" label="Primary colour" disabled={!canEdit} />
          <ColourField control={form.control} name="accent" label="Accent colour" disabled={!canEdit} />
          <SelectField
            control={form.control}
            name="radius"
            label="Corner rounding"
            description="Buttons, inputs and menus. Panels keep their own shape."
            options={RADIUS_OPTIONS}
            disabled={!canEdit}
          />
          <SelectField
            control={form.control}
            name="mode"
            label="Default appearance"
            description="What a new member of staff sees. Anyone who picks their own keeps it."
            options={MODE_OPTIONS}
            disabled={!canEdit}
          />
        </FieldGroup>

        <ThemePreview schoolName={schoolName} logoUrl={logoUrl} />

        <p className="text-xs text-muted-foreground">
          Your colour sets the <span className="font-medium text-foreground">hue</span>. The app keeps its own lightness ladder at that hue. So a button still takes
          white text at a readable contrast, and a subtle wash still reads as
          a wash — whichever colour you pick, in light and in dark. That is
          why the preview above is a close relative of your swatch rather than
          the same ink.
        </p>

        {canEdit && (
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save theme
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}

/**
 * The theme, applied to the things it applies to.
 *
 * Three swatches would have been cheaper and would have answered a different
 * question. What a school wants to know before committing is whether the SHELL
 * looks right in their colours — the crest tile, a primary button next to a
 * quiet one, a badge, a focus ring, a link — so this is those, wearing the
 * preview's own tokens.
 */
function ThemePreview({ schoolName, logoUrl }: { schoolName: string; logoUrl: string | null }) {
  return (
    <div className={cn(PREVIEW, 'overflow-hidden rounded-lg border bg-surface')}>
      <div className="flex items-center justify-between gap-3 border-b bg-card px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary text-primary-foreground">
            {logoUrl ? (
              <Image
                src={logoUrl}
                alt=""
                width={64}
                height={64}
                className="size-full object-contain p-1"
                unoptimized
              />
            ) : (
              <span className="text-xs font-semibold">
                {schoolName.slice(0, 2).toUpperCase()}
              </span>
            )}
          </span>
          <p className="truncate text-sm font-semibold">{schoolName}</p>
        </div>
        <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-medium text-primary-subtle-foreground">
          2026–27
        </span>
      </div>

      {/* The menu tiles, because they are where a theme most visibly either
          took or didn't. These are real `.nav-chip`s reading the preview's own
          `--brand-h`, so they change with the picker exactly as the rail will. */}
      <div className="flex items-center gap-2 border-b bg-card px-3 py-2">
        {[Users, IndianRupee, CalendarCheck, Megaphone].map((Glyph, index) => (
          <span
            key={index}
            className="nav-chip flex size-8 shrink-0 items-center justify-center rounded-lg"
            aria-hidden
          >
            <Glyph className="size-4" />
          </span>
        ))}
        <span className="ml-1 text-xs text-muted-foreground">Menu tiles</span>
      </div>

      <div className="space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-9 items-center rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground shadow-sm">
            Collect fee
          </span>
          <span className="inline-flex h-9 items-center rounded-md border border-input bg-card px-3.5 text-sm font-medium">
            Cancel
          </span>
          <span className="inline-flex h-9 items-center rounded-md bg-info px-3.5 text-sm font-medium text-info-foreground">
            Accent
          </span>
          <span className="text-sm font-medium text-primary-strong underline underline-offset-4">
            A link
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-info-subtle px-2 py-0.5 text-xs font-medium text-info-strong">
            Accent wash
          </span>
          <span className="rounded-md bg-success-subtle px-2 py-0.5 text-xs font-medium text-success-strong">
            Paid
          </span>
          <span className="rounded-md bg-warning-subtle px-2 py-0.5 text-xs font-medium text-warning-strong">
            Overdue
          </span>
        </div>

        {/* A focused input, because the focus ring is the one token people only
            notice once it is the wrong colour on every field in the product. */}
        <div className="flex h-9 w-full max-w-xs items-center rounded-md border border-input bg-card px-3 text-sm text-muted-foreground ring-2 ring-ring/45">
          Search students…
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full w-2/3 rounded-full bg-primary" />
        </div>
      </div>
    </div>
  );
}

/**
 * A native colour swatch beside a hex input. Both edit the same value, because
 * a school's brand colour usually arrives as a hex code from a designer but is
 * picked by eye when it doesn't.
 */
function ColourField({
  control,
  name,
  label,
  disabled,
}: {
  control: ReturnType<typeof useForm<ThemeInput>>['control'];
  name: 'primary' | 'accent';
  label: string;
  disabled?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <div className="flex items-center gap-2">
            <FormControl>
              <Input
                type="color"
                value={field.value}
                onChange={field.onChange}
                disabled={disabled}
                className="h-9 w-14 cursor-pointer p-1"
                aria-label={`${label} picker`}
              />
            </FormControl>
            <Input
              value={field.value}
              onChange={field.onChange}
              disabled={disabled}
              placeholder={DEFAULT_THEME.primary}
              className="font-mono"
            />
          </div>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
