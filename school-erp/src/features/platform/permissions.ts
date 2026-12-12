/**
 * The platform console's permission catalogue.
 *
 * Deliberately mirrors `src/lib/auth/permissions.ts` in shape — module × action,
 * one `can()` gate, a matrix the UI renders — because operators and school staff
 * should not have to learn two mental models. What differs is the axis: tenants
 * grant per *page*, the console grants per *module*, and the console adds
 * `impersonate` as its own action because it is the one capability that reaches
 * across the tenant boundary.
 *
 * Until migration P1 lands (`platform.operators` + `platform.can_do()`), the
 * role comes from `profiles.role = 'super_admin'` mapped to `owner`. The matrix
 * below is already the real one, so nothing here changes when P1 ships — only
 * where the role is read from. See docs/architecture/super-admin/14-user-management.md.
 */

export type OperatorRole =
  | 'owner'
  | 'admin'
  | 'billing'
  | 'support_l1'
  | 'support_l2'
  | 'sre'
  | 'sales'
  | 'readonly';

export const OPERATOR_ROLES: readonly OperatorRole[] = [
  'owner',
  'admin',
  'billing',
  'support_l1',
  'support_l2',
  'sre',
  'sales',
  'readonly',
] as const;

export const OPERATOR_ROLE_LABELS: Record<OperatorRole, string> = {
  owner: 'Owner',
  admin: 'Platform admin',
  billing: 'Billing',
  support_l1: 'Support L1',
  support_l2: 'Support L2',
  sre: 'SRE',
  sales: 'Sales',
  readonly: 'Read only',
};

export type ConsoleModule =
  | 'overview'
  | 'tenants'
  | 'tenant_pii'
  | 'plans'
  | 'subscriptions'
  | 'billing'
  | 'partners'
  | 'domains'
  | 'licenses'
  | 'features'
  | 'template_library'
  | 'integrations'
  | 'settings'
  | 'support'
  | 'monitoring'
  | 'notifications'
  | 'reports'
  | 'audit'
  | 'operators'
  | 'security';

export type ConsoleAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'delete'
  | 'approve'
  | 'export'
  | 'impersonate';

export const CONSOLE_ACTIONS: readonly ConsoleAction[] = [
  'view',
  'create',
  'edit',
  'delete',
  'approve',
  'export',
  'impersonate',
] as const;

export const ACTION_LABELS: Record<ConsoleAction, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  approve: 'Approve',
  export: 'Export',
  impersonate: 'Impersonate',
};

export interface ModuleDef {
  key: ConsoleModule;
  label: string;
  description: string;
}

export interface ModuleGroup {
  label: string;
  items: ModuleDef[];
}

/** Grouped exactly as the sidebar presents them, so the matrix reads like the app. */
export const CONSOLE_MODULES: readonly ModuleGroup[] = [
  {
    label: 'Overview',
    items: [
      { key: 'overview', label: 'Dashboard', description: 'The numbers that say how the business is doing' },
    ],
  },
  {
    label: 'Schools',
    items: [
      { key: 'tenants', label: 'All schools', description: 'Every school, its status, and creating new ones' },
      { key: 'tenant_pii', label: 'A school\'s own user data', description: 'Names, emails and phone numbers inside a school' },
    ],
  },
  {
    label: 'Money',
    items: [
      { key: 'plans', label: 'Plans', description: 'What you sell: prices, limits and features' },
      { key: 'subscriptions', label: 'Subscriptions', description: 'What each school pays, and when it renews' },
      { key: 'billing', label: 'Billing', description: 'Invoices, payments, credit notes and chasing payment' },
      {
        key: 'partners',
        label: 'Channel partners',
        description: 'Who introduced a school, the share they earn, and the months we pay them',
      },
    ],
  },
  {
    label: 'Platform',
    items: [
      { key: 'domains', label: 'Domains', description: 'The web address each school is reached on' },
      { key: 'licenses', label: 'Licenses', description: 'Keys, seats and when they run out' },
      { key: 'features', label: 'Features', description: 'Turning a feature on for some schools first' },
      {
        key: 'template_library',
        label: 'Template library',
        description: 'Document designs every school can copy',
      },
      {
        key: 'integrations',
        label: 'Integrations',
        description: 'Each school\u2019s email, SMS, WhatsApp and payment accounts',
      },
      { key: 'settings', label: 'Settings', description: 'Our own name, the services we send through, maintenance' },
    ],
  },
  {
    label: 'Help & health',
    items: [
      { key: 'support', label: 'Support', description: 'Tickets from schools, and the help library' },
      { key: 'monitoring', label: 'Health & errors', description: 'What broke, what was delivered, what is slow' },
      { key: 'notifications', label: 'Notifications', description: 'Messages sent to every school at once' },
    ],
  },
  {
    label: 'Reporting',
    items: [{ key: 'reports', label: 'Reports', description: 'Revenue, growth and usage, as downloads' }],
  },
  {
    label: 'Access & audit',
    items: [
      { key: 'audit', label: 'Activity log', description: 'Every change our team made inside a school' },
      { key: 'operators', label: 'Console users', description: 'Who on our side can open this console' },
      { key: 'security', label: 'Security', description: 'API keys, rate limits, IP rules and secrets' },
    ],
  },
] as const;

