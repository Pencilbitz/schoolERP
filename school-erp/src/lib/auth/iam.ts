/**
 * The IAM permission model, application side.
 *
 * This is the TypeScript half of ADR-I7: the database is the authority, the
 * application mirrors it. `iamCan()` here and `iam.can()` in Postgres must
 * agree on every input, and `scripts/ci/contract-permissions.mjs` asserts they
 * do on a generated matrix. If they ever diverge, the database wins and the
 * user sees an empty screen instead of a clean redirect — which is why they are
 * kept in step by a test rather than by care.
 *
 * Nothing here gates anything yet. Phase I-1 runs it in shadow: both engines
 * answer, the old one decides, disagreements are recorded. See
 * `src/lib/auth/shadow.ts`.
 *
 * Deliberately free of `server-only` and of any import from a `'use server'`
 * module: this file is shared by both runtimes, and the two live crashes
 * documented in docs/architecture/iam/00-README.md §0.6 were both values
 * crossing a boundary they could not cross.
 */

import type { PageKey, PermissionAction } from '@/lib/auth/permissions';

/* -------------------------------------------------------------------------- */
/* The closed vocabularies. Mirrors iam.actions and iam.scopes.                */
/* -------------------------------------------------------------------------- */

export const IAM_ACTIONS = [
  'view',
  'create',
  'edit',
  'delete',
  'approve',
  'reject',
  'export',
  'import',
  'print',
  'share',
  'configure',
  'invoke',
] as const;

export type IamAction = (typeof IAM_ACTIONS)[number];

/**
 * Scopes, ordered widest first. The index is the database's `breadth`, so
 * "widest wins" is a numeric comparison in both places rather than a case
 * statement in one and an ORDER BY in the other.
 */
export const IAM_SCOPES = [
  'all',
  'trust',
  'school',
  'campus',
  'branch',
  'department',
  'class',
  'assigned',
  'own',
  'none',
] as const;

export type IamScope = (typeof IAM_SCOPES)[number];

export function scopeBreadth(scope: IamScope): number {
  return IAM_SCOPES.indexOf(scope) * 10;
}

/** True when `granted` covers `target` — exact match or ancestor. */
export function pathCovers(granted: string, target: string): boolean {
  return target === granted || target.startsWith(granted + '.');
}

/** Every ancestor of a path, widest first, including the path itself. */
export function pathAncestors(path: string): string[] {
  const parts = path.split('.');
  return parts.map((_, i) => parts.slice(0, i + 1).join('.'));
}

/* -------------------------------------------------------------------------- */
/* The legacy bridge.                                                          */
/*                                                                             */
/* These two maps must match `iam.resources.legacy_page_key` (migration 0017)   */
/* and the expansion in migration 0018 exactly. The contract test compares them */
/* against the database rather than trusting this comment.                      */
/* -------------------------------------------------------------------------- */

