'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Check, PenLine, RotateCcw, Wand2 } from '@/components/icon-set';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { saveAutoNumberingSettings } from '../actions';

/**
 * What number each kind of document gets.
 *
 * ── What this screen looked like before ───────────────────────────────────
 * An accordion of ten rows, one open at a time, with the settings hidden
 * inside and three things working against the person using it.
 *
 * The header carried a "User Generated / System Generated" PILL that looked
 * exactly like a control and was not one — the real switch lived inside the
 * form, so clicking the obvious thing did nothing.
 *
 * The PREVIEW was the last element of the opened panel, below four inputs and
 * a divider. "What will my number actually look like?" is the only question
 * anybody brings to this screen, and it was the hardest thing on it to see.
 *
 * And the colours were hard-coded — `slate-900`, `bg-white`, `blue-600` — so
 * the one screen in the product that ignored the school's own theme was the
 * one a school configures on its first day.
 *
 * ── What it is now ───────────────────────────────────────────────────────
 * A card per document, all open, nothing to expand. The preview is the
 * biggest thing on each card because it is the answer. The mode is one real
 * control. The fields are the same four, saved by the same action, into the
 * same table — the process has not changed, only how much of it you can see.
 */

/**
 * ── Why each prefix is written out ────────────────────────────────────────
 * The default used to be `entity.id.substring(0, 2)`, and the first two
 * letters are not unique: PurchaseOrder and Purchase both give "PU", SaleOrder
 * and SaleReturn both give "SA". Four document types, two prefixes — so a
 * school that accepted the defaults would put `PU-1001` on a purchase order
 * AND on a purchase, and `SA-1001` on a sale order and a sale return. Nothing
 * in the product would object, and the ambiguity would only show up months
 * later when somebody tried to find one of them.
 *
 * Spelled out, they are also the abbreviations a storekeeper already uses —
 * GRN, PO, INV — rather than a machine's idea of a short name.
 *
 * Only the DEFAULT changes. A school that has already saved a prefix keeps it:
 * the card reads `saved?.prefix ?? default`, and renumbering a store that has
 * issued documents is not something a UI change may do.
 */
const ENTITIES = [
  { id: 'PurchaseOrder', name: 'Purchase order', prefix: 'PO', desc: 'Sent to a vendor to order goods' },
  { id: 'GoodsReceiptNote', name: 'Goods receipt note', prefix: 'GRN', desc: 'Recorded when the goods arrive' },
  { id: 'Purchase', name: 'Purchase', prefix: 'PUR', desc: 'A purchase recorded against a bill' },
  { id: 'SaleOrder', name: 'Sale order', prefix: 'SO', desc: 'Items sold from the store' },
  { id: 'SaleReturn', name: 'Sale return', prefix: 'SR', desc: 'Items a buyer sent back' },
  { id: 'Issue', name: 'Issue', prefix: 'ISS', desc: 'Stock given out to staff or students' },
  { id: 'Payment', name: 'Payment', prefix: 'PAY', desc: 'A payment made to a vendor' },
  { id: 'Adjustment', name: 'Adjustment', prefix: 'ADJ', desc: 'A correction to what the store holds' },
  { id: 'Requirement', name: 'Requirement', prefix: 'REQ', desc: 'A department asking for something' },
  { id: 'Quotation', name: 'Quotation', prefix: 'QUO', desc: 'A price a vendor quoted' },
];

interface NumberingRow {
  entity_type: string;
  prefix: string | null;
  starting_number: number | null;
  number_length: number | null;
  separator: string | null;
  is_system_generated: boolean | null;
  is_active: boolean | null;
}

