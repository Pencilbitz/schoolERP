'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Pencil, Plus, Shield, Trash2, UserCog, Users } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { createHouse, deleteHouse, updateHouse } from '@/features/academic-setup/actions';
import { houseSchema, type HouseInput } from '@/features/academic-setup/schema';
import type { StaffOption } from '@/features/academic-setup/constants';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { HouseRow } from '@/types/database';

interface HousesWorkspaceProps {
  houses: HouseRow[];
  counts: Record<string, number>;
  teachers: StaffOption[];
  yearName: string | null;
  canEdit: boolean;
}

/**
 * The colours a school actually picks.
 *
 * Houses are named after them — Ruby, Emerald, Sapphire — so the palette is
 * eight saturated hues far enough apart to be named, rather than a ramp. It is
 * a shortcut, not a restriction: the hex box beside it takes anything.
 */
const PRESETS = [
  '#dc2626', // ruby
  '#ea580c', // amber
  '#ca8a04', // gold
  '#16a34a', // emerald
  '#0d9488', // teal
  '#2563eb', // sapphire
  '#7c3aed', // amethyst
  '#db2777', // rose
];

/**
 * Black or white, whichever can be read on this house's colour.
 *
 * A house colour is typed in by a school, so nothing here can assume it is dark
 * enough for white text — "Gold" is a real house name and `#facc15` is a real
 * answer to it. Relative luminance per WCAG, with the 0.6 threshold that puts
 * the switch where the two contrast ratios cross.
 */
function readableOn(hex: string): string {
  const value = hex.replace('#', '');
  if (value.length !== 6) return '#ffffff';

  const channel = (from: number) => {
    const raw = parseInt(value.slice(from, from + 2), 16) / 255;
    return raw <= 0.03928 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4;
  };

  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance > 0.36 ? '#111827' : '#ffffff';
}

