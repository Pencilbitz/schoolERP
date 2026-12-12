'use client';

import { Loader2, Settings2, Zap } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { createEnquiry } from '@/features/admission/actions';
import {
  quickAddForm,
  type QuickAddForm,
  type QuickAddFormField,
} from '@/features/admission/quick-add-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * An enquiry taken in the time a telephone call allows.
 *
 * ── What this is not ──────────────────────────────────────────────────────
 * A second enquiry form. It posts to `createEnquiry`, the same action the long
 * form posts to, so every rule that applies there applies here: the entry-stage
 * check, custom-field resolution, the school's own required list, the database
 * triggers. Nothing saved through this route has skipped anything.
 *
 * What it leaves out is the ASKING. The long form draws every section the
 * school arranged across eight tabs; this draws the handful they ticked for
 * Quick add, in one column, in the order the form itself puts them.
 *
 * ── Why the whole form comes from the server ─────────────────────────────
 * The school's choice is a list of `source:key` strings, and a string is not a
 * form. What each means — the label after the school renamed it, its type, a
 * custom field's options, whether it is mandatory — is the resolved layout's to
 * say. So this component knows how to DRAW a field and nothing about which
 * fields exist: rename one under Form fields and it is renamed here, add a
 * custom question and ticking it is all that is needed.
 *
 * ── Why a refusal is not swallowed ────────────────────────────────────────
 * If a field is mandatory on the enquiry form and not on the short one,
 * `createEnquiry` refuses the save and names it. The dialog shows the refusal
 * and points at the long form, because the record the clerk has half-typed is
 * still worth keeping. Quietly stripping the rule to make quick add succeed
 * would make the school's own configuration a lie.
 */

