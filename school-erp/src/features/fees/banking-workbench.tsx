'use client';

import { ChevronRight, Landmark, ListTree, Route as RouteIcon } from '@/components/icon-set';
import { useMemo } from 'react';

import { LedgerFigures, LedgerSheet } from '@/features/fees/ui';
import {
  auditRouting,
  coverage,
  type BankAccount,
  type BankRoute,
  type Destination,
  type Gateway,
  type Instalment,
  type Named,
} from '@/features/fees/bank-routing';
import { BankMapBuilder } from '@/features/fees/bank-map-builder';
import { BankRouteMap } from '@/features/fees/bank-route-map';
import { SettlementCheck } from '@/features/fees/settlement-check';
import type { BankAccountRow } from '@/types/database';

import { BankingManager } from '@/features/fees/banking-manager';

/**
 * Banking, on one screen: the accounts, what is mapped into each, and proof.
 *
 * ── Why the routing is no longer its own page ──────────────────────────────
 * It was, and the split cost a bursar the only thing that makes either half
 * legible. The account list says "Transport Account, ICICI, active"; the
 * routing said "Class IX transport → Cashfree Two". Neither sentence answers
 * the question anybody actually has, which is "does transport money reach the
 * transport account" — and answering it meant reading one screen with the other
 * open in a second tab and matching names by eye.
 *
 * Together they are one configuration, so they are one page: the accounts
 * first, because a mapping cannot point at an account that does not exist; the
 * mapping second, grouped by the account it feeds; and the check on the right,
 * which asks the database the same question the payment path asks and reports
 * the answer rather than restating the rules.
 *
 * ── Why the check is a rail and not a step ─────────────────────────────────
 * It is read while changing something, not after. A bursar cutting a rule wants
 * the consequence in view as they cut it, and a panel at the foot of the page
 * is a panel they scroll away from to make the change they were checking.
 */
