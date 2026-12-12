'use client';

import {
  ArrowDown,
  BadgeCheck,
  CircleAlert,
  Landmark,
  OctagonAlert,
  ShieldCheck,
  TriangleAlert,
} from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { verifyPaymentRoute } from '@/features/fees/actions';
import {
  auditRouting,
  settle,
  specificity,
  type BankAccount,
  type BankRoute,
  type Destination,
  type Fault,
  type Gateway,
  type Instalment,
  type Named,
} from '@/features/fees/bank-routing';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

const ANY = '__any__';

/** What the database said, held beside what the screen worked out. */
interface Confirmation {
  agrees: boolean;
  bankName: string;
  /** Null when the mapping names no merchant account — a counter-only rule. */
  gatewayName: string | null;
  viaRule: boolean;
  checkedFor: string;
}

/**
 * Where one fee actually lands — asked of the screen, then of the database.
 *
 * ── Why a school needs this and not just the table ─────────────────────────
 * The mapping above is a set of rules, and rules interact. "Class IX transport,
 * instalment 2" is covered by up to eight of them at once, and which one wins
 * is a counting exercise a bursar should not have to do in their head before
 * trusting a bank statement. So the question is asked the way it is actually
 * asked — name a class, a head, an instalment — and answered with the account.
 *
 * ── Why there are two answers and not one ──────────────────────────────────
 * The instant one is `bank-routing.ts`, this app's restatement of migration
 * 0130's resolver, and it updates as the pickers move. The confirmed one is
 * `resolve_payment_route` itself — the function that runs when a parent presses
 * pay. A school that has just re-cut its mapping can press Confirm and hold the
 * two against each other, and a disagreement is reported in the panel rather
 * than discovered a month later on a settlement report.
 */
export function SettlementCheck({
  routes,
  gateways,
  accounts,
  destinations,
  classes,
  heads,
  instalments,
}: {
  routes: BankRoute[];
  gateways: Gateway[];
  accounts: BankAccount[];
  /**
   * Required, not optional, deliberately.
   *
   * This rail computes its OWN fault list rather than taking the workbench's,
   * and when `destinations` was optional here the two drifted the moment it was
   * added: the "Faults" tile counted three and the rail beneath it rendered
   * two, silently dropping the only one at `danger`. A screen whose summary and
   * whose detail disagree is worse than either alone. Making it required means
   * the compiler catches the next caller that forgets.
   */
  destinations: Destination[];
  classes: Named[];
  heads: Named[];
  instalments: Instalment[];
}) {
  const [classId, setClassId] = useState(ANY);
  const [headId, setHeadId] = useState(ANY);
  const [instalmentId, setInstalmentId] = useState(ANY);
  const [confirmed, setConfirmed] = useState<Confirmation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const accountById = useMemo(() => new Map(accounts.map((row) => [row.id, row])), [accounts]);

  const ask = {
    classId: classId === ANY ? null : classId,
    feeTypeId: headId === ANY ? null : headId,
    installmentId: instalmentId === ANY ? null : instalmentId,
  };

  // Keyed so a confirmation stops being shown the moment the question changes —
  // a stale "confirmed" against a different class is worse than none.
  const askKey = `${ask.classId}|${ask.feeTypeId}|${ask.installmentId}`;
  const result = settle(ask, routes, gateways, accounts);
  const bank = result.bankAccountId ? accountById.get(result.bankAccountId) : null;
  const stale = confirmed !== null && confirmed.checkedFor !== askKey;

  /* `heads` goes in for the same reason `destinations` did — see the note on
     that prop above. This rail is where a bursar READS the faults, so anything
     the Faults tile counts has to be listed here or the screen contradicts
     itself. */
  const faults = useMemo(
    () => auditRouting({ routes, gateways, accounts, destinations, heads }),
    [routes, gateways, accounts, destinations, heads],
  );

  function confirm() {
    setError(null);
    startTransition(async () => {
      const answer = await verifyPaymentRoute(ask);
      if (!answer.ok) {
        setConfirmed(null);
        setError(answer.error);
        return;
      }

      const hit = answer.data;
      const gatewayName = hit?.gatewayId
        ? (gateways.find((row) => row.id === hit.gatewayId)?.name ?? 'an unknown merchant account')
        : (result.gateway?.name ?? null);
      const bankId = hit ? hit.bankAccountId : result.bankAccountId;

      setConfirmed({
        // The database found a rule where the screen did not, or pointed at a
        // different account: either way the screen is wrong and says so.
        agrees: hit
          ? hit.routeId === result.route?.id && hit.bankAccountId === result.bankAccountId
          : result.reason !== 'route',
        bankName: bankId
          ? (accountById.get(bankId)?.name ?? 'an account not in this list')
          : 'no named account',
        gatewayName,
        viaRule: hit !== null,
        checkedFor: askKey,
      });
    });
  }

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <header className="border-b border-border px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-muted-foreground" aria-hidden />
            Settlement check
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Name a fee the way a parent would pay it. The answer is the account that money reaches.
          </p>
        </header>

        <div className="space-y-3 px-4 py-4">
          <Ask
            id="check-class"
            label="Class"
            value={classId}
            options={classes.map((row) => ({ id: row.id, label: row.name }))}
            onChange={setClassId}
          />
          <Ask
            id="check-head"
            label="Fee head"
            value={headId}
            options={heads.map((row) => ({ id: row.id, label: row.name }))}
            onChange={setHeadId}
          />
          <Ask
            id="check-instalment"
            label="Instalment"
            value={instalmentId}
            options={instalments.map((row) => ({
              id: row.id,
              label: row.name,
              group: row.planArchived ? `${row.planName} (retired)` : row.planName,
            }))}
            onChange={setInstalmentId}
          />
        </div>

        {/* The answer, set as a destination rather than as a field: an arrow
            down into a named account is the shape of the sentence a bursar is
            trying to read off this panel. */}
        <div
          className={cn(
            'border-t px-4 py-4',
            result.reason === 'none'
              ? 'border-destructive/40 bg-destructive-subtle/40'
              : bank
                ? 'border-border bg-surface'
                : 'border-warning/50 bg-warning-subtle/50',
          )}
        >
          <p className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
            Settles into
          </p>

          <p
            className={cn(
              'mt-1.5 flex items-center gap-2 text-lg leading-tight font-semibold',
              result.reason === 'none'
                ? 'text-destructive'
                : bank
                  ? 'text-foreground'
                  : 'text-warning-strong',
            )}
          >
            <Landmark className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              {result.reason === 'none'
                ? 'Nowhere — no account to settle into'
                : (bank?.name ?? 'No bank account named')}
            </span>
          </p>

          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ArrowDown className="size-3 shrink-0" aria-hidden />
            {result.gateway
              ? `At the counter, and online through ${result.gateway.name}`
              : 'At the counter — no merchant account is switched on'}
          </p>

          <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">
            {result.reason === 'route'
              ? `Matched a mapping pinning down ${specificity(result.route!)} of 3 scopes.${
                  result.route!.note ? ` ${result.route!.note}` : ''
                }`
              : result.reason === 'default'
                ? 'No mapping covers this, so the school default takes it. Add a rule with every scope on Any if that should be stated on purpose.'
                : 'This school has no default bank account and no merchant account, so there is nothing to settle into. Add an account above.'}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={confirm} disabled={pending}>
              <BadgeCheck className="size-4" aria-hidden />
              {pending ? 'Asking the ledger…' : 'Confirm with the ledger'}
            </Button>
            {confirmed && !stale && (
              <Badge variant={confirmed.agrees ? 'secondary' : 'destructive'}>
                {confirmed.agrees ? 'Confirmed' : 'Disagrees'}
              </Badge>
            )}
          </div>

          {error && <p className="mt-2 text-xs text-destructive">{error}</p>}

          {confirmed && !stale && !error && (
            <p
              className={cn(
                'mt-2 text-xs leading-relaxed',
                confirmed.agrees ? 'text-success-strong' : 'text-destructive',
              )}
            >
              {confirmed.agrees
                ? `The database settles this into ${confirmed.bankName}${
                    confirmed.gatewayName ? `, collected through ${confirmed.gatewayName}` : ''
                  }${
                    confirmed.viaRule ? ', by the same mapping shown above' : ', by the school default'
                  }. Money collected for this fee reaches that account and no other.`
                : `The database settles this into ${confirmed.bankName}${
                    confirmed.gatewayName ? ` through ${confirmed.gatewayName}` : ''
                  }, which is not what this panel worked out. Trust the database — it is what runs when money moves — and report the difference.`}
            </p>
          )}
        </div>
      </section>

      <Faults faults={faults} />
    </div>
  );
}

