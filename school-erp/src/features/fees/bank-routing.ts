/**
 * Which bank a fee lands in — the rule, written once.
 *
 * ── Why this is a module and not just SQL ──────────────────────────────────
 * `resolve_payment_route` is the authority: it is what runs when a parent
 * presses pay, and its answer is what gets stamped on the order. But a bursar
 * cutting the mapping needs to see the consequence of a rule BEFORE saving it,
 * and a round trip per keystroke is not that. So the precedence is restated
 * here, deliberately, as a pure function — and the screen that uses it offers a
 * "confirm" button that asks the database the same question, so the two can be
 * held against each other rather than trusted.
 *
 * Anything changed here must be changed in migration 0130's resolver too. The
 * settlement check on the banking screen is what makes a drift between them
 * visible instead of silent.
 */

/** The three things a rule may pin down. Null on any of them means "any". */
export interface RouteScope {
  classId: string | null;
  feeTypeId: string | null;
  installmentId: string | null;
}

/** One mapping rule, as the screen holds it. */
export interface BankRoute extends RouteScope {
  id: string;
  /**
   * Which merchant account takes it online. Null since 0268 — a rule may name
   * only a bank, and for a school with no gateway that is the only useful shape
   * a rule has.
   */
  gatewayId: string | null;
  /** Where it belongs. Null means "whatever the gateway settles into". */
  bankAccountId: string | null;
  sortOrder: number;
  note: string | null;
  createdAt: string;
}

/** A merchant account, as `payment_gateway_options` returns it. */
export interface Gateway {
  id: string;
  name: string;
  provider: string;
  isActive: boolean;
  /** The account this gateway settles into when no route overrides it. */
  bankAccountId: string | null;
}

/**
 * A settlement destination under a merchant account — see migration 0310.
 *
 * The mapping never names one of these: it names a BANK, and the destination is
 * whatever the operator attached to that bank. That indirection is the point —
 * a bursar maps fees in the vocabulary of the school's own accounts — but it
 * means the consequence of a broken destination is invisible from the mapping
 * table, which is why `auditRouting` reports it.
 */
export interface Destination {
  id: string;
  gatewayId: string;
  bankAccountId: string;
  name: string;
  status: 'pending' | 'active' | 'suspended';
  isActive: boolean;
}

/** A bank account, as the mapping needs it — the full row is only the table's. */
export interface BankAccount {
  id: string;
  name: string;
  isDefault: boolean;
  isActive: boolean;
  archivedAt: string | null;
}

export interface Named {
  id: string;
  name: string;
}

/** An instalment, with the plan it belongs to — two plans may both have "Term 1". */
export interface Instalment extends Named {
  planName: string;
  /** A retired plan bills nobody, but a live rule may still point at it. */
  planArchived: boolean;
  seq: number;
}

/**
 * How many of the three columns a rule pins down.
 *
 * This is the whole precedence rule: more beats fewer. It is counted rather
 * than ranked because the three scopes are not ordered against each other — a
 * class-scoped rule and a head-scoped rule are equally specific, and the tie is
 * broken by the order number the school set, not by an opinion of this code.
 */
export function specificity(scope: RouteScope): number {
  return (
    (scope.classId ? 1 : 0) + (scope.feeTypeId ? 1 : 0) + (scope.installmentId ? 1 : 0)
  );
}

/** What is being banked: one billable line, as much of it as routing cares about. */
export interface RouteAsk {
  classId: string | null;
  feeTypeId: string | null;
  installmentId: string | null;
}

/** A set column must match; a null one matches anything. */
function covers(route: RouteScope, ask: RouteAsk): boolean {
  return (
    (route.classId === null || route.classId === ask.classId) &&
    (route.feeTypeId === null || route.feeTypeId === ask.feeTypeId) &&
    (route.installmentId === null || route.installmentId === ask.installmentId)
  );
}

/**
 * The rule that wins, or null when nothing matches.
 *
 * `liveGatewayIds` is not an optimisation: the resolver requires a NAMED
 * gateway to be live, so a rule pointing at a switched-off merchant account
 * routes nothing. Leaving it out here would show a bursar a settlement that will
 * not happen. A rule naming no gateway is always eligible — it is a decision
 * about a bank, and no merchant account it never mentioned can disqualify it.
 */
