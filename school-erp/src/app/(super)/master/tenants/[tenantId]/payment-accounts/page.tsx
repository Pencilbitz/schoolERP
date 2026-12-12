import { notFound } from 'next/navigation';

import { PAYMENT_PROVIDERS } from '@/features/integrations/schema';
import { can } from '@/features/platform/permissions';
import { getTenant } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { adapterFor, implementedProviders } from '@/lib/payments/gateway';
import { createClient } from '@/lib/supabase/server';
import type { Json, PaymentGatewayRow, PaymentLinkedAccountRow } from '@/types/database';

import {
  LinkedAccountsManager,
  type LinkedAccount,
  type MerchantOption,
} from './linked-accounts-manager';
import { PaymentAccountsManager, type GatewayAccount } from './payment-accounts-manager';
import { TenantBanksManager, type TenantBank } from './tenant-banks-manager';

/**
 * Every merchant account one school collects through.
 *
 * ── Why this is here and not in the school ─────────────────────────────────
 * It was `/settings/payment-accounts`, and it moved for the same reason the
 * integrations screen did: 0146 made these rows operator-only. Leaving the page
 * in the tenant app would have been worse than removing it — it would have
 * rendered, listed nothing, and failed on save with a raw policy error naming
 * no field, which reads as a bug rather than as a decision.
 *
 * Deciding WHICH fees come through which account did NOT move. That is Fees →
 * Payment routing, still the school's own screen, which names these accounts
 * through `payment_gateway_options` and has never seen a secret.
 */
