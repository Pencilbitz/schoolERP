import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type { AuditAction, AuditLogRow } from '@/types/database';

/**
 * The last few things anybody changed, for the dashboard's activity strip.
 *
 * ── Why this does not reuse `listAuditLogs` ─────────────────────────────────
 * That reader opens with `requirePage('audit_logs')`, which THROWS for a caller
 * without the grant. That is correct on the audit screen — asking for a page you
 * may not have is an error worth surfacing — and wrong here, where the feed is
 * one panel among twenty on a page most of the school opens every morning. A
 * class teacher landing on the dashboard should see it without the panel, not
 * see a stack trace instead of the dashboard.
 *
 * So the caller gates on `canView(ctx, 'audit_logs')` and this simply reads.
 * RLS is still the boundary: `audit_logs` is scoped to holders of the grant, so
 * a request that slipped past the caller's check would come back empty rather
 * than with another role's trail.
 */

export interface ActivityEntry {
  id: string;
  /** What happened, in a sentence. Falls back to the entity when unsummarised. */
  title: string;
  actor: string;
  action: AuditAction;
  at: string;
  /** The module it happened in — `fee_receipt` reads as "Fee receipt". */
  entity: string;
}

const FEED_SIZE = 8;

export async function loadRecentActivity(): Promise<ActivityEntry[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from('audit_logs')
    .select('id, actor_name, action, entity_type, entity_label, summary, created_at')
    .order('created_at', { ascending: false })
    .limit(FEED_SIZE);

  return ((data ?? []) as Pick<
    AuditLogRow,
    'id' | 'actor_name' | 'action' | 'entity_type' | 'entity_label' | 'summary' | 'created_at'
  >[]).map((row) => ({
    id: row.id,
    // Three fallbacks deep on purpose. `summary` is written by the action that
    // logged the row and is the only one phrased for a reader; `entity_label`
    // names the record; the entity type alone at least says which module moved.
    // A blank line in a feed reads as a rendering fault rather than as a row
    // whose author did not fill something in.
    title: row.summary?.trim() || row.entity_label?.trim() || humanise(row.entity_type),
    actor: row.actor_name?.trim() || 'System',
    action: row.action,
    at: row.created_at,
    entity: humanise(row.entity_type),
  }));
}

function humanise(value: string): string {
  return value.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}
