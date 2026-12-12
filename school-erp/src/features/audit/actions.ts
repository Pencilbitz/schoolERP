'use server';

import { revalidatePath } from 'next/cache';

import { failed, ok, type ActionResult } from '@/lib/actions/result';
import { recordActivity, touchDevice } from '@/lib/audit';
import { requirePage, requireSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { toCsv } from '@/lib/csv';
import { formatDateTime } from '@/lib/format';
import {
  auditDigest,
  AUDIT_EXPORT_LIMIT,
  type AuditFilters,
} from '@/features/audit/queries';
import { AUDIT_ACTION_LABELS, AUDIT_MODULE_LABELS, auditModule, auditTypeLabel, auditSeverity, SEVERITY_LABELS } from '@/features/audit/catalogue';

/**
 * Device and session management.
 *
 * Supabase owns the refresh tokens; `user_devices` is the human-readable mirror
 * the UI renders. Revoking marks the row — the device is signed out the next
 * time it presents itself, and the middleware checks the flag on each request.
 */

export async function revokeDevice(deviceRowId: string): Promise<ActionResult<null>> {
  try {
    await requireSession();
    const supabase = await createClient();

    // The RPC re-checks ownership: your own device, or any in your tenant if
    // you are an admin.
    const { error } = await supabase.rpc('revoke_device', { p_device_row_id: deviceRowId });
    if (error) return failed(error, { action: 'revokeDevice' });

    await recordActivity({
      action: 'logout',
      detail: 'Device revoked',
      meta: { device_row_id: deviceRowId },
    });

    revalidatePath('/settings/security');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'revokeDevice' });
  }
}

/**
 * Register the current browser.
 *
 * Called once from the client after sign-in with an id minted into
 * localStorage, so the device list shows "Chrome on macOS" rather than a row
 * per session.
 */
export async function registerDevice(deviceId: string): Promise<ActionResult<null>> {
  try {
    await requireSession();
    await touchDevice(deviceId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'registerDevice' });
  }
}

/**
 * Sign every other device out, leaving the caller signed in.
 *
 * The "I think someone has my password" button.
 */
export async function revokeOtherDevices(currentDeviceId: string): Promise<ActionResult<number>> {
  try {
    const session = await requireSession();
    const supabase = await createClient();

    const { data: devices } = await supabase
      .from('user_devices')
      .select('id, device_id')
      .eq('user_id', session.userId)
      .is('revoked_at', null);

    const others = (devices ?? []).filter((d) => d.device_id !== currentDeviceId);

    for (const device of others) {
      const { error } = await supabase.rpc('revoke_device', { p_device_row_id: device.id });
      if (error) return failed(error, { action: 'others' });
    }

    await recordActivity({
      action: 'logout',
      detail: 'All other devices signed out',
      meta: { count: others.length },
    });

    revalidatePath('/settings/security');
    return ok(others.length);
  } catch (error) {
    return failed(error, { action: 'others' });
  }
}

/**
 * The filtered trail as a spreadsheet.
 *
 * ── Why a server action rather than the rows already on screen ────────────
 * `lib/csv`'s own note says to export what the page is holding, because asking
 * the server again can produce a file that disagrees with the screen. That is
 * right for a list the page holds WHOLE. This one is paged — the screen holds
 * fifty of nine hundred matching rows — and a button that quietly exported
 * page 3 of 18 would be the worse disagreement by far.
 *
 * So the filters go back and the whole match comes out, capped, with the cap
 * reported rather than swallowed. The export is itself recorded: who took a
 * copy of the audit trail is exactly the sort of thing an audit trail is for.
 */
export async function exportAuditCsv(
  filters: AuditFilters,
): Promise<ActionResult<{ csv: string; rows: number; capped: boolean }>> {
  try {
    await requirePage('audit_logs');

    const rows = await auditDigest(filters, AUDIT_EXPORT_LIMIT);

    const csv = toCsv(
      ['When', 'Module', 'Record type', 'Record', 'Action', 'Significance', 'Who', 'Role', 'What was recorded'],
      rows.map((row) => [
        formatDateTime(row.created_at),
        AUDIT_MODULE_LABELS[auditModule(row.entity_type)],
        auditTypeLabel(row.entity_type),
        row.entity_label ?? '',
        AUDIT_ACTION_LABELS[row.action],
        SEVERITY_LABELS[auditSeverity(row.entity_type, row.action)],
        row.actor_name ?? 'System',
        row.actor_role ?? '',
        row.summary ?? '',
      ]),
    );

    await recordActivity({
      action: 'export',
      pageKey: 'audit_logs',
      detail: `Audit trail exported — ${rows.length} rows`,
      meta: { ...filters, rows: rows.length },
    });

    return ok({ csv, rows: rows.length, capped: rows.length >= AUDIT_EXPORT_LIMIT });
  } catch (error) {
    return failed(error, { action: 'exportAuditCsv' });
  }
}