/** Old page key → the resource node that replaced it. */
export const RESOURCE_FOR_PAGE: Record<PageKey, string> = {
  dashboard: 'dashboard',
  admissions: 'admission.enquiries',
  admission_fees: 'admission.fees',
  admission_forms: 'admission.forms',
  students: 'students.list',
  student_letters: 'students.letters',
  student_leave: 'students.leave',
  staff: 'iam.employees',
  // Staff leave, alongside `iam.employees` rather than beneath it: a head of
  // department approves leave without holding the employee record.
  leave_management: 'iam.leave',
  // Alongside `iam.leave` for the same reason: payroll is administered by
  // people who do not necessarily hold `iam.employees`. Registered by 0163.
  payroll: 'iam.payroll',
  academics: 'academics.sessions',
  subjects: 'academics.subjects',
  timetable: 'academics.timetable',
  attendance: 'academics.attendance',
  health: 'students.health',
  exams: 'academics.exams',
  promotion: 'academics.promotion',
  communication: 'communication.notices',
  // A depth-0 node that is itself a page, like `dashboard` and `inventory`
  // below: one grant covers every conversation, and there is no finer
  // granularity the roles editor could express. Registered by 0151 and moved to
  // this exact path by 0152, which had guessed `communication.chat` — a
  // sensible-looking address that nothing here resolves.
  communication_chat: 'communication_chat',
  departments: 'iam.org',
  roles: 'iam.roles',
  accounts: 'iam.users',
  fees: 'fees.configuration',
  audit_logs: 'iam.audit',
  integrations: 'settings.integrations',
  subscription: 'settings.subscription',
  // A depth-0 node that is itself a page, like `dashboard` — 0091 added it.
  // Inventory holds one grant across nine screens, so a module with nine
  // children would invent a granularity neither the legacy table nor the roles
  // editor can express. That is the migration to write when it is broken up.
  inventory: 'inventory',
  // Same argument, one module later (0120): transport holds one grant across
  // vehicles, drivers, routes, stops and assignments. Splitting it would invent
  // a granularity neither the legacy table nor the roles editor can express.
  transport: 'transport',
  // 0154, same shape again: one grant across visitors, gate passes, enquiries,
  // blacklist and reports. Registered by 0154 — do not move without a
  // migration that carries iam.role_grants with it, per 0152's lesson.
  front_office: 'front_office',
  // Same shape again (0205): one grant across every Library screen. No
  // `iam.resources` row exists for it yet — see docs/architecture/
  // 20-library-module.md §5 — so shadow mode logs a disagreement rather than
  // comparing meaningfully until that registration lands, which is harmless:
  // `shadowCan()` always returns the legacy answer.
  library: 'library',
  // Registered by 0176.
  discipline: 'discipline',
  // A depth-0 node that is itself a page, exactly like `communication_chat`
  // above — and for a stronger reason than granularity. 0176 §6 registered it
  // flat on purpose: nested as `discipline.counseling` it would be covered by
  // `iam.path_covers()` the moment a plain `discipline` grant was resolved, so
  // every teacher holding the incident register would silently acquire the
  // confidential session notes. Do not move it under `discipline`.
  //
  // The page key itself arrived later than the resource. 0600 cleared
  // `legacy_page_key` here because nothing gated a screen on it; 0602 restored
  // it with /discipline/counseling.
  discipline_counseling: 'discipline_counseling',
  // Registered by 0549. One grant across the whole desk — the tickets, the
  // queues and the dashboard over them — for the same reason `transport` and
  // `front_office` are single nodes: a finer split would invent a granularity
  // neither the legacy table nor the roles editor can express. What the desk
  // DOES split is the actions, and `approve` carries oversight there.
  helpdesk: 'helpdesk',
  // Registered by 0644, flat like `helpdesk` and for the same reason: one
  // grant over tasks, projects and the dashboard, with `approve` carrying the
  // oversight.
  tasks: 'tasks',
  settings: 'settings.school',
};

/**
 * Old action → the IAM action that answers the same question.
 *
 * `edit` maps to `edit` alone here even though migration 0018 expands the old
 * `can_edit` flag into create + edit + delete. That is not an inconsistency:
 * the flag granted all three, so all three grants exist; the *question*
 * `can(page, 'edit')` asked is still "may this person change a record", which
 * is `edit`. Splitting the question is I-2's job.
 */
export const IAM_ACTION_FOR_LEGACY: Record<PermissionAction, IamAction> = {
  view: 'view',
  edit: 'edit',
  approve: 'approve',
  export: 'export',
  print: 'print',
};

/* -------------------------------------------------------------------------- */
/* The compiled permission set                                                 */
/* -------------------------------------------------------------------------- */

/**
 * What `iam_my_permissions()` returns: `{ resource_path: { action: scope } }`.
 *
 * Migration 0032 changed this from one row per (resource, action) to a single
 * grouped jsonb row. The flat form was a `setof`, and PostgREST caps a response
 * at 1,000 rows — an administrator holds roughly 1,700 compiled permissions, so
 * their own session received a silently truncated map, and *which* 700 went
 * missing depended on the order the rows came back in. One row cannot be
 * truncated.
 */
export type CompiledPermissions = Record<string, Record<string, string>>;

/** One row of `iam.effective_permissions`. Still the shape the table holds. */
export interface CompiledPermission {
  resource_path: string;
  action: string;
  scope: string;
}

