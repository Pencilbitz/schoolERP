'use client';

import {
  BadgeCheck,
  Ban,
  Bus,
  CircleAlert,
  ClipboardList,
  Copy,
  Eye,
  GraduationCap,
  IndianRupee,
  LayoutDashboard,
  Library,
  Loader2,
  Lock,
  Megaphone,
  Package,
  Pencil,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Undo2,
  UserPlus,
  Users,
  UsersRound,
  type LucideIcon,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type CSSProperties } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Tickable } from '@/components/shared/board-atoms';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  deleteRole,
  saveRoleDataScope,
  saveRolePermissions,
  saveRoleScreens,
} from '@/features/access/actions';
import {
  accessModules,
  actionLabel,
  screensFor,
  summariseGrant,
  type AccessItem,
  type AccessModule,
  type GrantTone,
} from '@/features/access/role-catalogue';
import { useTransition } from '@/hooks/use-transition';
import type { PermissionAction } from '@/lib/auth/permissions';
import { toastResult } from '@/lib/forms';
import { chip, crown, ink, wash } from '@/lib/hue';
import { cn } from '@/lib/utils';
import type { RoleScope } from '@/types/database';
import { RoleDialog } from '../role-dialog';
import type { PageGrantRow } from '../rows';
import type { RoleMember, SiblingRole } from './page';

type Matrix = Record<string, PageGrantRow>;

const EMPTY_GRANT: PageGrantRow = {
  can_view: false,
  can_edit: false,
  can_approve: false,
  can_export: false,
  can_print: false,
};

/**
 * A glyph per module, resolved here rather than carried in the catalogue.
 *
 * `permissions.ts` is read by the route guards and by `can()` on both sides of
 * the wire; giving it an icon would put `'use client'` values in the module
 * every server page imports to answer "may this person open this". The rail is
 * the only thing that draws a glyph, so the rail is where the map lives.
 *
 * Keyed by `PermissionModule.id` / `ParentPermissionModule.id`. A module with no
 * entry falls back to the shield — visibly plain rather than absent, which is
 * the signal that somebody added a module and stopped here.
 */
const MODULE_ICONS: Record<string, LucideIcon> = {
  // Staff vocabulary.
  dashboard: LayoutDashboard,
  admissions: UserPlus,
  students: Users,
  staff: BadgeCheck,
  academics: GraduationCap,
  fees: IndianRupee,
  communication: Megaphone,
  transport: Bus,
  access: ShieldCheck,
  governance: Lock,
  inventory: Package,
  library: Library,
  front_office: ClipboardList,
  discipline: CircleAlert,
  settings: Settings,
  // Parent vocabulary.
  child: UsersRound,
  daily: ClipboardList,
  school: Megaphone,
};

const TONE_BADGE: Record<GrantTone, 'secondary' | 'info' | 'warning' | 'success'> = {
  none: 'secondary',
  view: 'info',
  partial: 'warning',
  full: 'success',
};

export interface EditableRole {
  id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  scope: RoleScope;
  permissions: Matrix;
}

type DetailTab = 'permissions' | 'screens' | 'members';

/**
 * What one role may do — the whole screen, one role.
 *
 * ── Why the rail holds modules and the tabs are not the URL ───────────────
 * The rail used to hold ROLES, which made the module list a scroll thirty-four
 * rows long with no way to jump. Now the role is the address and the rail is the
 * app: fifteen coloured rows, each carrying how much of itself this role holds,
 * so "where has the Accountant got reach" is answered before a single row is
 * read.
 *
 * The tabs across the top are component state and deliberately NOT query
 * parameters, which is how the Approvals hub does the same job. There, each tab
 * is a fresh read and nothing is unsaved. Here the whole screen is a draft:
 * routing a tab change through the URL re-runs the server component and remounts
 * the editor, and every tick made since the last save is gone — silently, on a
 * click that looks like it only changed what is on screen.
 */
/**
 * How far each reach lets a person see, in the words a school would use.
 *
 * `all` is not here: it means "across every tenant" and is the platform
 * operator's, not a school administrator's. `mixed` is not offered either — it
 * is a state the older SQL-only path could leave behind, shown when it is true
 * and never chosen.
 */
const REACH = [
  {
    value: 'assigned',
    label: 'Only their assigned classes',
    hint: 'Resolved from who is class teacher, who assists, who is allocated a subject, and the timetable.',
  },
  {
    value: 'school',
    label: 'The whole school',
    hint: 'Every student and every record in this school.',
  },
  {
    value: 'department',
    label: 'Their department',
    hint: 'For heads of department, covering everyone in the department they lead.',
  },
  { value: 'own', label: 'Only their own records', hint: 'What belongs to them and nothing else.' },
] as const;

