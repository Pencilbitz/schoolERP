import { z } from 'zod';

import { ALL_PAGE_KEYS } from '@/lib/auth/permissions';
import { ALL_SCREENS } from '@/lib/auth/screen-access';
import { ALL_PARENT_PAGE_KEYS } from '@/lib/auth/parent-permissions';

/**
 * Access-control schemas, deliberately kept out of `actions.ts`.
 *
 * A `'use server'` module may only export async functions. Anything else — a
 * Zod schema, a constant, a type's runtime companion — is stripped from the
 * client build, so a client component importing it receives `undefined`. That
 * is precisely what broke the roles dialog: `zodResolver(roleSchema)` was
 * handed nothing and threw "Invalid input: not a Zod schema" the moment the
 * dialog opened.
 *
 * Every other feature in this codebase already splits `schema.ts` from
 * `actions.ts` (auth, tenants, plans, subscriptions). This file brings access
 * control in line.
 */

export const roleSchema = z.object({
  name: z.string().trim().min(2, 'Role name is required').max(60),
  description: z
    .union([z.string().trim().max(200), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
  /**
   * Which vocabulary this role is ticked against (0133). `staff` is the default
   * because it is what every role created before the parent portal existed is,
   * and because a role created without saying is a dashboard role.
   */
  scope: z.enum(['staff', 'parent']).default('staff'),
});

/** Form-facing type: the schema's INPUT, since `description` is transformed. */
export type RoleInput = z.input<typeof roleSchema>;

/**
 * Both vocabularies, in one enum.
 *
 * The schema cannot tell which one an entry SHOULD be in — that depends on the
 * role being saved, which is not in scope here — so it admits either and
 * `saveRolePermissions` refuses a mismatch against the role's own scope. Doing
 * it the other way round (two schemas, chosen by the caller) would let a client
 * pick the permissive one.
 */
const ANY_PAGE_KEY = [...ALL_PAGE_KEYS, ...ALL_PARENT_PAGE_KEYS] as unknown as [
  string,
  ...string[],
];

const permissionEntrySchema = z.object({
  page_key: z.enum(ANY_PAGE_KEY),
  can_view: z.boolean(),
  can_edit: z.boolean(),
  // Independent of can_edit: correcting a record and signing one off (or
  // exporting the whole table) are different authorities.
  can_approve: z.boolean(),
  can_export: z.boolean(),
  can_print: z.boolean(),
});

export const permissionsSchema = z.object({
  roleId: z.uuid(),
  permissions: z.array(permissionEntrySchema).max(ANY_PAGE_KEY.length),
});

export type PermissionsInput = z.infer<typeof permissionsSchema>;

/**
 * Which screens a role may NOT open, saved as a set.
 *
 * The whole set, not a delta — same shape and same reason as
 * `permissionsSchema`: the editor shows every screen in a module at once, so
 * "these are the ones withheld" is what the screen actually knows. A delta
 * would need the client to have read the same rows the server is about to
 * write, which is how two administrators on one role lose each other's work.
 *
 * `href` is validated against the generated menu manifest rather than as a free
 * string: a denial naming a path no screen has is a row that refuses nothing
 * and sits in the table looking like a control.
 */
export const roleScreensSchema = z.object({
  roleId: z.uuid(),
  denied: z
    .array(
      z.object({
        page_key: z.enum(ALL_PAGE_KEYS as unknown as [string, ...string[]]),
        href: z.string().min(1).max(200),
      }),
    )
    .max(ALL_SCREENS.length),
});

export type RoleScreensInput = z.input<typeof roleScreensSchema>;

export const assignRoleSchema = z.object({
  profileId: z.uuid(),
  roleId: z.union([z.uuid(), z.null()]),
});

/**
 * Roles for one or more members of staff, from Settings → Role assignment.
 *
 * `replace` makes `roleIds` the whole set each person holds; `add` puts them on
 * top of what each already has, which is what a batch of five teachers being
 * given "Exam cell" as well wants. At least one role: a member of staff with
 * none signs in to a dashboard that refuses every page, which looks like a
 * broken account. Taking access away is switching the login off.
 */
export const staffRolesSchema = z.object({
  staffIds: z.array(z.uuid()).min(1, 'Pick at least one member of staff.').max(1000),
  roleIds: z.array(z.uuid()).min(1, 'Tick at least one role.').max(20),
  mode: z.enum(['replace', 'add']).default('replace'),
});

export type StaffRolesInput = z.input<typeof staffRolesSchema>;

/**
 * A role made for one member of staff — "particular access" — optionally
 * starting from a copy of an existing role's page permissions.
 */
export const customAccessSchema = z.object({
  staffId: z.uuid(),
  copyFromRoleId: z.union([z.uuid(), z.null()]).optional(),
});

export type CustomAccessInput = z.input<typeof customAccessSchema>;



/**
 * One grant, changed on its own.
 *
 * The roles matrix saves a role's whole permission set at once, which is the
 * right shape for the screen that shows all of it. It is the wrong shape for a
 * module screen that needs to answer "who may sign for this?" — replacing
 * eighty checkboxes to move one is how a school revokes something it never
 * looked at.
 *
 * A reason is required because `AUDIT_EVENTS['permission.granted']` requires
 * one: who was given the power to give money away is exactly the question a
 * permission trail exists to answer.
 */
export const approvalGrantSchema = z.object({
  roleId: z.uuid(),
  pageKey: z.enum(ALL_PAGE_KEYS as unknown as [string, ...string[]]),
  canApprove: z.boolean(),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters — this is recorded permanently.')
    .max(300),
});

export type ApprovalGrantInput = z.input<typeof approvalGrantSchema>;

/**
 * The reach of a role, as the roles screen offers it.
 *
 * `all` is absent on purpose: it means "across every tenant" and belongs to the
 * platform operator, not to a school administrator deciding what their own
 * staff can see.
 */
export const ROLE_DATA_SCOPES = ['school', 'assigned', 'department', 'own'] as const;

export const roleDataScopeSchema = z.object({
  roleId: z.uuid(),
  scope: z.enum(ROLE_DATA_SCOPES),
});
