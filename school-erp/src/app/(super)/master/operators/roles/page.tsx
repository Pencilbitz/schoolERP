import type { Metadata } from 'next';

import { ConsolePageHeader } from '@/components/console/console-page';
import {
  ACTION_LABELS,
  CONSOLE_ACTIONS,
  CONSOLE_MODULES,
  grantsFor,
  OPERATOR_ROLE_LABELS,
  OPERATOR_ROLES,
} from '@/features/platform/permissions';
import { listOperators } from '@/features/platform/operators/queries';
import { requireModule } from '@/lib/platform/auth';

import { RoleMatrix } from './role-matrix';

export const metadata: Metadata = { title: 'What each role can do · Console' };
export const dynamic = 'force-dynamic';

/**
 * The permission matrix, on a screen.
 *
 * It has always existed — `CONSOLE_MODULES` is written out with a label and a
 * one-line description per module, grouped exactly as the sidebar presents
 * them, which is the shape of a table nobody had drawn. Until now the only way
 * to answer "what can Support L2 actually reach" was to read
 * `features/platform/permissions.ts`, and the only people who could do that
 * were the people who did not need to ask.
 *
 * Read-only, and it says so. The grants are code, not rows: making them
 * editable needs the `platform.operators` table that migration P1 brings, and
 * a switch that silently fails to save a permission is worse than no switch.
 */
export default async function RolesPage() {
  await requireModule('operators', 'view');

  const operators = await listOperators();

  const counts = new Map<string, number>();
  for (const operator of operators) {
    counts.set(operator.role, (counts.get(operator.role) ?? 0) + 1);
  }

  const roles = OPERATOR_ROLES.map((role) => ({
    key: role,
    label: OPERATOR_ROLE_LABELS[role],
    people: counts.get(role) ?? 0,
    grants: grantsFor(role),
  }));

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="operators"
        title="What each role can do"
        description="Choose one of eight roles to see which admin screens it can open and what it can edit or approve."
        aside={
          <span>
            View only. A platform update is needed to change what these roles can do.
          </span>
        }
      />

      <RoleMatrix
        roles={roles}
        groups={CONSOLE_MODULES.map((group) => ({
          label: group.label,
          items: group.items.map((item) => ({
            key: item.key,
            label: item.label,
            description: item.description,
          })),
        }))}
        actions={CONSOLE_ACTIONS.map((action) => ({ key: action, label: ACTION_LABELS[action] }))}
      />
    </div>
  );
}
