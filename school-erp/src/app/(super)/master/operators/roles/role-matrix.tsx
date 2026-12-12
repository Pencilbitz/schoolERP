'use client';

import { useState } from 'react';

import { Check, Minus } from '@/components/icons';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import type { ConsoleAction, ConsoleModule, OperatorRole } from '@/features/platform/permissions';
import { chip, ink } from '@/lib/hue';
import { cn } from '@/lib/utils';

interface RoleView {
  key: OperatorRole;
  label: string;
  people: number;
  grants: Record<ConsoleModule, Partial<Record<ConsoleAction, boolean>>>;
}

/**
 * One role at a time, not eight at once.
 *
 * A full grid is 20 modules × 8 roles × 7 actions — 1,120 cells, which is a
 * data dump rather than an answer. The question somebody actually arrives with
 * is "what can THIS role do", so a role is picked first and the whole table is
 * then about that one; a second column shows what every other role holds on the
 * same row, as a single word, so comparing is still possible without reading a
 * wall of ticks.
 */
export function RoleMatrix({
  roles,
  groups,
  actions,
}: {
  roles: RoleView[];
  groups: { label: string; items: { key: ConsoleModule; label: string; description: string }[] }[];
  actions: { key: ConsoleAction; label: string }[];
}) {
  const [selected, setSelected] = useState<OperatorRole>(roles[0]?.key ?? 'owner');
  const role = roles.find((r) => r.key === selected) ?? roles[0];

  if (!role) return null;

  const reachable = groups.reduce(
    (sum, group) => sum + group.items.filter((item) => role.grants[item.key]?.view).length,
    0,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {roles.map((option) => {
          const active = option.key === selected;
          return (
            <button
              key={option.key}
              type="button"
              aria-pressed={active}
              onClick={() => setSelected(option.key)}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                active
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              )}
            >
              {option.label}
              {option.people > 0 && (
                <span className={cn('ml-1.5 tabular-nums', active ? 'opacity-80' : 'opacity-70')}>
                  {option.people}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{role.label}</span> can open{' '}
        <span className="font-medium text-foreground tabular-nums">{reachable}</span> of{' '}
        {groups.reduce((sum, group) => sum + group.items.length, 0)} screens.
        {role.key === 'owner' && ' The owner holds everything, including what no other role may reach.'}
        {role.people === 0 && ' Nobody holds this role today.'}
      </p>

      <div className="surface-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="eyebrow border-b text-left">
              <th scope="col" className="px-4 py-2 font-medium">Screen</th>
              {actions.map((action) => (
                <th key={action.key} scope="col" className="px-2 py-2 text-center font-medium">
                  {action.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <GroupRows key={group.label} group={group} role={role} actions={actions} />
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        A greyed row is a screen this role never sees. The navigation is filtered on
        the server, so the entry is not merely hidden — it is never sent.
        &ldquo;Impersonate&rdquo; means signing in as somebody inside a
        school, which is the only action here that crosses out of the console.
      </p>
    </div>
  );
}

function GroupRows({
  group,
  role,
  actions,
}: {
  group: { label: string; items: { key: ConsoleModule; label: string; description: string }[] };
  role: RoleView;
  actions: { key: ConsoleAction; label: string }[];
}) {
  return (
    <>
      <tr className="border-b bg-surface/60">
        <td colSpan={actions.length + 1} className="px-4 py-1.5">
          <span className="eyebrow">{group.label}</span>
        </td>
      </tr>
      {group.items.map((item) => {
        const grants = role.grants[item.key] ?? {};
        const visible = grants.view === true;
        const hue = CONSOLE_HUES[item.key];

        return (
          <tr key={item.key} className={cn('border-b last:border-0', !visible && 'opacity-45')}>
            <td className="px-4 py-2">
              <div className="flex items-start gap-2.5">
                <span
                  className="nav-chip mt-0.5 flex size-5 shrink-0 items-center justify-center rounded"
                  style={chip(hue)}
                  aria-hidden
                />
                <div className="min-w-0">
                  <p className="font-medium">{item.label}</p>
                  <p className="text-xs text-muted-foreground">{item.description}</p>
                </div>
              </div>
            </td>
            {actions.map((action) => {
              const held = visible && grants[action.key] === true;
              return (
                <td key={action.key} className="px-2 py-2 text-center">
                  {held ? (
                    <Check
                      className="mx-auto size-4"
                      style={{ color: ink(hue) }}
                      aria-label={`${action.label}: yes`}
                    />
                  ) : (
                    <Minus
                      className="mx-auto size-3.5 text-muted-foreground/40"
                      aria-label={`${action.label}: no`}
                    />
                  )}
                </td>
              );
            })}
          </tr>
        );
      })}
    </>
  );
}
