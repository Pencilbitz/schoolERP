'use client';

import { Landmark, Pencil, Plus, Route as RouteIcon, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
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
import { Textarea } from '@/components/ui/textarea';
import { deleteFeePaymentRoute, saveFeePaymentRoute } from '@/features/fees/actions';
import {
  specificity,
  type BankAccount,
  type BankRoute,
  type Gateway,
  type Instalment,
  type Named,
} from '@/features/fees/bank-routing';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** "Any" in a picker. A Radix Select item cannot carry an empty string value. */
const ANY = '__any__';

interface Draft {
  id?: string;
  class_id: string;
  fee_type_id: string;
  installment_id: string;
  gateway_id: string;
  bank_account_id: string;
  sort_order: string;
  note: string;
}

const BLANK: Draft = {
  class_id: ANY,
  fee_type_id: ANY,
  installment_id: ANY,
  gateway_id: ANY,
  bank_account_id: ANY,
  sort_order: '0',
  note: '',
};

/**
 * The mapping, grouped by the account the money ends up in.
 *
 * ── Why grouped by destination rather than listed as rules ─────────────────
 * The old screen was a flat table of rules with the bank as its fifth column,
 * which answers "what does this rule do" — a question nobody opens this screen
 * to ask. The question is "what lands in the transport account", and answering
 * it from a flat table means reading every row and holding a tally.
 *
 * Grouped, the answer is the heading. Each block is one bank account with the
 * merchant account that feeds it named underneath, and the rules inside it are
 * the scopes routed there. A school with one account sees one block and can
 * stop reading; a school with four sees which four, and how much of the school
 * each one speaks for, without counting anything.
 */
export function BankRouteMap({
  routes,
  gateways,
  accounts,
  classes,
  heads,
  instalments,
  sessionId,
  canEdit,
}: {
  routes: BankRoute[];
  gateways: Gateway[];
  accounts: BankAccount[];
  classes: Named[];
  heads: Named[];
  instalments: Instalment[];
  sessionId: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, startTransition] = useTransition();

  const gatewayById = useMemo(() => new Map(gateways.map((row) => [row.id, row])), [gateways]);
  const accountById = useMemo(() => new Map(accounts.map((row) => [row.id, row])), [accounts]);
  const classById = useMemo(() => new Map(classes.map((row) => [row.id, row.name])), [classes]);
  const headById = useMemo(() => new Map(heads.map((row) => [row.id, row.name])), [heads]);
  const instalmentById = useMemo(
    () =>
      new Map(
        instalments.map((row) => [
          row.id,
          `${row.planName}${row.planArchived ? ' (retired)' : ''} · ${row.name}`,
        ]),
      ),
    [instalments],
  );

  /**
   * One block per destination, keyed by the bank the money actually reaches —
   * the rule's own if it names one, else the gateway's. Rules that resolve
   * nowhere are keyed apart so they are impossible to miss rather than folded
   * into a block with a plausible heading.
   */
  const blocks = useMemo(() => {
    const map = new Map<
      string,
      { bank: BankAccount | null; gateway: Gateway | null; dead: boolean; rules: BankRoute[] }
    >();

    for (const route of [...routes].sort(
      (a, b) => specificity(a) - specificity(b) || a.sortOrder - b.sortOrder,
    )) {
      const gateway = route.gatewayId ? (gatewayById.get(route.gatewayId) ?? null) : null;
      const bankId = route.bankAccountId ?? gateway?.bankAccountId ?? null;
      // Only a rule that NAMES a merchant account can be pointing at a dead one.
      const dead = route.gatewayId !== null && !gateway?.isActive;
      const key = dead
        ? `dead:${route.gatewayId}`
        : `${route.gatewayId ?? 'counter'}:${bankId ?? 'none'}`;

      const block = map.get(key) ?? {
        bank: bankId ? (accountById.get(bankId) ?? null) : null,
        gateway,
        dead,
        rules: [],
      };
      block.rules.push(route);
      map.set(key, block);
    }

    // Blocks that route nothing sink to the bottom: they are a fault to fix,
    // not part of the picture of where money goes.
    return [...map.values()].sort(
      (a, b) => Number(a.dead) - Number(b.dead) || b.rules.length - a.rules.length,
    );
  }, [routes, gatewayById, accountById]);

  const liveGateways = gateways.filter((row) => row.isActive);
  const liveAccounts = accounts.filter((row) => row.isActive && row.archivedAt === null);

  function open(route?: BankRoute) {
    setDraft(
      route
        ? {
            id: route.id,
            class_id: route.classId ?? ANY,
            fee_type_id: route.feeTypeId ?? ANY,
            installment_id: route.installmentId ?? ANY,
            gateway_id: route.gatewayId ?? ANY,
            bank_account_id: route.bankAccountId ?? ANY,
            sort_order: String(route.sortOrder),
            note: route.note ?? '',
          }
        : BLANK,
    );
  }

  function submit() {
    // A rule must decide something: a bank, a merchant account, or both. The
    // database refuses the empty case too — this only saves the round trip.
    if (!draft || !sessionId) return;
    if (draft.gateway_id === ANY && draft.bank_account_id === ANY) return;
    startTransition(async () => {
      const result = await saveFeePaymentRoute(
        {
          academic_session_id: sessionId,
          class_id: draft.class_id === ANY ? null : draft.class_id,
          fee_type_id: draft.fee_type_id === ANY ? null : draft.fee_type_id,
          installment_id: draft.installment_id === ANY ? null : draft.installment_id,
          gateway_id: draft.gateway_id === ANY ? null : draft.gateway_id,
          bank_account_id: draft.bank_account_id === ANY ? null : draft.bank_account_id,
          sort_order: Number(draft.sort_order) || 0,
          note: draft.note.trim() || null,
        },
        draft.id,
      );
      if (toastResult(result, draft.id ? 'Mapping updated.' : 'Mapping saved.')) {
        setDraft(null);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
            Map by class, by fee head, by instalment — or by any combination of the three. A rule
            pinning down more of them beats one pinning down less; where two tie, the lower order
            number wins.
          </p>
          {/* Gated on a BANK ACCOUNT, not on a merchant account. Before 0268
              this button was disabled until a school configured a gateway,
              which meant every school collecting at a counter found the whole
              screen inert with nothing saying why. */}
          <Button size="sm" onClick={() => open()} disabled={!sessionId || liveAccounts.length === 0}>
            <Plus className="size-4" aria-hidden />
            Map a fee
          </Button>
        </div>
      )}

      {blocks.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border px-5 py-8 text-center">
          <RouteIcon className="mx-auto size-5 text-muted-foreground" aria-hidden />
          <p className="mt-2 text-sm font-medium">Every fee goes to the same account</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
            {liveAccounts.length === 0
              ? 'Add a bank account above first — a mapping has to have somewhere to point.'
              : 'Nothing is mapped, so every fee settles into the school default. Map a class, a fee head or an instalment to send its money somewhere else.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {blocks.map((block, index) => (
            <section
              key={index}
              className={cn(
                'overflow-hidden rounded-lg border',
                block.dead
                  ? 'border-destructive/45'
                  : block.bank
                    ? 'border-border'
                    : 'border-warning/50',
              )}
            >
              <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Landmark
                    className={cn(
                      'size-4 shrink-0',
                      block.dead
                        ? 'text-destructive'
                        : block.bank
                          ? 'text-muted-foreground'
                          : 'text-warning-strong',
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {block.dead
                        ? 'Routes nothing'
                        : (block.bank?.name ?? 'No bank account named')}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {block.dead
                        ? `“${block.gateway?.name ?? 'That merchant account'}” is switched off — these fees fall to the school default instead.`
                        : block.bank
                          ? block.gateway
                            ? `Collected online through ${block.gateway.name}, and at the counter`
                            : 'Wherever it is collected — counter, or the school default gateway online'
                          : `“${block.gateway?.name ?? 'This merchant account'}” names no bank, so a receipt cannot say where the money went.`}
                    </p>
                  </div>
                </div>
                <Badge variant={block.dead ? 'destructive' : 'secondary'}>
                  {block.rules.length} {block.rules.length === 1 ? 'rule' : 'rules'}
                </Badge>
              </header>

              <ul className="divide-y divide-border">
                {block.rules.map((rule) => (
                  <li
                    key={rule.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <Scope label="Class" id={rule.classId} name={classById.get(rule.classId ?? '')} />
                      <Scope label="Head" id={rule.feeTypeId} name={headById.get(rule.feeTypeId ?? '')} />
                      <Scope
                        label="Instalment"
                        id={rule.installmentId}
                        name={instalmentById.get(rule.installmentId ?? '')}
                      />
                      {rule.note && (
                        <span className="w-full truncate text-xs text-muted-foreground">
                          {rule.note}
                        </span>
                      )}
                    </div>

                    <span className="flex items-center gap-2">
                      {/* The precedence, said as a number rather than implied by
                          row order — the table is grouped by destination, so
                          position no longer carries it. */}
                      <Badge variant={specificity(rule) === 0 ? 'outline' : 'secondary'}>
                        {specificity(rule) === 0 ? 'Catch-all' : `${specificity(rule)} of 3`}
                      </Badge>

                      {canEdit && (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8"
                            onClick={() => open(rule)}
                            aria-label="Edit this mapping"
                          >
                            <Pencil className="size-3.5" aria-hidden />
                          </Button>
                          <ConfirmDialog
                            trigger={
                              <Button
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label="Delete this mapping"
                              >
                                <Trash2 className="size-3.5" aria-hidden />
                              </Button>
                            }
                            title="Delete this mapping?"
                            description="The fees this rule covered move to the next broader rule, or to the school default. Receipts and orders already created keep the account they named, because each one stores its own account, so nothing already collected is moved."
                            confirmLabel="Delete mapping"
                            destructive
                            onConfirm={async () => {
                              toastResult(await deleteFeePaymentRoute(rule.id), 'Mapping deleted.');
                              router.refresh();
                            }}
                          />
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <Dialog open={draft !== null} onOpenChange={(next) => !next && setDraft(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft?.id ? 'Edit this mapping' : 'Map a fee to an account'}</DialogTitle>
            <DialogDescription>
              Leave a scope on &ldquo;Any&rdquo; to match everything. Pinning down more scopes makes
              a rule win over a broader one.
            </DialogDescription>
          </DialogHeader>

          {draft && (
            <div className="space-y-5">
              <fieldset className="space-y-3">
                <legend className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                  What this covers
                </legend>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Picker
                    id="route-class"
                    label="Class"
                    value={draft.class_id}
                    options={classes.map((row) => ({ id: row.id, label: row.name }))}
                    onChange={(value) => setDraft({ ...draft, class_id: value })}
                  />
                  <Picker
                    id="route-head"
                    label="Fee head"
                    value={draft.fee_type_id}
                    options={heads.map((row) => ({ id: row.id, label: row.name }))}
                    onChange={(value) => setDraft({ ...draft, fee_type_id: value })}
                  />
                  <Picker
                    id="route-instalment"
                    label="Instalment"
                    value={draft.installment_id}
                    options={instalments.map((row) => ({
                      id: row.id,
                      label: row.name,
                      group: row.planArchived ? `${row.planName} (retired)` : row.planName,
                    }))}
                    onChange={(value) => setDraft({ ...draft, installment_id: value })}
                  />
                </div>
              </fieldset>

              <fieldset className="space-y-3">
                <legend className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                  Where it settles
                </legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  {/* The bank comes first because it is the decision. The
                      merchant account is a detail of how money arrives online,
                      and most schools on this system have none at all. */}
                  <Picker
                    id="route-bank"
                    label="Bank account"
                    anyLabel={
                      draft.gateway_id === ANY
                        ? 'Pick the account this belongs in'
                        : 'Follow the merchant account'
                    }
                    value={draft.bank_account_id}
                    options={liveAccounts.map((row) => ({
                      id: row.id,
                      label: row.isDefault ? `${row.name} (default)` : row.name,
                    }))}
                    onChange={(value) => setDraft({ ...draft, bank_account_id: value })}
                  />

                  <Picker
                    id="route-gateway"
                    label="Collected online through"
                    anyLabel={
                      liveGateways.length === 0
                        ? 'No payment account set up'
                        : 'Any — the school default'
                    }
                    value={draft.gateway_id}
                    options={liveGateways.map((row) => ({ id: row.id, label: row.name }))}
                    onChange={(value) => setDraft({ ...draft, gateway_id: value })}
                  />
                </div>

                {/* Said here rather than left to be discovered on the table:
                    the bank is the field a reader most often leaves alone, and
                    the consequence of leaving it alone is the whole point of
                    the screen. */}
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {draft.bank_account_id !== ANY
                    ? 'Counter receipts for these fees are settled into this account. An online payment is stamped with the account the moment the order is raised. So changing this mapping later never moves money that is already collected.'
                    : draft.gateway_id === ANY
                      ? 'Pick a bank account, a merchant account, or both — a rule naming neither decides nothing.'
                      : gatewayBankNote(gatewayById.get(draft.gateway_id) ?? null, accountById)}
                </p>
              </fieldset>

              <div className="grid gap-4 sm:grid-cols-[7rem_minmax(0,1fr)]">
                <div className="space-y-2">
                  <Label htmlFor="route-order">Order</Label>
                  <Input
                    id="route-order"
                    inputMode="numeric"
                    value={draft.sort_order}
                    onChange={(event) => setDraft({ ...draft, sort_order: event.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="route-note">Note (optional)</Label>
                  <Textarea
                    id="route-note"
                    rows={2}
                    maxLength={200}
                    placeholder="Add a note for the person who checks this fee against the bank statement."
                    value={draft.note}
                    onChange={(event) => setDraft({ ...draft, note: event.target.value })}
                  />
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              onClick={submit}
              disabled={
                pending ||
                !sessionId ||
                !draft ||
                (draft.gateway_id === ANY && draft.bank_account_id === ANY)
              }
            >
              {draft?.id ? 'Save changes' : 'Save mapping'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** What a gateway does with money when the rule names no bank of its own. */
function gatewayBankNote(gateway: Gateway | null, accounts: Map<string, BankAccount>): string {
  if (!gateway) return 'Pick a merchant account to see where its money lands.';
  const bank = gateway.bankAccountId ? accounts.get(gateway.bankAccountId) : null;
  return bank
    ? `Money will land in “${bank.name}” — the account “${gateway.name}” settles into.`
    : `“${gateway.name}” names no bank either, so nothing will record where this money went. Name one here.`;
}

/**
 * One scope, as a labelled chip.
 *
 * "Any" is printed rather than left blank on purpose. A blank cell reads as
 * missing data; "Any" is a decision, and the number of non-Any chips is exactly
 * what decides which rule wins.
 *
 * ── Why an unnamed id is not shown as "Any" ────────────────────────────────
 * A rule may point at something this screen cannot name — an instalment on a
 * plan retired since, a class from a session no longer selected. Falling back
 * to "Any" there would state the exact opposite of what the rule does: that it
 * matches everything, when in fact it matches one thing nobody can see. So the
 * id being set and the name being missing is its own state, and it is drawn as
 * a fault.
 */
function Scope({
  label,
  id,
  name,
}: {
  label: string;
  id: string | null;
  name: string | undefined;
}) {
  const unresolved = id !== null && name === undefined;

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs',
        unresolved
          ? 'border-destructive/45 bg-destructive-subtle/40 font-medium'
          : id
            ? 'border-border bg-card font-medium'
            : 'border-dashed border-border/70',
      )}
    >
      <span className="text-[0.6rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </span>
      <span
        className={
          unresolved ? 'text-destructive' : id ? 'text-foreground' : 'text-muted-foreground'
        }
      >
        {unresolved ? 'No longer exists' : (name ?? 'Any')}
      </span>
    </span>
  );
}

interface PickerOption {
  id: string;
  label: string;
  /** Groups the list under a heading — two plans may both have a "Term 1". */
  group?: string;
}

function Picker({
  id,
  label,
  value,
  options,
  anyLabel = 'Any',
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: PickerOption[];
  anyLabel?: string;
  onChange: (value: string) => void;
}) {
  const chosen = options.find((option) => option.id === value);

  const grouped = useMemo(() => {
    const map = new Map<string, PickerOption[]>();
    for (const option of options) {
      const key = option.group ?? '';
      map.set(key, [...(map.get(key) ?? []), option]);
    }
    return [...map.entries()];
  }, [options]);

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          {/* Children, not `placeholder`: a bare `SelectValue` renders blank
              app-wide, so every trigger states its own label. */}
          <SelectValue>{chosen ? chosen.label : anyLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>{anyLabel}</SelectItem>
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
