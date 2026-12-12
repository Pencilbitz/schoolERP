'use client';

import type { ReactNode } from 'react';
import type { Control, FieldValues, Path } from 'react-hook-form';

import {
  CheckboxField,
  FieldGroup,
  SelectField,
  TextAreaField,
  TextField,
  fieldGridClass,
} from '@/components/shared/form-fields';
import type { ResolvedField, ResolvedGroup } from '@/features/custom-fields/layout';
import { cn } from '@/lib/utils';

/**
 * Renders one section of a configured form.
 *
 * Three kinds of field arrive here through one list, and only one of them can be
 * rendered generically:
 *
 *   detail   a key in the record's `details` bag. Fully declarative — label,
 *            type and options all travel with it, so this builds the input.
 *   custom   a school's own field. Same, from its definition.
 *   column   a real column, and the reason `slots` exists. `class_name` drives
 *            the section list, `academic_session_id` is a query, `status` is an
 *            enum with its own copy. Those inputs cannot be derived from a type
 *            name, so the form hands them in already built and this only decides
 *            whether and where they appear.
 *
 * A column with no slot renders nothing. That is deliberate: the registry lists
 * what a form *may* ask, and a form that has not supplied an input for one is
 * simply not asking it yet — a missing slot must not blank the section around it.
 */

/** A run of consecutive fields drawn under one sub-heading. */
export interface FieldSubgroup {
  /**
   * Identity, not display. Two adjacent fields with the same key join one
   * block; a different key opens a new one. It is compared rather than shown so
   * a school that renames a heading does not split the block in half.
   */
  key: string;
  title: string;
}