export function QuickAddDialog({
  open,
  onOpenChange,
  entryStage,
  canConfigure,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The stage this school starts records at — always at least the enquiry. */
  entryStage: string;
  canConfigure: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<QuickAddForm | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, startTransition] = useTransition();

  /**
   * Fetched when the dialog is first opened, not with the hub.
   *
   * A school that never opens quick add should not pay for a layout resolution
   * on every render of the pipeline, and it is imperceptible next to the
   * dialog's own animation. Re-fetched on every open rather than cached for the
   * session, because the fields are a setting somebody may have just changed in
   * another tab — a form one save out of date is worse than a fetch.
   */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void quickAddForm().then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setForm(result.data);
      /**
       * The year is answered before the dialog is looked at.
       *
       * It is the only field on the short form whose right answer is already
       * known — the pipeline behind this dialog is filtering by it — and the
       * only one whose being left blank loses the record rather than just
       * leaving it incomplete. Seeded rather than made mandatory: a clerk
       * should be able to take the call without a dropdown in the way, and the
       * one who IS taking next year's admissions still has it to change.
       */
      const sessionField = result.data.fields.find(
        (field) => field.source === 'column' && field.key === 'academic_session_id',
      );
      if (sessionField && result.data.defaultSessionId) {
        const { uid } = sessionField;
        const value = result.data.defaultSessionId;
        setValues((current) => (current[uid] ? current : { ...current, [uid]: value }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const fields = form?.fields ?? [];

  function set(uid: string, value: string) {
    setValues((current) => ({ ...current, [uid]: value }));
    // Cleared as it is corrected, not on the next submit. A red field that
    // stays red while somebody types into it reads as "still wrong".
    setErrors((current) => {
      if (!current[uid]) return current;
      const rest = { ...current };
      delete rest[uid];
      return rest;
    });
  }

  /** The client-side half. The server re-checks all of it. */
  function validate(): Record<string, string> {
    const found: Record<string, string> = {};

    for (const field of fields) {
      if (!field.required) continue;
      if (!(values[field.uid] ?? '').trim()) found[field.uid] = `${field.label} is required.`;
    }

    // The one cross-field rule the long form applies, applied here for the same
    // reason: an enquiry nobody can be called back on is not an enquiry. Only
    // against the fields actually on this form — a school that shows neither is
    // refused at the settings screen, not here.
    const phone = fields.find((f) => f.source === 'column' && f.key === 'phone');
    const email = fields.find((f) => f.source === 'column' && f.key === 'email');
    if (phone || email) {
      const reachable =
        (phone && values[phone.uid]?.trim()) || (email && values[email.uid]?.trim());
      if (!reachable) {
        found[(phone ?? email)!.uid] =
          'Enter a phone number or an email address. An enquiry with neither cannot be followed up.';
      }
    }

    return found;
  }

  function reset() {
    setValues({});
    setErrors({});
  }

  function submit(andOpen: boolean) {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    startTransition(async () => {
      /**
       * Built into the three bags `enquirySchema` expects.
       *
       * A column is a column; a `detail` is a key inside `details`; a custom
       * field is a key inside `custom_fields`. Getting this wrong would post a
       * school's own question as a column that does not exist, and the insert
       * would fail on a name nobody recognises.
       */
      const payload: Record<string, unknown> = { status: entryStage };
      const details: Record<string, unknown> = {};
      const custom: Record<string, unknown> = {};

      for (const field of fields) {
        const value = (values[field.uid] ?? '').trim();
        if (!value) continue;
        if (field.source === 'column') payload[field.key] = value;
        else if (field.source === 'detail') details[field.key] = value;
        else custom[field.key] = value;
      }

      if (Object.keys(details).length > 0) payload.details = details;
      if (Object.keys(custom).length > 0) payload.custom_fields = custom;

      const result = await createEnquiry(payload);

      if (!result.ok) {
        // Field errors land on the inputs that exist; anything naming a field
        // this form does not draw is said in a sentence, because a message with
        // nowhere to point is a message nobody can act on.
        const byUid = new Map(fields.map((field) => [field.key, field.uid]));
        const placed: Record<string, string> = {};
        const orphaned: string[] = [];
        for (const [key, messages] of Object.entries(result.fieldErrors ?? {})) {
          const message = messages?.[0];
          if (!message) continue;
          const uid = byUid.get(key.split('.').pop() ?? key);
          if (uid) placed[uid] = message;
          else orphaned.push(message);
        }
        setErrors(placed);

        toast.error(
          orphaned.length > 0
            ? `${result.error} ${orphaned.join(' ')} Use the full form to fill these in.`
            : result.error,
        );
        return;
      }

      const name = fields.find((f) => f.key === 'student_name');
      toast.success(`${(name && values[name.uid]?.trim()) || 'Enquiry'} added.`);
      reset();
      onOpenChange(false);

      // Two ways out, because there are two reasons to be here: one more call is
      // waiting, or this family needs the rest of their record filled in.
      if (andOpen) router.push(`/admission/${result.data.id}`);
      else router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader icon={Zap}>
          <DialogTitle>
            Quick add
          </DialogTitle>
          <DialogDescription>
            Enough to call the family back. The record can be completed later — it goes into the
            pipeline exactly like one taken on the full form.
          </DialogDescription>
        </DialogHeader>

        {form === null ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the form…
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((field) => (
              <div
                key={field.uid}
                className={cn('space-y-1.5', field.wide && 'sm:col-span-2')}
              >
                <Label htmlFor={`quick-${field.uid}`} className="text-xs font-medium">
                  {field.label}
                  {field.required && (
                    <span className="text-destructive" aria-label="required">
                      *
                    </span>
                  )}
                </Label>
                <QuickInput
                  field={field}
                  value={values[field.uid] ?? ''}
                  onChange={(value) => set(field.uid, value)}
                  invalid={Boolean(errors[field.uid])}
                  reference={form}
                  chosenClass={classValueOf(fields, values)}
                />
                {errors[field.uid] && (
                  <p className="text-xs font-medium text-destructive">{errors[field.uid]}</p>
                )}
              </div>
            ))}

            {canConfigure && (
              <p className="text-xs text-muted-foreground sm:col-span-2">
                <Link
                  href="/settings/form-fields/enquiry"
                  className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
                >
                  <Settings2 className="size-3.5" aria-hidden />
                  Choose which fields appear here
                </Link>
              </p>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => submit(true)}
              disabled={pending || form === null}
            >
              Save and open
            </Button>
            <Button onClick={() => submit(false)} disabled={pending || form === null}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */

/** The class currently chosen, so the section list can follow it. */
function classValueOf(fields: QuickAddFormField[], values: Record<string, string>): string {
  const field = fields.find((f) => f.source === 'column' && f.key === 'class_applied');
  return field ? (values[field.uid] ?? '') : '';
}

/**
 * One input, chosen by the field's own type.
 *
 * The two live lists are special-cased by key rather than by type: `class_applied`
 * and `section` are plain text columns as far as the registry is concerned —
 * the form stores what the parent said — but a clerk should be picking from the
 * classes the school actually runs, which is a fact only the server holds.
 */
function QuickInput({
  field,
  value,
  onChange,
  invalid,
  reference,
  chosenClass,
}: {
  field: QuickAddFormField;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  reference: QuickAddForm;
  chosenClass: string;
}) {
  const id = `quick-${field.uid}`;
  const isClass = field.source === 'column' && field.key === 'class_applied';
  const isSection = field.source === 'column' && field.key === 'section';
  // The one field whose value is an id rather than the words somebody said, so
  // its list cannot come from the registry the way `source` and `gender` do.
  const isSession = field.source === 'column' && field.key === 'academic_session_id';

  if (isClass || isSection || isSession || field.type === 'select') {
    const options = isClass
      ? reference.classes.map((name) => ({ label: name, value: name }))
      : isSection
        ? (reference.sectionsByClass[chosenClass] ?? []).map((name) => ({
            label: name,
            value: name,
          }))
        : isSession
          ? reference.sessions.map((row) => ({ label: row.name, value: row.id }))
          : field.options;

    return (
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-invalid={invalid} className="w-full">
          <SelectValue
            placeholder={
              // An empty section list because no class is chosen yet is a
              // different thing from a school with no sections, and a clerk
              // staring at an empty dropdown deserves to be told which.
              isSection && !chosenClass
                ? 'Choose a class first'
                : options.length === 0
                  ? 'Nothing set up yet'
                  : 'Choose'
            }
          >
            {/* The label as children, not left to the value — the trigger
                renders blank otherwise, app-wide. It matters most here: the
                session's value is an id, so the blank was the year. */}
            {options.find((option) => option.value === value)?.label}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (field.type === 'date') {
    return (
      <DatePicker id={id} value={value || null} onChange={(next) => onChange(next ?? '')} clearable />
    );
  }

  if (field.type === 'multiline') {
    return (
      <Textarea
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
        aria-invalid={invalid}
      />
    );
  }

  if (field.type === 'boolean') {
    return (
      /* The word is a SIBLING <label htmlFor>, not a <label> around the box.
         Radix renders a Checkbox as a <button>, and a <label> forwards
         activation to the control it wraps, so the two re-fire at each other
         until the tab stops answering. The field's own label above already
         points at this same id, which is the safe shape — it is not an
         ancestor of the control. */
      <div className="flex h-9 items-center gap-2 text-sm">
        <Checkbox
          id={id}
          checked={value === 'true'}
          onCheckedChange={(next) => onChange(next === true ? 'true' : '')}
        />
        <label htmlFor={id} className="cursor-pointer">
          Yes
        </label>
      </div>
    );
  }

  return (
    <Input
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      type={field.type === 'email' ? 'email' : field.type === 'number' ? 'number' : 'text'}
      inputMode={field.type === 'tel' ? 'tel' : undefined}
      aria-invalid={invalid}
    />
  );
}
