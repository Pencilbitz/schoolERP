'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import {
  CheckCircle2,
  ClipboardCopy,
  Download,
  KeyRound,
  Loader2,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from '@/components/icon-set';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { DataTable } from '@/components/shared/data-table';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { StatCard } from '@/components/shared/stat-card';
import { Form } from '@/components/ui/form';
import { SelectField, SwitchField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { ExistingAccountDialog } from '@/features/auth/existing-account-dialog';
import {
  activateGuardianAccounts,
  createGuardian,
  deleteGuardian,
  linkChild,
  resendGuardianCredentials,
  searchStudentsToLink,
  setGuardianLoginEnabled,
  syncGuardiansFromRoll,
  unlinkChild,
  updateGuardian,
  type GuardianCredentialResult,
  type LinkableStudent,
  type SyncSummary,
} from '@/features/parents/actions';
import type { CredentialSheetRow } from '@/features/accounts/credentials-sheet';
import {
  GUARDIAN_RELATIONS,
  guardianSchema,
  type GuardianFormInput,
  type PasswordMode,
  type UsernameSource,
} from '@/features/parents/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate, slugify } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import {
  BulkLoginButtons,
  ExtraDeliveryOptions,
  PasswordCell,
  RevealAllButton,
  RevealProvider,
  SetPasswordDialog,
  type PasswordInfo,
  type SetPasswordTarget,
} from './login-tools';

export interface ParentChildLink {
  id: string;
  name: string;
  class_label: string;
  admission_no: string | null;
  /** The session this child is enrolled for — "2026-2027". */
  academic_year: string | null;
  relation: string;
  is_primary: boolean;
}

export interface ParentRow {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  relation: string;
  username: string | null;
  login_enabled: boolean;
  has_login: boolean;
  credentials_sent_at: string | null;
  is_active: boolean;
  role_id: string | null;
  children: ParentChildLink[];
  /** The password the school issued, if it is still the one in use (0639). */
  password: PasswordInfo | null;
}

/**
 * The parent desk.
 *
 * ── Why the results panel is not a nicety ──────────────────────────────────
 * A generated password exists in readable form for exactly one moment: the
 * response to the batch that created it. The auth server holds a hash and
 * nothing in this system can read it back. So the results table below is both
 * the receipt AND the fallback delivery channel — a school with no SMS gateway
 * configured still gets a list it can print, download and hand out at the gate,
 * which is why the batch runs rather than refusing when sending is switched off.
 *
 * It is also why the panel says, in as many words, that it will not be there
 * after a refresh, and why the download button sits inside it rather than in the
 * toolbar: the toolbar is always there and the file it would offer is not.
 *
 * ── Why the batch runs in chunks ───────────────────────────────────────────
 * `activateGuardianAccountsSchema` caps a call at 200, because each account is
 * a round trip to the auth server and a single request minting nine hundred of
 * them is a request that times out halfway with no way to say which half. A
 * school with nine hundred parents still means to press the button once, so the
 * loop is here: 200 at a time, results merged, a progress bar that says which
 * chunk. A failure part-way leaves the accounts already created intact and
 * listed, which is the behaviour the per-row result rows were designed for.
 */

/** One request's worth of accounts. Mirrors the schema's own ceiling. */
const CHUNK = 200;

type RelationFilter = 'all' | (typeof GUARDIAN_RELATIONS)[number];
type StateFilter = 'all' | 'no-login' | 'active' | 'disabled' | 'not-sent';

export function ParentDirectory(props: {
  parents: ParentRow[];
  parentRoles: { id: string; name: string }[];
  schoolCode: string;
  isAdmin: boolean;
}) {
  return (
    <RevealProvider kind="parent">
      <ParentDesk {...props} />
    </RevealProvider>
  );
}