export function LayoutFieldGroup<TValues extends FieldValues>({
  control,
  group,
  slots,
  disabled,
  columns = 3,
  detailPrefix = 'details',
  heading = true,
  subgroupOf,
}: {
  control: Control<TValues>;
  group: ResolvedGroup;
  /** Pre-built inputs for `column` fields, keyed by field key. */
  slots?: Record<string, ReactNode>;
  disabled?: boolean;
  columns?: 1 | 2 | 3;
  detailPrefix?: string;
  /**
   * Whether to print the section's own title above the fields.
   *
   * Off when the caller has already drawn a panel header carrying it —
   * `FormPanel` does — because the same words twice, four lines apart, read as
   * a rendering fault rather than as emphasis.
   */
  heading?: boolean;
  /**
   * Splits a long section into labelled blocks.
   *
   * Forty inputs under one heading is a wall: "Father is an employee of this
   * school" sits in the same row as "Mother's salutation" and nothing on the
   * screen says where one person's details end and the next person's begin.
   * Given a function that names the block a field belongs to, consecutive
   * fields naming the same block are drawn together under a rule.
   *
   * Consecutive, not gathered. A school may reorder these fields freely (0034),
   * and re-sorting them into the blocks this thinks they belong in would undo
   * an arrangement somebody chose on purpose. Interleaved fields simply produce
   * more blocks, which is what the school asked for.
   *
   * The group is passed as well as the field so a caller can scope the split to
   * the sections it means. Matching on the field alone is how `mother_tongue`
   * ended up under a MOTHER heading in the Personal section, with its label cut
   * down to "Tongue".
   */
  subgroupOf?: (field: ResolvedField, group: ResolvedGroup) => FieldSubgroup | null;
}) {
  const title = heading ? group.title : undefined;
  const description = heading ? group.description : undefined;

  if (!subgroupOf) {
    const rendered = group.fields
      .map((field) => renderField(control, field, slots, disabled, detailPrefix, null, columns))
      .filter(Boolean);

    if (rendered.length === 0) return null;

    return (
      <FieldGroup title={title} description={description} columns={columns}>
        {rendered}
      </FieldGroup>
    );
  }

  const blocks: { key: string; title: string | null; nodes: ReactNode[] }[] = [];

  for (const field of group.fields) {
    const subgroup = subgroupOf(field, group);
    const node = renderField(
      control,
      field,
      slots,
      disabled,
      detailPrefix,
      subgroup?.title ?? null,
      columns,
    );
    if (!node) continue;

    const open = blocks[blocks.length - 1];
    if (open && open.key === (subgroup?.key ?? '')) open.nodes.push(node);
    else blocks.push({ key: subgroup?.key ?? '', title: subgroup?.title ?? null, nodes: [node] });
  }

  if (blocks.length === 0) return null;

  return (
    <div className="space-y-7">
      {(title || description) && (
        <div className="space-y-0.5">
          {title && <h3 className="text-sm font-semibold tracking-tight">{title}</h3>}
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      )}

      {blocks.map((block, index) => (
        <div key={`${block.key}:${index}`} className="space-y-4">
          {block.title && (
            <div className="flex items-center gap-3">
              <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {block.title}
              </h4>
              <span className="h-px flex-1 bg-border" aria-hidden />
            </div>
          )}
          <div className={cn('grid gap-4', fieldGridClass(columns))}>{block.nodes}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * The label to print once the block above it has already said whose detail this
 * is: "Father's mobile" under a heading reading FATHER is the word "father"
 * twice in one glance, and thirteen of those in a column is what makes the
 * section unreadable.
 *
 * Only an exact prefix is dropped, so a school that renamed the field to
 * something else keeps every word it typed. The full label is untouched
 * elsewhere — a required-field message still names the field in full, because
 * that sentence is read in a toast with no heading above it.
 */
function shortLabel(label: string, block: string | null): string {
  if (!block) return label;

  for (const prefix of [`${block}'s `, `${block}’s `, `${block} `]) {
    if (label.length <= prefix.length) continue;
    if (label.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) continue;
    const rest = label.slice(prefix.length);
    return rest.charAt(0).toUpperCase() + rest.slice(1);
  }

  return label;
}

/**
 * How many columns a field takes, given how many the grid has.
 *
 * `full` is a textarea: tall as well as wide, so it breaks the row whatever we
 * do, and half a row of blank paper beside a box somebody is expected to write
 * a paragraph in helps nobody.
 *
 * `wide` is the registry's "this one wants more room" hint, and at three
 * columns the honest answer is that there is no room to give it. A two-column
 * field in a three-column grid cannot start where the row does unless the row
 * before it happened to end evenly — so every one of them left a hole beside it
 * and pushed the next field somewhere unexpected. Forty fields with four such
 * holes is what "the layout looks wrong" was pointing at. At three columns the
 * hint is dropped and the rows stay rectangular; at two, where it costs
 * nothing, it is the full row as it always was.
 *
 * Returned per grid width rather than as one string of breakpoint classes,
 * because `lg:col-span-3` in a grid that is two columns wide at `lg` — the
 * portal form — does not clamp. It opens a third column and takes the layout
 * with it.
 */
function spanClass(columns: 1 | 2 | 3, span: 'full' | 'wide'): string | undefined {
  if (columns === 1) return undefined;
  if (columns === 2) return 'sm:col-span-2';
  return span === 'full' ? 'sm:col-span-2 lg:col-span-3' : undefined;
}

function renderField<TValues extends FieldValues>(
  control: Control<TValues>,
  field: ResolvedField,
  slots: Record<string, ReactNode> | undefined,
  disabled: boolean | undefined,
  detailPrefix: string,
  block: string | null,
  columns: 1 | 2 | 3,
): ReactNode {
  if (field.source === 'column') {
    const slot = slots?.[field.key];
    return slot ? <SlotWrapper key={`column:${field.key}`}>{slot}</SlotWrapper> : null;
  }

  const name = (
    field.source === 'custom'
      ? `custom_fields.${field.key}`
      : `${detailPrefix}.${field.key}`
  ) as Path<TValues>;

  const shared = {
    control,
    name,
    label: shortLabel(field.label, block),
    required: field.required,
    disabled,
    placeholder: field.placeholder,
    description: field.definition?.help_text ?? undefined,
  };

  const key = `${field.source}:${field.key}`;
  const wide = field.wide ? spanClass(columns, 'wide') : undefined;

  switch (field.type) {
    case 'multiline':
      return <TextAreaField key={key} {...shared} rows={3} className={spanClass(columns, 'full')} />;
    case 'number':
      return <TextField key={key} {...shared} type="number" inputMode="decimal" className={wide} />;
    case 'date':
      return <TextField key={key} {...shared} type="date" className={wide} />;
    case 'tel':
      return <TextField key={key} {...shared} type="tel" className={wide} />;
    case 'email':
      return <TextField key={key} {...shared} type="email" className={wide} />;
    case 'boolean':
      return <CheckboxField key={key} {...shared} className={wide} />;
    case 'select':
      return (
        <SelectField
          key={key}
          {...shared}
          options={field.options ?? []}
          // A required field with no "not set" option cannot be un-answered by
          // accident; an optional one must be clearable or the first choice
          // becomes permanent the moment it is touched.
          allowClear={!field.required}
          clearLabel="Not set"
          className={wide}
        />
      );
    default:
      return <TextField key={key} {...shared} className={wide} />;
  }
}

/**
 * Keeps a hand-built column input in the grid flow.
 *
 * `FieldGroup` lays its children out on a grid, and a slot handed in from the
 * form is already a grid child — this exists only to carry the React key
 * without adding a wrapper element that would break the columns.
 */
function SlotWrapper({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
