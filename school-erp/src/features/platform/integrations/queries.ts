import 'server-only';

import { cache } from 'react';

import { createAdminClient } from '@/lib/supabase/server';
import type { IntegrationKind } from '@/types/database';

/**
 * Which schools can actually send, across the whole platform.
 *
 * The per-tenant editor answers "what is this school's SMTP host". This answers
 * the question an operator asks first and cannot ask anywhere else: which of
 * the fifty schools we run has no working SMS gateway, and has therefore been
 * quietly not sending fee reminders since the day it was provisioned.
 *
 * ── Why the service role ────────────────────────────────────────────────────
 * Same boundary as `features/platform/tenants/queries.ts`: cross-tenant reads
 * are the one thing the console exists to do, and every route that calls this
 * has already been through `requireModule('integrations', 'view')`. Nothing
 * here re-checks, because it cannot see who is asking.
 *
 * ── What this does NOT return ───────────────────────────────────────────────
 * Secrets. Not the values, and not even the key names — this is a list screen
 * for fifty schools at once, and there is no version of "at a glance" that is
 * worth putting a live payment key into a table on. `readIntegrations()` is
 * where credentials are handled, one school at a time.
 */

/** The channels this screen reports on, in the order it shows them. */
export const INTEGRATION_CHANNELS = [
  { kind: 'smtp' as const, label: 'Email' },
  { kind: 'sms' as const, label: 'SMS' },
  { kind: 'whatsapp' as const, label: 'WhatsApp' },
  { kind: 'payment' as const, label: 'Payments' },
];

export type ChannelState = 'live' | 'off' | 'missing';

export interface ChannelStatus {
  kind: IntegrationKind;
  /** `missing` = never configured, `off` = configured then switched off. */
  state: ChannelState;
  provider: string | null;
  lastError: string | null;
}

export interface TenantIntegrationSummary {
  schoolId: string;
  name: string;
  code: string;
  isActive: boolean;
  channels: ChannelStatus[];
  /** Channels that are neither live nor deliberately off. Drives the sort. */
  missingCount: number;
  /** Channels reporting a delivery failure. The most urgent thing on the page. */
  failingCount: number;
}

function channel(
  kind: IntegrationKind,
  row: { provider: string; is_enabled: boolean; last_error: string | null } | undefined,
): ChannelStatus {
  if (!row) return { kind, state: 'missing', provider: null, lastError: null };
  return {
    kind,
    state: row.is_enabled ? 'live' : 'off',
    provider: row.provider,
    lastError: row.last_error,
  };
}

export const listTenantIntegrations = cache(async (): Promise<TenantIntegrationSummary[]> => {
  const supabase = createAdminClient();

  const [{ data: schools }, { data: integrations }, { data: gateways }] = await Promise.all([
    supabase.from('schools').select('id, name, code, is_active').order('name'),
    supabase
      .from('school_integrations')
      .select('school_id, kind, provider, is_enabled, last_error'),
    // Payment is not a `school_integrations` row — see 0130. A school counts as
    // having payments the moment ONE live merchant account exists, which is the
    // same test `resolveGateway` applies at the counter.
    supabase
      .from('payment_gateways')
      .select('school_id, provider, is_active')
      .is('archived_at', null),
  ]);

  const bySchool = new Map<
    string,
    Map<IntegrationKind, { provider: string; is_enabled: boolean; last_error: string | null }>
  >();

  for (const row of integrations ?? []) {
    const bucket = bySchool.get(row.school_id) ?? new Map();
    bucket.set(row.kind, {
      provider: row.provider,
      is_enabled: row.is_enabled,
      last_error: row.last_error,
    });
    bySchool.set(row.school_id, bucket);
  }

  for (const row of gateways ?? []) {
    const bucket = bySchool.get(row.school_id) ?? new Map();
    const existing = bucket.get('payment');
    // Several accounts, one row on this screen: live beats configured-but-off,
    // because a school with one working gateway can take money.
    if (!existing || (!existing.is_enabled && row.is_active)) {
      bucket.set('payment', {
        provider: row.provider,
        is_enabled: row.is_active,
        last_error: null,
      });
    }
    bySchool.set(row.school_id, bucket);
  }

  const summaries = (schools ?? []).map((school): TenantIntegrationSummary => {
    const bucket = bySchool.get(school.id);
    const channels = INTEGRATION_CHANNELS.map((c) => channel(c.kind, bucket?.get(c.kind)));

    return {
      schoolId: school.id,
      name: school.name,
      code: school.code,
      isActive: school.is_active,
      channels,
      missingCount: channels.filter((c) => c.state === 'missing').length,
      failingCount: channels.filter((c) => c.lastError !== null).length,
    };
  });

  /**
   * Worst first.
   *
   * A list of fifty schools sorted by name buries the one that cannot send
   * anything on page two. Failures outrank gaps because a failing channel is
   * one somebody configured and believes is working.
   */
  return summaries.sort(
    (a, b) =>
      b.failingCount - a.failingCount ||
      b.missingCount - a.missingCount ||
      a.name.localeCompare(b.name),
  );
});

/** Platform-wide totals for the stat strip above the table. */
export interface IntegrationCoverage {
  tenants: number;
  fullyConfigured: number;
  anyMissing: number;
  anyFailing: number;
  /** Per channel, how many schools have it live. */
  liveByChannel: { kind: IntegrationKind; label: string; live: number }[];
}

export const integrationCoverage = cache(async (): Promise<IntegrationCoverage> => {
  const rows = await listTenantIntegrations();

  return {
    tenants: rows.length,
    fullyConfigured: rows.filter((r) => r.missingCount === 0).length,
    anyMissing: rows.filter((r) => r.missingCount > 0).length,
    anyFailing: rows.filter((r) => r.failingCount > 0).length,
    liveByChannel: INTEGRATION_CHANNELS.map((c) => ({
      kind: c.kind,
      label: c.label,
      live: rows.filter((r) => r.channels.find((ch) => ch.kind === c.kind)?.state === 'live')
        .length,
    })),
  };
});