/** The letters that stand in for a house before anybody gives it a code. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('')
    .toUpperCase();
}

export function HousesWorkspace({
  houses,
  counts,
  teachers,
  yearName,
  canEdit,
}: HousesWorkspaceProps) {
  const router = useRouter();
  const [editing, setEditing] = useState<HouseRow | null>(null);
  const [creating, setCreating] = useState(false);

  const teacherName = new Map(teachers.map((row) => [row.id, row.name]));

  async function handleDelete(house: HouseRow) {
    toastResult(await deleteHouse(house.id), `${house.name} deleted.`);
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {houses.length === 0
            ? 'No houses yet.'
            : `${houses.length} house${houses.length === 1 ? '' : 's'}`}
          {yearName && ` · counts are for ${yearName}`}
        </p>
        {canEdit && houses.length > 0 && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            New house
          </Button>
        )}
      </div>

      {houses.length === 0 ? (
        <EmptyState
          icon={Shield}
          title="No houses yet"
          description="Houses group students for sports and inter-house competition, and appear on ID cards. Most schools run four."
          action={
            canEdit ? (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                Create the first house
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {houses.map((house) => {
            const members = counts[house.id] ?? 0;
            const ink = readableOn(house.color);

            return (
              <Card key={house.id} className="gap-0 overflow-hidden py-0 transition-colors hover:border-primary/40">
                {/* The house's own colour, used once and at size — a swatch in a
                    table never told anybody which house is which at a glance. */}
                <div
                  className="flex items-center gap-3 px-5 py-4"
                  style={{ backgroundColor: house.color, color: ink }}
                >
                  <span
                    className="flex size-11 shrink-0 items-center justify-center rounded-lg text-sm font-bold ring-1 ring-inset"
                    style={{ backgroundColor: `${ink}1f`, borderColor: ink, color: ink }}
                  >
                    {house.code ?? initials(house.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold tracking-tight">{house.name}</p>
                    {house.motto && (
                      <p className="truncate text-xs opacity-90">{house.motto}</p>
                    )}
                  </div>
                </div>

                <CardContent className="space-y-3 py-4">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Badge variant={members > 0 ? 'default' : 'secondary'}>
                      <Users className="size-3" aria-hidden />
                      {members} student{members === 1 ? '' : 's'}
                    </Badge>
                    <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-muted-foreground ring-1 ring-border">
                      <UserCog className="size-3" aria-hidden />
                      {house.head_staff_id
                        ? (teacherName.get(house.head_staff_id) ?? 'Unknown staff')
                        : 'No house head'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1 border-t border-border/70 pt-3">
                    <Button asChild size="sm" variant="secondary">
                      <Link href={`/settings/houses/${house.id}`}>
                        <Users className="size-3.5" aria-hidden />
                        {members > 0 ? 'Members & assign' : 'Assign students'}
                      </Link>
                    </Button>
                    {canEdit && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(house)}>
                          <Pencil className="size-3.5" aria-hidden />
                          Edit
                        </Button>
                        <ConfirmDialog
                          trigger={
                            <Button size="sm" variant="ghost" className="ml-auto text-destructive">
                              <Trash2 className="size-3.5" aria-hidden />
                              Delete
                            </Button>
                          }
                          title={`Delete ${house.name}?`}
                          description={
                            members > 0
                              ? `${members} student${members === 1 ? ' is' : 's are'} in this house. They will be left without one — nothing else about them changes.`
                              : 'Nothing is in this house yet.'
                          }
                          confirmLabel="Delete house"
                          destructive
                          onConfirm={() => handleDelete(house)}
                        />
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <HouseDialog
        key={editing?.id ?? (creating ? 'new' : 'closed')}
        open={creating || editing !== null}
        house={editing}
        teachers={teachers}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The form                                                                    */
/* -------------------------------------------------------------------------- */

function HouseDialog({
  open,
  house,
  teachers,
  onClose,
}: {
  open: boolean;
  house: HouseRow | null;
  teachers: StaffOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<HouseInput>({
    resolver: zodResolver(houseSchema),
    values: {
      name: house?.name ?? '',
      code: house?.code ?? '',
      color: house?.color ?? PRESETS[0],
      motto: house?.motto ?? '',
      head_staff_id: house?.head_staff_id ?? '',
      sort_order: house?.sort_order ?? 0,
    },
  });

  // `useWatch` rather than `form.watch()`: the compiler cannot memoize around
  // the latter, and it skips the whole component when it sees one.
  const [watchedColour, name, code] = useWatch({
    control: form.control,
    name: ['color', 'name', 'code'],
  });
  const colour = watchedColour || PRESETS[0];
  const valid = /^#[0-9a-fA-F]{6}$/.test(colour);
  const ink = valid ? readableOn(colour) : '#ffffff';

  function onSubmit(values: HouseInput) {
    startTransition(async () => {
      const result = house ? await updateHouse(house.id, values) : await createHouse(values);
      handleActionResult(form, result, {
        successMessage: house ? 'House updated.' : 'House created.',
      });
      if (!result.ok) return;

      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{house ? `Edit ${house.name}` : 'New house'}</DialogTitle>
          <DialogDescription>
            Houses group students for sports and inter-house competition. The colour is used on ID
            cards and in the standings, so pick one that reads at a glance.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {/* What the card will look like, while it is being typed. Houses are
                a visual object — a hex code in a text box is not a preview. */}
            <div
              className="flex items-center gap-3 rounded-lg px-4 py-3"
              style={{ backgroundColor: valid ? colour : '#94a3b8', color: ink }}
            >
              <span
                className="flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-bold ring-1 ring-inset"
                style={{ backgroundColor: `${ink}1f`, borderColor: ink, color: ink }}
              >
                {code || initials(name || 'House')}
              </span>
              <p className="truncate font-semibold">{name || 'House name'}</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
              <TextField
                control={form.control}
                name="name"
                label="House name"
                placeholder="Ruby"
                required
              />
              <TextField
                control={form.control}
                name="code"
                label="Code"
                placeholder="RUB"
                description="On ID cards"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="house-colour">House colour</Label>
              <div className="flex flex-wrap items-center gap-1.5">
                {PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => form.setValue('color', preset, { shouldDirty: true })}
                    className={cn(
                      'size-8 rounded-md ring-1 ring-border transition-transform focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      colour.toLowerCase() === preset && 'ring-2 ring-foreground',
                    )}
                    style={{ backgroundColor: preset }}
                    aria-label={`Use ${preset}`}
                    aria-pressed={colour.toLowerCase() === preset}
                  />
                ))}
                <Input
                  id="house-colour"
                  value={colour}
                  onChange={(event) =>
                    form.setValue('color', event.target.value, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                  className="ml-1 w-28 font-mono uppercase"
                  aria-invalid={!valid}
                />
              </div>
              {form.formState.errors.color && (
                <p className="text-xs text-destructive">{form.formState.errors.color.message}</p>
              )}
            </div>

            <TextAreaField
              control={form.control}
              name="motto"
              label="Motto"
              placeholder="Strength through unity"
              rows={2}
            />

            <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
              <SelectField
                control={form.control}
                name="head_staff_id"
                label="House head"
                placeholder="Not assigned"
                allowClear
                clearLabel="Not assigned"
                options={teachers.map((row) => ({
                  value: row.id,
                  label: row.designation ? `${row.name} · ${row.designation}` : row.name,
                }))}
              />
              <TextField
                control={form.control}
                name="sort_order"
                label="Order"
                type="number"
                min={0}
                description="On lists"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {house ? 'Save changes' : 'Create house'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
