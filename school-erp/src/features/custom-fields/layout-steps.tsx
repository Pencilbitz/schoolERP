"use client";

import { useState, type ReactNode } from "react";
import {
  useFormState,
  useWatch,
  type Control,
  type FieldValues,
} from "react-hook-form";

import { Check, ChevronDown } from "@/components/icon-set";
import { sectionIcon } from "@/components/shared/form-shell";
import {
  LayoutFieldGroup,
  type FieldSubgroup,
} from "@/features/custom-fields/layout-fields";
import type {
  ResolvedField,
  ResolvedGroup,
} from "@/features/custom-fields/layout";
import { cn } from "@/lib/utils";

/**
 * Which section is current and which cards are shut, for a form drawn by
 * `LayoutSteps`.
 *
 * `all`: every card starts open, for a short form read in one go.
 * `one`: only the first starts open and choosing a section from the list opens
 * that one and shuts the rest, which keeps a long record as easy to work in as
 * the tabs it replaced.
 */
export function useSteps(keys: string[], mode: "all" | "one") {
  const [current, setCurrent] = useState(keys[0] ?? "");
  const [closed, setClosed] = useState<Set<string>>(
    () => new Set(mode === "one" ? keys.slice(1) : []),
  );

  /** Open a section, make it current and bring it into view. */
  function pick(key: string) {
    setCurrent(key);
    setClosed((previous) => {
      const next = mode === "one" ? new Set(keys) : new Set(previous);
      next.delete(key);
      return next;
    });
    document
      .getElementById(`section-${key}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function toggle(key: string) {
    setCurrent(key);
    setClosed((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  return { current, closed, pick, toggle, focus: setCurrent };
}

export type Steps = ReturnType<typeof useSteps>;

/** A section the school did not arrange, drawn after the arranged ones. */
export interface ExtraStep {
  key: string;
  title: string;
  description: string;
  body: ReactNode;
}

/**
 * The classes that put the save bar under the cards rather than across the
 * page. Whole strings, so Tailwind can see them.
 */
export function stepsBarClass(columns: 2 | 3): string {
  return columns === 2
    ? "lg:ml-[16.25rem] lg:max-w-[56rem]"
    : "lg:ml-[16.25rem] lg:max-w-[72rem]";
}

/** Where a field's answer sits in the form values: the three storage bags. */
function answerIn(bag: Record<string, unknown>, field: ResolvedField): unknown {
  if (field.source === "column") return bag[field.key];
  const nested = bag[field.source === "custom" ? "custom_fields" : "details"];
  return (nested as Record<string, unknown> | undefined)?.[field.key];
}

function isFilled(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return value !== undefined && value !== null && value !== "" && value !== false;
}

/**
 * A record form as steps: the sections listed on the left, one rounded card per
 * section on the right.
 *
 * Every card stays mounted, closed or not, so shutting one never loses what was
 * typed. The values are watched here rather than in the form, so the ticks in
 * the list follow the typing without the form subscribing to every field.
 */
export function LayoutSteps<TValues extends FieldValues>({
  control,
  layout,
  isRequired,
  invalid,
  slots,
  disabled,
  subgroupOf,
  columns,
  steps,
  extra = [],
  after,
}: {
  control: Control<TValues>;
  layout: ResolvedGroup[];
  isRequired: (field: ResolvedField) => boolean;
  /** Sections a refused save left a message in. */
  invalid: Set<string>;
  slots?: Record<string, ReactNode>;
  disabled: boolean;
  subgroupOf?: (
    field: ResolvedField,
    group: ResolvedGroup,
  ) => FieldSubgroup | null;
  columns: 2 | 3;
  steps: Steps;
  extra?: ExtraStep[];
  /** Anything to draw under a section's fields. */
  after?: (group: ResolvedGroup) => ReactNode;
}) {
  const values = useWatch({ control }) as Record<string, unknown>;
  const { dirtyFields } = useFormState({ control });
  const { current, closed } = steps;

  /* A section with required fields is done when they are answered. An optional
     one is done once something in it has been changed: a value the form filled
     in for itself is not the clerk's work. */
  function isDone(group: ResolvedGroup): boolean {
    const needed = group.fields.filter(isRequired);
    if (needed.length) {
      return needed.every((field) => isFilled(answerIn(values, field)));
    }
    return group.fields.some((field) =>
      answerIn(dirtyFields as Record<string, unknown>, field),
    );
  }

  const items = [
    ...layout.map((group) => ({
      key: group.key,
      title: group.title,
      description:
        group.description ??
        (group.fields.some(isRequired) ? "Needed to save this record" : "Optional"),
      done: isDone(group),
      body: (
        <div className="space-y-6">
          <LayoutFieldGroup
            control={control}
            group={group}
            slots={slots}
            disabled={disabled}
            heading={false}
            columns={columns}
            subgroupOf={subgroupOf}
          />
          {after?.(group)}
        </div>
      ),
    })),
    ...extra.map((entry) => ({ ...entry, done: false })),
  ];

  return (
    <div
      className={cn(
        "grid gap-5 lg:items-start",
        columns === 2
          ? "lg:grid-cols-[15rem_minmax(0,56rem)]"
          : "lg:grid-cols-[15rem_minmax(0,72rem)]",
      )}
    >
      <nav
        aria-label="Form sections"
        className="hidden max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-2xl border border-border bg-card p-3 lg:sticky lg:top-[4.5rem] lg:block"
      >
        <ol>
          {items.map((item, index) => {
            const active = item.key === current;

            return (
              <li key={item.key} className="relative">
                {index < items.length - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-7 bottom-[-0.75rem] left-[1.1rem] w-px",
                      item.done ? "bg-primary" : "bg-border",
                    )}
                  />
                )}
                <button
                  type="button"
                  onClick={() => steps.pick(item.key)}
                  aria-current={active ? "step" : undefined}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-muted"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "relative flex size-5 shrink-0 items-center justify-center rounded-full border-2 bg-card",
                      active && "border-lilac ring-4 ring-lilac/25",
                      item.done && "border-primary bg-primary text-primary-foreground",
                      invalid.has(item.key) && "border-destructive",
                      !active && !item.done && "border-border",
                    )}
                  >
                    {item.done ? (
                      <Check className="size-3" />
                    ) : (
                      active && <span className="size-2 rounded-full bg-lilac" />
                    )}
                  </span>
                  <span
                    className={cn(
                      "min-w-0 text-sm break-words",
                      active
                        ? "font-semibold text-foreground"
                        : "text-muted-foreground",
                      invalid.has(item.key) && "text-destructive",
                    )}
                  >
                    {item.title}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="min-w-0 space-y-4">
        {items.map((item) => {
          const open = !closed.has(item.key);
          const bodyId = `section-${item.key}-body`;

          return (
            <section
              key={item.key}
              id={`section-${item.key}`}
              onFocusCapture={() => steps.focus(item.key)}
              className="scroll-mt-20 rounded-2xl border border-border bg-muted p-1"
            >
              <h3>
                <button
                  type="button"
                  onClick={() => steps.toggle(item.key)}
                  aria-expanded={open}
                  aria-controls={bodyId}
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-full",
                      invalid.has(item.key)
                        ? "bg-destructive-subtle text-destructive"
                        : "bg-primary-subtle text-primary-subtle-foreground",
                    )}
                  >
                    {sectionIcon(item.title)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold break-words">
                      {item.title}
                    </span>
                    <span className="block text-xs break-words text-muted-foreground">
                      {item.description}
                    </span>
                  </span>
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform",
                      open && "rotate-180",
                    )}
                  />
                </button>
              </h3>

              <div
                id={bodyId}
                hidden={!open}
                className="rounded-xl bg-popover p-4 sm:p-5"
              >
                {item.body}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
