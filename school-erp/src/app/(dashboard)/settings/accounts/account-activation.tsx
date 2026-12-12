'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import {
  Building2,
  CheckCircle2,
  ClipboardCopy,
  Download,
  KeyRound,
  Loader2,
  Mail,
  MessageSquare,
  RotateCcw,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { DataTable } from '@/components/shared/data-table';
import { StatCard } from '@/components/shared/stat-card';
import { ExistingAccountDialog } from '@/features/auth/existing-account-dialog';
import {
  activateStaffAccounts,
  resetStaffCredentials,
  setStaffLoginEnabled,
  type ActivationResult,
} from '@/features/staff/actions';
import type { StaffPasswordMode, StaffUsernameSource } from '@/features/staff/schema';
import type { CredentialSheetRow } from '@/features/accounts/credentials-sheet';
import { useTransition } from '@/hooks/use-transition';
import { fullName, slugify } from '@/lib/format';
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
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface StaffOption {
  id: string;
  first_name: string;
  last_name: string | null;
  employee_no: string | null;
  phone: string | null;
  email: string | null;
  department: string | null;
  designation: string | null;
  role_name: string | null;
  username: string | null;
  login_enabled: boolean;
  has_login: boolean;
  /** The password the school issued, if it is still the one in use (0639). */
  password: PasswordInfo | null;
}

/**
 * The staff credential desk.
 *
 * ── What this screen used to be, and why that mattered ─────────────────────
 * It had one control: a required "starting password" that every account in the
 * batch was created with. That is a school where any teacher can sign in as any
 * other teacher who has not yet changed theirs — on a system holding salaries,
 * marks and disciplinary records — and nobody chose it; it was the only thing
 * the form could do. There was also no way to send a credential, so the
 * password reached its owner by whatever the office improvised, and no way to
 * reset one, so a forgotten password was a support ticket with no answer.
 *
 * So this now mirrors the parent desk, for the same reasons and with the same
 * shapes: a random password each by default, delivery by SMS and email as two
 * independent switches, a results panel that is both the receipt and the
 * fallback handout, a spreadsheet download, and a reset that says it is a reset.
 *
 * ── Why the results panel is not a nicety ──────────────────────────────────
 * A generated password exists in readable form for exactly one moment: the
 * response to the batch that created it. Nothing here can read it back. So the
 * panel is the only copy, and it says so in as many words.
 *
 * ── Why the batch runs in chunks ───────────────────────────────────────────
 * `activateAccountsSchema` caps a call at 200 — each account is a round trip to
 * the auth server, and one request minting nine hundred is a request that times
 * out halfway with no way to say which half. A school still means to press the
 * button once, so the loop is here.
 */

/** One request's worth of accounts. Mirrors the schema's own ceiling. */
const CHUNK = 200;

type StateFilter = 'all' | 'no-login' | 'active' | 'disabled';

export function AccountActivation(props: {
  staff: StaffOption[];
  schoolCode: string;
  isAdmin: boolean;
}) {
  return (
    <RevealProvider kind="staff">
      <StaffDesk {...props} />
    </RevealProvider>
  );
}