function ParentDesk({
  parents,
  parentRoles,
  schoolCode,
  isAdmin,
}: {
  parents: ParentRow[];
  parentRoles: { id: string; name: string }[];
  schoolCode: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [setPasswordFor, setSetPasswordFor] = useState<SetPasswordTarget | null>(null);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [pending, startTransition] = useTransition();
  const [results, setResults] = useState<{
    title: string;
    rows: GuardianCredentialResult[];
  } | null>(null);
  const [activateOpen, setActivateOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [relationFilter, setRelationFilter] = useState<RelationFilter>('all');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  /** `{ done, total }` while a chunked run is in flight; null otherwise. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  /**
   * Everyone in the last run who turned out to already have an account.
   *
   * Read off the results rather than held in their own state: they ARE an
   * outcome of that run, and a second copy would be one more thing that can
   * disagree with the panel above it.
   */
  const pendingLinks = (results?.rows ?? []).filter((row) => row.linkCandidate);

  /**
   * Link the parents the administrator recognised.
   *
   * Re-submits the SAME people with `confirmLinkIds`, so the run that links
   * them is the run that was described to them. `passwordMode` is still sent
   * because the schema requires it, and is ignored for a linked account — that
   * is the whole point: no password is issued, so there is nothing to text.
   */
  function confirmLinks(guardianIds: string[]) {
    startTransition(async () => {
      const result = await activateGuardianAccounts({
        guardianIds,
        confirmLinkIds: guardianIds,
        passwordMode: 'generated',
        sendSms: false,
        sendEmail: false,
      });

      const data = toastResult(result);
      if (!data) return;

      // Merged, not replaced: a confirmation returns rows only for the people it
      // linked, and the logins the first pass created are the list the office is
      // about to hand out.
      setResults((held) => ({
        title: held?.title ?? `${data.activated} login(s) created`,
        rows: [
          ...(held?.rows ?? []).filter(
            (row) => !data.results.some((fresh) => fresh.guardianId === row.guardianId),
          ),
          ...data.results,
        ],
      }));
      router.refresh();
    });
  }
  const [resendOpen, setResendOpen] = useState(false);
  const [childrenFor, setChildrenFor] = useState<ParentRow | null>(null);
  /**
   * `null` is closed; `{ record: null }` is "add"; `{ record }` is "edit".
   *
   * Two states in one, because a dialog that is open with nothing to show and a
   * dialog that is closed are the same thing to the user and must not be two
   * booleans that can disagree.
   */
  const [editing, setEditing] = useState<{ record: ParentRow | null } | null>(null);

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const codeSlug = slugify(schoolCode);

  const stats = useMemo(() => {
    let withLogin = 0;
    let disabled = 0;
    let sent = 0;
    let unlinked = 0;
    const byRelation = { father: 0, mother: 0, guardian: 0 } as Record<string, number>;

    for (const row of parents) {
      if (row.has_login) withLogin += 1;
      if (row.has_login && !row.login_enabled) disabled += 1;
      if (row.credentials_sent_at) sent += 1;
      if (row.children.length === 0) unlinked += 1;
      byRelation[row.relation] = (byRelation[row.relation] ?? 0) + 1;
    }

    return {
      total: parents.length,
      withLogin,
      withoutLogin: parents.length - withLogin,
      disabled,
      sent,
      unlinked,
      byRelation,
    };
  }, [parents]);

  /**
   * The parents a bulk run would act on, and the two lists are not the same.
   *
   * "Everyone without a login" is the activation list; "everyone WITH one" is
   * the resend list. Both exclude inactive parents, because the action skips
   * them and a button that promises four hundred and delivers three hundred and
   * ninety is a button nobody trusts twice.
   */
  const activatable = useMemo(
    () => parents.filter((row) => !row.has_login && row.is_active).map((row) => row.id),
    [parents],
  );

  /** Everyone with a login — the only people a reset can do anything for. */
  const withLoginIds = useMemo(
    () => parents.filter((row) => row.has_login).map((row) => row.id),
    [parents],
  );

  /** Rows whose school-issued password can still be shown. */
  const storedIds = useMemo(
    () => parents.filter((row) => row.password?.state === 'stored').map((row) => row.id),
    [parents],
  );

  const visible = useMemo(
    () =>
      parents.filter((row) => {
        if (relationFilter !== 'all' && row.relation !== relationFilter) return false;
        switch (stateFilter) {
          case 'no-login':
            return !row.has_login;
          case 'active':
            return row.has_login && row.login_enabled;
          case 'disabled':
            return row.has_login && !row.login_enabled;
          case 'not-sent':
            return row.has_login && !row.credentials_sent_at;
          default:
            return true;
        }
      }),
    [parents, relationFilter, stateFilter],
  );

  const roleName = useMemo(
    () => new Map(parentRoles.map((role) => [role.id, role.name])),
    [parentRoles],
  );

  const byId = useMemo(() => new Map(parents.map((row) => [row.id, row])), [parents]);

  /** Of the ticked rows, the ones a reset would actually reach. */
  const resettable = selectedIds.filter((id) => byId.get(id)?.has_login);

  const columns = useMemo<ColumnDef<ParentRow, unknown>[]>(
    () => [
      {
        id: 'select',
        enableSorting: false,
        enableHiding: false,
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && 'indeterminate')
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(Boolean(value))}
            aria-label="Select all"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={`Select ${row.original.full_name}`}
          />
        ),
      },
      {
        id: 'name',
        header: 'Parent',
        meta: 'Parent',
        accessorFn: (row) => `${row.full_name} ${row.phone} ${row.email ?? ''}`,
        cell: ({ row }) => (
          <div className="flex min-w-0 items-start gap-2.5">
            <RelationAvatar relation={row.original.relation} />
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.full_name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {row.original.phone}
                {row.original.email ? ` · ${row.original.email}` : ''}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: 'relation',
        header: 'Relation',
        meta: 'Relation',
        accessorFn: (row) => row.relation,
        cell: ({ row }) => <RelationBadge relation={row.original.relation} />,
      },
      {
        id: 'children',
        header: 'Children',
        meta: 'Children',
        enableSorting: false,
        accessorFn: (row) =>
          row.children.map((child) => `${child.name} ${child.admission_no ?? ''}`).join(' '),
        cell: ({ row }) => {
          const children = row.original.children;
          if (children.length === 0) {
            return <span className="text-xs text-destructive">No child linked</span>;
          }
          return (
            <button
              type="button"
              onClick={() => setChildrenFor(row.original)}
              className="min-w-0 text-left text-sm underline-offset-4 hover:underline"
            >
              <span className="block truncate">{children[0].name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {children.length === 1
                  ? [children[0].class_label, children[0].admission_no]
                      .filter(Boolean)
                      .join(' · ')
                  : `and ${children.length - 1} more`}
              </span>
            </button>
          );
        },
      },
      {
        id: 'year',
        header: 'Academic year',
        meta: 'Academic year',
        /*
          The parent's, derived from their children's — a guardian row has no
          session of its own, and cannot: an adult with a child in this year and
          another who left last year belongs to both. So this lists what the
          links actually say, and says "—" rather than guessing when the roll
          has no session on the child at all.
        */
        accessorFn: (row) =>
          [...new Set(row.children.map((child) => child.academic_year).filter(Boolean))].join(' '),
        cell: ({ row }) => {
          const years = [
            ...new Set(
              row.original.children
                .map((child) => child.academic_year)
                .filter((year): year is string => Boolean(year)),
            ),
          ].sort();

          if (years.length === 0) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }

          return (
            <span className="text-xs tabular-nums text-muted-foreground">
              {years.join(', ')}
            </span>
          );
        },
      },
      {
        id: 'login',
        header: 'Login',
        meta: 'Login',
        enableSorting: false,
        cell: ({ row }) => {
          if (!row.original.has_login) {
            const preview = slugify(row.original.phone);
            return preview ? (
              <div className="space-y-0.5">
                <code className="text-xs text-muted-foreground">{preview}</code>
                <p className="text-xs text-muted-foreground">Not created yet</p>
              </div>
            ) : (
              <span className="text-xs text-destructive">No usable number</span>
            );
          }
          return (
            <div className="space-y-1">
              <Badge variant={row.original.login_enabled ? 'secondary' : 'outline'} className="gap-1">
                <KeyRound className="size-3" aria-hidden />
                {row.original.username}
              </Badge>
              {!row.original.login_enabled && (
                <p className="text-xs text-muted-foreground">Disabled</p>
              )}
            </div>
          );
        },
      },
      {
        id: 'password',
        header: 'Password',
        meta: 'Password',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.has_login ? (
            <PasswordCell id={row.original.id} info={row.original.password} isAdmin={isAdmin} />
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        id: 'role',
        header: 'Portal role',
        meta: 'Portal role',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.role_id ? (
            <span className="text-sm">{roleName.get(row.original.role_id) ?? '—'}</span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
      {
        id: 'sent',
        header: 'Credentials sent',
        meta: 'Credentials sent',
        accessorFn: (row) => row.credentials_sent_at ?? '',
        cell: ({ row }) =>
          row.original.credentials_sent_at ? (
            <span className="text-xs text-muted-foreground">
              {formatDate(row.original.credentials_sent_at)}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Never</span>
          ),
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <RowMenu
            parent={row.original}
            isAdmin={isAdmin}
            onDone={() => router.refresh()}
            onResults={setResults}
            onEdit={() => setEditing({ record: row.original })}
            onChildren={() => setChildrenFor(row.original)}
            onSetPassword={() =>
              setSetPasswordFor({
                id: row.original.id,
                name: row.original.full_name,
                username: row.original.username,
                phone: row.original.phone,
                email: row.original.email,
              })
            }
          />
        ),
      },
    ],
    [isAdmin, roleName, router, setChildrenFor, setEditing],
  );

  function sync(relations: string[]) {
    startTransition(async () => {
      const data = toastResult(await syncGuardiansFromRoll({ relations }));
      if (data) {
        toastSummary(data);
        setSyncOpen(false);
        router.refresh();
      }
    });
  }

  /**
   * Run a batch that may be larger than one request.
   *
   * Sequential, not parallel: every chunk hits the same auth server, and five
   * concurrent requests each minting two hundred accounts is how a school gets
   * rate-limited into a half-created directory.
   */
  async function runChunked(
    ids: string[],
    call: (chunk: string[]) => Promise<GuardianCredentialResult[] | null>,
  ): Promise<GuardianCredentialResult[] | null> {
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += CHUNK) {
      chunks.push(ids.slice(index, index + CHUNK));
    }

    const collected: GuardianCredentialResult[] = [];
    setProgress({ done: 0, total: ids.length });

    try {
      for (const [index, chunk] of chunks.entries()) {
        const rows = await call(chunk);
        // A refused chunk stops the run, but what earlier chunks created is
        // real and has to be shown — those parents have passwords now.
        if (!rows) return collected.length > 0 ? collected : null;
        collected.push(...rows);
        setProgress({ done: Math.min((index + 1) * CHUNK, ids.length), total: ids.length });
      }
    } finally {
      setProgress(null);
    }

    return collected;
  }

  return (
    <div className="space-y-5">
      {!isAdmin && (
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          Only admins can create parent accounts or send login details. You can check the list below.
        </div>
      )}

      {/* ---- What the directory currently is ------------------------------ */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          label="Parents on the list"
          value={stats.total}
          hint={`${stats.byRelation.father ?? 0} fathers · ${stats.byRelation.mother ?? 0} mothers · ${stats.byRelation.guardian ?? 0} guardians`}
          icon={Users}
          tone="primary"
          index={0}
        />
        <StatCard
          label="Logins active"
          value={stats.withLogin - stats.disabled}
          hint={stats.disabled > 0 ? `${stats.disabled} disabled` : 'None disabled'}
          icon={UserCheck}
          tone="success"
          index={1}
        />
        <StatCard
          label="No login yet"
          value={stats.withoutLogin}
          hint={
            stats.withoutLogin > 0
              ? 'Select them below, or use “Create all missing”'
              : 'Every parent can sign in'
          }
          icon={UserPlus}
          tone={stats.withoutLogin > 0 ? 'warning' : 'neutral'}
          index={2}
        />
        {/*
          The hint under this tile used to count parents with no child linked —
          a real number, under the wrong label, so the tile read "Credentials
          sent 0 · Every parent is linked to a child" and answered a question
          nobody had asked. The unlinked count is on the desk card at the top of
          the page now, where it is the only thing that mentions it; this tile
          says what it is named after.
        */}
        <StatCard
          label="Login details sent"
          value={stats.sent}
          hint={
            stats.withLogin - stats.sent > 0
              ? `${stats.withLogin - stats.sent} login(s) never sent out`
              : 'Every login has been sent out'
          }
          icon={MessageSquare}
          tone={stats.withLogin > 0 && stats.sent < stats.withLogin ? 'warning' : 'info'}
          index={3}
        />
      </div>

      {/* ---- What they type, and the doors ------------------------------- */}
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">How a family signs in</p>
              <p className="text-xs text-muted-foreground">
                Address is{' '}
                <code className="rounded bg-muted px-1 py-0.5">{`{mobile}@${codeSlug}.parent.local`}</code>
                . Families type only the school code, their mobile number and their password. A
                password the school sets stays visible here (the eye) until the family changes it;
                after that only they know it.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {/*
                There is no "Add parent" button, and that is deliberate.
                A parent typed in here has no child linked to them, so they
                arrive in the list as a red "No child linked" row that can be
                given a login which then opens a portal with nothing in it. The
                honest place to add an adult is the student's own record — put
                the number on the child, then build from the roll, and the link
                comes with them. Correcting a parent still happens here, from
                the row menu.
              */}
              <Button variant="outline" disabled={!isAdmin || pending} onClick={() => setSyncOpen(true)}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <RefreshCw className="size-4" aria-hidden />
                )}
                Build from roll
              </Button>

              <RevealAllButton ids={storedIds} isAdmin={isAdmin} />

              <DirectoryExportButton
                parents={parents}
                schoolCode={schoolCode}
                isAdmin={isAdmin}
              />

              {/*
                The bulk door: everyone who has no login, whatever is filtered on
                screen. It selects rather than fires, so the same confirmation
                dialog — password mode, SMS, email — governs it as governs a
                hand-picked batch. One way in, one set of choices.
              */}
              {/*
                The bulk reset door, beside the bulk create one. Same device:
                it SELECTS rather than fires, so the same dialog — password
                mode, SMS, email — governs "every parent in the school" as
                governs a hand-picked five. One way in, one set of choices, and
                no button anywhere that resets four hundred passwords without
                showing you what it is about to do first.
              */}
              <Button
                variant="outline"
                disabled={!isAdmin || withLoginIds.length === 0}
                onClick={() => {
                  setSelection(Object.fromEntries(withLoginIds.map((id) => [id, true])));
                  setResendOpen(true);
                }}
              >
                <RotateCcw className="size-4" aria-hidden />
                Reset all ({withLoginIds.length})
              </Button>

              <Button
                disabled={!isAdmin || activatable.length === 0}
                onClick={() => {
                  setSelection(Object.fromEntries(activatable.map((id) => [id, true])));
                  setActivateOpen(true);
                }}
              >
                <KeyRound className="size-4" aria-hidden />
                Create all missing ({activatable.length})
              </Button>
            </div>
          </div>

          {/* ---- Filters ------------------------------------------------- */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-3">
            <Segmented
              label="Relation"
              value={relationFilter}
              onChange={(next) => setRelationFilter(next as RelationFilter)}
              options={[
                { value: 'all', label: 'Everyone', count: stats.total },
                { value: 'father', label: 'Fathers', count: stats.byRelation.father ?? 0 },
                { value: 'mother', label: 'Mothers', count: stats.byRelation.mother ?? 0 },
                { value: 'guardian', label: 'Guardians', count: stats.byRelation.guardian ?? 0 },
              ]}
            />

            <Segmented
              label="Login"
              value={stateFilter}
              onChange={(next) => setStateFilter(next as StateFilter)}
              options={[
                { value: 'all', label: 'Any' },
                { value: 'no-login', label: 'Not created', count: stats.withoutLogin },
                { value: 'active', label: 'Active', count: stats.withLogin - stats.disabled },
                { value: 'disabled', label: 'Disabled', count: stats.disabled },
                { value: 'not-sent', label: 'Never sent', count: stats.withLogin - stats.sent },
              ]}
            />
          </div>
        </CardContent>
      </Card>

      {/* ---- What the selection can do ----------------------------------- */}
      {selectedIds.length > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-4 py-3 shadow-sm">
          <p className="text-sm font-medium text-primary-subtle-foreground">
            {selectedIds.length} parent{selectedIds.length === 1 ? '' : 's'} selected
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!isAdmin} onClick={() => setActivateOpen(true)}>
              <KeyRound className="size-4" aria-hidden />
              Create logins
            </Button>
            {/*
              Counted, not just enabled. "Reset 12 passwords" when 40 rows are
              ticked is the sentence that stops somebody assuming the other 28
              went out too — the action skips a parent with no login, and a
              button that hid that would make the skip look like a failure.
            */}
            <Button
              size="sm"
              variant="outline"
              disabled={!isAdmin || resettable.length === 0}
              onClick={() => setResendOpen(true)}
            >
              <RotateCcw className="size-4" aria-hidden />
              Send OTP / reset ({resettable.length})
            </Button>
            <BulkLoginButtons
              kind="parent"
              ids={resettable}
              disabled={!isAdmin}
              onDone={() => {
                setSelection({});
                router.refresh();
              }}
            />
            <Button size="sm" variant="ghost" onClick={() => setSelection({})}>
              Clear
            </Button>
          </div>
        </div>
      )}

      {progress && (
        <Card>
          <CardContent className="space-y-2">
            <p className="text-sm font-medium">
              Working through {progress.total} parent{progress.total === 1 ? '' : 's'}…
            </p>
            <Progress value={Math.round((progress.done / Math.max(progress.total, 1)) * 100)} />
            <p className="text-xs text-muted-foreground">
              {progress.done} of {progress.total} done. Stay on this page — the passwords appear
              below when it finishes.
            </p>
          </CardContent>
        </Card>
      )}

      {results && (
        <ResultsPanel
          title={results.title}
          rows={results.rows}
          byId={byId}
          schoolCode={schoolCode}
          onDismiss={() => setResults(null)}
        />
      )}

      {/*
        Asked before any password is handed out, because for these parents there
        is no password to hand out — see `ExistingAccountDialog`. A mother who is
        also a teacher here, or a parent with children at a sister school, is the
        case this exists for.
      */}
      <ExistingAccountDialog
        noun="parent"
        pending={pending}
        candidates={pendingLinks.map((row) => ({
          id: row.guardianId,
          name: row.name,
          matchName: row.linkCandidate?.fullName ?? null,
          matchEmail: row.linkCandidate?.email ?? null,
          alreadyHere: row.linkCandidate?.alreadyHere ?? false,
        }))}
        onLink={confirmLinks}
        onDismiss={() =>
          setResults((held) =>
            held ? { ...held, rows: held.rows.filter((row) => !row.linkCandidate) } : held,
          )
        }
      />

      <DataTable
        columns={columns}
        data={visible}
        searchPlaceholder="Search by name, mobile, email, child or admission number…"
        getRowId={(row) => row.id}
        rowSelection={selection}
        onRowSelectionChange={setSelection}
        emptyTitle={parents.length === 0 ? 'No parents yet' : 'Nothing matches that filter'}
        emptyDescription={
          parents.length === 0
            ? 'Use “Build from roll” to derive fathers, mothers and guardians from the numbers already on your student records.'
            : 'Widen the relation or login filter above.'
        }
      />

      <SyncDialog open={syncOpen} pending={pending} onClose={() => setSyncOpen(false)} onRun={sync} />

      <SetPasswordDialog
        key={`set-password-${setPasswordFor?.id ?? 'none'}`}
        kind="parent"
        target={setPasswordFor}
        onClose={() => setSetPasswordFor(null)}
        onDone={(outcome) => {
          if (setPasswordFor) {
            setResults({
              title: `Password set for ${setPasswordFor.name}`,
              rows: [
                {
                  guardianId: setPasswordFor.id,
                  name: setPasswordFor.name,
                  phone: setPasswordFor.phone ?? '',
                  ok: true,
                  ...outcome,
                },
              ],
            });
          }
          router.refresh();
        }}
      />

      <CredentialDialog
        mode="activate"
        open={activateOpen}
        parents={selectedIds.map((id) => byId.get(id)).filter((row): row is ParentRow => Boolean(row))}
        onClose={() => setActivateOpen(false)}
        onRun={async (values) => {
          const rows = await runChunked(selectedIds, async (chunk) => {
            const data = toastResult(
              await activateGuardianAccounts({ guardianIds: chunk, ...values }),
            );
            return data?.results ?? null;
          });

          if (!rows) return false;
          setResults({
            title: `${rows.filter((row) => row.ok).length} login(s) created`,
            rows,
          });
          setSelection({});
          router.refresh();
          return true;
        }}
      />

      {/*
        Driven off `resettable`, not the selection. A parent with no login has
        no password to reset, and sending them would be a row in the results
        saying so — noise in a list whose whole job is to show what went wrong.
      */}
      <CredentialDialog
        mode="resend"
        open={resendOpen}
        parents={resettable.map((id) => byId.get(id)).filter((row): row is ParentRow => Boolean(row))}
        onClose={() => setResendOpen(false)}
        onRun={async (values) => {
          const rows = await runChunked(resettable, async (chunk) => {
            const data = toastResult(
              await resendGuardianCredentials({
                guardianIds: chunk,
                passwordMode: values.passwordMode,
                password: values.password,
                sendSms: values.sendSms,
                sendEmail: values.sendEmail,
                sendPush: values.sendPush,
                forceChange: values.forceChange,
              }),
            );
            return data?.results ?? null;
          });

          if (!rows) return false;
          setResults({
            title:
              values.passwordMode === 'otp'
                ? `OTP sent to ${rows.filter((row) => row.ok).length} parent(s)`
                : `${rows.filter((row) => row.ok).length} password(s) reset`,
            rows,
          });
          setSelection({});
          router.refresh();
          return true;
        }}
      />

      <ChildrenDialog
        // A fresh search for each parent opened, not the last one's query.
        key={childrenFor?.id ?? 'closed'}
        parent={childrenFor}
        isAdmin={isAdmin}
        onClose={() => setChildrenFor(null)}
        onChanged={() => router.refresh()}
      />

      <ParentDialog
        state={editing}
        onClose={() => setEditing(null)}
        onSaved={() => router.refresh()}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small pieces                                                               */
/* -------------------------------------------------------------------------- */

const RELATION_TONE: Record<string, string> = {
  father: 'bg-info-subtle text-info-strong',
  mother: 'bg-primary-subtle text-primary-subtle-foreground',
  guardian: 'bg-warning-subtle text-warning-foreground',
};

/**
 * Two letters and a colour, so the eye can sort a page of four hundred rows
 * into fathers, mothers and guardians before it has read a single name.
 */
function RelationAvatar({ relation }: { relation: string }) {
  return (
    <span
      className={cn(
        'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-[0.625rem] font-semibold uppercase',
        RELATION_TONE[relation] ?? 'bg-muted text-muted-foreground',
      )}
      aria-hidden
    >
      {relation.slice(0, 2)}
    </span>
  );
}

function RelationBadge({ relation }: { relation: string }) {
  return (
    <span
      className={cn(
        'inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize',
        RELATION_TONE[relation] ?? 'bg-muted text-muted-foreground',
      )}
    >
      {relation}
    </span>
  );
}

function Segmented({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; count?: number }[];
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="eyebrow shrink-0">{label}</span>
      <div role="radiogroup" aria-label={label} className="inline-flex gap-1 rounded-lg bg-muted p-1">
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(option.value)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                active
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {option.label}
              {option.count !== undefined && (
                <span className="ml-1 tabular-nums opacity-70">{option.count}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Add a parent, or correct one.
 *
 * The mobile number is editable here and that is not free: it is the identifier
 * the login is derived from. Changing it on a parent who already HAS a login
 * does not change the username — that string is fixed at the auth server the
 * moment the account is created — so the dialog says so rather than letting an
 * administrator discover it from a family who can no longer sign in.
 */
function ParentDialog({
  state,
  onClose,
  onSaved,
}: {
  state: { record: ParentRow | null } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const record = state?.record ?? null;

  const form = useForm<GuardianFormInput>({
    resolver: zodResolver(guardianSchema),
    // `values`, not `defaultValues`: the dialog is mounted once and reused, so
    // opening it on a different row must re-seed the fields.
    values: {
      full_name: record?.full_name ?? '',
      phone: record?.phone ?? '',
      email: record?.email ?? '',
      relation: (record?.relation as GuardianFormInput['relation']) ?? 'guardian',
      notes: '',
      is_active: record?.is_active ?? true,
    },
  });

  if (!state) return null;

  function onSubmit(values: GuardianFormInput) {
    startTransition(async () => {
      const result = record
        ? await updateGuardian(record.id, values)
        : await createGuardian(values);
      if (handleActionResult(form, result, { successMessage: 'Saved.' })) {
        onSaved();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit parent' : 'Add a parent'}</DialogTitle>
          <DialogDescription>
            {record
              ? 'Corrections to the record. Creating or resetting the login is done from the row menu.'
              : 'One row per adult — a father, a mother and a guardian are three parents with three logins. The mobile number is the username their login will be issued under, so it must be one this person answers.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="full_name"
              label="Name"
              placeholder="Sunita Sharma"
              required
            />

            <TextField
              control={form.control}
              name="phone"
              label="Mobile number"
              placeholder="9876543210"
              required
              description={
                record?.has_login
                  ? 'This parent already has a login — changing the number here does NOT change the username they sign in with.'
                  : 'Spaces and dashes are stripped. Keep a leading + for an international number. Two parents cannot share one number: it is the username.'
              }
            />

            <SelectField
              control={form.control}
              name="relation"
              label="Relation to the child"
              options={GUARDIAN_RELATIONS.map((value) => ({
                value,
                label: value.charAt(0).toUpperCase() + value.slice(1),
              }))}
            />

            <TextField
              control={form.control}
              name="email"
              label="Email"
              type="email"
              placeholder="If you enter this address, login details will go here too."
            />

            <TextAreaField
              control={form.control}
              name="notes"
              label="Notes"
              placeholder="Anything the office should know"
              rows={2}
            />

            <SwitchField
              control={form.control}
              name="is_active"
              label="Active"
              description="An inactive parent is skipped by the bulk activation run."
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Which adults to derive from the roll.
 *
 * Three tick boxes rather than a confirm, because the answer differs per school
 * and the wrong one is expensive: a school that keeps the father's number in
 * `guardian_phone` and ticks "father" as well gets a second copy of every
 * father under a placeholder name, and there is no undo button for four hundred
 * of those.
 */
function SyncDialog({
  open,
  pending,
  onClose,
  onRun,
}: {
  open: boolean;
  pending: boolean;
  onClose: () => void;
  onRun: (relations: string[]) => void;
}) {
  const [relations, setRelations] = useState<string[]>([...GUARDIAN_RELATIONS]);

  const DESCRIPTIONS: Record<string, string> = {
    father: "From the father's name and mobile on each student record.",
    mother: "From the mother's name and mobile on each student record.",
    guardian: 'From the guardian name and number the roll has always carried.',
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Build the parent list from the student records</DialogTitle>
          <DialogDescription>
            Each adult on an active student&rsquo;s record becomes a parent, and children sharing a
            number are grouped under one of them. Existing parents are left alone; this only adds
            what is missing, so it is safe to run twice.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label>Create accounts for</Label>
          {GUARDIAN_RELATIONS.map((relation) => (
            /* The row pairs the tick with its wording, it does not wrap it.
               Radix renders the checkbox as a `<button>`, a button is a
               labelable element, and a wrapping `<label>` forwards the click
               back at it — the two re-fire at each other until the main thread
               stops answering, so the dialog paints and then nothing on the
               page responds. A sibling `<label htmlFor>` forwards exactly once
               and still names the tick. */
            <div
              key={relation}
              className="flex items-start gap-3 rounded-lg border p-3 hover:bg-accent/30"
            >
              <Checkbox
                id={`relation-${relation}`}
                className="mt-0.5"
                checked={relations.includes(relation)}
                onCheckedChange={(checked) =>
                  setRelations((held) =>
                    checked ? [...held, relation] : held.filter((value) => value !== relation),
                  )
                }
              />
              <label
                htmlFor={`relation-${relation}`}
                className="min-w-0 flex-1 cursor-pointer text-sm capitalize"
              >
                {relation}s
                <span className="block text-xs text-muted-foreground normal-case">
                  {DESCRIPTIONS[relation]}
                </span>
              </label>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            A household where both parents give the same mobile number produces one parent, not
            two — the number is the username, so it cannot be shared. The run says how many were
            merged that way.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || relations.length === 0}
            // Ordered, so the run is deterministic whatever order the boxes
            // were ticked in — and so "father first" decides the primary link.
            onClick={() => onRun(GUARDIAN_RELATIONS.filter((value) => relations.includes(value)))}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Build list
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function toastSummary(data: SyncSummary) {
  const parts = [
    `${data.guardiansCreated} parent${data.guardiansCreated === 1 ? '' : 's'} added`,
    `${data.linksCreated} child link${data.linksCreated === 1 ? '' : 's'} created`,
  ];

  const breakdown = [
    data.fathersCreated > 0 ? `${data.fathersCreated} father(s)` : null,
    data.mothersCreated > 0 ? `${data.mothersCreated} mother(s)` : null,
    data.wardsCreated > 0 ? `${data.wardsCreated} guardian(s)` : null,
  ].filter(Boolean);

  if (breakdown.length > 0) parts.push(breakdown.join(', '));
  if (data.phonesShared > 0) {
    parts.push(`${data.phonesShared} shared a number with a parent already on the list`);
  }
  if (data.studentsSkipped > 0) {
    parts.push(`${data.studentsSkipped} student${data.studentsSkipped === 1 ? '' : 's'} had no number at all`);
  }

  // A second line rather than a returned string: the caller already knows the
  // call succeeded, and this says what it actually DID — "0 parents added" is
  // the answer a school needs when it runs this twice and expects more.
  toast.info(parts.join(' · '));
}

/* -------------------------------------------------------------------------- */
/* Credentials                                                                */
/* -------------------------------------------------------------------------- */

function CredentialDialog({
  mode,
  open,
  parents,
  onClose,
  onRun,
}: {
  mode: 'activate' | 'resend';
  open: boolean;
  parents: ParentRow[];
  onClose: () => void;
  onRun: (values: {
    passwordMode: PasswordMode;
    password: string;
    sendSms: boolean;
    sendEmail: boolean;
    sendPush: boolean;
    forceChange: boolean;
    usernameSource: UsernameSource;
  }) => Promise<boolean>;
}) {
  /*
   * OTP is the default (2026-12-02): it is the only delivery whose SMS has an
   * approved template, and nobody at the school ever handles a password.
   */
  const [passwordMode, setPasswordMode] = useState<PasswordMode>('otp');
  const [password, setPassword] = useState('');
  const otp = passwordMode === 'otp';
  /*
   * Sending starts OFF, and has to be asked for. Same reasoning as the staff
   * dialog, and a larger blast radius: "Create all missing" on a full roll is
   * one login per adult, so a school of seven hundred children is well over a
   * thousand messages carrying credentials, sent by a single press from a
   * screen whose subject is creating accounts rather than announcing them.
   */
  const [sendSms, setSendSms] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const [sendPush, setSendPush] = useState(false);
  const [forceChange, setForceChange] = useState(false);
  const [usernameSource, setUsernameSource] = useState<UsernameSource>('phone');
  const [pending, startTransition] = useTransition();

  const count = parents.length;
  const valid = passwordMode !== 'shared' || password.length >= 8;

  /**
   * What these parents would actually type, shown before the button is pressed.
   *
   * ── Why the rule is duplicated here ────────────────────────────────────────
   * `resolveUsername` in the action is the authority and this cannot call it —
   * it is inside a `'use server'` module, and a round trip per keystroke to
   * preview a radio button would be worse than the duplication. The cost is
   * that the two must be changed together; the benefit is that an administrator
   * discovers "no admission number on file" HERE, on five rows, instead of in a
   * results table of four hundred after every account has been minted under a
   * scheme they cannot change.
   */
  const { preview, unusable } = useMemo(() => {
    const LETTER: Record<string, string> = { father: 'f', mother: 'm', guardian: 'g' };

    const rows = parents.map((parent) => {
      // The primary child first, then the lowest admission number — the same
      // order `loadChildren` sorts by, so the preview is not a different answer.
      const admission = [...parent.children]
        .sort((a, b) => {
          if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
          return (a.admission_no ?? '').localeCompare(b.admission_no ?? '');
        })
        .find((child) => child.admission_no?.trim())?.admission_no;

      if (usernameSource === 'email') {
        return parent.email
          ? { id: parent.id, name: parent.full_name, username: parent.email.toLowerCase(), problem: '' }
          : { id: parent.id, name: parent.full_name, username: '', problem: 'no email on file' };
      }

      if (usernameSource === 'admission') {
        const username = admission ? slugify(`${admission}${LETTER[parent.relation] ?? 'g'}`) : '';
        return username
          ? { id: parent.id, name: parent.full_name, username, problem: '' }
          : { id: parent.id, name: parent.full_name, username: '', problem: 'no admission number' };
      }

      const username = slugify(parent.phone);
      return username
        ? { id: parent.id, name: parent.full_name, username, problem: '' }
        : { id: parent.id, name: parent.full_name, username: '', problem: 'no usable number' };
    });

    return { preview: rows.slice(0, 5), unusable: rows.filter((row) => !row.username).length };
  }, [parents, usernameSource]);

  /**
   * Who in this batch is actually reachable, said before the button is pressed.
   *
   * The delivery status per row answers it afterwards, which is too late to
   * change the choice. "Emailing 400 parents, 12 of whom have an address" is a
   * sentence that stops somebody switching SMS off.
   */
  const reachable = useMemo(() => {
    const withEmail = parents.filter((row) => Boolean(row.email)).length;
    const withPhone = parents.filter((row) => slugify(row.phone).length > 0).length;
    const byRelation = { father: 0, mother: 0, guardian: 0 } as Record<string, number>;
    for (const row of parents) byRelation[row.relation] = (byRelation[row.relation] ?? 0) + 1;
    return { withEmail, withPhone, byRelation };
  }, [parents]);

  function run() {
    startTransition(async () => {
      const done = await onRun({
        passwordMode,
        password,
        sendSms,
        sendEmail,
        sendPush,
        forceChange,
        usernameSource,
      });
      if (done) {
        setPassword('');
        onClose();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      {/*
        A flex column with its own scrolling middle, rather than one tall block.

        At `sm:max-w-lg` this dialog was a 512px ribbon 1040px long, and in a
        900px window it hung off both ends: the title was cut off at the top and
        "Create logins" sat 70px below the bottom of the screen, unreachable,
        because a `fixed` panel does not scroll with the page. `DialogContent`
        now caps its own height (see `components/ui/dialog.tsx`) — but capping
        alone would scroll the button away too, and the one control an
        administrator came here to press should not be something they have to go
        looking for.

        So: header pinned, footer pinned, options scroll between them. Wider as
        well, because the height was mostly a consequence of the width — these
        are three radio options with a paragraph of explanation each, and at
        512px every paragraph was four lines.
      */}
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 px-6 py-4">
          <DialogTitle>
            {mode === 'activate'
              ? `Create ${count} parent login${count === 1 ? '' : 's'}`
              : otp
                ? `Send an OTP to ${count} parent${count === 1 ? '' : 's'}`
                : `Reset ${count} password${count === 1 ? '' : 's'}`}
          </DialogTitle>
          <DialogDescription>
            {mode === 'activate'
              ? 'A father and a mother get one account each. Choose what they type in the username box — it is fixed when the account is created and cannot be changed afterwards.'
              : otp
                ? 'Each parent gets a new OTP by SMS and email, and chooses a new password with it on the Activate page. Their current password keeps working until they do. Usernames are untouched.'
                : 'This issues a NEW password and sends it. Any password these families already have stops working the moment you press the button. The new one stays visible on this page until each family changes it. Usernames are untouched.'}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <div className="rounded-lg border bg-surface p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
              {reachable.byRelation.father ?? 0} father(s) · {reachable.byRelation.mother ?? 0}{' '}
              mother(s) · {reachable.byRelation.guardian ?? 0} guardian(s)
            </p>
            <p className="mt-1">
              {reachable.withPhone} have a usable mobile number · {reachable.withEmail} have an
              email address on file.
            </p>
          </div>

          {/* Two columns where there is enough to fill them: what they type on
              the left, what they are sent on the right. Stacked, this dialog was
              a single 1040px ribbon of paragraphs; side by side it is roughly
              one screen. Only in `activate` mode — a resend has no username
              half, and a lone column pinned to the left of a 768px dialog looks
              like something failed to load. */}
          <div
            className={cn(
              'grid gap-5',
              mode === 'activate' && 'lg:grid-cols-2 lg:items-start',
            )}
          >
          {mode === 'activate' && (
            <div className="space-y-2">
              <Label>What the family types as their username</Label>
              <RadioGroup
                value={usernameSource}
                onValueChange={(value) => setUsernameSource(value as UsernameSource)}
                className="space-y-2"
              >
                {/* Paired, never wrapped — and a radio is no exception. Radix
                    renders a RadioGroupItem (and a Switch, and a Checkbox) as a
                    `<button>`, a button is a labelable element, and a `<label>`
                    that WRAPS one forwards the click back at it: the two re-fire
                    at each other until the main thread stops answering, which
                    reads as a dead server rather than an error. So each row is a
                    `<div>` and its wording is a sibling `<label htmlFor>`, which
                    forwards exactly once and still names the control. Every row
                    in this dialog is that shape. */}
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="phone" id="user-phone" className="mt-0.5" />
                  <label htmlFor="user-phone" className="min-w-0 flex-1 cursor-pointer text-sm">
                    Their mobile number
                    <span className="block text-xs text-muted-foreground">
                      The default. Already unique inside the school, and the string the office
                      asks for on the telephone.
                    </span>
                  </label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="admission" id="user-admission" className="mt-0.5" />
                  <label htmlFor="user-admission" className="min-w-0 flex-1 cursor-pointer text-sm">
                    Admission number, with a letter for who they are
                    <span className="block text-xs text-muted-foreground">
                      <code>ADM0001</code> + <code>f</code>/<code>m</code>/<code>g</code>
                      {' — '}
                      what keeps a father&rsquo;s login apart from a mother&rsquo;s on the same
                      child.
                      A parent of two is keyed on their primary child.
                    </span>
                  </label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="email" id="user-email" className="mt-0.5" />
                  <label htmlFor="user-email" className="min-w-0 flex-1 cursor-pointer text-sm">
                    Their email address
                    <span className="block text-xs text-muted-foreground">
                      The only option whose account can use the login screen&rsquo;s own “forgot
                      password”, because it is the only address that can receive mail. Parents
                      with no address on file are refused rather than given a made-up one.
                    </span>
                  </label>
                </div>
              </RadioGroup>

              {preview.length > 0 && (
                <div className="rounded-lg border bg-surface p-3">
                  <p className="text-xs font-medium">They would sign in as</p>
                  <ul className="mt-1 space-y-0.5">
                    {preview.map((row) => (
                      <li key={row.id} className="truncate text-xs text-muted-foreground">
                        {row.name} —{' '}
                        {row.username ? (
                          <code className="text-foreground">{row.username}</code>
                        ) : (
                          <span className="text-destructive">{row.problem}</span>
                        )}
                      </li>
                    ))}
                    {count > preview.length && (
                      <li className="text-xs text-muted-foreground">
                        …and {count - preview.length} more
                      </li>
                    )}
                  </ul>
                  {unusable > 0 && (
                    <p className="mt-2 text-xs text-warning-foreground">
                      {unusable} parent(s) cannot be given a username this way and will be listed
                      as failures rather than skipped silently.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="space-y-4">
          <div className="space-y-2">
            <Label>Passwords</Label>
            <RadioGroup
              value={passwordMode}
              onValueChange={(value) => setPasswordMode(value as PasswordMode)}
              className="space-y-2"
            >
              <div className="flex items-start gap-2">
                <RadioGroupItem value="otp" id="pw-otp" className="mt-0.5" />
                <label htmlFor="pw-otp" className="min-w-0 flex-1 cursor-pointer text-sm">
                  Send an OTP — they set their own password
                  <span className="block text-xs text-muted-foreground">
                    Recommended. Each parent gets a 6-digit OTP by SMS and email, opens the
                    Activate page (“New account? Activate with OTP” on the sign-in screen),
                    enters their username, mobile or email and the OTP, and chooses a password.
                    Nobody else ever sees it.
                  </span>
                </label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem value="generated" id="pw-generated" className="mt-0.5" />
                <label htmlFor="pw-generated" className="min-w-0 flex-1 cursor-pointer text-sm">
                  One random password each
                  <span className="block text-xs text-muted-foreground">
                    Shown once in the results below, downloadable as a spreadsheet, and sent to
                    each parent.
                  </span>
                </label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem value="shared" id="pw-shared" className="mt-0.5" />
                <label htmlFor="pw-shared" className="min-w-0 flex-1 cursor-pointer text-sm">
                  The same password for everyone
                  <span className="block text-xs text-muted-foreground">
                    For reading out at a parents’ evening. Anyone in the batch can sign in as
                    anyone else who has not changed it.
                  </span>
                </label>
              </div>
            </RadioGroup>
          </div>

          {passwordMode === 'shared' && (
            <div className="space-y-2">
              <Label htmlFor="batch-password">Starting password</Label>
              <Input
                id="batch-password"
                type="text"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters"
                autoComplete="off"
              />
              {password.length > 0 && password.length < 8 && (
                <p className="text-sm text-destructive">Use at least 8 characters.</p>
              )}
            </div>
          )}

          {/*
            Two switches, not one. The gateways are configured separately and
            fail separately — a school whose DLT registration lapsed still gets
            every credential into an inbox, and one combined "notify" toggle
            would hide exactly that.
          */}
          {otp ? (
            <div className="rounded-lg border bg-surface p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Where the OTP goes</p>
              <p className="mt-1">
                By SMS to {reachable.withPhone} mobile number(s) and by email to{' '}
                {reachable.withEmail} address(es) — the same OTP on both, valid for 60 minutes.
                The OTP is required to set a password.
              </p>
            </div>
          ) : (
          <div className="space-y-2">
            <Label>Send login details</Label>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <label htmlFor="send-sms" className="flex min-w-0 items-start gap-2.5 text-sm">
                <MessageSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  By SMS
                  <span className="block text-xs text-muted-foreground">
                    To {reachable.withPhone} number(s). Needs SMS switched on for this school.
                  </span>
                </span>
              </label>
              <Switch id="send-sms" checked={sendSms} onCheckedChange={setSendSms} />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <label htmlFor="send-email" className="flex min-w-0 items-start gap-2.5 text-sm">
                <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  By email
                  <span className="block text-xs text-muted-foreground">
                    To the {reachable.withEmail} parent(s) with an address on file. The message
                    names their children, so it does not read as a scam.
                  </span>
                </span>
              </label>
              <Switch id="send-email" checked={sendEmail} onCheckedChange={setSendEmail} />
            </div>

            <ExtraDeliveryOptions
              idPrefix="parent-send"
              forceChange={forceChange}
              onForceChange={setForceChange}
              sendPush={sendPush}
              onSendPush={setSendPush}
            />

            {!sendSms && !sendEmail && (
              <p className="text-xs text-warning-foreground">
                No SMS or email. The logins are still created, and the passwords are listed below
                and kept on this page for you to hand out.
              </p>
            )}
          </div>
          )}
          </div>
          </div>
        </div>

        <DialogFooter className="shrink-0 items-center border-t border-border bg-surface px-6 py-4 sm:justify-between">
          {/* The one caveat that must not scroll away.
              The batch size is in the pinned title already, so repeating it
              here would be furniture — but "3 of these cannot be keyed this
              way" is the thing an administrator should read in the same glance
              as the button, and in the old layout it was hidden inside the
              preview box, several hundred pixels up. */}
          <p className="text-xs text-warning-foreground empty:hidden sm:mr-auto">
            {unusable > 0 && mode === 'activate'
              ? `${unusable} parent${unusable === 1 ? '' : 's'} cannot be given a username this way — they will be listed as failures.`
              : ''}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={run} disabled={!valid || pending || count === 0}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {mode === 'activate'
                ? otp
                  ? 'Create logins & send OTP'
                  : 'Create logins'
                : otp
                  ? 'Send OTP'
                  : 'Reset & send'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* The receipt                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Turn a run into sheet rows: one per child, so the file can be cut into slips
 * a class teacher can hand out. See `credentials-sheet` for why.
 */
function sheetRows(
  rows: GuardianCredentialResult[],
  byId: Map<string, ParentRow>,
): CredentialSheetRow[] {
  const out: CredentialSheetRow[] = [];

  for (const row of rows) {
    const parent = byId.get(row.guardianId);
    const status = (value?: string, detail?: string) =>
      value ? `${value}${detail ? ` — ${detail}` : ''}` : '—';

    const base = {
      parent_name: row.name,
      relation: parent?.relation ?? '',
      phone: row.phone,
      email: parent?.email ?? '',
      username: row.username ?? '',
      password:
        row.password ??
        (row.otp
          ? 'Set with OTP at /activate'
          : row.linked
            ? 'Their existing password'
            : (row.error ?? '')),
      sms: status(row.smsStatus, row.smsDetail),
      email_status: status(row.emailStatus, row.emailDetail),
    };

    const children = parent?.children ?? [];
    if (children.length === 0) {
      out.push({ admission_no: '', student_name: '', class_label: '', academic_year: '', ...base });
      continue;
    }

    for (const child of children) {
      out.push({
        admission_no: child.admission_no ?? '',
        student_name: child.name,
        class_label: child.class_label,
        academic_year: child.academic_year ?? '',
        ...base,
      });
    }
  }

  return out;
}

/**
 * Ask the server to turn rows into a workbook, and hand the file to the browser.
 *
 * The blob is revoked on the next tick rather than left to the page's lifetime:
 * this one holds live passwords, and an object URL survives every soft
 * navigation until the tab closes.
 */
async function downloadSheet(payload: {
  title: string;
  subtitle: string;
  withPasswords: boolean;
  rows: CredentialSheetRow[];
  kind: 'parent' | 'staff';
}): Promise<void> {
  const response = await fetch('/api/accounts/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    toast.error(body?.error ?? 'Could not build that spreadsheet.');
    return;
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download =
    response.headers
      .get('Content-Disposition')
      ?.match(/filename="([^"]+)"/)?.[1] ?? 'parent-logins.xlsx';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function ResultsPanel({
  title,
  rows,
  byId,
  schoolCode,
  onDismiss,
}: {
  title: string;
  rows: GuardianCredentialResult[];
  byId: Map<string, ParentRow>;
  schoolCode: string;
  onDismiss: () => void;
}) {
  const [downloading, setDownloading] = useState(false);

  const succeeded = rows.filter((row) => row.ok).length;
  const smsSent = rows.filter((row) => row.smsStatus === 'sent').length;
  const emailSent = rows.filter((row) => row.emailStatus === 'sent').length;

  function download() {
    setDownloading(true);
    downloadSheet({
      title: `${schoolCode} parent logins`,
      subtitle: `${title} · ${new Date().toLocaleString()}`,
      kind: 'parent',
      withPasswords: true,
      rows: sheetRows(rows, byId),
    })
      .catch(() => toast.error('Could not build that spreadsheet.'))
      .finally(() => setDownloading(false));
  }

  /** The same list as plain text, for pasting into a message or a document. */
  function copy() {
    const text = rows
      .filter((row) => row.username)
      .map((row) =>
        [
          row.name,
          row.phone,
          row.username,
          row.password ?? (row.otp ? 'Set with OTP at /activate' : '—'),
        ].join('\t'),
      )
      .join('\n');

    navigator.clipboard
      .writeText(`Name\tMobile\tUsername\tPassword\n${text}`)
      .then(() => toast.success('Copied.'))
      .catch(() => toast.error('Your browser would not let the page copy that.'));
  }

  return (
    <Card className="border-success/40">
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium">{title}</p>
            <p className="text-xs text-muted-foreground">
              {succeeded} of {rows.length} succeeded · {smsSent} texted · {emailSent} emailed.
              The passwords also stay in the Password column (the eye) until each family changes
              theirs.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={download} disabled={downloading}>
              {downloading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              Download Excel
            </Button>
            <Button size="sm" variant="outline" onClick={copy}>
              <ClipboardCopy className="size-4" aria-hidden />
              Copy
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Dismiss
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-surface">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Parent</th>
                <th className="px-3 py-2 text-left font-medium">Children</th>
                <th className="px-3 py-2 text-left font-medium">Username</th>
                <th className="px-3 py-2 text-left font-medium">Password</th>
                <th className="px-3 py-2 text-left font-medium">SMS</th>
                <th className="px-3 py-2 text-left font-medium">Email</th>
                <th className="px-3 py-2 text-left font-medium">App</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const parent = byId.get(row.guardianId);
                return (
                  <tr key={row.guardianId} className="border-t align-top">
                    <td className="px-3 py-2">
                      <span className="flex items-center gap-1.5">
                        {row.ok ? (
                          <CheckCircle2
                            className="size-3.5 shrink-0 text-success-strong"
                            aria-hidden
                          />
                        ) : (
                          <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate">{row.name}</span>
                          <span className="block truncate text-xs text-muted-foreground capitalize">
                            {parent?.relation ?? ''} · {row.phone}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {parent?.children.length
                        ? parent.children
                            .map((child) =>
                              [child.name, child.admission_no].filter(Boolean).join(' '),
                            )
                            .join(', ')
                        : '—'}
                    </td>
                    <td className="px-3 py-2">
                      {row.username ? <code className="text-xs">{row.username}</code> : '—'}
                    </td>
                    <td className="px-3 py-2">
                      {row.password ? (
                        <span className="block">
                          <code className="text-xs font-semibold">{row.password}</code>
                          {row.mustChange && (
                            <span className="block text-[11px] text-muted-foreground">
                              Must change at sign-in
                            </span>
                          )}
                        </span>
                      ) : row.otp ? (
                        /* Nobody but them will know it: they choose it on
                           /activate with the OTP. */
                        <span className="text-xs text-muted-foreground">
                          They set it with the OTP
                        </span>
                      ) : row.linked ? (
                        /* There is no password to print: they kept the one they
                           already use, which is what linking means. */
                        <span className="text-xs text-muted-foreground">
                          Their existing password
                        </span>
                      ) : row.linkCandidate ? (
                        <span className="text-xs text-muted-foreground">
                          Already has an account — awaiting confirmation
                        </span>
                      ) : (
                        <span className="text-xs text-destructive">{row.error}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      <DeliveryCell status={row.smsStatus} detail={row.smsDetail} />
                    </td>
                    <td className="px-3 py-2 text-xs">
                      <DeliveryCell status={row.emailStatus} detail={row.emailDetail} />
                    </td>
                    <td className="px-3 py-2 text-xs">
                      <DeliveryCell status={row.pushStatus} detail={row.pushDetail} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function DeliveryCell({
  status,
  detail,
}: {
  status?: 'sent' | 'failed' | 'skipped';
  detail?: string;
}) {
  if (!status) return <span className="text-muted-foreground">—</span>;

  const tone =
    status === 'sent'
      ? 'text-success-strong'
      : status === 'failed'
        ? 'text-destructive'
        : 'text-muted-foreground';

  return (
    <span className="block max-w-56">
      <span className={cn('font-medium capitalize', tone)}>{status}</span>
      {detail && <span className="block text-muted-foreground">{detail}</span>}
    </span>
  );
}

/**
 * The whole directory as a spreadsheet — usernames, children, delivery dates,
 * and no password column at all, because there is no password to put in it.
 *
 * Separate from the results panel's download on purpose: this one is always
 * available and always safe to share internally, and conflating the two would
 * put a button offering live passwords in a toolbar that is on screen all day.
 */
function DirectoryExportButton({
  parents,
  schoolCode,
  isAdmin,
}: {
  parents: ParentRow[];
  schoolCode: string;
  isAdmin: boolean;
}) {
  const [pending, setPending] = useState(false);

  function run() {
    const rows: CredentialSheetRow[] = [];

    for (const parent of parents) {
      const base = {
        parent_name: parent.full_name,
        relation: parent.relation,
        phone: parent.phone,
        email: parent.email ?? '',
        username: parent.username ?? '',
        password: '',
        sms: parent.credentials_sent_at ? `Sent ${formatDate(parent.credentials_sent_at)}` : 'Never sent',
        email_status: parent.has_login
          ? parent.login_enabled
            ? 'Login active'
            : 'Login disabled'
          : 'No login yet',
      };

      if (parent.children.length === 0) {
        rows.push({ admission_no: '', student_name: '', class_label: '', academic_year: '', ...base });
        continue;
      }

      for (const child of parent.children) {
        rows.push({
          admission_no: child.admission_no ?? '',
          student_name: child.name,
          class_label: child.class_label,
          academic_year: child.academic_year ?? '',
          ...base,
        });
      }
    }

    if (rows.length === 0) {
      toast.error('There are no parents to export yet.');
      return;
    }

    setPending(true);
    downloadSheet({
      title: `${schoolCode} parent directory`,
      subtitle: `${parents.length} parent(s) · ${rows.length} row(s)`,
      kind: 'parent',
      withPasswords: false,
      rows,
    })
      .catch(() => toast.error('Could not build that spreadsheet.'))
      .finally(() => setPending(false));
  }

  return (
    <Button
      variant="outline"
      onClick={run}
      disabled={!isAdmin || pending || parents.length === 0}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Download className="size-4" aria-hidden />
      )}
      Export list
    </Button>
  );
}

/* -------------------------------------------------------------------------- */
/* Per-row actions                                                            */
/* -------------------------------------------------------------------------- */

function RowMenu({
  parent,
  isAdmin,
  onDone,
  onResults,
  onEdit,
  onChildren,
  onSetPassword,
}: {
  parent: ParentRow;
  isAdmin: boolean;
  onDone: () => void;
  onResults: (results: { title: string; rows: GuardianCredentialResult[] }) => void;
  onEdit: () => void;
  onChildren: () => void;
  onSetPassword: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (!isAdmin) return null;

  function remove() {
    startTransition(async () => {
      if (toastResult(await deleteGuardian(parent.id), 'Parent removed.') !== undefined) {
        setConfirmRemove(false);
        onDone();
      }
    });
  }

  /**
   * One parent, one login, and an OTP by both channels.
   *
   * The individual door for the case the bulk run is wrong for: a family who
   * turned up in October, or the one row a batch refused. No dialog, because
   * every choice the dialog offers has an obvious answer for a single parent —
   * an OTP, sent everywhere there is an address, with which they choose their
   * own password on `/activate` (2026-12-02).
   */
  function activateOne() {
    startTransition(async () => {
      const data = toastResult(
        await activateGuardianAccounts({
          guardianIds: [parent.id],
          passwordMode: 'otp',
          // The mobile number, always, for the one-off door. The scheme is a
          // school-wide decision made in the batch dialog; offering it again on
          // a single row is how one parent ends up keyed differently from the
          // four hundred beside them.
          usernameSource: 'phone',
          sendSms: true,
          sendEmail: true,
        }),
      );
      if (data) {
        onResults({ title: `Login for ${parent.full_name}`, rows: data.results });
        onDone();
      }
    });
  }

  function resendOne() {
    startTransition(async () => {
      const data = toastResult(
        await resendGuardianCredentials({
          guardianIds: [parent.id],
          passwordMode: 'otp',
          password: '',
          sendSms: true,
          sendEmail: true,
        }),
      );
      if (data) {
        onResults({ title: `OTP sent to ${parent.full_name}`, rows: data.results });
        onDone();
      }
    });
  }

  function toggleLogin() {
    startTransition(async () => {
      if (
        toastResult(
          await setGuardianLoginEnabled(parent.id, !parent.login_enabled),
          parent.login_enabled ? 'Login disabled.' : 'Login enabled.',
        ) !== undefined
      ) {
        onDone();
      }
    });
  }

  return (
    <>
      {/*
        Controlled, and rendered OUTSIDE the menu.
        A dialog nested inside a `DropdownMenuItem` is unmounted the instant the
        menu closes on select, which takes the dialog with it — the click
        appears to do nothing at all.
      */}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${parent.full_name}?`}
        description={
          parent.has_login
            ? 'Their login is deleted with them. The children stay on the roll; only the link and the account go.'
            : 'The children stay on the roll; only this parent record and its links go.'
        }
        confirmLabel="Remove parent"
        destructive
        onConfirm={remove}
      />

    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : '⋯'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onSelect={onEdit}>
          <Pencil className="size-4" aria-hidden />
          Edit details
        </DropdownMenuItem>

        {!parent.has_login && (
          <DropdownMenuItem onSelect={activateOne} disabled={!parent.is_active}>
            <KeyRound className="size-4" aria-hidden />
            {parent.is_active ? 'Create login & send OTP' : 'Inactive — cannot create a login'}
          </DropdownMenuItem>
        )}

        {parent.has_login && (
          <>
            <DropdownMenuItem onSelect={onSetPassword}>
              <KeyRound className="size-4" aria-hidden />
              Set password…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={resendOne}>
              <RotateCcw className="size-4" aria-hidden />
              Send OTP to set a new password
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleLogin}>
              <KeyRound className="size-4" aria-hidden />
              {parent.login_enabled ? 'Disable login' : 'Enable login'}
            </DropdownMenuItem>
          </>
        )}

        <DropdownMenuItem onSelect={onChildren}>
          <Users className="size-4" aria-hidden />
          Children &amp; links
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={(event) => {
            // The menu closes on select; opening the dialog on the next tick
            // keeps the two from fighting over focus.
            event.preventDefault();
            setConfirmRemove(true);
          }}
        >
          <Trash2 className="size-4" aria-hidden />
          Remove parent
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Children                                                                   */
/* -------------------------------------------------------------------------- */

function ChildrenDialog({
  parent,
  isAdmin,
  onClose,
  onChanged,
}: {
  parent: ParentRow | null;
  isAdmin: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [studentId, setStudentId] = useState('');
  const [pending, startTransition] = useTransition();

  /*
    "Add a child" asks the server, twenty at a time.

    It used to be a drop-down over the whole roll, which arrived with the page
    for every parent on it and showed only the first two hundred — so in a
    large school the child being linked was usually not there to pick.
  */
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<LinkableStudent[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const needle = query.trim();

  useEffect(() => {
    if (needle.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      const result = await searchStudentsToLink(needle);
      if (cancelled) return;
      setMatches(result.ok ? result.data : []);
      setSearchFailed(!result.ok);
      setSearching(false);
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [needle]);

  if (!parent) return null;

  const linked = new Set(parent.children.map((child) => child.id));
  const available = matches.filter((student) => !linked.has(student.id));

  function add() {
    if (!parent || !studentId) return;
    startTransition(async () => {
      if (
        toastResult(
          await linkChild({
            guardianId: parent.id,
            studentId,
            // The parent's own relation, not a flat 'guardian': the portal
            // greets them with it, and a mother greeted as her child's guardian
            // is a mother who rings the office.
            relation: parent.relation,
            is_primary: false,
          }),
          'Child linked.',
        ) !== undefined
      ) {
        setStudentId('');
        onChanged();
        onClose();
      }
    });
  }

  function remove(childId: string) {
    if (!parent) return;
    startTransition(async () => {
      if (toastResult(await unlinkChild(parent.id, childId), 'Child unlinked.') !== undefined) {
        onChanged();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{parent.full_name}&rsquo;s children</DialogTitle>
          <DialogDescription>
            This login sees these children and no others. Unlinking one takes it off their portal
            immediately.
          </DialogDescription>
        </DialogHeader>

        <ul className="divide-y rounded-lg border">
          {parent.children.length === 0 && (
            <li className="px-4 py-3 text-sm text-muted-foreground">No child linked yet.</li>
          )}
          {parent.children.map((child) => (
            <li key={child.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{child.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[child.class_label, child.admission_no].filter(Boolean).join(' · ')}
                </p>
              </div>
              {isAdmin && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  disabled={pending}
                  onClick={() => remove(child.id)}
                >
                  Unlink
                </Button>
              )}
            </li>
          ))}
        </ul>

        {isAdmin && (
          <div className="space-y-1.5">
            <Label htmlFor="link-child">Add a child</Label>
            <div className="flex gap-2">
              <Input
                id="link-child"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setStudentId('');
                }}
                placeholder="Type a name or admission number…"
                autoComplete="off"
                className="min-w-0 flex-1"
              />
              <Button onClick={add} disabled={!studentId || pending}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Plus className="size-4" aria-hidden />
                )}
                Link
              </Button>
            </div>
            {needle.length >= 2 && (
              <ul className="max-h-56 divide-y overflow-auto rounded-lg border" aria-busy={searching}>
                {searchFailed ? (
                  <li className="px-3 py-2 text-sm text-destructive">
                    The search did not go through. Try again in a moment.
                  </li>
                ) : available.length === 0 ? (
                  <li className="px-3 py-2 text-sm text-muted-foreground">
                    {searching ? 'Searching…' : `No student on the roll matches “${needle}”.`}
                  </li>
                ) : (
                  available.map((student) => (
                    <li key={student.id}>
                      <button
                        type="button"
                        aria-pressed={studentId === student.id}
                        onClick={() => setStudentId(student.id)}
                        className={cn(
                          'flex w-full flex-col px-3 py-2 text-left hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none',
                          studentId === student.id && 'bg-accent',
                        )}
                      >
                        <span className="truncate text-sm font-medium">{student.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {[student.class_label, student.admission_no].filter(Boolean).join(' · ') ||
                            'No class on record'}
                        </span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