export function resolveRoute(
  routes: BankRoute[],
  ask: RouteAsk,
  liveGatewayIds: ReadonlySet<string>,
): BankRoute | null {
  const candidates = routes
    .filter((route) => route.gatewayId === null || liveGatewayIds.has(route.gatewayId))
    .filter((route) => covers(route, ask));

  if (candidates.length === 0) return null;

  // Sorted exactly as the resolver orders: specificity desc, then the school's
  // order number, then age. `created_at` last so the answer is stable when two
  // rules are otherwise identical.
  return [...candidates].sort(
    (a, b) =>
      specificity(b) - specificity(a) ||
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt),
  )[0];
}

/** Where a resolved rule actually settles: its own bank, else its gateway's. */
export function bankFor(route: BankRoute, gateways: Gateway[]): string | null {
  if (route.bankAccountId) return route.bankAccountId;
  if (!route.gatewayId) return null;
  return gateways.find((g) => g.id === route.gatewayId)?.bankAccountId ?? null;
}

/**
 * What happens to a line, rule or no rule.
 *
 * The fallback is not "nothing": `resolveGateway` takes the first live gateway
 * in `sort_order` and settles into whatever bank THAT names. So a school with
 * no mapping at all still banks its money somewhere, and this says where —
 * which is the question a bursar is really asking when they open this screen.
 */
export interface Settlement {
  /** The rule that decided it, or null when the school default caught the line. */
  route: BankRoute | null;
  gateway: Gateway | null;
  bankAccountId: string | null;
  reason: 'route' | 'default' | 'none';
}

export function settle(
  ask: RouteAsk,
  routes: BankRoute[],
  gateways: Gateway[],
  /** The school's default account — where the counter deposits when nothing else says. */
  accounts: BankAccount[] = [],
): Settlement {
  const live = gateways.filter((row) => row.isActive);
  const liveIds = new Set(live.map((row) => row.id));
  const houseAccount =
    accounts.find((row) => row.isDefault && row.isActive && row.archivedAt === null) ?? null;

  const route = resolveRoute(routes, ask, liveIds);
  if (route) {
    /*
     * A rule naming no gateway still settles somewhere.
     *
     * Online it borrows the school's default merchant account — there has to be
     * one for money to move at all — but the BANK stays the rule's, which is the
     * decision the school actually took. At the counter the gateway is
     * irrelevant and the bank is the whole answer.
     */
    const gateway = route.gatewayId
      ? (live.find((row) => row.id === route.gatewayId) ?? null)
      : (live[0] ?? null);

    return {
      route,
      gateway,
      bankAccountId: route.bankAccountId ?? (route.gatewayId ? gateway?.bankAccountId : null) ?? null,
      reason: 'route',
    };
  }

  /*
   * Nothing mapped. Two different defaults apply, and which one matters depends
   * on how the money arrives.
   *
   * Online, `resolveGateway` takes the first live merchant account in
   * `sort_order` — `payment_gateway_options` already returns them in that order
   * — and settles into whatever bank IT names. At the counter there is no
   * gateway in the story at all, and the fallback is the school's default
   * account. So the bank named here is the gateway's if there is one, and the
   * house account otherwise, which is the honest answer to "where would this
   * end up" in both cases.
   */
  const fallback = live[0] ?? null;
  const bankAccountId = fallback?.bankAccountId ?? houseAccount?.id ?? null;

  if (!fallback && !houseAccount) {
    return { route: null, gateway: null, bankAccountId: null, reason: 'none' };
  }

  return { route: null, gateway: fallback, bankAccountId, reason: 'default' };
}

/* -------------------------------------------------------------------------- */
/* What is wrong with the mapping                                             */
/* -------------------------------------------------------------------------- */

export type FaultLevel = 'danger' | 'warning' | 'info';

export interface Fault {
  id: string;
  level: FaultLevel;
  title: string;
  detail: string;
}

/**
 * Everything that would send money somewhere the school did not mean.
 *
 * ── Why this is a list of faults and not a score ───────────────────────────
 * "Mapping 80% complete" tells a bursar nothing they can act on. Every entry
 * here names a rule or an account and says what will happen to real money if it
 * is left alone, because that is the only form of this information anybody has
 * ever fixed anything from.
 */
