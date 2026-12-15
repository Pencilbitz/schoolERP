'use client';

import { useMemo, useState } from 'react';

import { Search } from '@/components/icon-set';
import { UPLOAD_HEAD, UPLOAD_ROW, UploadEmpty } from '@/components/shared/upload-kit';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { BulkCatalog, BulkField, BulkMode } from '@/features/bulk-upload/types';

/**
 * Which columns the spreadsheet carries, and — for an update — whose rows.
 *
 * ── Why a mandatory field is shown at all ───────────────────────────────────
 * The tick is fixed and the row is still listed, greyed, in its section. Hiding
 * them would make the dialog shorter and would also mean the person building the
 * file cannot see what the file will contain: the first column of the download
 * is First name whether or not this dialog admits it, and a picker that lists
 * only the optional half is a picker that lies about its own output.
 *
 * ── Why the search box, and why sections ────────────────────────────────────
 * A school with custom fields is choosing from a hundred and twenty rows. The
 * section headings are the same ones on the form, so somebody who knows where
 * "Mother tongue" sits on the student page knows where it sits here; the search
 * is for everybody else.
 */

export interface PickerResult {
  fieldIds: string[];
  className?: string;
  section?: string;
}

interface FieldPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  catalog: BulkCatalog;
  mode: BulkMode;
  /** Ticked when the dialog opens — the preset the school chose. */
  initial: string[];
  busy?: boolean;
  onConfirm: (result: PickerResult) => void;
}

const ALL = '__all__';