function StaffDesk({
  staff,
  schoolCode,
  isAdmin,
}: {
  staff: StaffOption[];
  schoolCode: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [setPasswordFor, setSetPasswordFor] = useState<SetPasswordTarget | null>(null);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [activateOpen, setActivateOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [results, setResults] = useState<{ title: string; rows: ActivationResult[] } | null>(null);
  const [department, setDepartment] = useState<string>('all');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [pending, startTransition] = useTransition();

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const codeSlug = slugify(schoolCode);

  const byId = useMemo(() => new Map(staff.map((row) => [row.id, row])), [staff]);

  /** Of the ticked rows, the ones a reset would actually reach. */
  const resettable = selectedIds.filter((id) => byId.get(id)?.has_login);

  const departments = useMemo(
    () =>
      [...new Set(staff.map((row) => row.department).filter((value): value is string => Boolean(value)))].sort(),
    [staff],
  );

  const stats = useMemo(() => {
    let withLogin = 0;
    let disabled = 0;
    let noEmail = 0;

    for (const row of staff) {
      if (row.has_login) withLogin += 1;
      if (row.has_login && !row.login_enabled) disabled += 1;
      if (!row.email) noEmail += 1;
    }

    return {
      total: staff.length,
      withLogin,
      withoutLogin: staff.length - withLogin,
      disabled,
      noEmail,
    };
  }, [staff]);

  const activatable = useMemo(
    () => staff.filter((row) => !row.has_login).map((row) => row.id),
    [staff],
  );

  const withLoginIds = useMemo(
    () => staff.filter((row) => row.has_login).map((row) => row.id),
    [staff],
  );

  /** Rows whose school-issued password can still be shown. */
  const storedIds = useMemo(
    () => staff.filter((row) => row.password?.state === 'stored').map((row) => row.id),
    [staff],
  );

  const visible = useMemo(
    () =>
      staff.filter((row) => {
        if (department !== 'all' && row.department !== department) return false;
        switch (stateFilter) {
          case 'no-login':
            return !row.has_login;
          case 'active':
            return row.has_login && row.login_enabled;
          case 'disabled':
            return row.has_login && !row.login_enabled;
          default:
            return true;
        }
      }),
    [staff, department, stateFilter],
  );

  const columns = useMemo<ColumnDef<StaffOption, unknown>[]>(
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
        /*
          Everybody is selectable now, including staff who already have a login.
          The old screen disabled those checkboxes because the only thing this
          page could do was create — and a row that could not be created for was
          a row with nothing to offer. A reset applies to exactly those people,
          so disabling them would put the new action out of reach of everyone it
          is for.
        */
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={`Select ${fullName(row.original.first_name, row.original.last_name)}`}
          />
        ),
      },
      {
        id: 'name',
        header: 'Staff member',
        meta: 'Staff member',
        accessorFn: (row) =>
          `${fullName(row.first_name, row.last_name)} ${row.employee_no ?? ''} ${row.email ?? ''}`,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">
              {fullName(row.original.first_name, row.original.last_name)}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {[row.original.designation, row.original.department].filter(Boolean).join(' · ') ||
                '—'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'employee_no',
        header: 'Employee ID',
        meta: 'Employee ID',
        cell: ({ row }) => (
          <span className="text-sm">
            {row.original.employee_no ?? <span className="text-muted-foreground">—</span>}
          </span>
        ),
      },
      {
        id: 'contact',
        header: 'Contact',
        meta: 'Contact',
        enableSorting: false,
        accessorFn: (row) => `${row.phone ?? ''} ${row.email ?? ''}`,
        cell: ({ row }) => (
          <div className="min-w-0 text-xs">
            <p className="truncate">
              {row.original.phone ?? <span className="text-muted-foreground">No number</span>}
            </p>
            <p className="truncate text-muted-foreground">
              {row.original.email ?? 'No email'}
            </p>
          </div>
        ),
      },
      {
        id: 'role',
        header: 'Role',
        meta: 'Role',
        enableSorting: false,
        accessorFn: (row) => row.role_name ?? '',
        cell: ({ row }) =>
          row.original.role_name ? (
            <span className="text-sm">{row.original.role_name}</span>
          ) : (
            /*
              Not decoration. `activateStaffAccounts` copies `staff.role_id`
              onto the profile it mints, so a staff member with no role gets a
              login that can sign in and see nothing — and the office discovers
              it from the person, not from here.
            */
            <span className="text-xs text-warning-foreground">No role set</span>
          ),
      },
      {
        id: 'login',
        header: 'Login',
        meta: 'Login',
        enableSorting: false,
        cell: ({ row }) => {
          if (!row.original.has_login) {
            return <span className="text-xs text-muted-foreground">Not created yet</span>;
          }
          return (
            <div className="space-y-1">
              <Badge
                variant={row.original.login_enabled ? 'secondary' : 'outline'}
                className="gap-1"
              >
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
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <StaffRowMenu
            staff={row.original}
            isAdmin={isAdmin}
            onDone={() => router.refresh()}
            onResults={setResults}
            onSetPassword={() =>
              setSetPasswordFor({
                id: row.original.id,
                name: fullName(row.original.first_name, row.original.last_name),
                username: row.original.username,
                phone: row.original.phone,
                email: row.original.email,
              })
            }
          />
        ),
      },
    ],
    [isAdmin, router],
  );

  /**
   * Run a batch that may be larger than one request.
   *
   * Sequential, not parallel: every chunk hits the same auth server, and five
   * concurrent requests each minting two hundred accounts is how a school gets
   * rate-limited into a half-created directory.
   */
  async function runChunked(
    ids: string[],
    call: (chunk: string[]) => Promise<ActivationResult[] | null>,
  ): Promise<ActivationResult[] | null> {
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += CHUNK) {
      chunks.push(ids.slice(index, index + CHUNK));
    }

    const collected: ActivationResult[] = [];
    setProgress({ done: 0, total: ids.length });

    try {
      for (const [index, chunk] of chunks.entries()) {
        const rows = await call(chunk);
        // A refused chunk stops the run, but what earlier chunks created is
        // real and has to be shown — those people have passwords now.
        if (!rows) return collected.length > 0 ? collected : null;
        collected.push(...rows);
        setProgress({ done: Math.min((index + 1) * CHUNK, ids.length), total: ids.length });
      }
    } finally {
      setProgress(null);
    }

    return collected;
  }

  /**
   * Link the staff the administrator recognised.
   *
   * Re-submits the SAME people with `confirmLinkIds`, so the run that links them
   * is the run that was described to them. The password fields are still sent
   * because the schema requires them, and are ignored for a linked account —
   * that is the whole point: no password is issued, so there is nothing to send.
   */
  function confirmLinks(staffIds: string[]) {
    startTransition(async () => {
      const data = toastResult(
        await activateStaffAccounts({
          staffIds,
          confirmLinkIds: staffIds,
          usernameSource: 'phone',
          passwordMode: 'generated',
          sendSms: false,
          sendEmail: false,
        }),
      );
      if (!data) return;

      // Merged, not replaced: a confirmation returns rows only for the people it
      // linked, and the logins the first pass created are the list the office is
      // about to hand out.
      setResults((held) => ({
        title: held?.title ?? `${data.activated} login(s) created`,
        rows: [
          ...(held?.rows ?? []).filter(
            (row) => !data.results.some((fresh) => fresh.staffId === row.staffId),
          ),
          ...data.results,
        ],
      }));
      router.refresh();
    });
  }

  const pendingLinks = (results?.rows ?? []).filter((row) => row.linkCandidate);

  return (
    <div className="space-y-5 pt-4">
      {!isAdmin && (
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          Only administrators can create logins or reset passwords. You can review who has one
          below.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard
          label="Active staff"
          value={stats.total}
          hint={`${departments.length} department${departments.length === 1 ? '' : 's'}`}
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
              : 'Every staff member can sign in'
          }
          icon={UserPlus}
          tone={stats.withoutLogin > 0 ? 'warning' : 'neutral'}
          index={2}
        />
        <StatCard
          label="Reachable by email"
          value={stats.total - stats.noEmail}
          hint={
            stats.noEmail > 0
              ? `${stats.noEmail} have no address on file`
              : 'Everyone has an address on file'
          }
          icon={Mail}
          tone={stats.noEmail > 0 ? 'warning' : 'info'}
          index={3}
        />
      </div>

      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">How a staff member signs in</p>
              <p className="text-xs text-muted-foreground">
                Address is{' '}
                <code className="rounded bg-muted px-1 py-0.5">{`{username}@${codeSlug}.staff.local`}</code>
                . They type only the school code, their username and their password. A password
                the school sets stays visible here (the eye) until its owner changes it; after that
                only they know it.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <RevealAllButton ids={storedIds} isAdmin={isAdmin} />
              <StaffExportButton staff={staff} schoolCode={schoolCode} isAdmin={isAdmin} />

              <Button
                variant="outline"
                disabled={!isAdmin || withLoginIds.length === 0}
                onClick={() => {
                  setSelection(Object.fromEntries(withLoginIds.map((id) => [id, true])));
                  setResetOpen(true);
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

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-3">
            <Segmented
              label="Login"
              value={stateFilter}
              onChange={(next) => setStateFilter(next as StateFilter)}
              options={[
                { value: 'all', label: 'Any', count: stats.total },
                { value: 'no-login', label: 'Not created', count: stats.withoutLogin },
                { value: 'active', label: 'Active', count: stats.withLogin - stats.disabled },
                { value: 'disabled', label: 'Disabled', count: stats.disabled },
              ]}
            />

            {departments.length > 1 && (
              <Segmented
                label="Department"
                value={department}
                onChange={setDepartment}
                icon={Building2}
                options={[
                  { value: 'all', label: 'All' },
                  ...departments.map((name) => ({
                    value: name,
                    label: name,
                    count: staff.filter((row) => row.department === name).length,
                  })),
                ]}
              />
            )}
          </div>
        </CardContent>
      </Card>

      {selectedIds.length > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-4 py-3 shadow-sm">
          <p className="text-sm font-medium text-primary-subtle-foreground">
            {selectedIds.length} staff member{selectedIds.length === 1 ? '' : 's'} selected
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!isAdmin} onClick={() => setActivateOpen(true)}>
              <KeyRound className="size-4" aria-hidden />
              Create logins
            </Button>
            {/*
              Counted, not just enabled. "Reset 12 passwords" when 40 rows are
              ticked is what stops somebody assuming the other 28 went out too.
            */}
            <Button
              size="sm"
              variant="outline"
              disabled={!isAdmin || resettable.length === 0}
              onClick={() => setResetOpen(true)}
            >
              <RotateCcw className="size-4" aria-hidden />
              Send OTP / reset ({resettable.length})
            </Button>
            <BulkLoginButtons
              kind="staff"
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
              Working through {progress.total} staff member{progress.total === 1 ? '' : 's'}…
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
        <StaffResultsPanel
          title={results.title}
          rows={results.rows}
          byId={byId}
          schoolCode={schoolCode}
          onDismiss={() => setResults(null)}
        />
      )}

      {/*
        The people who already exist, and the question about them — asked as a
        dialog rather than a panel further down the page.

        The reason it interrupts is that it changes what the administrator is
        about to do: there is no new password for a linked account, so a panel
        that can be scrolled past is a panel that gets scrolled past, and the
        school reads out a credential that was never created.
      */}
      <ExistingAccountDialog
        noun="staff member"
        pending={pending}
        candidates={pendingLinks.map((result) => ({
          id: result.staffId,
          name: result.name,
          matchName: result.linkCandidate?.fullName ?? null,
          matchEmail: result.linkCandidate?.email ?? null,
          alreadyHere: result.linkCandidate?.alreadyHere ?? false,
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
        searchPlaceholder="Search by name, employee ID or email…"
        getRowId={(row) => row.id}
        rowSelection={selection}
        onRowSelectionChange={setSelection}
        emptyTitle={staff.length === 0 ? 'No active staff' : 'Nothing matches that filter'}
        emptyDescription={
          staff.length === 0
            ? 'Add staff records before creating logins.'
            : 'Widen the login or department filter above.'
        }
      />

      <SetPasswordDialog
        key={`set-password-${setPasswordFor?.id ?? 'none'}`}
        kind="staff"
        target={setPasswordFor}
        onClose={() => setSetPasswordFor(null)}
        onDone={(outcome) => {
          if (setPasswordFor) {
            setResults({
              title: `Password set for ${setPasswordFor.name}`,
              rows: [{ staffId: setPasswordFor.id, name: setPasswordFor.name, ok: true, ...outcome }],
            });
          }
          router.refresh();
        }}
      />

      <StaffCredentialDialog
        mode="activate"
        open={activateOpen}
        staff={selectedIds
          .map((id) => byId.get(id))
          .filter((row): row is StaffOption => Boolean(row))}
        onClose={() => setActivateOpen(false)}
        onRun={async (values) => {
          const rows = await runChunked(selectedIds, async (chunk) => {
            const data = toastResult(
              await activateStaffAccounts({ staffIds: chunk, ...values }),
            );
            return data?.results ?? null;
          });

          if (!rows) return false;
          setResults({ title: `${rows.filter((row) => row.ok).length} login(s) created`, rows });
          setSelection({});
          router.refresh();
          return true;
        }}
      />

      {/*
        Driven off `resettable`, not the selection. A staff member with no login
        has no password to reset, and including them would be a row in the
        results saying so — noise in a list whose whole job is what went wrong.
      */}
      <StaffCredentialDialog
        mode="reset"
        open={resetOpen}
        staff={resettable
          .map((id) => byId.get(id))
          .filter((row): row is StaffOption => Boolean(row))}
        onClose={() => setResetOpen(false)}
        onRun={async (values) => {
          const rows = await runChunked(resettable, async (chunk) => {
            const data = toastResult(
              await resetStaffCredentials({
                staffIds: chunk,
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
                ? `OTP sent to ${rows.filter((row) => row.ok).length} staff member(s)`
                : `${rows.filter((row) => row.ok).length} password(s) reset`,
            rows,
          });
          setSelection({});
          router.refresh();
          return true;
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small pieces                                                               */
/* -------------------------------------------------------------------------- */

function Segmented({
  label,
  value,
  onChange,
  options,
  icon: Icon,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; count?: number }[];
  icon?: typeof Building2;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="eyebrow flex shrink-0 items-center gap-1">
        {Icon && <Icon className="size-3" aria-hidden />}
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={label}
        className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1"
      >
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

/* -------------------------------------------------------------------------- */
/* Credentials                                                                */
/* -------------------------------------------------------------------------- */

function StaffCredentialDialog({
  mode,
  open,
  staff,
  onClose,
  onRun,
}: {
  mode: 'activate' | 'reset';
  open: boolean;
  staff: StaffOption[];
  onClose: () => void;
  onRun: (values: {
    usernameSource: StaffUsernameSource;
    passwordMode: StaffPasswordMode;
    password: string;
    sendSms: boolean;
    sendEmail: boolean;
    sendPush: boolean;
    forceChange: boolean;
  }) => Promise<boolean>;
}) {
  const [usernameSource, setUsernameSource] = useState<StaffUsernameSource>('employee_no');
  // OTP by default (2026-12-02) — see the parent dialog for why.
  const [passwordMode, setPasswordMode] = useState<StaffPasswordMode>('otp');
  const [password, setPassword] = useState('');
  const otp = passwordMode === 'otp';
  /*
   * Sending starts OFF, and has to be asked for.
   *
   * These two used to open checked, so the ordinary path — press "Create all
   * missing", read the dialog, press the button — texted and emailed every
   * member of staff in the batch. On a school of any size that is a hundred
   * messages nobody decided to send, carrying credentials, and there is no
   * un-sending them. Creating the logins and telling people about them are
   * different acts on different days; the first is safe to do at any hour, the
   * second is not.
   */
  const [sendSms, setSendSms] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const [sendPush, setSendPush] = useState(false);
  const [forceChange, setForceChange] = useState(false);
  const [pending, startTransition] = useTransition();

  const count = staff.length;
  const valid = passwordMode !== 'shared' || password.length >= 8;

  const withEmail = staff.filter((row) => row.email).length;
  const withPhone = staff.filter((row) => slugify(row.phone ?? '')).length;

  /**
   * What these people would actually type, shown before the button is pressed.
   *
   * ── Why the rule is duplicated here ────────────────────────────────────────
   * `resolveStaffUsername` in the action is the authority and this cannot call
   * it — it is inside a `'use server'` module, and a round trip per keystroke to
   * preview a radio button would be worse than the duplication. The cost is
   * that the two must change together; the benefit is that "no employee ID on
   * file" is discovered HERE, on five rows, instead of in a results table after
   * every account has been minted under a scheme that cannot be changed.
   */
  const { preview, unusable } = useMemo(() => {
    const rows = staff.map((row) => {
      const name = fullName(row.first_name, row.last_name);

      if (usernameSource === 'email') {
        return row.email
          ? { id: row.id, name, username: row.email.toLowerCase(), problem: '' }
          : { id: row.id, name, username: '', problem: 'no email on file' };
      }

      const raw = usernameSource === 'employee_no' ? row.employee_no : row.phone;
      const username = slugify(raw ?? '');
      return username
        ? { id: row.id, name, username, problem: '' }
        : {
            id: row.id,
            name,
            username: '',
            problem: usernameSource === 'employee_no' ? 'no employee ID' : 'no phone number',
          };
    });

    return { preview: rows.slice(0, 5), unusable: rows.filter((row) => !row.username).length };
  }, [staff, usernameSource]);

  function run() {
    startTransition(async () => {
      const done = await onRun({
        usernameSource,
        passwordMode,
        password,
        sendSms,
        sendEmail,
        sendPush,
        forceChange,
      });
      if (done) {
        setPassword('');
        onClose();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {mode === 'activate'
              ? `Create ${count} staff login${count === 1 ? '' : 's'}`
              : otp
                ? `Send an OTP to ${count} staff member${count === 1 ? '' : 's'}`
                : `Reset ${count} password${count === 1 ? '' : 's'}`}
          </DialogTitle>
          <DialogDescription>
            {mode === 'activate'
              ? 'Pick what they will type in the username box below. It is fixed when the account is created and cannot be changed later.'
              : otp
                ? 'Each person gets a new OTP by SMS and email, and chooses a new password with it on the Activate page. Their current password keeps working until they do. Usernames are untouched.'
                : 'This issues a NEW password and sends it. Any password these people already have stops working the moment you press the button. The new one stays visible on this page until each person changes it. Usernames are untouched.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border bg-surface p-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
              {count} staff member{count === 1 ? '' : 's'}
            </p>
            <p className="mt-1">
              {withPhone} have a usable phone number · {withEmail} have an email address on file.
            </p>
          </div>

          {mode === 'activate' && (
            <div className="space-y-2">
              <Label>What they type as their username</Label>
              <RadioGroup
                value={usernameSource}
                onValueChange={(value) => setUsernameSource(value as StaffUsernameSource)}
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
                  <RadioGroupItem value="employee_no" id="staff-user-employee" className="mt-0.5" />
                  <label htmlFor="staff-user-employee" className="min-w-0 flex-1 cursor-pointer text-sm">
                    Their employee ID
                    <span className="block text-xs text-muted-foreground">
                      The string already printed on their card, and what most schools consider a
                      member of staff to be.
                    </span>
                  </label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="phone" id="staff-user-phone" className="mt-0.5" />
                  <label htmlFor="staff-user-phone" className="min-w-0 flex-1 cursor-pointer text-sm">
                    Their phone number
                    <span className="block text-xs text-muted-foreground">
                      Unique inside the school, and the string the office already dials.
                    </span>
                  </label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem value="email" id="staff-user-email" className="mt-0.5" />
                  <label htmlFor="staff-user-email" className="min-w-0 flex-1 cursor-pointer text-sm">
                    Their email address
                    <span className="block text-xs text-muted-foreground">
                      The only option whose account can use the login screen&rsquo;s own “forgot
                      password”, because it is the only address that can receive mail. Staff with
                      no address on file are refused rather than given a made-up one.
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
                        {row.name}
                        {' — '}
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
                      {unusable} staff member(s) cannot be given a username this way and will be
                      listed as failures rather than skipped silently.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label>Passwords</Label>
            <RadioGroup
              value={passwordMode}
              onValueChange={(value) => setPasswordMode(value as StaffPasswordMode)}
              className="space-y-2"
            >
              <div className="flex items-start gap-2">
                <RadioGroupItem value="otp" id="staff-pw-otp" className="mt-0.5" />
                <label htmlFor="staff-pw-otp" className="min-w-0 flex-1 cursor-pointer text-sm">
                  Send an OTP — they set their own password
                  <span className="block text-xs text-muted-foreground">
                    Recommended. Each person gets a 6-digit OTP by SMS and email, opens the
                    Activate page (“New account? Activate with OTP” on the sign-in screen),
                    enters their username, mobile or email and the OTP, and chooses a password.
                    Nobody else ever sees it.
                  </span>
                </label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem value="generated" id="staff-pw-generated" className="mt-0.5" />
                <label htmlFor="staff-pw-generated" className="min-w-0 flex-1 cursor-pointer text-sm">
                  One random password each
                  <span className="block text-xs text-muted-foreground">
                    Shown once in the results below, downloadable as a spreadsheet, and sent to
                    each person.
                  </span>
                </label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem value="shared" id="staff-pw-shared" className="mt-0.5" />
                <label htmlFor="staff-pw-shared" className="min-w-0 flex-1 cursor-pointer text-sm">
                  The same password for everyone
                  <span className="block text-xs text-muted-foreground">
                    For setting a room full of people up at once. Until they change it, anyone in
                    this batch can sign in as anyone else in it — on a system holding salaries,
                    marks and disciplinary records.
                  </span>
                </label>
              </div>
            </RadioGroup>
          </div>

          {passwordMode === 'shared' && (
            <div className="space-y-2">
              <Label htmlFor="staff-batch-password">Starting password</Label>
              <Input
                id="staff-batch-password"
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

          {otp ? (
            <div className="rounded-lg border bg-surface p-3 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Where the OTP goes</p>
              <p className="mt-1">
                By SMS to {withPhone} number(s) and by email to {withEmail} address(es) — the
                same OTP on both, valid for 60 minutes. The OTP is required to set a password.
              </p>
            </div>
          ) : (
          <div className="space-y-2">
            <Label>Send login details</Label>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <label htmlFor="staff-send-sms" className="flex min-w-0 items-start gap-2.5 text-sm">
                <MessageSquare
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span className="min-w-0">
                  By SMS
                  <span className="block text-xs text-muted-foreground">
                    To {withPhone} number(s). Needs SMS switched on for this school.
                  </span>
                </span>
              </label>
              <Switch id="staff-send-sms" checked={sendSms} onCheckedChange={setSendSms} />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <label htmlFor="staff-send-email" className="flex min-w-0 items-start gap-2.5 text-sm">
                <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  By email
                  <span className="block text-xs text-muted-foreground">
                    To the {withEmail} staff member(s) with an address on file.
                  </span>
                </span>
              </label>
              <Switch id="staff-send-email" checked={sendEmail} onCheckedChange={setSendEmail} />
            </div>

            <ExtraDeliveryOptions
              idPrefix="staff-send"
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

        <DialogFooter>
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
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* The receipt                                                                */
/* -------------------------------------------------------------------------- */

function staffSheetRows(
  rows: ActivationResult[],
  byId: Map<string, StaffOption>,
): CredentialSheetRow[] {
  const status = (value?: string, detail?: string) =>
    value ? `${value}${detail ? ` — ${detail}` : ''}` : '—';

  return rows.map((row) => {
    const person = byId.get(row.staffId);
    return {
      employee_no: person?.employee_no ?? '',
      staff_name: row.name,
      designation: person?.designation ?? '',
      department: person?.department ?? '',
      role_name: person?.role_name ?? '',
      phone: person?.phone ?? '',
      email: person?.email ?? '',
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
  });
}

/**
 * Ask the server to turn rows into a workbook, and hand the file to the browser.
 *
 * The blob is revoked on the next tick rather than left to the page's lifetime:
 * this one holds live passwords, and an object URL survives every soft
 * navigation until the tab closes.
 */
async function downloadStaffSheet(payload: {
  title: string;
  subtitle: string;
  withPasswords: boolean;
  rows: CredentialSheetRow[];
}): Promise<void> {
  const response = await fetch('/api/accounts/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'staff', ...payload }),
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
    response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ??
    'staff-logins.xlsx';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function StaffResultsPanel({
  title,
  rows,
  byId,
  schoolCode,
  onDismiss,
}: {
  title: string;
  rows: ActivationResult[];
  byId: Map<string, StaffOption>;
  schoolCode: string;
  onDismiss: () => void;
}) {
  const [downloading, setDownloading] = useState(false);

  const succeeded = rows.filter((row) => row.ok).length;
  const smsSent = rows.filter((row) => row.smsStatus === 'sent').length;
  const emailSent = rows.filter((row) => row.emailStatus === 'sent').length;

  function download() {
    setDownloading(true);
    downloadStaffSheet({
      title: `${schoolCode} staff logins`,
      subtitle: `${title} · ${new Date().toLocaleString()}`,
      withPasswords: true,
      rows: staffSheetRows(rows, byId),
    })
      .catch(() => toast.error('Could not build that spreadsheet.'))
      .finally(() => setDownloading(false));
  }

  /** The same list as plain text, for pasting into a message or a document. */
  function copy() {
    const text = rows
      .filter((row) => row.username)
      .map((row) =>
        [row.name, row.username, row.password ?? (row.otp ? 'Set with OTP at /activate' : '—')].join(
          '\t',
        ),
      )
      .join('\n');

    navigator.clipboard
      .writeText(`Name\tUsername\tPassword\n${text}`)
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
              The passwords also stay in the Password column (the eye) until each person changes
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
                <th className="px-3 py-2 text-left font-medium">Staff member</th>
                <th className="px-3 py-2 text-left font-medium">Username</th>
                <th className="px-3 py-2 text-left font-medium">Password</th>
                <th className="px-3 py-2 text-left font-medium">SMS</th>
                <th className="px-3 py-2 text-left font-medium">Email</th>
                <th className="px-3 py-2 text-left font-medium">App</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const person = byId.get(row.staffId);
                return (
                  <tr key={row.staffId} className="border-t align-top">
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
                          <span className="block truncate text-xs text-muted-foreground">
                            {[person?.employee_no, person?.designation].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                      </span>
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
 * The whole staff list as a spreadsheet — usernames, roles, login state, and no
 * password column at all, because there is no password to put in it.
 *
 * Separate from the results panel's download on purpose: this one is always
 * available and always safe to share internally, and conflating the two would
 * put a button offering live passwords in a toolbar that is on screen all day.
 */
function StaffExportButton({
  staff,
  schoolCode,
  isAdmin,
}: {
  staff: StaffOption[];
  schoolCode: string;
  isAdmin: boolean;
}) {
  const [pending, setPending] = useState(false);

  function run() {
    const rows: CredentialSheetRow[] = staff.map((person) => ({
      employee_no: person.employee_no ?? '',
      staff_name: fullName(person.first_name, person.last_name),
      designation: person.designation ?? '',
      department: person.department ?? '',
      role_name: person.role_name ?? '',
      phone: person.phone ?? '',
      email: person.email ?? '',
      username: person.username ?? '',
      password: '',
      sms: person.has_login
        ? person.login_enabled
          ? 'Login active'
          : 'Login disabled'
        : 'No login yet',
      email_status: person.email ? 'Reachable by email' : 'No address on file',
    }));

    if (rows.length === 0) {
      toast.error('There is no staff to export yet.');
      return;
    }

    setPending(true);
    downloadStaffSheet({
      title: `${schoolCode} staff directory`,
      subtitle: `${rows.length} staff member(s)`,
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
      disabled={!isAdmin || pending || staff.length === 0}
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

function StaffRowMenu({
  staff,
  isAdmin,
  onDone,
  onResults,
  onSetPassword,
}: {
  staff: StaffOption;
  isAdmin: boolean;
  onDone: () => void;
  onResults: (results: { title: string; rows: ActivationResult[] }) => void;
  onSetPassword: () => void;
}) {
  const [pending, startTransition] = useTransition();

  if (!isAdmin) return null;

  /**
   * One person, one login, and an OTP by both channels.
   *
   * The individual door, for the case the bulk run is wrong for: somebody who
   * joined in October, or the one row a batch refused. No dialog, because every
   * choice the dialog offers has an obvious answer for a single person — an
   * OTP, sent everywhere there is an address, with which they choose their own
   * password on `/activate` (2026-12-02).
   */
  function activateOne() {
    startTransition(async () => {
      const data = toastResult(
        await activateStaffAccounts({
          staffIds: [staff.id],
          // The employee ID, always, for the one-off door. The scheme is a
          // school-wide decision made in the batch dialog; offering it again on
          // a single row is how one person ends up keyed differently from the
          // two hundred beside them.
          usernameSource: 'employee_no',
          passwordMode: 'otp',
          sendSms: true,
          sendEmail: true,
        }),
      );
      if (data) {
        onResults({ title: `Login for ${staff.first_name}`, rows: data.results });
        onDone();
      }
    });
  }

  function resetOne() {
    startTransition(async () => {
      const data = toastResult(
        await resetStaffCredentials({
          staffIds: [staff.id],
          passwordMode: 'otp',
          password: '',
          sendSms: true,
          sendEmail: true,
        }),
      );
      if (data) {
        onResults({ title: `OTP sent to ${staff.first_name}`, rows: data.results });
        onDone();
      }
    });
  }

  function toggleLogin() {
    startTransition(async () => {
      if (
        toastResult(
          await setStaffLoginEnabled(staff.id, !staff.login_enabled),
          staff.login_enabled ? 'Login disabled.' : 'Login enabled.',
        ) !== undefined
      ) {
        onDone();
      }
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : '⋯'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {!staff.has_login && (
          <DropdownMenuItem onSelect={activateOne}>
            <KeyRound className="size-4" aria-hidden />
            Create login &amp; send OTP
          </DropdownMenuItem>
        )}
        {staff.has_login && (
          <>
            <DropdownMenuItem onSelect={onSetPassword}>
              <KeyRound className="size-4" aria-hidden />
              Set password…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={resetOne}>
              <RotateCcw className="size-4" aria-hidden />
              Send OTP to set a new password
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleLogin}>
              <KeyRound className="size-4" aria-hidden />
              {staff.login_enabled ? 'Disable login' : 'Enable login'}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
