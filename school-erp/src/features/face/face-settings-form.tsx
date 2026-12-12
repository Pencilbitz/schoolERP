'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { toast } from 'sonner';

import {
  Check,
  Loader2,
  MapPin,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  Trash2,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { purgeFaceData, saveFaceSettings } from '@/features/face/actions';
import { useTransition } from '@/hooks/use-transition';
import type { FaceSettingsRow } from '@/types/database';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The settings, laid out as decisions rather than as fields.
 *
 * ── What was wrong with the grid of number boxes ───────────────────────────
 * Four inputs in a row, one of them a decimal between 0.3 and 0.99. Nobody
 * knows what 0.62 means. The number is a similarity score against a stored
 * descriptor, and the only honest way to present it to a school office is by
 * what it DOES: refuse more genuine people, or admit more impostors. So the
 * number is still there — a school that has tuned this will not thank us for
 * hiding it — but it is chosen from three named positions, each of which says
 * which way it errs.
 *
 * ── Why the switches came out of the bottom of the card ────────────────────
 * `is_enabled` is not a setting like the others: it decides whether any of them
 * apply. Buried under four inputs, it read as the fifth thing to adjust. It is
 * now the first thing on the card, with the consequence of switching it off
 * written beside it.
 *
 * ── Why saving is a bar that appears ───────────────────────────────────────
 * The old card had a permanently enabled Save button, so nothing on screen
 * distinguished "I have changed the threshold and not saved it" from "this is
 * what the school uses". On a page whose whole subject is a pass mark, that is
 * the one ambiguity worth spending a sticky footer on.
 *
 * ── What 0646 added, and took away ─────────────────────────────────────────
 * Registration is now three poses, front, left and right, each checked against
 * a quality floor, and the front has to agree with the sides before the office
 * may approve it — so "photographs asked for at enrolment" is gone, and the
 * floors and the agreement bar are here instead. A browser punch is a school
 * switch (with per-person exceptions on the coverage tab), and a punch can be
 * held to a campus point and radius. Every bound below mirrors a check
 * constraint in the migration, so a value the database would refuse is refused
 * against the box that is wrong.
 */

/**
 * Three positions on one dial.
 *
 * 0.70 is 0646's default — the figure the CRM measured for this model — and the
 * other two are a notch either side, far enough apart to change the outcome and
 * not so far as to make the feature useless in either direction.
 */
const PRESETS = [
  {
    value: 0.78,
    name: 'Strict',
    blurb: 'Turns away a genuine person rather than risk admitting the wrong one.',
  },
  {
    value: 0.7,
    name: 'Balanced',
    blurb: 'The measured default. Start here and move only if it is getting things wrong.',
  },
  {
    value: 0.64,
    name: 'Relaxed',
    blurb: 'Recognises people in poor light, and admits lookalikes more often.',
  },
] as const;

const RETENTION = [
  { days: 90, label: '3 months' },
  { days: 365, label: '1 year' },
  { days: 1095, label: '3 years' },
] as const;

interface FormState {
  is_enabled: boolean;
  match_threshold: number;
  require_liveness: boolean;
  retention_days: number;
  consent_version: string;
  capture_min_quality: number;
  front_min_quality: number;
  enrolment_min_agreement: number;
  web_punch_allowed: boolean;
  location_required: boolean;
  /** Kept as typed, so an empty box means "no campus point" rather than 0. */
  campus_latitude: string;
  campus_longitude: string;
  campus_radius_m: number;
  max_accuracy_m: number;
}

function Toggle({
  checked,
  onCheckedChange,
  title,
  description,
  disabled,
  tone = 'default',
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  title: string;
  description: string;
  disabled?: boolean;
  tone?: 'default' | 'primary';
}) {
  // The row used to be a <label> wrapping the Switch, and that shape freezes
  // the tab: Radix renders the Switch as a <button>, a button is labelable, so
  // the label forwarded every activation back into it and the two bounced
  // until the main thread stopped answering. A div for the row and the title
  // block as the <label>, paired by id, keeps the text clickable with nothing
  // nested to forward to. See `Tickable` in components/shared/board-atoms.
  const id = useId();

  return (
    <div
      className={cn(
        'flex items-start justify-between gap-4 rounded-lg border p-3.5 transition-colors',
        tone === 'primary' && checked
          ? 'border-success/40 bg-success-subtle/40'
          : 'border-border bg-surface/60 hover:bg-accent/25',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <label htmlFor={id} className={cn('min-w-0 flex-1 space-y-1', !disabled && 'cursor-pointer')}>
        <span className="block text-sm font-medium text-foreground">{title}</span>
        <span className="block text-xs text-muted-foreground">{description}</span>
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
    </div>
  );
}

/** A 0–1 score typed as a decimal, with what it is for underneath. */
function UnitField({
  id,
  label,
  value,
  min,
  max,
  onChange,
  disabled,
  help,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  disabled?: boolean;
  help: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        step={0.01}
        min={min}
        max={max}
        className="w-28"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <p className="text-xs text-muted-foreground">{help}</p>
    </div>
  );
}

function fromSettings(settings: FaceSettingsRow | null): FormState {
  return {
    is_enabled: settings?.is_enabled ?? false,
    match_threshold: Number(settings?.match_threshold ?? 0.7),
    require_liveness: settings?.require_liveness ?? true,
    retention_days: settings?.retention_days ?? 365,
    consent_version: settings?.consent_version ?? 'v1',
    capture_min_quality: Number(settings?.capture_min_quality ?? 0.4),
    front_min_quality: Number(settings?.front_min_quality ?? 0.7),
    enrolment_min_agreement: Number(settings?.enrolment_min_agreement ?? 0.55),
    web_punch_allowed: settings?.web_punch_allowed ?? false,
    location_required: settings?.location_required ?? false,
    campus_latitude: settings?.campus_latitude != null ? String(settings.campus_latitude) : '',
    campus_longitude: settings?.campus_longitude != null ? String(settings.campus_longitude) : '',
    campus_radius_m: settings?.campus_radius_m ?? 150,
    max_accuracy_m: settings?.max_accuracy_m ?? 100,
  };
}

export function FaceSettingsForm({
  settings,
  canEdit,
}: {
  settings: FaceSettingsRow | null;
  /** `attendance:edit` — saving and purging both ask for it. */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [locating, setLocating] = useState(false);

  const saved = fromSettings(settings);

  const [form, setForm] = useState<FormState>(saved);

  // Compared field by field rather than by reference: the saved object is
  // rebuilt on every render, so `form !== saved` would always be true and the
  // save bar would never go away. Every field is a primitive (the coordinates
  // are kept as strings), so `!==` is the whole comparison.
  const dirty = (Object.keys(saved) as (keyof FormState)[]).some((key) => form[key] !== saved[key]);

  const off = !canEdit;
  const offWhenDisabled = off || !form.is_enabled;
  const hasCampus = form.campus_latitude.trim() !== '' && form.campus_longitude.trim() !== '';

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function save(next: FormState = form) {
    startTransition(async () => {
      const result = await saveFaceSettings(next);
      // `ActionResult<null>` — success carries `null`, so the test is "not
      // undefined", which is what toastResult returns on a failure.
      if (toastResult(result, 'Face settings saved.') !== undefined) router.refresh();
    });
  }

  function readThisDevice() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error('This browser cannot read a location.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        setForm((current) => ({
          ...current,
          campus_latitude: position.coords.latitude.toFixed(6),
          campus_longitude: position.coords.longitude.toFixed(6),
        }));
        toast.success(
          `Location read, to within ${Math.round(position.coords.accuracy)} m. Save to keep it.`,
        );
      },
      (error) => {
        setLocating(false);
        toast.error(
          error.code === error.PERMISSION_DENIED
            ? 'Location is blocked for this site. Allow it in the browser, or type the point in.'
            : 'The location could not be read. Try again, or type the point in.',
        );
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  }

  return (
    <div className="space-y-4">
      {!canEdit && (
        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          You can see these settings but not change them. Changing them needs edit access to
          attendance.
        </p>
      )}

      {/* ----------------------------------------------------------------- */}
      {/* On or off, first, because it decides whether the rest applies.    */}
      {/* ----------------------------------------------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ScanFace className="size-4" aria-hidden />
            Face attendance
            <Badge variant={form.is_enabled ? 'success' : 'secondary'} className="font-normal">
              {form.is_enabled ? 'On' : 'Off'}
            </Badge>
          </CardTitle>
          <CardDescription>
            A photograph taken in the app, in a browser or at the door kiosk, checked on this server
            against the face the person registered. The fingerprint devices are a separate system and
            keep working whatever this is set to.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Toggle
            tone="primary"
            checked={form.is_enabled}
            onCheckedChange={(next) => set('is_enabled', next)}
            disabled={off}
            title="Accept face punches and new registrations"
            description="If this is off, every face check is refused, no one can register, and the face cards disappear from everybody's dashboard. Nothing already recorded is affected."
          />
          <Toggle
            checked={form.require_liveness}
            onCheckedChange={(next) => set('require_liveness', next)}
            disabled={offWhenDisabled}
            title="Require a liveness check"
            description="Without this, a photograph of a photograph could mark someone present. Leave it on unless the phones you use cannot support it."
          />
          <Toggle
            checked={form.web_punch_allowed}
            onCheckedChange={(next) => set('web_punch_allowed', next)}
            disabled={offWhenDisabled}
            title="Allow punching from a web browser"
            description="A face check on a laptop proves who is in front of it, not where the laptop is — a shared desk can punch anybody in who walks up to it. Leave this off and give it person by person on the coverage tab, to the few who cannot use the app."
          />
        </CardContent>
      </Card>

      {/* ----------------------------------------------------------------- */}
      {/* The pass mark, as three positions rather than a decimal.          */}
      {/* ----------------------------------------------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">How sure the match has to be</CardTitle>
          <CardDescription>
            The pass mark never leaves this server. A threshold the phone holds is a threshold the
            phone can edit, and the whole value of the check is that the person being checked does
            not control it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-3">
            {PRESETS.map((preset) => {
              const active = Math.abs(form.match_threshold - preset.value) < 0.005;
              return (
                <button
                  key={preset.name}
                  type="button"
                  disabled={off}
                  onClick={() => set('match_threshold', preset.value)}
                  className={cn(
                    'rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                    active
                      ? 'border-primary bg-primary-subtle/60 ring-1 ring-primary/30'
                      : 'border-border bg-surface/60 hover:bg-accent/30',
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">{preset.name}</span>
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {preset.value.toFixed(2)}
                    </span>
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">{preset.blurb}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-end gap-4 border-t pt-4">
            <div className="w-40 space-y-1.5">
              <Label htmlFor="fs-threshold">Or set it exactly</Label>
              <Input
                id="fs-threshold"
                type="number"
                step={0.01}
                min={0.5}
                max={0.95}
                value={form.match_threshold}
                disabled={off}
                onChange={(event) => set('match_threshold', Number(event.target.value))}
              />
            </div>
            <p className="max-w-md flex-1 text-xs text-muted-foreground">
              Between 0.50 and 0.95. Higher refuses more genuine people; lower admits more
              impostors. The score of every check is kept beside the threshold it was judged
              against, so a run of refusals in the log is enough to tell which way this needs to
              move.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* ----------------------------------------------------------------- */}
      {/* What a registration must reach before the office can approve it.  */}
      {/* ----------------------------------------------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Registration</CardTitle>
          <CardDescription>
            Everybody registers three photographs — front, left and right. A dark or blurred photo
            is refused on the spot, and the office sees how well the three agree before approving.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <UnitField
              id="fs-capture-floor"
              label="Each photo must reach"
              value={form.capture_min_quality}
              min={0}
              max={0.95}
              disabled={off}
              onChange={(next) => set('capture_min_quality', next)}
              help="The quality floor for the side photos. 0.40 lets a reasonable phone camera through."
            />
            <UnitField
              id="fs-front-floor"
              label="The front photo must reach"
              value={form.front_min_quality}
              min={0}
              max={0.95}
              disabled={off}
              onChange={(next) => set('front_min_quality', next)}
              help="Higher, because every check is compared with the front first. 0.70 by default."
            />
            <UnitField
              id="fs-agreement"
              label="The poses must agree at least"
              value={form.enrolment_min_agreement}
              min={0.3}
              max={0.95}
              disabled={off}
              onChange={(next) => set('enrolment_min_agreement', next)}
              help="How alike the front and the weaker side must be. Below this, the office cannot approve it."
            />
          </div>

          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fs-consent">Consent wording version</Label>
              <Input
                id="fs-consent"
                value={form.consent_version}
                disabled={off}
                onChange={(event) => set('consent_version', event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Stamped onto each registration as it is given. Changing it does not invalidate
                consent already recorded — it marks which wording each person agreed to.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ----------------------------------------------------------------- */}
      {/* Where a punch may come from.                                      */}
      {/* ----------------------------------------------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <MapPin className="size-4" aria-hidden />
            Campus location
          </CardTitle>
          <CardDescription>
            A point and a radius. With a location required, a punch from the app or a browser is
            refused unless the device says it is inside the circle, to the accuracy set here. The
            door kiosk is never asked — it is already at the door.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fs-lat">Latitude</Label>
              <Input
                id="fs-lat"
                inputMode="decimal"
                placeholder="e.g. 12.971599"
                value={form.campus_latitude}
                disabled={off}
                onChange={(event) => set('campus_latitude', event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fs-lng">Longitude</Label>
              <Input
                id="fs-lng"
                inputMode="decimal"
                placeholder="e.g. 77.594566"
                value={form.campus_longitude}
                disabled={off}
                onChange={(event) => set('campus_longitude', event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={off || locating}
              onClick={readThisDevice}
            >
              {locating ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <MapPin className="size-4" aria-hidden />
              )}
              Use this device&apos;s location
            </Button>
            {hasCampus && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={off}
                onClick={() =>
                  setForm((current) => ({
                    ...current,
                    campus_latitude: '',
                    campus_longitude: '',
                    location_required: false,
                  }))
                }
              >
                Clear the point
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              Stand on campus when you press it. A laptop on Wi-Fi is often hundreds of metres out.
            </span>
          </div>

          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fs-radius">Radius (metres)</Label>
              <Input
                id="fs-radius"
                type="number"
                min={20}
                max={5000}
                className="w-32"
                value={form.campus_radius_m}
                disabled={off}
                onChange={(event) => set('campus_radius_m', Number(event.target.value))}
              />
              <p className="text-xs text-muted-foreground">
                How far from the point still counts as on campus. Between 20 and 5000.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fs-accuracy">Worst accuracy accepted (metres)</Label>
              <Input
                id="fs-accuracy"
                type="number"
                min={10}
                max={2000}
                className="w-32"
                value={form.max_accuracy_m}
                disabled={off}
                onChange={(event) => set('max_accuracy_m', Number(event.target.value))}
              />
              <p className="text-xs text-muted-foreground">
                A location vaguer than this is refused rather than guessed at. Between 10 and 2000.
              </p>
            </div>
          </div>

          <Toggle
            checked={form.location_required && hasCampus}
            onCheckedChange={(next) => set('location_required', next)}
            disabled={offWhenDisabled || !hasCampus}
            title="Require the campus location for a punch"
            description={
              hasCampus
                ? 'A punch from outside the circle, or with the location turned off, is refused with the reason given to the person.'
                : 'Set the campus point first.'
            }
          />
        </CardContent>
      </Card>

      {/* ----------------------------------------------------------------- */}
      {/* How long the photographs live.                                    */}
      {/* ----------------------------------------------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Retention</CardTitle>
          <CardDescription>
            A face is personal data belonging to the person it came off. Consent is recorded against
            a wording, and the photographs have a date past which they are deleted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="fs-retention">Keep captured photographs for</Label>
            <div className="flex flex-wrap items-center gap-2">
              {RETENTION.map((option) => (
                <Button
                  key={option.days}
                  type="button"
                  size="sm"
                  disabled={off}
                  variant={form.retention_days === option.days ? 'secondary' : 'ghost'}
                  onClick={() => set('retention_days', option.days)}
                >
                  {option.label}
                </Button>
              ))}
              <Input
                id="fs-retention"
                type="number"
                min={1}
                max={3650}
                className="w-28"
                value={form.retention_days}
                disabled={off}
                onChange={(event) => set('retention_days', Number(event.target.value))}
              />
              <span className="text-xs text-muted-foreground">days</span>
            </div>
            <p className="text-xs text-muted-foreground">
              This is a promise, not a preference. Every night, captures older than this are deleted
              with their images, and so is any registration that has gone unused this long. A
              registration in use is kept. The button below does the same thing straight away.
            </p>
          </div>

          {canEdit && (
            <div className="border-t pt-4">
              <ConfirmDialog
                trigger={
                  <Button variant="outline" size="sm" disabled={pending}>
                    <Trash2 className="size-4" aria-hidden />
                    Purge data past its retention date
                  </Button>
                }
                title="Delete face data past its retention date?"
                description="Withdrawn registrations, registrations unused for the retention period, and captures older than it are deleted, including the images. This also happens every night. This cannot be undone."
                confirmLabel="Purge"
                destructive
                onConfirm={async () => {
                  const result = await purgeFaceData();
                  if (toastResult(result, 'Expired face data deleted.') !== undefined) {
                    router.refresh();
                  }
                }}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* ----------------------------------------------------------------- */}
      {/* The save bar, which exists only while something is unsaved.       */}
      {/* ----------------------------------------------------------------- */}
      {dirty && canEdit && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-none border border-primary/30 bg-card px-4 py-3 shadow-lg">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheck className="size-4 text-primary-strong" aria-hidden />
            Changed, and not in force yet.
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setForm(saved)} disabled={pending}>
              <RotateCcw className="size-4" aria-hidden />
              Discard
            </Button>
            <Button size="sm" onClick={() => save()} disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              Save settings
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