/**
 * What is wrong with the mapping, worst first.
 *
 * Silent when there is nothing to say — a permanently present "0 problems"
 * panel is a panel people stop reading, and this one has to be read on the day
 * it is not empty.
 */
function Faults({ faults }: { faults: Fault[] }) {
  if (faults.length === 0) {
    return (
      <div className="flex gap-2.5 rounded-lg border border-success/40 bg-success-subtle/50 px-4 py-3 text-xs leading-relaxed text-success-strong">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          Every mapping points at a live merchant account and a named bank. Nothing here would send
          money somewhere the school has not stated.
        </p>
      </div>
    );
  }

  const RANK = { danger: 0, warning: 1, info: 2 } as const;
  const ICONS = { danger: OctagonAlert, warning: TriangleAlert, info: CircleAlert } as const;
  const TONES = {
    danger: 'border-destructive/40 bg-destructive-subtle/40 text-destructive',
    warning: 'border-warning/50 bg-warning-subtle/60 text-warning-strong',
    info: 'border-border bg-surface text-muted-foreground',
  } as const;

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">Before you trust a settlement report</h2>
      {[...faults]
        .sort((a, b) => RANK[a.level] - RANK[b.level])
        .map((fault) => {
          const Icon = ICONS[fault.level];
          return (
            <div
              key={fault.id}
              className={cn('flex gap-2.5 rounded-lg border px-4 py-3', TONES[fault.level])}
            >
              <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div className="min-w-0">
                <p className="text-xs font-semibold">{fault.title}</p>
                <p className="mt-1 text-xs leading-relaxed opacity-90">{fault.detail}</p>
              </div>
            </div>
          );
        })}
    </section>
  );
}

function Ask({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: { id: string; label: string; group?: string }[];
  onChange: (value: string) => void;
}) {
  const chosen = options.find((option) => option.id === value);

  const grouped = useMemo(() => {
    const map = new Map<string, typeof options>();
    for (const option of options) map.set(option.group ?? '', [...(map.get(option.group ?? '') ?? []), option]);
    return [...map.entries()];
  }, [options]);

  return (
    <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] items-center gap-3">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} size="sm" className="w-full">
          {/* Children, not `placeholder` — a bare `SelectValue` renders blank. */}
          <SelectValue>{chosen ? chosen.label : 'Any'}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Any</SelectItem>
          {grouped.map(([group, items]) =>
            group ? (
              <SelectGroup key={group}>
                <SelectLabel>{group}</SelectLabel>
                {items.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ) : (
              items.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))
            ),
          )}
        </SelectContent>
      </Select>
    </div>
  );
}