export function RoleEditor({
  role,
  members,
  copyable,
  deniedScreens,
  dataScope,
  canEdit,
}: {
  role: EditableRole;
  members: RoleMember[];
  copyable: SiblingRole[];
  /** Screens withheld from this role today — hrefs, as saved (0380). */
  deniedScreens: string[];
  /** How far this role currently sees — `mixed` when its grants disagree (0400). */
  dataScope: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const modules = useMemo(() => accessModules(role.scope), [role.scope]);

  const [reach, setReach] = useState<string | null>(dataScope);
  const [savingReach, setSavingReach] = useState(false);

  /*
    Saved on change, not gathered into the matrix's save bar.

    The permission matrix is a draft a person builds up and commits; this is one
    decision with one outcome, and holding it hostage to the same Save would
    mean a school ticking a checkbox somewhere else before its teachers stopped
    seeing the whole roll.
  */
  async function chooseReach(next: string) {
    const previous = reach;
    setReach(next);
    setSavingReach(true);
    try {
      const saved = await saveRoleDataScope({ roleId: role.id, scope: next });
      const label = REACH.find((option) => option.value === next)?.label ?? next;
      if (toastResult(saved, `${role.name} now sees: ${label.toLowerCase()}.`) === undefined) {
        setReach(previous);
        return;
      }
      router.refresh();
    } finally {
      setSavingReach(false);
    }
  }

  const [matrix, setMatrix] = useState<Matrix>(role.permissions);
  /*
   * Withheld screens, as a set of hrefs — the deny-list of 0380, held the same
   * way the table holds it. Not "allowed screens": a module granted with
   * nothing withheld has no rows at all, and a set of everything-allowed would
   * have to be rebuilt every time the menu gained a destination.
   */
  const [denied, setDenied] = useState<Set<string>>(() => new Set(deniedScreens));
  const [moduleId, setModuleId] = useState<string>(modules[0]?.id ?? '');
  const [tab, setTab] = useState<DetailTab>('permissions');
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [pending, startTransition] = useTransition();

  /*
   * A SYSTEM STAFF role is the seeded Administrator, which bypasses the matrix
   * in `can()` and in `can_access()` alike — showing it a grid of switches would
   * be showing controls that decide nothing.
   *
   * The seeded PARENT role is system for a different reason: so it cannot be
   * deleted out from under every family login pointing at it. It bypasses
   * nothing, and narrowing it is the entire point of this screen — a school that
   * wants fees hidden from parents comes here and unticks one box. So it gets
   * the grid.
   */
  const unrestricted = role.is_system && role.scope !== 'parent';
  const editable = canEdit && !unrestricted;

  const selected = modules.find((module) => module.id === moduleId) ?? modules[0];

  const dirtyKeys = useMemo(() => {
    const keys = new Set([...Object.keys(matrix), ...Object.keys(role.permissions)]);
    return [...keys].filter(
      (key) =>
        JSON.stringify(matrix[key] ?? EMPTY_GRANT) !==
        JSON.stringify(role.permissions[key] ?? EMPTY_GRANT),
    );
  }, [matrix, role.permissions]);

  const savedDenied = useMemo(() => new Set(deniedScreens), [deniedScreens]);

  const deniedChanged = useMemo(() => {
    if (denied.size !== savedDenied.size) return true;
    for (const href of denied) if (!savedDenied.has(href)) return true;
    return false;
  }, [denied, savedDenied]);

  const dirtyModules = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of modules) {
      const touched = entry.items.some(
        (item) =>
          dirtyKeys.includes(item.key) ||
          screensFor(item.key).some(
            (screen) => denied.has(screen.href) !== savedDenied.has(screen.href),
          ),
      );
      if (touched) ids.add(entry.id);
    }
    return ids;
  }, [modules, dirtyKeys, denied, savedDenied]);

  const totals = useMemo(() => {
    const items = modules.flatMap((module) => module.items);
    return {
      pages: items.length,
      granted: items.filter((item) => matrix[item.key]?.can_view).length,
      screens: items.reduce((total, item) => total + screensFor(item.key).length, 0),
      openable: items
        .filter((item) => matrix[item.key]?.can_view)
        .reduce(
          (total, item) =>
            total + screensFor(item.key).filter((screen) => !denied.has(screen.href)).length,
          0,
        ),
      withheld: items.filter((item) => matrix[item.key]?.can_view).reduce(
        (total, item) =>
          total + screensFor(item.key).filter((screen) => denied.has(screen.href)).length,
        0,
      ),
    };
  }, [modules, matrix, denied]);

  const shownModules = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return modules;
    return modules.filter(
      (module) =>
        module.label.toLowerCase().includes(needle) ||
        module.items.some((item) => item.label.toLowerCase().includes(needle)),
    );
  }, [modules, query]);

  /** One page's grants, with the invariants `can()` enforces applied on the way in. */
  function setGrant(key: string, next: PageGrantRow) {
    setMatrix((current) => {
      // Every grant implies view — you cannot export or print a page you may
      // not open — and removing view removes all of them. This mirrors the
      // database's can_do(), which checks can_view before anything else.
      const normalised: PageGrantRow = next.can_view
        ? next
        : { ...EMPTY_GRANT };

      if (!Object.values(normalised).some(Boolean)) {
        const { [key]: _removed, ...rest } = current;
        void _removed;
        return rest;
      }
      return { ...current, [key]: normalised };
    });
  }

  function toggleAction(item: AccessItem, action: PermissionAction) {
    const entry = matrix[item.key] ?? EMPTY_GRANT;
    const field = `can_${action}` as const;
    const value = !entry[field];
    setGrant(item.key, {
      ...entry,
      [field]: value,
      // Ticking anything grants view alongside, or the switch would read as on
      // and decide nothing.
      can_view: action === 'view' ? value : value || entry.can_view,
    });
  }

  /** Every page in a module, at one of three settings. */
  function setModule(module: AccessModule, level: 'full' | 'view' | 'none') {
    setMatrix((current) => {
      const next = { ...current };
      for (const item of module.items) {
        if (level === 'none') {
          delete next[item.key];
          continue;
        }
        const grant = { ...EMPTY_GRANT, can_view: true };
        if (level === 'full') {
          for (const action of item.actions) grant[`can_${action}`] = true;
        }
        next[item.key] = grant;
      }
      return next;
    });
  }

  /**
   * Withhold one screen, or give it back.
   *
   * Ticked means OPEN, which is the way round the reader expects and the
   * opposite of how it is stored: a tick removes the denial row. Storing it the
   * other way — a row per allowed screen — would mean every role needing rows
   * for all 158 screens on the day this shipped, and any screen the backfill
   * missed going dark for everybody. See 0380.
   */
  function toggleScreen(href: string) {
    setDenied((current) => {
      const next = new Set(current);
      if (next.has(href)) next.delete(href);
      else next.add(href);
      return next;
    });
  }

  /**
   * A run of screens, opened or withheld together.
   *
   * Takes the hrefs rather than re-deriving them from the page, so that with a
   * filter applied the button acts on the rows the reader can SEE. "Withhold
   * all" over a list filtered to three, quietly withholding fifty, is the
   * single worst thing a control on this screen could do.
   */
  function setPageScreens(_item: AccessItem, open: boolean, hrefs: string[]) {
    setDenied((current) => {
      const next = new Set(current);
      for (const href of hrefs) {
        if (open) next.delete(href);
        else next.add(href);
      }
      return next;
    });
  }

  function copyFrom(sourceId: string) {
    const source = copyable.find((other) => other.id === sourceId);
    if (!source) return;
    setMatrix({ ...source.permissions });
    // The withheld screens come with the grants. Copying one half would produce
    // a role that looks like the one it was copied from and opens more.
    setDenied(new Set(source.deniedScreens));
  }

  /*
   * Grants first, then the screens withheld from them.
   *
   * In that order because a denial only means anything inside a grant the role
   * holds — `saveRoleScreens` drops any that fall outside one. Saving screens
   * first would drop the denials belonging to a module being granted in the
   * same click, and the administrator would watch half their ticks come back.
   */
  function save() {
    startTransition(async () => {
      const grants = await saveRolePermissions({
        roleId: role.id,
        permissions: Object.entries(matrix).map(([page_key, value]) => ({ page_key, ...value })),
      });
      if (toastResult(grants, undefined) === undefined) return;

      const withheld: { page_key: string; href: string }[] = [];
      for (const entry of modules) {
        for (const item of entry.items) {
          for (const screen of screensFor(item.key)) {
            if (denied.has(screen.href)) withheld.push({ page_key: item.key, href: screen.href });
          }
        }
      }

      const screens = await saveRoleScreens({ roleId: role.id, denied: withheld });
      if (toastResult(screens, `Permissions saved for ${role.name}.`) !== undefined) {
        router.refresh();
      }
    });
  }

  const hue = role.scope === 'parent' ? 320 : 285;

  return (
    <div className="space-y-4 pb-24">
      <section className="surface-card overflow-hidden">
        <div className="h-[3px] w-full" style={crown(hue)} aria-hidden />

        <div
          className="flex flex-wrap items-start gap-4 px-4 py-4 sm:px-5"
          style={wash(hue)}
        >
          <span
            className="nav-chip flex size-10 shrink-0 items-center justify-center rounded-lg"
            style={chip(hue)}
            aria-hidden
          >
            {role.is_system ? <Lock className="size-5" /> : <ShieldCheck className="size-5" />}
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-semibold tracking-tight">{role.name}</h1>
              {role.is_system && <Badge variant="secondary">System</Badge>}
              <Badge variant={role.scope === 'parent' ? 'info' : 'outline'}>
                {role.scope === 'parent' ? 'Parent role' : 'Staff role'}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              {role.description ?? 'No description'}
            </p>
            <p className="text-xs text-muted-foreground">
              {unrestricted
                ? 'Unrestricted — this role bypasses the matrix entirely.'
                : `${totals.granted} of ${totals.pages} pages granted · opens ${totals.openable} of ${totals.screens} screens${
                    totals.withheld > 0 ? ` · ${totals.withheld} withheld` : ''
                  }`}
              {' · '}
              {members.length} {members.length === 1 ? 'person holds it' : 'people hold it'}
            </p>
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              {/* A role-level act, so it sits with the other two rather than in
                  the save bar — which now appears only when there is something
                  to save, and would have taken this with it. Copying FILLS the
                  draft and saves nothing: "copy" and "commit" on one click is
                  how somebody hands out the bursar's grants by accident. */}
              {editable && copyable.length > 0 && (
                <Select onValueChange={copyFrom}>
                  <SelectTrigger
                    size="sm"
                    className="w-[13rem]"
                    aria-label="Fill this role's draft from another role"
                  >
                    <Copy className="size-3.5" aria-hidden />
                    <SelectValue placeholder="Copy grants from…">Copy grants from…</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {copyable.map((other) => (
                      <SelectItem key={other.id} value={other.id}>
                        {other.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {/* How far the role sees. Beside "what it may do" because a
                  school reads them as one sentence — "teachers may mark
                  attendance, for their own classes". */}
              {editable && reach !== null && (
                <Select value={reach} onValueChange={chooseReach} disabled={savingReach}>
                  <SelectTrigger
                    size="sm"
                    className="w-[15rem]"
                    aria-label={`How much ${role.name} can see`}
                  >
                    <Eye className="size-3.5" aria-hidden />
                    <SelectValue>
                      {REACH.find((option) => option.value === reach)?.label ??
                        'Mixed — set by hand'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent className="max-w-[22rem]">
                    {REACH.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        <span className="font-medium">{option.label}</span>
                        <span className="block text-xs text-muted-foreground">{option.hint}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button size="sm" variant="outline" onClick={() => setRenaming(true)}>
                <Pencil className="size-3.5" aria-hidden />
                Rename
              </Button>
              {!role.is_system && (
                <ConfirmDialog
                  trigger={
                    <Button size="sm" variant="ghost" className="text-destructive">
                      <Trash2 className="size-3.5" aria-hidden />
                      Delete
                    </Button>
                  }
                  title={`Delete ${role.name}?`}
                  description="Users must be reassigned to another role before this one can be removed."
                  confirmLabel="Delete role"
                  destructive
                  onConfirm={async () => {
                    if (toastResult(await deleteRole(role.id), 'Role deleted.') !== undefined) {
                      router.push('/settings/roles');
                    }
                  }}
                />
              )}
            </div>
          )}
        </div>

        <nav
          className="flex items-center gap-5 overflow-x-auto border-t border-border px-4 sm:gap-6 sm:px-5"
          aria-label="What to look at for this role"
        >
          {(
            [
              ['permissions', 'Permissions', unrestricted ? '' : `${totals.granted}`],
              ['screens', 'Screens', `${totals.openable}`],
              ['members', 'People', `${members.length}`],
            ] as const
          ).map(([key, label, count]) => {
            const on = key === tab;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  '-mb-px flex shrink-0 items-center gap-2 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                  on
                    ? 'text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
                style={on ? { borderBottomColor: ink(hue) } : undefined}
              >
                {label}
                {count && (
                  <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
                )}
              </button>
            );
          })}
        </nav>
      </section>

      {unrestricted && (
        <div className="rounded-lg border border-info/30 bg-info/5 p-3 text-sm">
          This role has unrestricted access to every module and its grants cannot be narrowed.
          Everything below is shown for reading — the switches would decide nothing.
        </div>
      )}

      {tab === 'permissions' && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
          <ModuleRail
            modules={shownModules}
            matrix={matrix}
            selectedId={selected?.id ?? ''}
            dirty={dirtyModules}
            unrestricted={unrestricted}
            query={query}
            onQuery={setQuery}
            onSelect={setModuleId}
          />

          {selected && (
            <ModulePanel
              module={selected}
              matrix={matrix}
              scope={role.scope}
              editable={editable}
              unrestricted={unrestricted}
              savedPermissions={role.permissions}
              denied={denied}
              savedDenied={savedDenied}
              onToggleAction={toggleAction}
              onToggleScreen={toggleScreen}
              onSetPageScreens={setPageScreens}
              onSetModule={(level) => setModule(selected, level)}
            />
          )}
        </div>
      )}

      {tab === 'screens' && (
        <ScreensTab
          modules={modules}
          matrix={matrix}
          denied={denied}
          unrestricted={unrestricted}
        />
      )}

      {tab === 'members' && <MembersTab members={members} roleName={role.name} />}

      {/* Only on the tab that edits, and only once a tick has been made. A bar
          reading "No unsaved changes" over the Screens list is a control that
          belongs to another screen, and two of its three buttons were disabled
          the entire time it was on show. */}
      {editable && tab === 'permissions' && (dirtyKeys.length > 0 || deniedChanged) && (
        <SaveBar
          count={dirtyKeys.length}
          screensChanged={deniedChanged}
          pending={pending}
          onDiscard={() => {
            setMatrix(role.permissions);
            setDenied(new Set(deniedScreens));
          }}
          onSave={save}
        />
      )}

      <RoleDialog
        open={renaming}
        record={role}
        scope={role.scope}
        onClose={() => setRenaming(false)}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The rail                                                                    */
/* -------------------------------------------------------------------------- */

function ModuleRail({
  modules,
  matrix,
  selectedId,
  dirty,
  unrestricted,
  query,
  onQuery,
  onSelect,
}: {
  modules: AccessModule[];
  matrix: Matrix;
  selectedId: string;
  dirty: Set<string>;
  unrestricted: boolean;
  query: string;
  onQuery: (value: string) => void;
  onSelect: (id: string) => void;
}) {
  return (
    <aside className="surface-card overflow-hidden lg:sticky lg:top-4 lg:self-start">
      <div className="border-b border-border p-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder="Find a module"
            aria-label="Find a module"
            className="pl-8"
          />
        </div>
      </div>

      {/* The list scrolls inside itself rather than growing the page: the
          save bar is pinned to the bottom of the window, and a rail that ran
          under it would hide the last two modules behind the one control that
          commits them. `14rem` is the header plus the bar. */}
      {modules.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">No module matches that.</p>
      ) : (
        <ul className="max-h-[26rem] overflow-y-auto p-1.5 lg:max-h-[calc(100vh-14rem)]">
          {modules.map((module) => {
            const granted = module.items.filter((item) => matrix[item.key]?.can_view).length;
            const on = module.id === selectedId;
            const Icon = MODULE_ICONS[module.id] ?? ShieldCheck;
            const reach = unrestricted ? module.items.length : granted;

            return (
              <li key={module.id}>
                <button
                  type="button"
                  onClick={() => onSelect(module.id)}
                  aria-current={on ? 'true' : undefined}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    on ? 'bg-accent/60' : 'hover:bg-accent/30',
                  )}
                  style={on ? wash(module.hue) : undefined}
                >
                  <span
                    className="nav-chip flex size-8 shrink-0 items-center justify-center rounded-md"
                    style={chip(module.hue)}
                    aria-hidden
                  >
                    <Icon className="size-4" />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{module.label}</span>
                      {dirty.has(module.id) && (
                        <span
                          className="size-1.5 shrink-0 rounded-full bg-warning"
                          title="Unsaved changes in this module"
                        />
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {reach} of {module.items.length} granted
                    </span>
                  </span>

                  <span
                    className="h-6 w-1 shrink-0 rounded-full"
                    style={{
                      backgroundColor: ink(
                        module.hue,
                        reach === 0 ? 0.15 : reach === module.items.length ? 1 : 0.5,
                      ),
                    }}
                    aria-hidden
                  />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

/* -------------------------------------------------------------------------- */
/* One module's rows                                                           */
/* -------------------------------------------------------------------------- */

function ModulePanel({
  module,
  matrix,
  scope,
  editable,
  unrestricted,
  savedPermissions,
  denied,
  savedDenied,
  onToggleAction,
  onToggleScreen,
  onSetPageScreens,
  onSetModule,
}: {
  module: AccessModule;
  matrix: Matrix;
  scope: RoleScope;
  editable: boolean;
  unrestricted: boolean;
  savedPermissions: Matrix;
  denied: Set<string>;
  savedDenied: Set<string>;
  onToggleAction: (item: AccessItem, action: PermissionAction) => void;
  onToggleScreen: (href: string) => void;
  onSetPageScreens: (item: AccessItem, open: boolean, hrefs: string[]) => void;
  onSetModule: (level: 'full' | 'view' | 'none') => void;
}) {
  const Icon = MODULE_ICONS[module.id] ?? ShieldCheck;

  return (
    <section className="surface-card overflow-hidden">
      <div className="h-[3px] w-full" style={crown(module.hue)} aria-hidden />

      <div
        className="flex flex-wrap items-start gap-3 border-b border-border px-4 py-3.5 sm:px-5"
        style={wash(module.hue)}
      >
        <span
          className="nav-chip flex size-9 shrink-0 items-center justify-center rounded-lg"
          style={chip(module.hue)}
          aria-hidden
        >
          <Icon className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{module.label}</p>
          <p className="text-xs text-muted-foreground">{module.summary}</p>
        </div>

        {editable && (
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" onClick={() => onSetModule('full')}>
              <ShieldCheck className="size-3.5" aria-hidden />
              Full access
            </Button>
            <Button size="sm" variant="outline" onClick={() => onSetModule('view')}>
              <Eye className="size-3.5" aria-hidden />
              View only
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onSetModule('none')}>
              <Ban className="size-3.5" aria-hidden />
              Revoke
            </Button>
          </div>
        )}
      </div>

      <ul className="divide-y divide-border">
        {module.items.map((item) => (
          <PermissionRow
            key={item.key}
            item={item}
            grant={matrix[item.key]}
            saved={savedPermissions[item.key]}
            scope={scope}
            editable={editable}
            unrestricted={unrestricted}
            denied={denied}
            savedDenied={savedDenied}
            onToggleAction={onToggleAction}
            onToggleScreen={onToggleScreen}
            onSetPageScreens={onSetPageScreens}
          />
        ))}
      </ul>

      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">
        A page with only one column shows <strong>Full access</strong> once it is ticked — granting
        it is the only decision available. Every other action implies view: the database refuses
        an export on a page the role may not open, so the editor will not save one either.
      </p>
    </section>
  );
}

function PermissionRow({
  item,
  grant,
  saved,
  scope,
  editable,
  unrestricted,
  denied,
  savedDenied,
  onToggleAction,
  onToggleScreen,
  onSetPageScreens,
}: {
  item: AccessItem;
  grant: PageGrantRow | undefined;
  saved: PageGrantRow | undefined;
  scope: RoleScope;
  editable: boolean;
  unrestricted: boolean;
  denied: Set<string>;
  savedDenied: Set<string>;
  onToggleAction: (item: AccessItem, action: PermissionAction) => void;
  onToggleScreen: (href: string) => void;
  onSetPageScreens: (item: AccessItem, open: boolean, hrefs: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  /*
   * A filter, because a module's screen list is no longer short. Once the
   * vocabulary came off the route tree rather than the menu, Fees carries fifty
   * pages and Settings thirty-nine — and hunting for "challan" down a
   * two-column list of fifty is how somebody unticks the row above the one they
   * meant. Shown only when the list is long enough to need it.
   */
  const [needle, setNeedle] = useState('');
  const entry = grant ?? EMPTY_GRANT;
  const screens = screensFor(item.key);

  const summary = unrestricted
    ? { label: 'Full access', tone: 'full' as GrantTone }
    : summariseGrant(entry, item.actions, scope);

  const changed =
    JSON.stringify(entry) !== JSON.stringify(saved ?? EMPTY_GRANT);

  const extras = item.actions.filter((action) => action !== 'view');
  const granted = unrestricted || entry.can_view;
  const withheld = granted ? screens.filter((screen) => denied.has(screen.href)).length : 0;

  const query = needle.trim().toLowerCase();
  const shownScreens = query
    ? screens.filter(
        (screen) =>
          screen.label.toLowerCase().includes(query) || screen.href.toLowerCase().includes(query),
      )
    : screens;

  return (
    <li className={cn('px-2 py-2 sm:px-3', changed && 'bg-warning-subtle/25')}>
      <div className="flex items-start gap-2">
        <Tickable
          on={unrestricted || entry.can_view}
          disabled={!editable}
          onToggle={() => onToggleAction(item, 'view')}
          className="items-start"
        >
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{item.label}</span>
            <span className="block text-xs text-muted-foreground">{item.description}</span>
          </span>
        </Tickable>

        <Badge variant={TONE_BADGE[summary.tone]} className="mt-1.5 shrink-0">
          {summary.label}
        </Badge>
      </div>

      {/* The other four columns, offered only once the page is open to this
          role: a row of greyed switches above an unticked master is four
          controls that cannot be used and one that can, which reads as broken
          rather than as ordered. */}
      {(unrestricted || entry.can_view) && extras.length > 0 && (
        <div className="mt-1 ml-9 flex flex-wrap items-center gap-1.5">
          {extras.map((action) => (
            <button
              key={action}
              type="button"
              role="checkbox"
              aria-checked={unrestricted || entry[`can_${action}`]}
              disabled={!editable}
              onClick={() => onToggleAction(item, action)}
              className={cn(
                'rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 transition-colors',
                unrestricted || entry[`can_${action}`]
                  ? 'bg-primary-subtle text-primary-subtle-foreground ring-primary/25'
                  : 'bg-transparent text-muted-foreground ring-border',
                editable ? 'cursor-pointer hover:ring-primary/40' : 'cursor-not-allowed opacity-70',
              )}
            >
              {actionLabel(action, scope)}
            </button>
          ))}
        </div>
      )}

      {item.editMeans && (unrestricted || entry.can_edit) && (
        <p className="mt-1 ml-9 text-xs text-warning-foreground">{item.editMeans}.</p>
      )}

      {/*
          The screens this grant opens, each a switch.
          ──────────────────────────────────────────────────────────────────
          This is the level the customer's previous ERP put every toggle at,
          and the level a school actually reasons about: "the clerk takes money
          at the counter and does not re-price a class" is two screens inside
          one module, not two modules.

          A tick means OPEN. Unticking withholds that screen from the role
          (0380) — the module grant, and the rows behind it, are untouched.
          Shown only once the page is granted, because withholding a screen
          inside a module nobody may open decides nothing.
      */}
      {screens.length > 0 && (
        <div className="mt-1 ml-9">
          <button
            type="button"
            onClick={() => setOpen((current) => !current)}
            className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {open ? 'Hide' : 'Show'} the {screens.length} screen
            {screens.length === 1 ? '' : 's'} this opens
            {/* The space is inside the string: JSX drops whitespace between a
                text line and an expression that starts on the next one, which
                printed "opens· 1 withheld". */}
            {withheld > 0 && (
              <span className="text-warning-foreground">{` · ${withheld} withheld`}</span>
            )}
          </button>

          {open && !granted && (
            <ul className="mt-1 flex flex-wrap gap-1">
              {screens.map((screen) => (
                <li
                  key={screen.href}
                  className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                >
                  {screen.label}
                </li>
              ))}
            </ul>
          )}

          {open && granted && (
            <div className="mt-1.5 rounded-lg border border-border p-1.5">
              <div className="flex flex-wrap items-center gap-2 px-1 pb-1.5 text-xs text-muted-foreground">
                <span className="mr-auto">
                  Ticked screens are the ones this role may open.
                </span>
                {screens.length > 12 && (
                  <Input
                    value={needle}
                    onChange={(event) => setNeedle(event.target.value)}
                    placeholder={`Filter ${screens.length} screens`}
                    aria-label={`Filter the screens under ${item.label}`}
                    className="h-7 w-44 text-xs"
                  />
                )}
                {editable && (
                  <>
                    <button
                      type="button"
                      onClick={() => onSetPageScreens(item, true, shownScreens.map((s) => s.href))}
                      className="font-medium underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {query ? 'Open these' : 'Open all'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetPageScreens(item, false, shownScreens.map((s) => s.href))}
                      className="font-medium underline-offset-4 hover:text-foreground hover:underline"
                    >
                      {query ? 'Withhold these' : 'Withhold all'}
                    </button>
                  </>
                )}
              </div>
              <ul className="grid max-h-80 gap-0.5 overflow-y-auto sm:grid-cols-2">
                {shownScreens.map((screen) => {
                  const off = denied.has(screen.href);
                  const moved = off !== savedDenied.has(screen.href);
                  return (
                    <li key={screen.href}>
                      <Tickable
                        on={!off}
                        disabled={!editable}
                        onToggle={() => onToggleScreen(screen.href)}
                        title={screen.href}
                        className={cn('py-1', moved && 'bg-warning-subtle/40')}
                      >
                        <span className="min-w-0 flex-1 truncate text-xs">{screen.label}</span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">
                          {screen.href}
                        </span>
                      </Tickable>
                    </li>
                  );
                })}
              </ul>
              {shownScreens.length === 0 && (
                <p className="px-1 py-2 text-xs text-muted-foreground">
                  No screen under {item.label} matches “{needle}”.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/* The other two tabs                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Every screen in the app, marked open or shut for this role.
 *
 * The matrix says "Fee Configuration"; this says which fourteen addresses that
 * turns into. It is the tab to read out loud to somebody who asked "so what will
 * they actually SEE", and the one that makes an over-broad grant obvious — a
 * role with three ticks and ninety screens is usually a mistake.
 */
function ScreensTab({
  modules,
  matrix,
  denied,
  unrestricted,
}: {
  modules: AccessModule[];
  matrix: Matrix;
  denied: Set<string>;
  unrestricted: boolean;
}) {
  return (
    <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
      {modules.map((module) => {
        const Icon = MODULE_ICONS[module.id] ?? ShieldCheck;
        const rows = module.items.flatMap((item) =>
          screensFor(item.key).map((screen) => ({
            ...screen,
            // Granted at the module AND not withheld at the screen. Both, so
            // this tab answers the question it claims to — what will actually
            // open — rather than repeating the matrix one level down.
            open:
              unrestricted ||
              (Boolean(matrix[item.key]?.can_view) && !denied.has(screen.href)),
          })),
        );
        const open = rows.filter((row) => row.open).length;

        return (
          <section key={module.id} className="surface-card overflow-hidden">
            <div
              className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5"
              style={wash(module.hue)}
            >
              <span
                className="nav-chip flex size-8 shrink-0 items-center justify-center rounded-md"
                style={chip(module.hue)}
                aria-hidden
              >
                <Icon className="size-4" />
              </span>
              <p className="min-w-0 flex-1 truncate text-sm font-semibold">{module.label}</p>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {open}/{rows.length}
              </span>
            </div>
            {/* Some modules have no menu row at all — Users & Access and
                Governance are reached through the Settings hub, not the
                sidebar. The card stays, saying so, rather than disappearing:
                a module missing from a list titled "every screen" reads as an
                oversight, and the reader cannot tell which kind it is. */}
            {rows.length === 0 ? (
              <p className="p-3.5 text-sm text-muted-foreground">
                No sidebar destination, so it is reached from the Settings hub.
              </p>
            ) : (
            <ul className="max-h-64 overflow-y-auto p-2 text-sm">
              {rows.map((row) => (
                <li
                  key={row.href}
                  className={cn(
                    'flex items-center gap-2 rounded px-1.5 py-1',
                    row.open ? 'text-foreground' : 'text-muted-foreground/60',
                  )}
                >
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: ink(module.hue, row.open ? 1 : 0.2) }}
                    aria-hidden
                  />
                  <span className="truncate">{row.label}</span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] opacity-60">
                    {row.href}
                  </span>
                </li>
              ))}
            </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function MembersTab({ members, roleName }: { members: RoleMember[]; roleName: string }) {
  if (members.length === 0) {
    return (
      <section className="surface-card p-5 text-sm text-muted-foreground">
        Nobody holds {roleName} yet. Assign it from{' '}
        <Link href="/settings/role-assignment" className="font-medium underline underline-offset-4">
          Role assignment
        </Link>
        .
      </section>
    );
  }

  return (
    <section className="surface-card overflow-hidden">
      <div className="border-b border-border px-4 py-3 sm:px-5">
        <p className="text-sm font-semibold">
          {members.length} {members.length === 1 ? 'person holds' : 'people hold'} {roleName}
        </p>
        <p className="text-xs text-muted-foreground">
          Narrowing this role changes what each of them can open, the moment it is saved.
        </p>
      </div>
      <ul className="divide-y divide-border">
        {members.map((member) => (
          <li key={member.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{member.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {member.email ?? 'No email on file'}
              </span>
            </span>
            {!member.is_active && <Badge variant="secondary">Inactive</Badge>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* The save bar                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Pinned to the bottom of the window, not to the end of the document.
 *
 * The matrix is fifteen modules deep and the previous Save button sat under the
 * last of them: every change made near the top was committed by scrolling past
 * everything else to find it, which is how an edit gets abandoned half-made. It
 * also counts what is pending, because "3 changes" is the only thing on this
 * screen that answers "did that click register".
 */
function SaveBar({
  count,
  screensChanged,
  pending,
  onDiscard,
  onSave,
}: {
  count: number;
  screensChanged: boolean;
  pending: boolean;
  onDiscard: () => void;
  onSave: () => void;
}) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-3">
      <div
        className="surface-card pointer-events-auto flex w-full max-w-4xl flex-wrap items-center gap-2 px-3 py-2.5 shadow-lg"
        style={{ '--tw-ring-color': ink(285, 0.3) } as CSSProperties}
      >
        <span className="mr-auto flex items-center gap-2 text-sm">
          <span className="size-1.5 rounded-full bg-warning" aria-hidden />
          <span className="font-medium">
            {count > 0 ? `${count} page${count === 1 ? '' : 's'} changed` : ''}
            {count > 0 && screensChanged ? ', ' : ''}
            {screensChanged ? 'screens changed' : ''}
          </span>
          <span className="hidden text-muted-foreground sm:inline">— not saved yet</span>
        </span>

        <Button variant="ghost" size="sm" onClick={onDiscard} disabled={pending}>
          <Undo2 className="size-3.5" aria-hidden />
          Discard
        </Button>
        <Button size="sm" onClick={onSave} disabled={pending}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Save permissions
        </Button>
      </div>
    </div>
  );
}
