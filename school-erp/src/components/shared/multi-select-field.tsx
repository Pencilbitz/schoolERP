'use client';

import type { FieldValues } from 'react-hook-form';

import { ChevronDown } from '@/components/icon-set';
import type { Option } from '@/components/shared/form-fields';
import { Labelled, type BaseFieldProps } from '@/components/shared/text-field';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormMessage,
} from '@/components/ui/form';
import { cn } from '@/lib/utils';

/**
 * A select that takes more than one answer. The value is an array, in the order
 * of `options`.
 */
export function MultiSelectField<TValues extends FieldValues>({
  control,
  name,
  label,
  description,
  placeholder = 'Select…',
  disabled,
  required,
  className,
  options,
  exclusive,
}: BaseFieldProps<TValues> & {
  options: Option[];
  /**
   * An option that already means all the others. Choosing it clears them, and
   * choosing one of them clears it.
   */
  exclusive?: string;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => {
        const chosen = new Set(((field.value ?? []) as unknown[]).map(String));
        const summary = options
          .filter((option) => chosen.has(String(option.value)))
          .map((option) => option.label)
          .join(', ');

        function toggle(value: string, on: boolean) {
          const next = new Set(value === exclusive ? [] : chosen);
          if (exclusive !== undefined) next.delete(exclusive);
          if (on) next.add(value);
          else next.delete(value);
          field.onChange(options.map((option) => String(option.value)).filter((v) => next.has(v)));
        }

        return (
          <FormItem className={className}>
            <Labelled label={label} required={required} />
            <DropdownMenu onOpenChange={(open) => !open && field.onBlur()}>
              <FormControl>
                <DropdownMenuTrigger
                  ref={field.ref}
                  disabled={disabled || options.length === 0}
                  // The field's label would otherwise be the whole name, and
                  // what is chosen would never be read out.
                  aria-label={`${label}: ${summary || 'none chosen'}`}
                  // The same look as `SelectTrigger`, beside which it sits.
                  className={cn(
                    'flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-2 text-sm',
                    'transition-[color,border-color,box-shadow] outline-none hover:border-input/80',
                    'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25',
                    'data-[state=open]:border-ring data-[state=open]:ring-2 data-[state=open]:ring-ring/30',
                    'disabled:cursor-not-allowed disabled:opacity-60',
                    'aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/25',
                  )}
                >
                  <span className={cn('truncate', !summary && 'text-muted-foreground/70')}>
                    {summary || placeholder}
                  </span>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </DropdownMenuTrigger>
              </FormControl>
              <DropdownMenuContent
                align="start"
                className="w-(--radix-dropdown-menu-trigger-width)"
                // Named here because `FormControl` replaces the trigger's id,
                // which is what the menu would be labelled by.
                aria-label={label}
                aria-labelledby={undefined}
              >
                {options.map((option) => (
                  <DropdownMenuCheckboxItem
                    key={String(option.value)}
                    checked={chosen.has(String(option.value))}
                    disabled={option.disabled}
                    onCheckedChange={(on) => toggle(String(option.value), on === true)}
                    // Stay open: choosing several is the point.
                    onSelect={(event) => event.preventDefault()}
                  >
                    {option.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {description && <FormDescription>{description}</FormDescription>}
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}
