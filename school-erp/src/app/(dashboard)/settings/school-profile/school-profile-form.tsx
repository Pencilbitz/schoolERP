'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Building2,
  Check,
  CircleCheck,
  Copy,
  ExternalLink,
  Globe,
  ImageUp,
  Loader2,
  MailCheck,
  Lock,
  Trash2,
} from '@/components/icon-set';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useForm, useWatch, type Control } from 'react-hook-form';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldGroup, TextAreaField, TextField } from '@/components/shared/form-fields';
import { schoolBoards } from '@/features/school/boards';
import {
  sendSenderVerification,
  updateSchoolLogo,
  updateSchoolPhoto,
  updateSchoolProfile,
} from '@/features/school/actions';
import { schoolProfileSchema, type SchoolProfileInput } from '@/features/school/schema';
import { SmsSenderChoice, type SmsSenderMode } from '@/features/communication/sms-sender-choice';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { handleActionResult, toastResult } from '@/lib/forms';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { SchoolRow } from '@/types/database';
import { BoardPicker } from './board-picker';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ACCEPTED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
// No SVG: a photograph is never one, and the format is the one route by which
// a file that renders as a picture can also carry script.
const ACCEPTED_PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function SchoolProfileForm({
  school,
  domain,
  smsSender,
  canEdit,
}: {
  school: SchoolRow;
  /** What the SMS sender choice shows beside each option (0638). */
  smsSender: {
    companyHeader: string | null;
    ownAccount: boolean;
    commonTemplates: number;
    ownTemplates: number;
  };
  /**
   * The school's sign-in address, already assembled — or null when no subdomain
   * has been set. Read-only, and not only on this screen: the address is issued
   * by the platform, not chosen by the school. It is one label in a namespace
   * every tenant shares, it has to exist on the deployment's DNS and hold a
   * certificate before it answers, and a school that renames its own address
   * silently breaks every link and bookmark its parents hold. So the editor
   * lives in the operator console (`/master/tenants/<id>/domains`) and this
   * shows the result.
   */
  domain: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<SchoolProfileInput>({
    resolver: zodResolver(schoolProfileSchema),
    values: {
      name: school.name,
      // `schoolBoards` rather than `school.boards` directly: a row saved before
      // 0226 backfilled has its one affiliation in the legacy scalar, and a
      // profile that renders it blank invites somebody to re-type it.
      boards: schoolBoards(school),
      affiliation_no: school.affiliation_no ?? '',
      address: school.address ?? '',
      city: school.city ?? '',
      state: school.state ?? '',
      pincode: school.pincode ?? '',
      country: school.country ?? '',
      phone: school.phone ?? '',
      alternate_phone: school.alternate_phone ?? '',
      email: school.email ?? '',
      website: school.website ?? '',
      sms_sender_id: school.sms_sender_id ?? '',
      auth_sms_sender_id: school.auth_sms_sender_id ?? '',
    },
  });

  /*
   * Company sender or own, as a choice rather than a text box that means
   * "company" when blank (0638). The column is still `sms_sender_id`, null for
   * the company sender, so choosing the company option clears it.
   */
  const [senderMode, setSenderMode] = useState<SmsSenderMode>(
    school.sms_sender_id?.trim() || smsSender.ownAccount ? 'own' : 'company',
  );
  const ownHeader = useWatch({ control: form.control, name: 'sms_sender_id' }) ?? '';

  function onSubmit(values: SchoolProfileInput) {
    // An empty header is stored as "company sender", so "own" with nothing
    // typed would save the opposite of what is on screen.
    if (senderMode === 'own' && !values.sms_sender_id?.trim()) {
      form.setError('sms_sender_id', {
        message: 'Enter your own sender ID, or choose the company sender.',
      });
      return;
    }
    startTransition(async () => {
      const result = await updateSchoolProfile(values);
      if (handleActionResult(form, result, { successMessage: 'School profile saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(15rem,20rem)]">
      <Card>
        <CardHeader>
          <CardTitle>Institution details</CardTitle>
          <CardDescription>
            What appears on the sign-in screen, on printed forms, receipts and transfer
            certificates, and in every message sent to parents.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5" noValidate>
              <FieldGroup
                title="Identity"
                description="The name and the boards this school runs under."
                columns={2}
              >
                <TextField
                  control={form.control}
                  name="name"
                  label="School name"
                  required
                  disabled={!canEdit}
                  className="sm:col-span-2"
                />
                <BoardPicker control={form.control} name="boards" disabled={!canEdit} />
                <TextField
                  control={form.control}
                  name="affiliation_no"
                  label="Affiliation number"
                  placeholder="e.g. 1030256"
                  description="Issued by the board. Printed on transfer certificates and mark sheets."
                  disabled={!canEdit}
                  className="sm:col-span-2"
                />
              </FieldGroup>

              <FieldGroup
                title="Address"
                description="Used in school letterheads and documents."
                columns={2}
              >
                <TextAreaField
                  control={form.control}
                  name="address"
                  label="Street address"
                  placeholder="Plot 14, Ring Road"
                  rows={2}
                  disabled={!canEdit}
                  className="sm:col-span-2"
                />
                <TextField control={form.control} name="city" label="City / town" disabled={!canEdit} />
                <TextField control={form.control} name="state" label="State" disabled={!canEdit} />
                <TextField
                  control={form.control}
                  name="pincode"
                  label="PIN code"
                  inputMode="numeric"
                  disabled={!canEdit}
                />
                <TextField
                  control={form.control}
                  name="country"
                  label="Country"
                  placeholder="India"
                  disabled={!canEdit}
                />
              </FieldGroup>

              <FieldGroup
                title="Contact"
                description="How families and the board reach the school."
                columns={2}
              >
                <TextField
                  control={form.control}
                  name="phone"
                  label="Phone"
                  type="tel"
                  autoComplete="tel"
                  disabled={!canEdit}
                />
                <TextField
                  control={form.control}
                  name="alternate_phone"
                  label="Alternate phone"
                  type="tel"
                  description="A landline beside a mobile, or the office beside the principal."
                  disabled={!canEdit}
                />
                {/*
                  The school's address AND the address it sends from.
                  `lib/messaging/send.ts` reads this exact field for the From
                  line of every fee reminder, receipt and notice, so the
                  description says so — an address a school treats as decorative
                  is one it will not notice is wrong until a parent replies into
                  a mailbox nobody reads.
                */}
                <div className="space-y-2">
                  <TextField
                    control={form.control}
                    name="email"
                    label="Email"
                    type="email"
                    autoComplete="email"
                    placeholder="office@yourschool.edu.in"
                    description="Also the address every email from this school is sent from, and the one parents reply to."
                    disabled={!canEdit}
                  />
                  <SenderVerification
                    school={school}
                    control={form.control}
                    canEdit={canEdit}
                  />
                </div>
                <TextField
                  control={form.control}
                  name="website"
                  label="Website"
                  placeholder="www.yourschool.edu.in"
                  description="Saved as a full address, so https:// is added if you leave it off."
                  disabled={!canEdit}
                />
                {/*
                  The other half of "who does a message come from".

                  The description names the DLT portal on purpose. An
                  unregistered header is not refused by the gateway — the
                  CARRIER drops it and nobody is told — so a school that treats
                  this as a free-text nickname gets silence rather than an
                  error, and the only place to warn them is here.
                */}
                <div className="space-y-2 sm:col-span-2">
                  <Label>SMS sender</Label>
                  <p className="text-xs text-muted-foreground">
                    The name parents see instead of a phone number. Choose your own only if
                    your school has its own sender registered on the DLT portal. An unregistered
                    one is refused.
                  </p>
                  <SmsSenderChoice
                    companyHeader={smsSender.companyHeader}
                    mode={senderMode}
                    onModeChange={(next) => {
                      setSenderMode(next);
                      // The company sender is stored as no header at all.
                      if (next === 'company') {
                        form.setValue('sms_sender_id', '', { shouldDirty: true });
                        form.clearErrors('sms_sender_id');
                      }
                    }}
                    header={ownHeader}
                    onHeaderChange={(value) =>
                      form.setValue('sms_sender_id', value, {
                        shouldDirty: true,
                        shouldValidate: form.formState.isSubmitted,
                      })
                    }
                    headerError={form.formState.errors.sms_sender_id?.message ?? null}
                    disabled={!canEdit}
                    ownAccount={smsSender.ownAccount}
                    commonTemplates={smsSender.commonTemplates}
                    ownTemplates={smsSender.ownTemplates}
                  />
                </div>
                {/*
                  The one field on this screen whose RIGHT answer is usually
                  blank, which is why the description leads with that.

                  Login credentials, password resets and OTPs go out on
                  SchoolRadar's own registered header by default (0492), so a
                  school that has not been through the DLT process can still
                  send somebody a way back into their account. Filling this in
                  opts out of that — which is correct for a school with its own
                  entity, and a silent outage for one without, because an
                  unregistered header is dropped by the carrier with no error
                  anywhere. Hence the warning rather than a bare label.
                */}
                <TextField
                  control={form.control}
                  name="auth_sms_sender_id"
                  label="Own sender ID for login &amp; OTP"
                  placeholder="Leave blank"
                  description="Leave blank to use SchoolRadar's sender for login, password reset and OTP. Enter your own sender only if it is registered for these messages on the DLT portal."
                  disabled={!canEdit}
                />
              </FieldGroup>

              {canEdit && (
                <div className="flex justify-end border-t border-border pt-3">
                  <Button type="submit" disabled={pending}>
                    {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    Save changes
                  </Button>
                </div>
              )}
            </form>
          </Form>
        </CardContent>
      </Card>

      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-1">
        <div className="sm:col-span-2 xl:col-span-1">
          <IdentityCard school={school} domain={domain} />
        </div>
        <ImageCard
          school={school}
          canEdit={canEdit}
          title="Logo"
          description="Shown at sign-in and on printed receipts and mark sheets."
          url={school.logo_url}
          fileNamePrefix="logo"
          accept={ACCEPTED_LOGO_TYPES}
          maxBytes={MAX_LOGO_BYTES}
          hint="PNG, JPG, WebP or SVG · up to 2 MB"
          aspect="aspect-video"
          fit="object-contain p-4"
          save={updateSchoolLogo}
        />
        <ImageCard
          school={school}
          canEdit={canEdit}
          title="School photo"
          description="Use a landscape photo of the school or campus."
          url={school.photo_url}
          fileNamePrefix="photo"
          accept={ACCEPTED_PHOTO_TYPES}
          maxBytes={MAX_PHOTO_BYTES}
          hint="PNG, JPG or WebP · up to 5 MB · landscape works best"
          aspect="aspect-video"
          fit="object-cover"
          save={updateSchoolPhoto}
        />
      </div>
    </div>
  );
}

/**
 * The two facts about a school that this screen shows but never edits.
 *
 * The code is what staff sign in with — changing it locks out every existing
 * account, so it has never been editable anywhere. The domain is editable, in
 * the card directly below this one; it is repeated here because "what is our
 * address?" is a question asked far more often than it is answered, and because
 * the assembled host (`name.schoolradar.in`) is the form of it people actually
 * need to copy.
 */
function IdentityCard({ school, domain }: { school: SchoolRow; domain: string | null }) {
  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Lock className="size-3.5 text-muted-foreground" aria-hidden />
          Read-only
        </CardTitle>
        <CardDescription>Set elsewhere, shown here so you can find it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ReadOnlyRow label="School code" value={school.code} hint="Staff sign in with this." />

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Domain</p>
          {domain ? (
            <>
              <CopyableValue value={domain} icon={Globe} />
              <p className="text-xs text-muted-foreground">
                Your sign-in address, with your logo and name already on it. Ask SchoolRadar to
                change it — the address has to be set up on our side before it answers.
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              No sign-in address of your own yet — staff and parents sign in with the school code
              above. Ask SchoolRadar for one.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ReadOnlyRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <CopyableValue value={value} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * A value you are meant to read out, send to somebody, or paste into a browser.
 *
 * Selectable text is not enough on a phone, where selecting a subdomain
 * accurately is a fiddle; the copy button is the whole point of showing it.
 */
function CopyableValue({
  value,
  icon: Icon,
}: {
  value: string;
  icon?: typeof Globe;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex items-center gap-1.5 rounded-lg bg-surface px-2.5 py-2 ring-1 ring-inset ring-border">
      {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
      <code className="min-w-0 flex-1 truncate font-mono text-sm">{value}</code>
      {Icon === Globe && (
        <Button asChild size="icon" variant="ghost" className="size-7 shrink-0">
          <a
            href={`https://${value}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${value}`}
          >
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </Button>
      )}
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-7 shrink-0"
        aria-label={`Copy ${value}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            // Long enough to be seen, short enough that the tick is not still
            // there when the value is copied a second time.
            setTimeout(() => setCopied(false), 1500);
          } catch {
            toast.error('Your browser would not let the page copy that.');
          }
        }}
      >
        {copied ? (
          <Check className="size-3.5 text-success-strong" aria-hidden />
        ) : (
          <Copy className="size-3.5" aria-hidden />
        )}
      </Button>
    </div>
  );
}

/**
 * One uploader, two pictures.
 *
 * The crest and the photograph differ only in what they accept, how big they
 * may be and the box they are shown in — everything else, down to the
 * tenant-prefixed upload path and the "replace or remove" pair of buttons, was
 * the same code written twice before the school photo existed.
 */
function ImageCard({
  school,
  canEdit,
  title,
  description,
  url,
  fileNamePrefix,
  accept,
  maxBytes,
  hint,
  aspect,
  fit,
  save,
}: {
  school: SchoolRow;
  canEdit: boolean;
  title: string;
  description: string;
  url: string | null;
  /** Distinguishes the two images inside one tenant folder. */
  fileNamePrefix: string;
  accept: string[];
  maxBytes: number;
  hint: string;
  aspect: string;
  fit: string;
  save: (path: string | null) => Promise<ActionResult<null>>;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function handleUpload(file: File) {
    if (!accept.includes(file.type)) {
      toast.error(`Use ${accept.map((type) => type.replace('image/', '').toUpperCase()).join(', ')}.`);
      return;
    }
    if (file.size > maxBytes) {
      toast.error(`The ${title.toLowerCase()} must be under ${Math.round(maxBytes / 1024 / 1024)} MB.`);
      return;
    }

    setUploading(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'png';
      // Tenant-prefixed path keeps one school's uploads out of another's way,
      // and the timestamp defeats the CDN cache that `upsert` alone would not.
      const path = `${school.id}/${fileNamePrefix}-${Date.now()}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from('logos')
        .upload(path, file, { upsert: true, cacheControl: '3600' });

      if (uploadError) {
        toast.error(uploadError.message);
        return;
      }

      // The path, not `getPublicUrl()`: an address names this Supabase project
      // and breaks when the data moves to another one (`@/lib/storage/public`).
      toastResult(await save(path), `${title} updated.`);
      router.refresh();
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  const inputId = `${fileNamePrefix}-upload`;

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          className={cn(
            'flex w-full items-center justify-center overflow-hidden rounded-lg border bg-surface',
            aspect,
          )}
        >
          {url ? (
            <Image
              src={url}
              alt={`${school.name} ${title.toLowerCase()}`}
              width={640}
              height={480}
              className={cn('size-full', fit)}
              unoptimized
            />
          ) : (
            <Building2 className="size-12 text-muted-foreground" aria-hidden />
          )}
        </div>

        {canEdit && (
          <div className="space-y-2">
            <Label htmlFor={inputId} className="sr-only">
              Upload {title.toLowerCase()}
            </Label>
            <Input
              id={inputId}
              ref={inputRef}
              type="file"
              accept={accept.join(',')}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) handleUpload(file);
              }}
            />
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
            >
              {uploading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <ImageUp className="size-4" aria-hidden />
              )}
              {url ? `Replace ${title.toLowerCase()}` : `Upload ${title.toLowerCase()}`}
            </Button>

            {url && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full text-destructive"
                disabled={uploading}
                onClick={async () => {
                  toastResult(await save(null), `${title} removed.`);
                  router.refresh();
                }}
              >
                <Trash2 className="size-4" aria-hidden />
                Remove
              </Button>
            )}
            <p className="text-xs text-muted-foreground">{hint}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The Verify button, and the badge it earns.
 *
 * ── Why the badge is checked against `email_verified_for` ─────────────────
 * A tick means "somebody proved they can read THIS address", not "this school
 * verified something once". So the stored proof carries the address it refers
 * to, and the badge only shows while that still equals the address on the
 * profile. 0307 has a trigger doing the same thing at the database level; this
 * is the reader's half of the same rule.
 *
 * ── Why an unsaved edit disables the button ───────────────────────────────
 * The action mails the link to whatever is SAVED, deliberately — a form that
 * could send a link to an address the school has not committed to is a form
 * that can be used to mail a stranger. So typing a new address without saving
 * gets "save it first" rather than a button that quietly verifies the old one.
 *
 * ── What the tick does not claim ──────────────────────────────────────────
 * That messages will DISPLAY this address. Providers overrule the From header —
 * Gmail replaces it with the account that signed in unless the address is a
 * verified alias there — and a badge read as a delivery guarantee would be
 * worse than none. The line under it says so.
 */
function SenderVerification({
  school,
  control,
  canEdit,
}: {
  school: SchoolRow;
  /**
   * `useWatch` rather than the `watch()` the rest of this form uses.
   *
   * `watch()` returns a fresh function every render, so passing its result into
   * a child opts the whole component out of React Compiler's memoization —
   * which the lint rule says out loud. `useWatch` subscribes to the one field
   * and is safe to read here.
   */
  control: Control<SchoolProfileInput>;
  canEdit: boolean;
}) {
  const typed = useWatch({ control, name: 'email' }) ?? '';
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [sentTo, setSentTo] = useState<string | null>(null);

  const saved = school.email?.trim() ?? '';
  const verified =
    Boolean(school.email_verified_at) &&
    (school.email_verified_for?.trim() ?? '') === saved &&
    saved !== '';

  if (!saved) return null;

  if (verified) {
    return (
      <p className="flex items-start gap-2 text-sm text-success-strong">
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          Verified — someone confirmed they can read this mailbox.{' '}
          <span className="text-muted-foreground">
            Whether messages display this address is up to your mail provider.
          </span>
        </span>
      </p>
    );
  }

  const unsaved = typed.trim() !== saved;

  function send() {
    startTransition(async () => {
      const data = toastResult(await sendSenderVerification());
      if (data) {
        setSentTo(data.sentTo);
        toast.success(`Link sent to ${data.sentTo}.`);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canEdit || pending || unsaved}
          onClick={send}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <MailCheck className="size-4" aria-hidden />
          )}
          {sentTo ? 'Send the link again' : 'Verify this address'}
        </Button>
        <span className="text-sm text-muted-foreground">
          {unsaved
            ? 'Save your changes first, then verify.'
            : sentTo
              ? `Link sent to ${sentTo}. Open it from that mailbox — it lasts an hour.`
              : 'Not verified yet.'}
        </span>
      </div>
    </div>
  );
}
