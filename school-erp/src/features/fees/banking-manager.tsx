'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { BadgeCheck, CircleSlash, Clock, TriangleAlert } from '@/components/icon-set';
import { useMemo } from 'react';

import { Badge } from '@/components/ui/badge';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  archiveBankAccount,
  createBankAccount,
  restoreBankAccount,
  updateBankAccount,
} from '@/features/fees/actions';
import type { Destination, Gateway } from '@/features/fees/bank-routing';
import { bankAccountSchema, type BankAccountInput } from '@/features/fees/schema';
import type { BankAccountRow } from '@/types/database';

const FIELDS: ManagedField<BankAccountInput>[] = [
  { name: 'name', label: 'Account name', placeholder: 'School Current Account', required: true },
  { name: 'account_number', label: 'Account number', wide: false },
  { name: 'ifsc', label: 'IFSC', wide: false },
  { name: 'branch', label: 'Branch' },
  {
    name: 'is_default',
    label: 'Default account',
    type: 'switch',
    description: 'Pre-selected when collecting a fee.',
  },
  { name: 'is_active', label: 'Active', type: 'switch' },
];

export function BankingManager({
  accounts,
  gateways = [],
  destinations = [],
  canEdit,
}: {
  accounts: BankAccountRow[];
  /** Merchant accounts, so a row can name the one that settles into it. */
  gateways?: Gateway[];
  /** Linked accounts under those merchants — see migration 0310. */
  destinations?: Destination[];
  canEdit: boolean;
}) {
  /*
   * One pass over the two gateway-side lists, keyed by bank.
   *
   * Both are short — a school runs one or two merchant accounts and a handful of
   * linked ones — but the alternative is two filters per row, and this table is
   * rendered inside a `RecordManager` that re-renders on every keystroke of its
   * search box.
   */
  const attachments = useMemo(() => {
    const byBank = new Map<string, Attachment[]>();
    const add = (bankId: string, attachment: Attachment) =>
      byBank.set(bankId, [...(byBank.get(bankId) ?? []), attachment]);

    const gatewayName = new Map(gateways.map((row) => [row.id, row.name]));

    for (const gateway of gateways) {
      if (!gateway.bankAccountId) continue;
      add(gateway.bankAccountId, {
        key: `merchant:${gateway.id}`,
        kind: 'merchant',
        gateway: gateway.name,
        /*
         * A merchant account is "verified" here in the only sense this screen
         * can vouch for: it is switched on, so the resolver will route to it and
         * money will actually arrive. A switched-off gateway settling into this
         * bank is a sentence about the past.
         */
        verified: gateway.isActive,
        state: gateway.isActive ? 'Verified' : 'Switched off',
      });
    }

    for (const destination of destinations) {
      const live = destination.isActive && destination.status === 'active';
      add(destination.bankAccountId, {
        key: `linked:${destination.id}`,
        kind: 'linked',
        gateway: gatewayName.get(destination.gatewayId) ?? 'Merchant account',
        name: destination.name,
        verified: live,
        state: !destination.isActive
          ? 'Not in use'
          : destination.status === 'active'
            ? 'Verified'
            : destination.status === 'pending'
              ? 'Awaiting activation'
              : 'Suspended by the gateway',
        pending: destination.isActive && destination.status === 'pending',
      });
    }

    return byBank;
  }, [gateways, destinations]);

  const anyGateway = gateways.length > 0;

  /*
   * Why an attached account is read-only here.
   *
   * The operator typed these details into the gateway's dashboard next to the
   * API keys, and the gateway pays out against ITS copy. Changing the number or
   * the IFSC on this screen moves no money — it only makes the school's record
   * disagree with where settlement actually lands, and that disagreement is
   * discovered a month later by whoever cannot tie a payout to a bank. Retiring
   * one is worse still: the mapping goes on routing to it.
   *
   * The server refuses these edits too. This is the half that stops a clerk
   * filling in a dialog before being told no.
   */
  const lockedBy = (id: string): string | null => {
    const attached = attachments.get(id) ?? [];
    if (attached.length === 0) return null;

    const merchant = attached.find((row) => row.kind === 'merchant');
    return merchant
      ? `Settlement bank for the “${merchant.gateway}” merchant account — kept in step with the gateway's own record, so it is changed in the master console, not here.`
      : `Linked settlement account under “${attached[0].gateway}” — kept in step with the gateway's own record, so it is changed in the master console, not here.`;
  };

  const columns = useMemo<ColumnDef<BankAccountRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Account',
        meta: 'Account',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.branch ?? 'No branch recorded'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'account_number',
        header: 'Number',
        meta: 'Number',
        cell: ({ row }) => (
          <span className="font-mono text-sm">{row.original.account_number ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'ifsc',
        header: 'IFSC',
        meta: 'IFSC',
        cell: ({ row }) => (
          <span className="font-mono text-sm text-muted-foreground">{row.original.ifsc ?? '—'}</span>
        ),
      },
      /*
       * Which merchant account settles into this bank, and how.
       *
       * ── Why it belongs in the account table ───────────────────────────────
       * The mapping below says "Class IX transport → Transport Account". What it
       * cannot say is whether the gateway can pay that account at all: a bank is
       * either the merchant account's own settlement account, or it has a linked
       * account attached to it in the master console, or it is a bank the online
       * path cannot reach and only counter money ever lands in. Three different
       * journeys, one word — "account" — and until now nothing on the screen
       * distinguished them. The tick is the distinction: it means this bank can
       * receive gateway money today, not merely that somebody typed its name in.
       */
      {
        id: 'gateway',
        header: 'Gateway settlement',
        meta: 'Gateway settlement',
        enableSorting: false,
        cell: ({ row }) => {
          const attached = attachments.get(row.original.id) ?? [];

          if (attached.length === 0) {
            return (
              <span className="text-xs text-muted-foreground">
                {anyGateway ? 'Counter money only' : '—'}
              </span>
            );
          }

          return (
            <div className="flex flex-col items-start gap-1">
              {attached.map((attachment) => (
                <AttachmentChip key={attachment.key} attachment={attachment} />
              ))}
            </div>
          );
        },
      },
      {
        id: 'flags',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.is_default && <Badge>Default</Badge>}
            {!row.original.is_active && <Badge variant="outline">Inactive</Badge>}
          </div>
        ),
      },
    ],
    [attachments, anyGateway],
  );

  return (
    <RecordManager
      records={accounts}
      columns={columns}
      fields={FIELDS}
      schema={bankAccountSchema}
      toDefaults={(record) => ({
        name: record?.name ?? '',
        account_number: record?.account_number ?? '',
        ifsc: record?.ifsc ?? '',
        branch: record?.branch ?? '',
        is_default: record?.is_default ?? false,
        is_active: record?.is_active ?? true,
      })}
      onCreate={createBankAccount}
      onUpdate={updateBankAccount}
      onArchive={archiveBankAccount}
      onRestore={restoreBankAccount}
      isArchived={(row) => row.archived_at !== null}
      lockRecord={(row) => lockedBy(row.id)}
      describeRecord={(record) => `“${record.name}”`}
      labels={{
        singular: 'bank account',
        plural: 'bank accounts',
        emptyDescription: 'Add the accounts your school banks fee collections into.',
      }}
      canEdit={canEdit}
    />
  );
}