export function auditRouting({
  routes,
  gateways,
  accounts,
  destinations = [],
  heads,
}: {
  routes: BankRoute[];
  gateways: Gateway[];
  accounts: BankAccount[];
  /** Optional: a school running no linked accounts has none, and that is fine. */
  destinations?: Destination[];
  /**
   * The school's fee heads, so the audit can name the ones nothing points at.
   *
   * Required, not optional, for the reason `SettlementCheck.destinations`
   * spells out: this audit is computed twice on one screen — once for the
   * Faults tile and once for the rail that lists them — and an optional
   * argument is how those two drift. It drifted within minutes of this being
   * written: the tile counted the unmapped heads and the rail beneath it said
   * nothing would send money anywhere the school had not stated. A screen whose
   * summary and whose detail disagree is worse than either alone. Required
   * means the compiler catches the next caller that forgets.
   *
   * A school with no heads at all passes an empty array and gets no fault,
   * which is correct — there is nothing to map.
   */
  heads: Named[];
}): Fault[] {
  const faults: Fault[] = [];
  const live = gateways.filter((row) => row.isActive);
  const gatewayById = new Map(gateways.map((row) => [row.id, row]));
  const accountById = new Map(accounts.map((row) => [row.id, row]));

  /*
   * No merchant account is not a fault.
   *
   * It used to be reported as one, from before 0268, when a mapping could only
   * point at a gateway and a school without one could configure nothing. Now a
   * rule can name a bank alone and bind the counter, which is how most schools
   * on this system actually take money. So this is a note about what is
   * switched off, not a problem to fix — and it is only worth saying at all if
   * somebody has written a mapping that expects a gateway.
   */
  if (live.length === 0 && routes.some((route) => route.gatewayId !== null)) {
    faults.push({
      id: 'no-gateway',
      level: 'warning',
      title: 'No merchant account is switched on',
      detail:
        'Nothing can be collected online, so the rules below that name one bind the counter only. Ask your platform administrator to add or enable a gateway.',
    });
  }

  for (const route of routes) {
    const gateway = route.gatewayId ? gatewayById.get(route.gatewayId) : null;

    // Only a NAMED gateway can be dead. A bank-only rule mentions none.
    if (route.gatewayId && (!gateway || !gateway.isActive)) {
      faults.push({
        id: `dead-gateway:${route.id}`,
        level: 'danger',
        title: 'A rule points at a merchant account that is switched off',
        detail:
          'It routes nothing. Every line it was meant to catch falls to the school default instead, which may be a different bank.',
      });
      continue;
    }

    const bank = route.bankAccountId ?? gateway?.bankAccountId ?? null;
    if (!bank) {
      faults.push({
        id: `no-bank:${route.id}`,
        level: 'danger',
        title: `“${gateway?.name ?? 'A rule'}” settles into no named account`,
        detail:
          'Neither the rule nor the merchant account names a bank, so the receipt this payment produces will not say where the money went. Name a bank on the rule, or on the gateway.',
      });
      continue;
    }

    const account = accountById.get(bank);
    if (!account) continue;
    if (account.archivedAt !== null || !account.isActive) {
      faults.push({
        id: `dead-bank:${route.id}`,
        level: 'danger',
        title: `Money is routed into “${account.name}”, which is retired`,
        detail:
          'Receipts will name an account the school no longer banks into. Point the rule at a live account.',
      });
    }
  }

  /*
   * A mapped bank whose settlement destination cannot take the money.
   *
   * ── Why this cannot be seen from the table above ───────────────────────────
   * Everything else in this audit is checkable by reading the mapping: a rule
   * names a dead gateway, a rule names a retired bank. This one is not. The rule
   * is perfect, the bank is live, and the money still does not arrive — because
   * the destination the operator attached to that bank in the master console is
   * switched off, or the gateway has not finished activating it. A bursar has no
   * way to reach that screen and no way to know it exists.
   *
   * What actually happens is a REFUSAL, not a misdirection —
   * `attachLinkedAccount` will not settle mapped money into the merchant account
   * behind the school's back. So this is reported at `danger`: nothing is lost,
   * but every online payment for those fees stops until somebody fixes it, and
   * the person who can fix it is not the person reading this screen.
   *
   * Reported once per bank rather than once per rule. A school with twenty
   * instalments mapped to one account does not have twenty problems.
   */
  if (destinations.length > 0) {
    const destinationsByBank = new Map<string, Destination[]>();
    for (const destination of destinations) {
      destinationsByBank.set(destination.bankAccountId, [
        ...(destinationsByBank.get(destination.bankAccountId) ?? []),
        destination,
      ]);
    }

    const mappedBanks = new Set<string>();
    for (const route of routes) {
      const gateway = route.gatewayId ? gatewayById.get(route.gatewayId) : live[0];
      const bank = route.bankAccountId ?? gateway?.bankAccountId ?? null;
      if (bank) mappedBanks.add(bank);
    }

    for (const bankId of mappedBanks) {
      const account = accountById.get(bankId);
      const attached = destinationsByBank.get(bankId) ?? [];

      /*
       * No destination at all, on a school that uses them elsewhere.
       *
       * Not a fault — a school may deliberately settle most fees into the
       * merchant account and split only the bus money — but worth saying,
       * because the alternative reading is "I mapped it and it went to the wrong
       * place", and the difference between those two is invisible otherwise.
       */
      if (attached.length === 0) {
        faults.push({
          id: `no-destination:${bankId}`,
          level: 'info',
          title: `“${account?.name ?? 'An account'}” has no linked settlement account`,
          detail:
            'Fees mapped to it are collected into the school\u2019s main merchant account and settled from there, rather than paid directly into this bank. That is fine if it is intended \u2014 ask the operator for a linked account if it is not.',
        });
        continue;
      }

      if (attached.some((row) => row.isActive && row.status === 'active')) continue;

      const broken = attached[0];
      faults.push({
        id: `dead-destination:${bankId}`,
        level: 'danger',
        title: `“${account?.name ?? 'An account'}” settles through an account that cannot take money`,
        detail: broken.isActive
          ? `The gateway has not activated “${broken.name}” yet (${broken.status}), so online payments for every fee mapped to this bank are refused rather than settled somewhere else. The platform operator has to finish it at the gateway.`
          : `“${broken.name}” is switched off, so online payments for every fee mapped to this bank are refused. Ask the platform operator to switch it on, or map these fees to another account.`,
      });
    }
  }

  /*
   * Two live rules, one gateway, two banks.
   *
   * This is the one fault a reader cannot see by looking at the table. One
   * gateway order settles into ONE bank, and `resolveGatewayForLines` takes the
   * bank of whichever matched rule it saw first when a parent pays several
   * heads at once — so a payment covering both rules banks arbitrarily. Naming
   * it here is the difference between a reconciliation that adds up and one
   * that does not.
   */
  const banksPerGateway = new Map<string, Set<string>>();
  for (const route of routes) {
    // A bank-only rule borrows the school's first live merchant account online,
    // so it lands in the same transaction as every other rule that does.
    const gateway = route.gatewayId ? gatewayById.get(route.gatewayId) : live[0];
    if (!gateway?.isActive) continue;
    const bank = route.bankAccountId ?? gateway.bankAccountId;
    if (!bank) continue;
    const seen = banksPerGateway.get(gateway.id) ?? new Set<string>();
    seen.add(bank);
    banksPerGateway.set(gateway.id, seen);
  }

  for (const [gatewayId, banks] of banksPerGateway) {
    if (banks.size < 2) continue;
    const gateway = gatewayById.get(gatewayId);
    const names = [...banks].map((id) => accountById.get(id)?.name ?? 'an unknown account');
    faults.push({
      id: `split-bank:${gatewayId}`,
      level: 'warning',
      title: `“${gateway?.name ?? 'A merchant account'}” is mapped to ${banks.size} banks`,
      detail: `One transaction settles into one account, so a family paying heads from two of ${names.join(' / ')} together is refused and asked to pay them separately. Money never lands in the wrong account — the payment is refused rather than misdirected. Give each bank its own linked settlement account under this merchant, or map these heads to one bank.`,
    });
  }

  const hasDefaultRule = routes.some(
    (route) =>
      specificity(route) === 0 &&
      (route.gatewayId === null || gatewayById.get(route.gatewayId)?.isActive),
  );
  if (!hasDefaultRule && (live.length > 1 || routes.length > 0)) {
    const lands =
      live[0]?.name ??
      accounts.find((row) => row.isDefault && row.isActive)?.name ??
      'no named account';
    faults.push({
      id: 'no-catch-all',
      level: 'warning',
      title: 'Nothing catches the fees no rule covers',
      detail: `Unmapped fees go to “${lands}” by default rather than by decision. Add a rule with every scope left on Any to state it on purpose.`,
    });
  }

  const routedBanks = new Set(
    routes.flatMap((route) => {
      const gateway = route.gatewayId ? gatewayById.get(route.gatewayId) : null;
      if (route.gatewayId && !gateway?.isActive) return [];
      const bank = route.bankAccountId ?? gateway?.bankAccountId ?? null;
      return bank ? [bank] : [];
    }),
  );
  for (const gateway of live) if (gateway.bankAccountId) routedBanks.add(gateway.bankAccountId);
  // The default account takes everything nobody mapped, so it is never orphaned.
  const house = accounts.find((row) => row.isDefault && row.isActive);
  if (house) routedBanks.add(house.id);

  const unreachable = accounts.filter(
    (account) => account.isActive && account.archivedAt === null && !routedBanks.has(account.id),
  );
  if (unreachable.length > 0) {
    faults.push({
      id: 'unreachable-banks',
      level: 'info',
      title: `${unreachable.length} account${unreachable.length === 1 ? '' : 's'} nothing is mapped to`,
      detail: `${unreachable.map((row) => row.name).join(', ')} — no rule points at ${unreachable.length === 1 ? 'it' : 'them'} and ${unreachable.length === 1 ? 'it is' : 'they are'} not the school default, so no fee settles there unless a clerk picks ${unreachable.length === 1 ? 'it' : 'one'} by hand.`,
    });
  }

  /*
   * The heads nothing points at — the fault a bursar setting up online payment
   * actually needs, and the one this audit could not state.
   *
   * Everything else here is about rules that exist and misbehave. This is about
   * a rule that was never written: a head with no route falls to the school
   * default, which is correct behaviour and is very often not what the school
   * meant. Transport money landing in the main account is not an error any
   * screen can detect — it is only visible as a list of the heads nobody made
   * a decision about.
   *
   * It matters most for ONLINE payment, where nobody is standing at a window
   * to notice. `resolveGatewayForLines` resolves each line and takes the
   * school default for the unmatched ones, so an unmapped head silently
   * settles into whatever account the default gateway banks into — and a
   * basket mixing an unmapped head with a mapped one is refused outright,
   * which a parent meets as "these heads are routed to different payment
   * accounts".
   *
   * Two levels, because the two states are genuinely different: with a
   * catch-all rule the school has STATED where the remainder goes, so this is
   * a note; without one it is falling through by default, and that is worth a
   * warning.
   */
  const catchAll = live.length >= 0 && routes.some((route) => specificity(route) === 0);
  if (heads.length > 0) {
    const named = new Set(
      routes
        .filter((route) => route.gatewayId === null || gatewayById.get(route.gatewayId)?.isActive)
        .map((route) => route.feeTypeId)
        .filter((id): id is string => id !== null),
    );
    const unmapped = heads.filter((head) => !named.has(head.id));

    if (unmapped.length > 0) {
      const lands =
        accounts.find((row) => row.isDefault && row.isActive)?.name ?? 'the school default account';
      /* Six names then a count. A school with thirty heads and no mapping gets
         a paragraph nobody reads; six is enough to recognise the kind of head
         being missed and decide whether it matters. */
      const list = unmapped.slice(0, 6).map((head) => head.name).join(', ');

      faults.push({
        id: 'unmapped-heads',
        level: catchAll ? 'info' : 'warning',
        title: `${unmapped.length} fee type${unmapped.length === 1 ? '' : 's'} no rule names`,
        detail:
          `${list}${unmapped.length > 6 ? ` and ${unmapped.length - 6} more` : ''} — ` +
          `${unmapped.length === 1 ? 'it settles' : 'they settle'} into “${lands}”` +
          `${catchAll ? ' through the catch-all rule' : ' by default, because no rule covers ' + (unmapped.length === 1 ? 'it' : 'them')}. ` +
          'An online payment that mixes one of these with a mapped head is refused rather than split. So add a rule for every head the school takes money for.',
      });
    }
  }

  return faults;
}