export function FieldPicker({
  open,
  onOpenChange,
  catalog,
  mode,
  initial,
  busy,
  onConfirm,
}: FieldPickerProps) {
  // Mode-scoped: "New admission number" is an update column, and offering it
  // in an add file would produce a column nobody can fill in meaningfully.
  const visibleGroups = useMemo(
    () =>
      catalog.groups
        .map((group) => ({
          ...group,
          fields: group.fields.filter((field) => !field.onlyMode || field.onlyMode === mode),
        }))
        .filter((group) => group.fields.length > 0),
    [catalog.groups, mode],
  );

  const fields = useMemo(
    () => visibleGroups.flatMap((group) => group.fields),
    [visibleGroups],
  );
  const mandatory = useMemo(
    () => new Set(fields.filter((field) => isFixed(field, catalog, mode)).map((f) => f.id)),
    [fields, catalog, mode],
  );

  const [chosen, setChosen] = useState<Set<string>>(() => new Set([...initial, ...mandatory]));
  const [query, setQuery] = useState('');
  const [className, setClassName] = useState<string>(ALL);
  const [section, setSection] = useState<string>(ALL);

  const sections = useMemo(
    () => catalog.classes.find((entry) => entry.name === className)?.sections ?? [],
    [catalog.classes, className],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return visibleGroups;

    return visibleGroups
      .map((group) => ({
        ...group,
        fields: group.fields.filter(
          (field) =>
            field.label.toLowerCase().includes(needle) ||
            group.title.toLowerCase().includes(needle),
        ),
      }))
      .filter((group) => group.fields.length > 0);
  }, [visibleGroups, query]);

  const shown = visible.flatMap((group) => group.fields);
  const allShownChosen = shown.length > 0 && shown.every((field) => chosen.has(field.id));

  function toggle(field: BulkField, next: boolean) {
    if (mandatory.has(field.id)) return;
    setChosen((current) => {
      const updated = new Set(current);
      if (next) updated.add(field.id);
      else updated.delete(field.id);
      return updated;
    });
  }

  function toggleAllShown(next: boolean) {
    setChosen((current) => {
      const updated = new Set(current);
      for (const field of shown) {
        if (mandatory.has(field.id)) continue;
        if (next) updated.add(field.id);
        else updated.delete(field.id);
      }
      return updated;
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Download template</DialogTitle>
          <DialogDescription>
            {mode === 'add'
              ? 'Every ticked column appears in the file. Required columns cannot be removed.'
              : 'The file comes back filled in with the records you pick, ready to edit.'}
          </DialogDescription>
        </DialogHeader>

        {mode === 'update' && catalog.form === 'student' && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bulk-class">Class</Label>
              <Select
                value={className}
                onValueChange={(value) => {
                  setClassName(value);
                  setSection(ALL);
                }}
              >
                <SelectTrigger id="bulk-class">
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All classes</SelectItem>
                  {catalog.classes.map((entry) => (
                    <SelectItem key={entry.name} value={entry.name}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bulk-section">Section</Label>
              <Select
                value={section}
                onValueChange={setSection}
                disabled={className === ALL || sections.length === 0}
              >
                <SelectTrigger id="bulk-section">
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All sections</SelectItem>
                  {sections.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search fields"
            aria-label="Search fields"
            className="pl-9"
          />
        </div>

        {/* The ledger list: the gold-ruled heading every table has, and the
            fields under the same section headings the form uses — one heading
            per section rather than the section's name repeated down a narrow
            right-hand column, which on a phone squeezed the field names to
            three letters. */}
        <div className="min-h-0 flex-1 overflow-y-auto border border-border bg-paper scrollbar-thin">
          <div className={cn('sticky top-0 z-10 flex items-center gap-3 px-3 py-2.5', UPLOAD_HEAD)}>
            <Checkbox
              checked={allShownChosen}
              onCheckedChange={(value) => toggleAllShown(value === true)}
              aria-label="Select every field shown"
            />
            <span className="flex-1">Field name</span>
            <span className="shrink-0 tabular-nums">
              {shown.filter((field) => chosen.has(field.id)).length} of {shown.length}
            </span>
          </div>

          {visible.map((group) => (
            <div key={group.key}>
              <div className="flex items-center gap-2 border-b border-border/70 bg-surface/80 px-3 py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate font-semibold text-foreground">
                  {group.title}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {group.fields.filter((field) => chosen.has(field.id)).length} of{' '}
                  {group.fields.length}
                </span>
              </div>
              {group.fields.map((field) => {
                const fixed = mandatory.has(field.id);
                return (
                  /*
                    The field name is a sibling `<label>` pointing at the tick,
                    not a `<label>` wrapped around it: Radix renders the tick as
                    a button, a wrapping label forwards activation back to the
                    control it contains, and the two re-fire at each other until
                    the tab stops answering. See `board-atoms.tsx`.
                  */
                  <div
                    key={field.id}
                    className={cn(
                      'flex min-h-10 items-center gap-3 px-3 py-2 text-sm',
                      UPLOAD_ROW,
                      fixed && 'cursor-default bg-surface/40',
                    )}
                  >
                    <Checkbox
                      id={`pick-${field.id}`}
                      checked={chosen.has(field.id)}
                      disabled={fixed}
                      onCheckedChange={(value) => toggle(field, value === true)}
                      aria-label={field.label}
                    />
                    <label
                      htmlFor={`pick-${field.id}`}
                      className={cn(
                        'min-w-0 flex-1 truncate text-foreground',
                        !fixed && 'cursor-pointer',
                      )}
                    >
                      {field.label}
                      {fixed && (
                        <Badge variant="secondary" className="ml-2 align-middle text-[10px]">
                          Required
                        </Badge>
                      )}
                    </label>
                  </div>
                );
              })}
            </div>
          ))}

          {visible.length === 0 && (
            <UploadEmpty icon={Search} title="No field matches">
              Nothing is called “{query}”. Try part of the name, or the section it is in.
            </UploadEmpty>
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <div className="min-w-0 flex-1 sm:max-w-56">
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground tabular-nums">{chosen.size}</span> of{' '}
              {fields.length} columns
            </p>
            <Progress
              value={fields.length > 0 ? Math.round((chosen.size / fields.length) * 100) : 0}
              className="mt-1.5 h-1.5"
              aria-label={`${chosen.size} of ${fields.length} columns`}
            />
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy || chosen.size === 0}
              onClick={() =>
                onConfirm({
                  fieldIds: [...chosen],
                  className: className === ALL ? undefined : className,
                  section: section === ALL ? undefined : section,
                })
              }
            >
              {busy ? 'Preparing…' : 'Download'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A column the file must carry.
 *
 * Mandatory on the form, plus — for an update — the key column, because a row
 * with nothing to match on is a row that cannot be applied to anything.
 */
function isFixed(field: BulkField, catalog: BulkCatalog, mode: BulkMode): boolean {
  return field.mandatory || (mode === 'update' && field.id === catalog.keyFieldId);
}