export function AutoNumberingWorkspace({ initialData }: { initialData: NumberingRow[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {ENTITIES.map((entity) => (
        <NumberingCard
          key={entity.id}
          entity={entity}
          saved={initialData.find((row) => row.entity_type === entity.id) ?? null}
        />
      ))}
    </div>
  );
}

function NumberingCard({
  entity,
  saved,
}: {
  entity: (typeof ENTITIES)[number];
  saved: NumberingRow | null;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  const defaults = {
    entity_type: entity.id,
    prefix: saved?.prefix ?? entity.prefix,
    starting_number: saved?.starting_number ?? 1001,
    number_length: saved?.number_length ?? 4,
    separator: saved?.separator ?? '-',
    is_system_generated: saved?.is_system_generated ?? true,
    is_active: saved?.is_active ?? true,
  };

  const { control, handleSubmit, watch, reset, formState } = useForm({ defaultValues: defaults });

  const prefix = watch('prefix');
  const separator = watch('separator');
  const start = watch('starting_number');
  const length = watch('number_length');
  const automatic = watch('is_system_generated');

  /**
   * The whole point of the screen, computed as you type.
   *
   * `Number(start)` because an `<input type="number">` hands back a STRING,
   * and `String('1001').padStart(4,'0')` is a no-op that silently showed an
   * unpadded preview beside a padded reality.
   */
  const preview = `${prefix ?? ''}${separator ?? ''}${String(Number(start) || 0).padStart(
    Number(length) || 4,
    '0',
  )}`;

  const onSubmit = handleSubmit(async (values) => {
    setSaving(true);
    try {
      const result = await saveAutoNumberingSettings(values);
      if (!result.ok) {
        toast.error(`${entity.name} was not saved`, { description: result.error });
        return;
      }
      toast.success(`${entity.name} numbers will look like ${preview}`);
      reset(values);
      router.refresh();
    } finally {
      setSaving(false);
    }
  });

  return (
    <Card className={automatic ? undefined : 'opacity-90'}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-base">{entity.name}</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">{entity.desc}</p>
          </div>
          {saved ? (
            <Badge variant="outline" className="shrink-0 gap-1">
              <Check className="size-3" aria-hidden />
              Set up
            </Badge>
          ) : (
            <Badge variant="outline" className="shrink-0 text-muted-foreground">
              Using defaults
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/*
          The answer, first and largest.

          A school setting this up is checking one thing: that the number on
          the paper will read the way they want. Everything below is how you
          change it.
        */}
        <div className="rounded-lg border border-card-border bg-accent/25 px-4 py-3 text-center">
          <p className="eyebrow">Next number will be</p>
          <p className="mt-1 font-mono text-2xl font-semibold tracking-tight">
            {automatic ? preview : 'Typed in by hand'}
          </p>
        </div>

        {/*
          One real control, where the fake pill used to be. Two buttons rather
          than a switch because "automatic or by hand" is a choice between two
          named things, and a switch makes the reader guess which way is which.
        */}
        <Controller
          name="is_system_generated"
          control={control}
          render={({ field }) => (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="How numbers are given">
              <Button
                type="button"
                role="radio"
                aria-checked={field.value === true}
                variant={field.value ? 'default' : 'outline'}
                size="sm"
                onClick={() => field.onChange(true)}
              >
                <Wand2 className="size-3.5" aria-hidden />
                Automatic
              </Button>
              <Button
                type="button"
                role="radio"
                aria-checked={field.value === false}
                variant={field.value ? 'outline' : 'default'}
                size="sm"
                onClick={() => field.onChange(false)}
              >
                <PenLine className="size-3.5" aria-hidden />
                By hand
              </Button>
            </div>
          )}
        />

        <form onSubmit={onSubmit} className="space-y-4">
          <fieldset
            disabled={!automatic}
            className="grid grid-cols-2 gap-3 disabled:opacity-50"
          >
            <div className="space-y-1.5">
              <Label htmlFor={`${entity.id}-prefix`}>Starts with</Label>
              <Controller
                name="prefix"
                control={control}
                render={({ field }) => (
                  <Input id={`${entity.id}-prefix`} {...field} value={field.value ?? ''} placeholder="PO" />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${entity.id}-separator`}>Then</Label>
              <Controller
                name="separator"
                control={control}
                render={({ field }) => (
                  <Input id={`${entity.id}-separator`} {...field} value={field.value ?? ''} placeholder="-" maxLength={3} />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${entity.id}-start`}>Count from</Label>
              <Controller
                name="starting_number"
                control={control}
                render={({ field }) => (
                  <Input id={`${entity.id}-start`} type="number" min={0} {...field} value={field.value ?? 0} />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${entity.id}-length`}>Digits</Label>
              <Controller
                name="number_length"
                control={control}
                render={({ field }) => (
                  <Input id={`${entity.id}-length`} type="number" min={1} max={10} {...field} value={field.value ?? 4} />
                )}
              />
            </div>
          </fieldset>

          <div className="flex items-center justify-end gap-2">
            {/*
              Only offered once something has been changed, and it undoes YOUR
              edits rather than clearing the form — `reset()` with no argument
              beside a Save button is a button that looks destructive and is
              one keystroke away from the safe one.
            */}
            {formState.isDirty && (
              <Button type="button" variant="ghost" size="sm" onClick={() => reset()}>
                <RotateCcw className="size-3.5" aria-hidden />
                Undo
              </Button>
            )}
            <Button type="submit" size="sm" disabled={saving || !formState.isDirty}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