/**
 * How much of the school the mapping actually speaks for.
 *
 * Counted per scope rather than as a grid: a school with 12 classes, 9 heads
 * and 4 instalments has 432 combinations and no bursar reads a 432-cell map.
 * What they need to know is which heads and classes somebody has taken a
 * decision about, and that everything else has a stated home.
 */
export function coverage({
  routes,
  gateways,
  classes,
  heads,
  instalments,
}: {
  routes: BankRoute[];
  gateways: Gateway[];
  classes: Named[];
  heads: Named[];
  instalments: Named[];
}) {
  const liveIds = new Set(gateways.filter((row) => row.isActive).map((row) => row.id));
  const live = routes.filter(
    (route) => route.gatewayId === null || liveIds.has(route.gatewayId),
  );

  const pinned = (pick: (route: BankRoute) => string | null) =>
    new Set(live.map(pick).filter((value): value is string => value !== null));

  return {
    live: live.length,
    retiredByGateway: routes.length - live.length,
    classes: { mapped: pinned((r) => r.classId).size, total: classes.length },
    heads: { mapped: pinned((r) => r.feeTypeId).size, total: heads.length },
    instalments: { mapped: pinned((r) => r.installmentId).size, total: instalments.length },
    catchAll: live.some((route) => specificity(route) === 0),
  };
}