/** One gateway-side attachment on a bank account, ready to render. */
interface Attachment {
  key: string;
  /** The merchant account itself, or a linked account underneath one. */
  kind: 'merchant' | 'linked';
  gateway: string;
  /** The linked account's own name at the gateway; merchants have none. */
  name?: string;
  verified: boolean;
  state: string;
  pending?: boolean;
}

/**
 * The chip that says what this bank is to the gateway.
 *
 * Tone carries the answer and the icon repeats it, because a bursar reading a
 * column of these is scanning shapes rather than reading words — and because
 * tone alone is not an answer to anyone who cannot see the difference between
 * the two washes.
 */
function AttachmentChip({ attachment }: { attachment: Attachment }) {
  const Icon = attachment.verified
    ? BadgeCheck
    : attachment.pending
      ? Clock
      : attachment.kind === 'merchant'
        ? CircleSlash
        : TriangleAlert;

  return (
    <span className="flex min-w-0 max-w-40 flex-col gap-0.5">
      <Badge
        variant={attachment.verified ? 'success' : attachment.pending ? 'warning' : 'destructive'}
        title={`${attachment.gateway} — ${attachment.kind === 'merchant' ? 'merchant account' : 'linked account'} (${attachment.state})`}
      >
        <Icon aria-hidden />
        {attachment.kind === 'merchant' ? 'Merchant' : 'Linked'}
        {/* A tick is the whole message when everything is in order, and the
            column stays narrow enough to leave the row's own controls on
            screen. When it is NOT in order the reason is spelled out, because
            "not verified" is four different problems with four different
            people to chase. The screen-reader text carries what the tick says
            to anyone who cannot see it. */}
        {attachment.verified ? (
          <span className="sr-only">— verified</span>
        ) : (
          <span className="font-normal opacity-80">· {attachment.state}</span>
        )}
      </Badge>
      {/* Titled as well as truncated: the column has to stay narrow enough to
          leave the row's own controls on screen, and a linked account's name is
          the one thing here that a bursar may need to read in full when
          matching a settlement report line to a bank. */}
      <span
        className="truncate ps-0.5 text-[0.7rem] text-muted-foreground"
        title={attachment.name ? `${attachment.gateway} · ${attachment.name}` : attachment.gateway}
      >
        {attachment.name ? `${attachment.gateway} · ${attachment.name}` : attachment.gateway}
      </span>
    </span>
  );
}