export function BankingWorkbench({
  accounts,
  mappable,
  gateways,
  destinations,
  routes,
  classes,
  heads,
  instalments,
  sessionId,
  canEdit,
}: {
  accounts: BankAccountRow[];
  mappable: BankAccount[];
  gateways: Gateway[];
  destinations: Destination[];
  routes: BankRoute[];
  classes: Named[];
  heads: Named[];
  instalments: Instalment[];
  sessionId: string | null;
  canEdit: boolean;
}) {
  const live = accounts.filter((row) => row.is_active && row.archived_at === null);
  const liveGateways = gateways.filter((row) => row.isActive);

  const spread = useMemo(
    () => coverage({ routes, gateways, classes, heads, instalments }),
    [routes, gateways, classes, heads, instalments],
  );

  /* `heads` is passed here and NOT in the single-route checker: this screen is
     the one asking "is the mapping finished", which is the only question the
     unmapped-head fault answers. */
  const faults = useMemo(
    () => auditRouting({ routes, gateways, accounts: mappable, destinations, heads }),
    [routes, gateways, mappable, destinations, heads],
  );
  const blocking = faults.filter((fault) => fault.level === 'danger').length;

  return (
    <div className="space-y-4">
      <LedgerFigures
        items={[
          {
            label: 'Live accounts',
            value: String(live.length),
            hint: live.find((row) => row.is_default)
              ? `Default: ${live.find((row) => row.is_default)!.name}`
              : 'No default account — a clerk must pick one every time.',
            tone: live.some((row) => row.is_default) ? 'default' : 'warning',
          },
          {
            label: 'Merchant accounts',
            value: String(liveGateways.length),
            // Not a fault. A school collecting at a counter has none and its
            // mapping still binds every receipt it writes.
            hint:
              liveGateways.length === 0
                ? 'Counter collection only — no online payment.'
                : 'Switched on and able to take money.',
          },
          {
            label: 'Direct settlement',
            value: String(
              destinations.filter((row) => row.isActive && row.status === 'active').length,
            ),
            /*
             * Worth a tile of its own because it changes what "mapped" MEANS.
             *
             * With no linked account, mapping a fee to the transport account
             * decides what the receipt says and where the counter deposits — the
             * online money still lands in the merchant account and is settled on
             * from there. With one, the money is paid into that bank directly.
             * Same mapping, two different journeys, and only this tile says
             * which one this school is on.
             */
            hint:
              destinations.length === 0
                ? 'Online money lands in the merchant account and is settled on from there.'
                : 'Bank accounts paid into directly by the gateway, rather than through the merchant account.',
          },
          {
            label: 'Mappings',
            value: String(spread.live),
            hint: spread.catchAll
              ? 'Including a catch-all for everything else.'
              : spread.live === 0
                ? 'Every fee settles into the school default.'
                : 'Whatever these miss falls to the school default.',
          },
          {
            label: 'Faults',
            value: String(faults.length),
            hint:
              blocking > 0
                ? `${blocking} must be fixed before money moves.`
                : faults.length > 0
                  ? 'Check these notes before you compare the records with the bank. Payments can still go through.'
                  : 'Nothing would misroute money.',
            tone: blocking > 0 ? 'danger' : faults.length > 0 ? 'warning' : 'success',
          },
        ]}
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="min-w-0 space-y-4">
          <Band
            step={1}
            icon={<Landmark className="size-4" aria-hidden />}
            title="The accounts"
            hint="Every account the school banks fee money into. A receipt names one, and a mapping below can only point at one that exists here."
          />

          <LedgerSheet
            caption="Bank accounts"
            note="The default is the account a receipt names when the clerk does not choose one. Retiring an account keeps it on the receipts already printed with it. A ticked chip in the gateway column means the online path can pay that account today. Merchant is the merchant account's own settlement bank. Linked is a linked account attached to it."
            aside={
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                {live.length} live
              </span>
            }
          >
            {/* The gateways and destinations go in so a row can say what the
                bank IS to the payment path — merchant account, linked account,
                or a bank only counter money reaches. Without them the table
                lists four indistinguishable accounts and the mapping below
                looks like it decides something it does not. */}
            <BankingManager
              accounts={accounts}
              gateways={gateways}
              destinations={destinations}
              canEdit={canEdit}
            />
          </LedgerSheet>

          <Band
            step={2}
            icon={<RouteIcon className="size-4" aria-hidden />}
            title="Map fees to an account"
            hint={`Pick the account, then tick what must reach it. Mapped so far: ${spread.classes.mapped} of ${spread.classes.total} classes, ${spread.heads.mapped} of ${spread.heads.total} fee heads, ${spread.instalments.mapped} of ${spread.instalments.total} instalments. Anything unmapped falls to the school default.`}
          />

          {/* The builder is how a mapping is MADE: pick the account, tick the
              fees. The list below is how it is READ back — grouped by
              destination, with the odd combinations the tree does not render
              (a rule naming a specific merchant account, say) still visible and
              still editable. Two views of one table, in the order a bursar
              needs them. */}
          <BankMapBuilder
            accounts={mappable}
            gateways={gateways}
            routes={routes}
            classes={classes}
            heads={heads}
            instalments={instalments}
            sessionId={sessionId}
            canEdit={canEdit}
          />

          {/* Collapsed by default now that the builder above is how a mapping
              gets made. This is the read-back — grouped by destination, and the
              only place a rule can be given a specific merchant account, an
              order number or a note. Worth having; not worth a screen of height
              every time somebody opens the page. */}
          <details className="group rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] [&[open]]:pb-4">
            <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3">
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                aria-hidden
              />
              <ListTree className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Every rule, as it will be read</span>
                <span className="block text-xs text-muted-foreground">
                  {spread.live === 0
                    ? 'Nothing mapped yet'
                    : `${spread.live} ${spread.live === 1 ? 'rule' : 'rules'}, grouped by the account each feeds`}
                </span>
              </span>
            </summary>

            <div className="px-4">
              <BankRouteMap
                routes={routes}
                gateways={gateways}
                accounts={mappable}
                classes={classes}
                heads={heads}
                instalments={instalments}
                sessionId={sessionId}
                canEdit={canEdit}
              />
            </div>
          </details>
        </div>

        {/* `top-20`, not `top-6`: the app header is `sticky top-0 z-40` and
            3.5rem tall, so a panel stuck any higher slides under it. Sticky only
            from xl, where there are genuinely two columns. */}
        <aside className="xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto xl:pe-1">
          <SettlementCheck
            routes={routes}
            gateways={gateways}
            accounts={mappable}
            destinations={destinations}
            classes={classes}
            heads={heads}
            instalments={instalments}
          />
        </aside>
      </div>
    </div>
  );
}

/** A numbered heading, so a long page reads as two parts and not one list. */
function Band({
  step,
  icon,
  title,
  hint,
}: {
  step: number;
  icon: React.ReactNode;
  title: string;
  hint: string;
}) {
  return (
    <div className="pt-2 first:pt-0">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <span className="flex size-6 items-center justify-center rounded-full border border-border bg-muted text-[0.7rem] font-semibold text-muted-foreground">
          {step}
        </span>
        <span className="text-muted-foreground">{icon}</span>
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}
