import {
  PARENT_ACTION_LABELS,
  PARENT_PERMISSION_MODULES,
  type ParentAction,
} from '@/lib/auth/parent-permissions';
import { screensForPage, type ScreenRow } from '@/lib/auth/screen-access';
import {
  ACTION_LABELS,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionAction,
} from '@/lib/auth/permissions';
import type { RoleScope } from '@/types/database';

/**
 * One vocabulary, whichever kind of role is being edited.
 *
 * The roles editor reads two catalogues that are the same shape and are not the
 * same list — `PERMISSION_MODULES` for a dashboard role, `PARENT_PERMISSION_MODULES`
 * for a portal one (0133) — and the screen that drew both used to carry a
 * `isParentRole ? … : …` on every line that touched them: which modules, which
 * columns, which label goes above a column, whether a column is offered at all.
 * Six conditionals is six chances for the two halves to drift, and the one that
 * drifted was the column list, which is the half that decides what gets SAVED.
 *
 * So the branch happens once, here, and the screen above renders one shape.
 *
 * ── Why `actions` is per item rather than per screen ──────────────────────
 * Because it is true per item. A staff page uses all five columns; a portal
 * page declares its own (`parent_children` is view and nothing else — a family
 * does not edit the list of their own children). Ticking a column a page never
 * reads stores a grant nothing asks for, which is a control that reads as if it
 * decided something. The editor offers what the page uses and says so.
 */
export interface AccessItem {
  key: string;
  label: string;
  description: string;
  /** What ticking `edit` authorises here, where that is worth saying. */
  editMeans?: string;
  /** The columns this page actually uses, in the order they are drawn. */
  actions: readonly PermissionAction[];
}

export interface AccessModule {
  id: string;
  label: string;
  summary: string;
  hue: number;
  items: AccessItem[];
}

/**
 * The three columns a portal page can use, expressed in the five the table
 * stores. `approve` and `export` are absent on purpose: a parent signs nothing
 * off and pulls no spreadsheets.
 */
const PARENT_ACTION_TO_FIELD: Record<ParentAction, PermissionAction> = {
  view: 'view',
  edit: 'edit',
  print: 'print',
};

/** Column heading, in the words the vocabulary being edited uses. */
export function actionLabel(action: PermissionAction, scope: RoleScope): string {
  if (scope !== 'parent') return ACTION_LABELS[action];
  const parent = (Object.keys(PARENT_ACTION_TO_FIELD) as ParentAction[]).find(
    (candidate) => PARENT_ACTION_TO_FIELD[candidate] === action,
  );
  return parent ? PARENT_ACTION_LABELS[parent] : ACTION_LABELS[action];
}

/** Every module a role of this scope can be granted, in catalogue order. */
export function accessModules(scope: RoleScope): AccessModule[] {
  if (scope === 'parent') {
    return PARENT_PERMISSION_MODULES.map((module) => ({
      id: module.id,
      label: module.label,
      summary: module.summary,
      hue: module.hue,
      items: module.items.map((item) => ({
        key: item.key,
        label: item.label,
        description: item.description,
        editMeans: item.editMeans,
        actions: item.actions.map((action) => PARENT_ACTION_TO_FIELD[action]),
      })),
    }));
  }

  return PERMISSION_MODULES.map((module) => ({
    id: module.id,
    label: module.label,
    summary: module.summary,
    hue: module.hue,
    items: module.items.map((item) => ({
      key: item.key,
      label: item.label,
      description: item.description,
      editMeans: item.editMeans,
      actions: PERMISSION_ACTIONS,
    })),
  }));
}

/* -------------------------------------------------------------------------- */
/* What a grant actually opens                                                 */
/* -------------------------------------------------------------------------- */

export type UnlockedScreen = ScreenRow;

/**
 * The destinations one permission opens.
 *
 * Read off `screens.generated.ts` — the same frozen list the middleware matches
 * a request against — and NOT off the menu directly, which is what this did
 * first. Two readers of one menu is two chances to disagree about what an href
 * is, and the pair that must not disagree is precisely this one: the editor
 * writes a denial naming a path, and the middleware refuses a request by
 * matching that path. A label normalised differently on one side is a switch
 * that saves a rule nothing will ever match.
 */
export function screensFor(pageKey: string): UnlockedScreen[] {
  return screensForPage(pageKey);
}

/* -------------------------------------------------------------------------- */
/* Reading a row at a glance                                                   */
/* -------------------------------------------------------------------------- */

export type GrantTone = 'none' | 'view' | 'partial' | 'full';

export interface GrantSummary {
  label: string;
  tone: GrantTone;
}

/**
 * One row's grants, as the chip at the end of it.
 *
 * ── Why "Full access" can mean one tick ───────────────────────────────────
 * A page that uses one column is fully granted when that column is ticked. The
 * chip says so rather than saying "View only", which would read as a
 * restriction somebody had chosen and leave a reader hunting for the four
 * switches that would lift it. Where there is nothing else to grant, granting
 * is the only decision available, and the chip is the place that admits it.
 */
export function summariseGrant(
  grant: Partial<Record<`can_${PermissionAction}`, boolean>> | undefined,
  actions: readonly PermissionAction[],
  scope: RoleScope,
): GrantSummary {
  if (!grant?.can_view) return { label: 'Not granted', tone: 'none' };

  const held = actions.filter((action) => grant[`can_${action}`]);
  if (held.length === actions.length) return { label: 'Full access', tone: 'full' };
  if (held.length === 1) return { label: `${actionLabel('view', scope)} only`, tone: 'view' };

  return {
    label: held.map((action) => actionLabel(action, scope)).join(' + '),
    tone: 'partial',
  };
}

/** How much of a module a role holds — the figure the rail carries. */
export function summariseModule(
  module: AccessModule,
  matrix: Record<string, { can_view: boolean }>,
): { granted: number; total: number } {
  return {
    granted: module.items.filter((item) => matrix[item.key]?.can_view).length,
    total: module.items.length,
  };
}
