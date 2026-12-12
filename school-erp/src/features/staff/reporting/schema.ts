import { z } from 'zod';

/**
 * The two ways this screen is used, and the guard that narrows `?tab=` onto
 * one of them.
 *
 * A plain runtime module with no `'use client'`, for the reason the leave
 * config's `tabs.ts` sets out: the server page reads the parameter and decides
 * which panel to build, the strip in the browser builds the links, and a guard
 * imported across a client boundary is a reference rather than a function.
 */
export const REPORTING_TABS = ['bulk', 'individual'] as const;
export type ReportingTab = (typeof REPORTING_TABS)[number];

export function isReportingTab(value: string | null | undefined): value is ReportingTab {
  return Boolean(value) && (REPORTING_TABS as readonly string[]).includes(value as string);
}

/** The sentence under the page title, which changes with the tab. */
export const REPORTING_DESCRIPTIONS: Record<ReportingTab, string> = {
  bulk: 'Map a whole department, everybody ticked, or a file of them — in one step.',
  individual: 'One person at a time, with the chain their approvals will actually walk.',
};

/* -------------------------------------------------------------------------- */
/* What the actions accept                                                    */
/* -------------------------------------------------------------------------- */

const staffIds = z
  .array(z.uuid())
  .min(1, 'Choose at least one member of staff')
  .max(2000, 'Map at most 2000 people at a time');

/**
 * Set — or clear — the manager of any number of people.
 *
 * One schema for all three of "this person", "these fourteen" and "unmap
 * these", because underneath they are the same single UPDATE and splitting
 * them would be three code paths sharing one cycle check.
 */
export const setReportingManagerSchema = z.object({
  staff_ids: staffIds,
  /** Null unmaps: the column is nullable and "reports to nobody" is a real answer. */
  head_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
});

export type SetReportingManagerInput = z.input<typeof setReportingManagerSchema>;

export const departmentReportingSchema = z.object({
  department_id: z.uuid('Choose a department'),
  head_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  /**
   * Leave anybody who already has a manager alone. The difference between "this
   * department has been reorganised" and "fill in the gaps" — without it, the
   * button silently overwrites every placement somebody made by hand.
   */
  only_unmapped: z.boolean().default(false),
});

export type DepartmentReportingInput = z.input<typeof departmentReportingSchema>;

/** Everyone in a department reports to that department's head, school-wide. */
export const departmentHeadsSchema = z.object({
  only_unmapped: z.boolean().default(true),
});

/**
 * A parsed upload: employee number, and their manager's employee number.
 *
 * Matched on employee NUMBER at both ends rather than on an id, because the
 * file is typed by a person against a printed list and nobody has a uuid to
 * hand. An empty manager column unmaps the row — that is how a spreadsheet
 * says "reports to nobody", and rejecting it would make the file the only
 * route in that cannot express what the screen can.
 */
export const importReportingSchema = z.object({
  rows: z
    .array(
      z.object({
        employee_no: z.string().trim().min(1).max(64),
        manager_employee_no: z.string().trim().max(64).default(''),
      }),
    )
    .min(1, 'The file has no rows')
    .max(2000, 'Split a file this large into two'),
});

export type ImportReportingInput = z.input<typeof importReportingSchema>;

/* -------------------------------------------------------------------------- */
/* Shared shape reading                                                       */
/* -------------------------------------------------------------------------- */

/** How far up a chain anything here will walk before calling it a loop. */
export const MAX_CHAIN_DEPTH = 50;

export interface ChainNode {
  id: string;
  name: string;
  headId: string | null;
}

/**
 * The chain above one person, nearest manager first.
 *
 * Answers the question a picker never can — "and who does *she* report to?" —
 * which is the difference between choosing a manager and choosing an
 * escalation path. Stops at a repeat rather than looping, so a school whose
 * data is already circular still gets a screen instead of a hung tab.
 *
 * Lives here rather than beside the roster query because both sides need it:
 * the server to describe a chain, the browser to redraw one the moment a
 * different manager is picked, before anything is saved.
 */
export function chainAbove<T extends ChainNode>(people: T[], staffId: string): T[] {
  const byId = new Map(people.map((row) => [row.id, row]));
  const chain: T[] = [];
  const seen = new Set<string>([staffId]);

  let cursor = byId.get(staffId)?.headId ?? null;
  while (cursor && !seen.has(cursor) && chain.length < MAX_CHAIN_DEPTH) {
    const next = byId.get(cursor);
    if (!next) break;
    chain.push(next);
    seen.add(cursor);
    cursor = next.headId;
  }

  return chain;
}

/**
 * Would making `headId` the manager of `staffId` close a loop?
 *
 * Walks upward from the PROPOSED manager: if the chain reaches the person being
 * mapped, the edge about to be written is the one that closes the circle. The
 * database only refuses the one-step case (`staff_reporting_head_not_self` in
 * 0092), so every other step of this is ours to refuse.
 */
export function wouldLoop(
  head: Map<string, string | null>,
  staffId: string,
  headId: string,
): boolean {
  if (staffId === headId) return true;

  let cursor: string | null = headId;
  const seen = new Set<string>();

  for (let step = 0; cursor && step < MAX_CHAIN_DEPTH; step += 1) {
    if (cursor === staffId) return true;
    if (seen.has(cursor)) return false; // A pre-existing loop that does not include them.
    seen.add(cursor);
    cursor = head.get(cursor) ?? null;
  }

  return false;
}
