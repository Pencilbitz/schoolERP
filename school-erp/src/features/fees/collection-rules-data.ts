import 'server-only';

import { parseApprovalSettings, type ApprovalSettings } from '@/features/fees/approval-policy';
import { parseCollectionRules, type CollectionRules } from '@/features/fees/collection-rules';
import {
  parseConcessionRules,
  type ConcessionRules,
} from '@/features/fees/concession-rules';
import {
  parseGeneralSettings,
  parseGlobalSettings,
  parseWalletSettings,
  type GeneralSettings,
  type GlobalSettings,
  type WalletSettings,
} from '@/features/fees/fee-policy';
import { parseTaxSettings, type TaxSettings } from '@/features/fees/tax-policy';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import { inFeeYear } from './year-scope';

/**
 * The reader, kept apart from the rules themselves.
 *
 * `collection-rules.ts` is imported by the settings form and the collect dialog
 * — both `'use client'` — for its mode list and labels. A module that pulls in
 * the Supabase server client cannot be imported from either, and marking it
 * `server-only` to be safe would break them at build time. So the shape and the
 * parsing live there, where anything may read them, and only the query lives
 * here.
 */
/**
 * The year these settings are being read for (0405).
 *
 * `fee_settings` is one row per school per academic year now, so a read that
 * names no year gets whichever row Postgres returns first the moment a school
 * has carried its fee setup into a second year. Every caller of the three
 * loaders below is a page, so the selected year is the one the rest of the
 * screen is already showing — resolving it here keeps it out of ten
 * signatures.
 */
async function selectedYear(): Promise<string | null> {
  const year = await getAcademicYear();
  return year.selected?.id ?? null;
}

export async function loadCollectionRules(schoolId: string): Promise<CollectionRules> {
  const supabase = await createClient();
  const { data } = await inFeeYear(
    supabase.from('fee_settings').select('options').eq('school_id', schoolId),
    await selectedYear(),
  ).maybeSingle();

  return parseCollectionRules(data?.options);
}

/**
 * All three tabs in one read.
 *
 * They live in one jsonb column, so fetching them separately would be three
 * round trips for one row. Anything that needs only the counter's rules keeps
 * calling `loadCollectionRules`; anything that needs to know whether the
 * counter is locked needs this.
 */
export interface FeePolicy {
  collection: CollectionRules;
  general: GeneralSettings;
  global: GlobalSettings;
  /** Who has to countersign money the school gives back or gives up. */
  approvals: ApprovalSettings;
  /** Whether the school holds money on account at all, and how much (0281). */
  wallet: WalletSettings;
  /**
   * How many concessions one student may hold, and how much of their bill may
   * be given away in total (0350).
   *
   * Read here with everything else rather than on its own, because the two
   * screens that enforce it — the counter and the assign page — already read the
   * whole policy for the collection rules and the approval switches. A separate
   * loader would be a second round trip on the row they have already fetched.
   */
  concessions: ConcessionRules;
  /**
   * The school's tax rule. Lives in its own `tax` column rather than in
   * `options` — it has since 0006 — so it is selected explicitly here.
   */
  tax: TaxSettings;
}

export async function loadFeePolicy(
  schoolId: string,
  opts?: {
    /**
     * Read with the admin client rather than the caller's own.
     *
     * For the parent portal, which has authorised its child by another route
     * and holds no grant on `fee_settings`. Without it the read comes back
     * empty and `parseGlobalSettings` hands out DEFAULTS — including
     * `gateway_enabled: true` — so a school that had deliberately switched
     * online payment off would still let a family raise an order. A silent
     * default is the wrong answer to "may we charge this person".
     */
    elevated?: boolean;
    /**
     * Read the settings of this year instead of the one picked in the header.
     *
     * For a request that belongs to a year of its own: a waiver or refund for
     * a student of last year is approved under last year's switches, which is
     * the year the database guards read them from (0704). `null` is a request
     * with no year, so it is a real value and not "use the header".
     */
    sessionId?: string | null;
  },
): Promise<FeePolicy> {
  const supabase = opts?.elevated ? createAdminClient() : await createClient();
  const { data } = await inFeeYear(
    supabase.from('fee_settings').select('options, tax').eq('school_id', schoolId),
    opts?.sessionId !== undefined ? opts.sessionId : await selectedYear(),
  ).maybeSingle();

  return {
    collection: parseCollectionRules(data?.options),
    general: parseGeneralSettings(data?.options),
    global: parseGlobalSettings(data?.options),
    approvals: parseApprovalSettings(data?.options),
    wallet: parseWalletSettings(data?.options),
    concessions: parseConcessionRules(data?.options),
    tax: parseTaxSettings(data?.tax),
  };
}

/**
 * The tax rule on its own.
 *
 * Every money path needs it — the fee card, the challan, the counter, the
 * receipt — and most of them need nothing else out of `fee_settings`. Reading
 * the whole policy for one object would pull three parsers into a loader that
 * asked one question.
 *
 * A school with no `fee_settings` row at all is the state most schools are in
 * until somebody opens a settings screen, and it must resolve to tax off rather
 * than to a failure — which is exactly what `parseTaxSettings(undefined)` does.
 */
export async function loadTaxSettings(schoolId: string): Promise<TaxSettings> {
  const supabase = await createClient();
  const { data } = await inFeeYear(
    supabase.from('fee_settings').select('tax').eq('school_id', schoolId),
    await selectedYear(),
  ).maybeSingle();

  return parseTaxSettings(data?.tax);
}