/**
 * A user's compiled permissions, indexed for O(1) lookup.
 *
 * The database stores one row per (resource, action) already expanded across
 * the subtree, so this is a lookup and not a tree walk — the same property that
 * makes the RLS predicates cheap (ADR-I6).
 *
 * Keys join path and action with U+0000, which cannot occur in either, so
 * `students.list` + `view` can never collide with a resource literally named
 * `students.list view`. Written as an escape rather than a literal NUL byte:
 * the literal made this file binary to grep, ripgrep and every diff view.
 */
export class PermissionSet {
  private readonly map: Map<string, IamScope>;

  constructor(payload: CompiledPermissions | null | undefined = {}) {
    this.map = new Map();
    for (const [path, actions] of Object.entries(payload ?? {})) {
      for (const [action, scope] of Object.entries(actions ?? {})) {
        this.map.set(`${path}\u0000${action}`, scope as IamScope);
      }
    }
  }

  /** Build from the flat row shape, for callers that read the table directly. */
  static fromRows(rows: readonly CompiledPermission[] = []): PermissionSet {
    const payload: CompiledPermissions = {};
    for (const r of rows) (payload[r.resource_path] ??= {})[r.action] = r.scope;
    return new PermissionSet(payload);
  }

  has(path: string, action: IamAction): boolean {
    return this.map.has(`${path}\u0000${action}`);
  }

  scopeOf(path: string, action: IamAction): IamScope | null {
    return this.map.get(`${path}\u0000${action}`) ?? null;
  }

  get size(): number {
    return this.map.size;
  }

  /** Every (path, action, scope) held. For the "why can they do that?" screen. */
  entries(): { path: string; action: IamAction; scope: IamScope }[] {
    return [...this.map].map(([key, scope]) => {
      const [path, action] = key.split('\u0000');
      return { path, action: action as IamAction, scope };
    });
  }
}

export interface IamContext {
  /**
   * `profiles.role`. Read only to detect a platform operator — see
   * `isPlatformOperator()`. School administrators are resolved from their
   * grants like everyone else as of migration 0031.
   */
  role: string;
  permissions: PermissionSet;
}

/**
 * The last short-circuit in the model, mirroring `iam.is_platform_operator()`.
 *
 * `admin` was here too until migration 0031, which is what §21.11 calls the
 * intentional temporary hole: the tenant's most powerful accounts were the ones
 * the engine never evaluated, so every scope and every deny went untested
 * against exactly the users who can do the most damage. School administrators
 * now hold real wildcard grants and are resolved like anyone else.
 *
 * `super_admin` remains, deliberately. §21.10 says a platform operator is not a
 * wildcard in the tenant model and should reach tenant data only through
 * audited impersonation (ADR-I12) — which is I-4 work. Removing this before it
 * exists would lock the console plane out of every tenant with nothing to
 * replace it.
 */
export function isPlatformOperator(ctx: IamContext): boolean {
  return ctx.role === 'super_admin';
}

/** The gate. Mirrors `iam.can()`. */
export function iamCan(ctx: IamContext, path: string, action: IamAction = 'view'): boolean {
  if (isPlatformOperator(ctx)) return true;
  return ctx.permissions.has(path, action);
}

/** The scope the caller holds, or null. Mirrors `iam.scope_of()`. */
export function iamScopeOf(
  ctx: IamContext,
  path: string,
  action: IamAction = 'view',
): IamScope | null {
  if (isPlatformOperator(ctx)) return 'all';
  return ctx.permissions.scopeOf(path, action);
}

/** Answer a legacy `can(page, action)` question through the IAM engine. */
export function iamCanLegacy(
  ctx: IamContext,
  page: PageKey,
  action: PermissionAction = 'view',
): boolean {
  const path = RESOURCE_FOR_PAGE[page];
  if (!path) return false;
  // Every action other than view additionally requires view, exactly as the
  // old `can()` does — and as the 0018 expansion encoded (`where rp.can_view`).
  if (!iamCan(ctx, path, 'view')) return false;
  return iamCan(ctx, path, IAM_ACTION_FOR_LEGACY[action]);
}