export default async function TenantPaymentAccountsPage({
  params,
}: PageProps<'/master/tenants/[tenantId]/payment-accounts'>) {
  const operator = await requireModule('integrations', 'view');
  const { tenantId } = await params;

  const tenant = await getTenant(tenantId);
  if (!tenant) notFound();

  const supabase = await createClient();

  const [{ data: gatewayData }, { data: bankData }, { data: linkedData }] = await Promise.all([
    supabase
      .from('payment_gateways')
      .select('*')
      .eq('school_id', tenantId)
      .is('archived_at', null)
      .order('sort_order')
      .order('name'),
    /*
     * Through the definer function, not the table — see 0311.
     *
     * `bank_accounts_select` requires `school_id = current_school_id()`, and an
     * operator has no school. Reading the table here returned an empty list for
     * every tenant, which is why this screen used to render "Settles into" as an
     * em-dash on accounts that named a bank perfectly well. Filtering to live
     * accounts happens below rather than in the query, because the function
     * returns the whole set and a linked account attached to an account somebody
     * later retired still has to be nameable.
     */
    supabase.rpc('tenant_bank_accounts', { p_school: tenantId }),
    supabase
      .from('payment_linked_accounts')
      .select('*')
      .eq('school_id', tenantId)
      .is('archived_at', null)
      .order('name'),
  ]);

  const bankRows = (bankData ?? []) as {
    id: string;
    name: string;
    account_number: string | null;
    ifsc: string | null;
    is_default: boolean;
    is_active: boolean;
    archived_at: string | null;
  }[];

  /* Live accounts only, for the two pickers. A retired one cannot be newly
     mapped, though a row that already names it still resolves its name. */
  const banks = bankRows
    .filter((row) => row.is_active && row.archived_at === null)
    .map((row) => ({ id: row.id, name: row.name }));

  const wired = new Set(implementedProviders());

  const accounts: GatewayAccount[] = ((gatewayData ?? []) as PaymentGatewayRow[]).map((row) => {
    const config = (row.config ?? {}) as Record<string, Json | undefined>;
    const secrets = (row.secrets ?? {}) as Record<string, Json | undefined>;

    const text = (bag: Record<string, Json | undefined>, key: string) =>
      typeof bag[key] === 'string' ? (bag[key] as string) : null;

    return {
      id: row.id,
      name: row.name,
      provider: row.provider,
      mode: row.mode,
      keyId: text(config, 'key_id') ?? '',
      connection: text(config, 'connection') === 'partner' ? 'partner' : 'own',
      accountId: text(config, 'account_id'),
      displayName: text(config, 'display_name'),
      bankAccountId: row.bank_account_id,
      isActive: row.is_active,
      sortOrder: row.sort_order,
      /**
       * The NAMES of the credentials that are set, never the values.
       *
       * The same rule `readIntegrations` follows. It is what lets the form say
       * "stored — leave blank to keep" instead of rendering an empty box that
       * reads as missing configuration on an account that works perfectly.
       */
      secretsSet: Object.entries(secrets)
        .filter(([, value]) => typeof value === 'string' && value.length > 0)
        .map(([key]) => key),
      chargeable: wired.has(row.provider),
    };
  });

  /*
   * Which merchant accounts this system can actually send a split through.
   *
   * Read from the adapters rather than from a list here, so a provider that
   * gains split support gains it on this screen at the same moment. A gateway
   * with no adapter at all cannot split either, which `implementedProviders`
   * already answers — the two are combined so the badge means one thing:
   * "a payment routed to a destination under this account will work".
   */
  const canSplit = new Set(
    implementedProviders().filter((provider) => adapterFor(provider)?.splits),
  );

  const merchants: MerchantOption[] = accounts.map((row) => ({
    id: row.id,
    name: row.name,
    provider: row.provider,
    splits: canSplit.has(row.provider),
  }));

  /*
   * Which banks a live destination still pays into.
   *
   * Computed here rather than asked of the database a second time, and passed
   * down so the retire button can be disabled WITH a reason. 0313 refuses the
   * archive anyway — this is the courtesy in front of the rule, never the rule.
   */
  const receiving = new Set(
    ((linkedData ?? []) as PaymentLinkedAccountRow[])
      .filter((row) => row.is_active && row.archived_at === null)
      .map((row) => row.bank_account_id),
  );

  const tenantBanks: TenantBank[] = bankRows
    .filter((row) => row.archived_at === null)
    .map((row) => ({
      id: row.id,
      name: row.name,
      accountNumber: row.account_number,
      ifsc: row.ifsc,
      isDefault: row.is_default,
      isActive: row.is_active,
      hasDestination: receiving.has(row.id),
    }));

  const linked: LinkedAccount[] = ((linkedData ?? []) as PaymentLinkedAccountRow[]).map((row) => ({
    id: row.id,
    gatewayId: row.gateway_id,
    bankAccountId: row.bank_account_id,
    name: row.name,
    providerAccountId: row.provider_account_id,
    status: row.status,
    isActive: row.is_active,
    note: row.note,
  }));

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Payment accounts</h2>
        <p className="text-sm text-muted-foreground">
          How {tenant.name} takes money online, in the order it has to be set up: the bank accounts
          the money belongs to, the merchant account it is collected through, and the linked
          accounts that pay each bank directly instead of pooling everything in the merchant
          balance.
        </p>
      </div>

      {/*
        Banks first, and the order is the argument.

        A merchant account settles INTO a bank; a linked account IS a bank's
        gateway-side destination. Neither can be configured against an account
        that does not exist, and three of the four tenants on this installation
        have none at all — so an operator arriving to set up split settlement
        would otherwise find both sections below unusable and no way from here to
        fix it.
      */}
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Bank accounts</h2>
        {/*
          A template literal, not JSX text.

          JSX trims the leading whitespace of a text chunk that spans lines, so
          `{tenant.name} banks fee money into…` renders as "Greenwood Highbanks"
          the moment the sentence wraps. The one-line sentence below is fine and
          stays as it is — this only bites when the text continues onto another
          line.
        */}
        <p className="text-sm text-muted-foreground">
          {`The accounts ${tenant.name} banks fee money into. The school maintains these itself ` +
            'under Fees → Banking; they are editable here so an account can be set up before a ' +
            'settlement destination is attached to it.'}
        </p>
      </div>

      <TenantBanksManager
        schoolId={tenant.id}
        schoolName={tenant.name}
        banks={tenantBanks}
        canEdit={can({ role: operator.role }, 'integrations', 'edit')}
      />

      <div className="space-y-1 border-t border-border pt-6">
        <h2 className="text-lg font-semibold tracking-tight">Merchant accounts</h2>
        <p className="text-sm text-muted-foreground">
          The gateway relationships {tenant.name} collects through — one set of credentials each.
        </p>
      </div>

      <PaymentAccountsManager
        schoolId={tenant.id}
        accounts={accounts}
        banks={banks}
        providers={PAYMENT_PROVIDERS}
        canEdit={can({ role: operator.role }, 'integrations', 'edit')}
      />

      {/*
        The second half of the same decision, and the reason this page is not
        just a credentials form.

        Above: the merchant relationship — one set of keys, one onboarding.
        Below: the accounts that relationship settles INTO. A school banking in
        four places needs one of the first and four of the second, which is what
        every gateway sells and what 0310 made storable. Before it, a second bank
        account meant a second full merchant onboarding, so in practice schools
        collected everything into one account and unpicked it by hand.
      */}
      <div className="space-y-1 border-t border-border pt-6">
        <h2 className="text-lg font-semibold tracking-tight">Linked settlement accounts</h2>
        <p className="text-sm text-muted-foreground">
          Sub-accounts under a merchant account — Razorpay Route, Cashfree Easy Split, a PayU or
          Atom sub-merchant. Each one is attached to a bank account of {tenant.name}&rsquo;s, and a
          fee the school maps to that bank settles into it whole rather than into the merchant
          account.
        </p>
      </div>

      <LinkedAccountsManager
        schoolId={tenant.id}
        accounts={linked}
        merchants={merchants}
        banks={banks}
        canEdit={can({ role: operator.role }, 'integrations', 'edit')}
      />
    </div>
  );
}