export const ALL_MODULES: readonly ConsoleModule[] = CONSOLE_MODULES.flatMap((g) =>
  g.items.map((i) => i.key),
);

export const MODULE_LABELS: Record<ConsoleModule, string> = Object.fromEntries(
  CONSOLE_MODULES.flatMap((g) => g.items).map((i) => [i.key, i.label]),
) as Record<ConsoleModule, string>;

/* -------------------------------------------------------------------------- */
/* The matrix                                                                  */
/* -------------------------------------------------------------------------- */

type Grants = Partial<Record<ConsoleAction, boolean>>;
type RoleMatrix = Partial<Record<ConsoleModule, Grants>>;

const VIEW: Grants = { view: true };
const VIEW_EDIT: Grants = { view: true, create: true, edit: true };
const FULL: Grants = {
  view: true,
  create: true,
  edit: true,
  delete: true,
  approve: true,
  export: true,
};

/**
 * Role → module → grants. Absent module means no access at all.
 *
 * `owner` is not listed: it holds everything, including the destructive actions
 * no other role may reach (tenant purge, operator deletion, containment reversal).
 */
const MATRIX: Record<Exclude<OperatorRole, 'owner'>, RoleMatrix> = {
  admin: {
    overview: { ...FULL },
    /*
     * `approve` here is the school-application decision (0588): a submitted
     * application becomes approved, which is what unlocks raising a purchase
     * order against it. A platform admin is exactly who does that, and
     * withholding it would leave the owner as the only person in the company
     * able to let a school through the door.
     *
     * It does NOT reach the two decisions that follow — the purchase order
     * (`subscriptions.approve`) and the invoice (`billing.approve`) — so the
     * person who admits a school is not, by default, the person who prices it
     * or the person who bills it.
     */
    tenants: { view: true, create: true, edit: true, approve: true, export: true, impersonate: true },
    tenant_pii: { view: true },
    plans: { ...VIEW_EDIT, export: true },
    subscriptions: { ...VIEW_EDIT, approve: true, export: true },
    billing: { view: true, create: true, edit: true, export: true },
    /*
      A platform admin runs the partner programme — signing people up, tagging
      an order, working out the month — and approves the payment at the end of
      it. Unlike the school-side sequence (0588), nothing here is split across
      two people: a commission is arithmetic over invoices somebody else already
      approved, so there is no second judgement to separate out.
    */
    partners: { ...FULL },
    domains: { ...VIEW_EDIT, delete: true },
    licenses: { ...VIEW_EDIT, approve: true, export: true },
    features: { ...VIEW_EDIT },
    template_library: { ...VIEW_EDIT, create: true, delete: true },
    /*
     * Credentials are the most sensitive rows the console can reach — a live
     * payment key and an SMTP password, for every school at once. So this
     * module is granted to the three roles that have a reason to fix delivery
     * (admin, support L2, SRE) and to nobody else. `billing`, `sales`,
     * `support_l1` and `readonly` are absent on purpose, not by oversight:
     * "read only" is not a safe amount of access to fifty schools' API keys.
     */
    integrations: { ...VIEW_EDIT, delete: true },
    settings: { ...VIEW_EDIT },
    support: { ...FULL },
    monitoring: { ...VIEW_EDIT, approve: true },
    notifications: { ...VIEW_EDIT, approve: true },
    reports: { ...VIEW_EDIT, export: true },
    audit: { view: true, export: true },
    operators: { view: true, create: true, edit: true },
    security: { ...VIEW_EDIT },
  },
  billing: {
    overview: VIEW,
    tenants: { view: true, edit: true, export: true },
    plans: { ...VIEW_EDIT, export: true },
    subscriptions: { ...VIEW_EDIT, approve: true, export: true },
    billing: { ...FULL },
    partners: { ...FULL },
    licenses: { ...VIEW_EDIT, export: true },
    settings: { view: true, edit: true },
    support: { view: true, create: true, edit: true, approve: true },
    notifications: { view: true, create: true, edit: true },
    reports: { view: true, create: true, export: true },
    audit: { view: true },
  },
  support_l1: {
    overview: VIEW,
    tenants: { view: true, impersonate: true },
    tenant_pii: { view: true },
    subscriptions: VIEW,
    domains: VIEW,
    licenses: VIEW,
    features: VIEW,
    template_library: { view: true },
    support: { ...FULL },
    monitoring: VIEW,
    notifications: VIEW,
    reports: { view: true },
    audit: { view: true },
  },
  support_l2: {
    overview: VIEW,
    tenants: { view: true, edit: true, export: true, impersonate: true },
    tenant_pii: { view: true },
    subscriptions: VIEW,
    billing: VIEW,
    domains: { ...VIEW_EDIT },
    licenses: VIEW,
    features: { view: true, edit: true },
    template_library: { view: true },
    integrations: { view: true, edit: true },
    settings: { view: true, edit: true },
    support: { ...FULL },
    monitoring: { ...VIEW_EDIT, approve: true },
    notifications: { ...VIEW_EDIT },
    reports: { ...VIEW_EDIT, export: true },
    audit: { view: true },
  },
  sre: {
    overview: VIEW,
    tenants: { view: true },
    domains: { ...VIEW_EDIT, delete: true },
    features: { view: true, edit: true },
    template_library: { view: true },
    integrations: { ...VIEW_EDIT },
    settings: { ...VIEW_EDIT },
    support: { view: true, create: true, edit: true },
    monitoring: { ...FULL },
    notifications: { ...VIEW_EDIT, approve: true },
    reports: { view: true, create: true, export: true },
    audit: { view: true },
    security: { ...VIEW_EDIT, delete: true },
  },
  sales: {
    overview: VIEW,
    tenants: { view: true, create: true, export: true },
    plans: VIEW,
    subscriptions: { view: true, create: true, edit: true },
    /*
      Sales signs partners up and tags their orders, and must be able to answer
      "what am I owed" without asking. It does NOT hold `approve`: the person
      who agreed the share is not the person who releases the payment.
    */
    partners: { view: true, create: true, edit: true, export: true },
    licenses: { view: true, create: true },
    features: { view: true, edit: true },
    template_library: { view: true },
    support: { view: true, create: true, edit: true },
    reports: { view: true, create: true, export: true },
    audit: { view: true },
  },
  readonly: {
    overview: VIEW,
    tenants: VIEW,
    plans: VIEW,
    subscriptions: VIEW,
    billing: VIEW,
    partners: VIEW,
    domains: VIEW,
    licenses: VIEW,
    features: VIEW,
    template_library: { view: true },
    settings: VIEW,
    support: VIEW,
    monitoring: VIEW,
    notifications: VIEW,
    reports: { view: true, export: true },
    audit: { view: true },
    operators: VIEW,
    security: VIEW,
  },
};

export interface OperatorAccess {
  role: OperatorRole;
}

/**
 * The single gate. Every console route guard, action guard and hidden button
 * asks this, and migration P1's `platform.can_do()` must return the same answer
 * for the same inputs — a contract test asserts it.
 *
 * Every action other than `view` additionally requires `view`: you cannot edit
 * what you may not open.
 */
export function can(
  access: OperatorAccess,
  module: ConsoleModule,
  action: ConsoleAction = 'view',
): boolean {
  if (access.role === 'owner') return true;

  const grants = MATRIX[access.role]?.[module];
  if (grants?.view !== true) return false;
  if (action === 'view') return true;
  return grants[action] === true;
}

export function canView(access: OperatorAccess, module: ConsoleModule): boolean {
  return can(access, module, 'view');
}

/** The grant map for one role, used by the (read-only) matrix screen. */
export function grantsFor(role: OperatorRole): Record<ConsoleModule, Grants> {
  const out = {} as Record<ConsoleModule, Grants>;
  for (const key of ALL_MODULES) {
    out[key] = role === 'owner' ? { ...FULL, impersonate: true } : (MATRIX[role]?.[key] ?? {});
  }
  return out;
}
