'use client';

import { useId } from 'react';

import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';

export type SmsSenderMode = 'company' | 'own';

/**
 * Company sender or the school's own: one choice, the same on both screens that
 * ask it (0638).
 *
 * The operator asks it on Master → Tenants → Integrations, and the school asks
 * it on Settings → School profile. Both write `schools.sms_sender_id`, where
 * null means the company sender. The choice is shown as two options rather than
 * a blank-means-default text box because the important consequence is not the
 * header but the templates: the common templates fit only the company header,
 * and a school on its own header sends only the wording registered under it.
 *
 * Each card is a <div> with a SIBLING <label htmlFor>, not a <label> wrapping
 * the radio. Radix renders the radio as a <button>, and a wrapping label re-fires
 * the click at it in a loop (see AllocateSubjectsDialog).
 */
export function SmsSenderChoice({
  companyHeader,
  mode,
  onModeChange,
  header,
  onHeaderChange,
  headerError,
  disabled = false,
  ownAccount = false,
  commonTemplates,
  ownTemplates,
}: {
  companyHeader: string | null;
  mode: SmsSenderMode;
  onModeChange: (mode: SmsSenderMode) => void;
  header: string;
  onHeaderChange: (header: string) => void;
  headerError?: string | null;
  disabled?: boolean;
  /** The school has a gateway account of its own: the company header is not on it. */
  ownAccount?: boolean;
  /** How many common templates the company option brings. Omitted where unknown. */
  commonTemplates?: number;
  /** How many approved templates of its own the school has. Omitted where unknown. */
  ownTemplates?: number;
}) {
  const id = useId();
  const companyDisabled = disabled || ownAccount || !companyHeader;

  return (
    <RadioGroup
      value={mode}
      onValueChange={(value) => onModeChange(value as SmsSenderMode)}
      className="grid gap-2 sm:grid-cols-2"
      disabled={disabled}
    >
      <div
        className={cn(
          'flex items-start gap-3 rounded-lg border border-border p-3 text-sm transition-colors',
          mode === 'company' ? 'border-primary/40 bg-primary-subtle/40' : 'hover:bg-accent/30',
          companyDisabled && mode !== 'company' && 'opacity-60',
        )}
      >
        <RadioGroupItem
          value="company"
          id={`${id}-company`}
          className="mt-0.5"
          disabled={companyDisabled}
        />
        <label htmlFor={`${id}-company`} className="min-w-0 flex-1 cursor-pointer">
          <span className="font-medium">
            Company sender{companyHeader ? ` (${companyHeader})` : ''}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {ownAccount
              ? 'Not available: this school has its own SMS account, and the company sender is registered on ours.'
              : !companyHeader
                ? 'No company sender is set yet.'
                : commonTemplates === undefined
                  ? 'Ready to use. Uses the common templates the company has registered.'
                  : commonTemplates === 0
                    ? 'Ready to use. The company has not registered any common templates yet.'
                    : commonTemplates === 1
                    ? 'Ready to use. Uses the 1 common template the company has registered.'
                    : `Ready to use. Uses the ${commonTemplates} common templates the company has registered.`}
          </span>
        </label>
      </div>

      <div
        className={cn(
          'flex items-start gap-3 rounded-lg border border-border p-3 text-sm transition-colors',
          mode === 'own' ? 'border-primary/40 bg-primary-subtle/40' : 'hover:bg-accent/30',
        )}
      >
        <RadioGroupItem value="own" id={`${id}-own`} className="mt-0.5" disabled={disabled} />
        <div className="min-w-0 flex-1 space-y-2">
          <label htmlFor={`${id}-own`} className="block cursor-pointer">
            <span className="font-medium">The school’s own sender</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              Its own header, registered on the DLT portal. Uses only the school’s own
              templates
              {ownTemplates === undefined
                ? '.'
                : ownTemplates === 0
                  ? ', and it has no approved SMS template yet.'
                  : ownTemplates === 1
                    ? ' (1 approved).'
                    : ` (${ownTemplates} approved).`}
            </span>
          </label>
          {mode === 'own' && (
            <div className="space-y-1">
              <Input
                value={header}
                // DLT headers are upper case. Stored as shown, so the profile,
                // the console and the gateway all read the same six letters.
                onChange={(event) => onHeaderChange(event.target.value.toUpperCase())}
                placeholder="ABCSCH"
                maxLength={11}
                disabled={disabled}
                aria-label="The school’s own sender ID"
                aria-invalid={Boolean(headerError)}
                className="h-8 max-w-40 font-mono"
              />
              {headerError && <p className="text-xs text-destructive">{headerError}</p>}
            </div>
          )}
        </div>
      </div>
    </RadioGroup>
  );
}
