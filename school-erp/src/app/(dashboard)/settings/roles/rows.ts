import type { RoleScope } from '@/types/database';

/**
 * What the two roles screens both load.
 *
 * A plain module rather than an export off `page.tsx`, which is where these
 * types used to live: the detail screen at `./[id]` needs the same shapes and
 * the same grouping, and a page importing another page's exports is how a route
 * ends up in a bundle it has no business being in.
 */

export interface PageGrantRow {
  can_view: boolean;
  can_edit: boolean;
  can_approve: boolean;
  can_export: boolean;
  can_print: boolean;
}

export interface RoleWithGrants {
  id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  /** Which vocabulary this role is ticked against — staff pages or portal pages. */
  scope: RoleScope;
  userCount: number;
  permissions: Record<string, PageGrantRow>;
}

export interface GrantRow extends PageGrantRow {
  role_id: string;
  page_key: string;
}

/** Grants indexed by role, then by page. An absent page key means no access. */
export function groupGrants(rows: readonly GrantRow[]): Map<string, Record<string, PageGrantRow>> {
  const byRole = new Map<string, Record<string, PageGrantRow>>();
  for (const row of rows) {
    const existing = byRole.get(row.role_id) ?? {};
    existing[row.page_key] = {
      can_view: row.can_view,
      can_edit: row.can_edit,
      can_approve: row.can_approve,
      can_export: row.can_export,
      can_print: row.can_print,
    };
    byRole.set(row.role_id, existing);
  }
  return byRole;
}
