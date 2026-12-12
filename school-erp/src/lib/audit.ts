import 'server-only';

import { headers } from 'next/headers';

import { createClient } from '@/lib/supabase/server';
import type { ActivityAction, AuditAction, Json } from '@/types/database';

/**
 * The audit trail's app-side entry point.
 *
 * Every function here is fire-and-forget by design: a failure to write the log
 * must never fail the operation being logged. A student that saved but whose
 * audit row was lost is a gap in the trail; a student that failed to save
 * *because* of the trail is a broken product. Failures are surfaced on the
 * server console instead.
 *
 * The database's `log_audit()` computes the before/after diff and stamps the
 * actor from `auth.uid()`, so a caller cannot forge who did something.
 */

/** Best-effort client fingerprint from the incoming request. */
async function requestOrigin(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    // x-forwarded-for is a comma-separated chain; the client is the first entry.
    const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim();
    return {
      ip: forwarded || h.get('x-real-ip') || null,
      userAgent: h.get('user-agent'),
    };
  } catch {
    return { ip: null, userAgent: null };
  }
}

export interface AuditEntry {
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  /** Row snapshot before the change. Omit for creates. */
  before?: Record<string, unknown> | null;
  /** Row snapshot after the change. Omit for deletes. */
  after?: Record<string, unknown> | null;
  summary?: string | null;
  /**
   * The school this change is ABOUT, for a platform operator editing a tenant.
   *
   * Ignored for everybody else — `log_audit` honours it only when the caller is
   * a super admin, so a tenant passing a neighbour's id still logs to its own
   * book (0147). Operators must pass it: they have no school of their own, and
   * without it the row is silently not written at all.
   */
  schoolId?: string | null;
}

/**
 * Record a data mutation.
 *
 * Pass whole row snapshots — the database keeps only the keys that differ, so
 * an update touching one column does not archive fifty.
 */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    const supabase = await createClient();
    const { ip, userAgent } = await requestOrigin();

    const { error } = await supabase.rpc('log_audit', {
      p_action: entry.action,
      p_entity_type: entry.entityType,
      p_entity_id: entry.entityId ?? null,
      p_entity_label: entry.entityLabel ?? null,
      p_before: (entry.before ?? null) as Json | null,
      p_after: (entry.after ?? null) as Json | null,
      p_summary: entry.summary ?? null,
      p_ip: ip,
      p_user_agent: userAgent,
      p_school_id: entry.schoolId ?? null,
    });

    if (error) console.error('[audit] log_audit failed:', error.message);
  } catch (error) {
    console.error('[audit] log_audit threw:', error);
  }
}

export interface ActivityEntry {
  action: ActivityAction;
  pageKey?: string | null;
  detail?: string | null;
  meta?: Record<string, unknown>;
}

/** Record a non-mutating action: an export, a print, a sensitive view. */
export async function recordActivity(entry: ActivityEntry): Promise<void> {
  try {
    const supabase = await createClient();
    const { ip, userAgent } = await requestOrigin();

    const { error } = await supabase.rpc('log_activity', {
      p_action: entry.action,
      p_page_key: entry.pageKey ?? null,
      p_detail: entry.detail ?? null,
      p_meta: (entry.meta ?? {}) as Json,
      p_ip: ip,
      p_user_agent: userAgent,
    });

    if (error) console.error('[audit] log_activity failed:', error.message);
  } catch (error) {
    console.error('[audit] log_activity threw:', error);
  }
}

/**
 * Record a sign-in attempt.
 *
 * Callable without a session — a failed login has none — which is why this
 * goes through the anon-granted `record_login()` rather than a table insert.
 */
export async function recordLogin(input: {
  email: string;
  status: 'success' | 'failed' | 'locked' | 'logout';
  schoolCode?: string | null;
  reason?: string | null;
  deviceId?: string | null;
}): Promise<void> {
  try {
    const supabase = await createClient();
    const { ip, userAgent } = await requestOrigin();

    const { error } = await supabase.rpc('record_login', {
      p_email: input.email,
      p_status: input.status,
      p_school_code: input.schoolCode ?? null,
      p_reason: input.reason ?? null,
      p_ip: ip,
      p_user_agent: userAgent,
      p_device_id: input.deviceId ?? null,
    });

    if (error) console.error('[audit] record_login failed:', error.message);
  } catch (error) {
    console.error('[audit] record_login threw:', error);
  }
}

/**
 * Upsert the caller's device so "active sessions" stays current.
 *
 * `deviceId` is a stable per-browser id the client mints once and keeps in
 * localStorage; it identifies a device, not a session, so signing in again from
 * the same browser updates the row rather than adding one.
 */
export async function touchDevice(deviceId: string, label?: string | null): Promise<void> {
  if (!deviceId) return;

  try {
    const supabase = await createClient();
    const { ip, userAgent } = await requestOrigin();

    const { error } = await supabase.rpc('touch_device', {
      p_device_id: deviceId,
      p_label: label ?? describeUserAgent(userAgent),
      p_platform: platformFromUserAgent(userAgent),
      p_ip: ip,
      p_user_agent: userAgent,
    });

    if (error) console.error('[audit] touch_device failed:', error.message);
  } catch (error) {
    console.error('[audit] touch_device threw:', error);
  }
}

/* -------------------------------------------------------------------------- */
/* User-agent parsing                                                          */
/*                                                                             */
/* Just enough to render "Chrome on macOS" in the device list. A full UA        */
/* parser is a dependency and a maintenance burden for one line of UI text.     */
/* -------------------------------------------------------------------------- */

export function platformFromUserAgent(ua: string | null): string | null {
  if (!ua) return null;
  if (/android/i.test(ua)) return 'Android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iOS';
  if (/mac os x/i.test(ua)) return 'macOS';
  if (/windows/i.test(ua)) return 'Windows';
  if (/linux/i.test(ua)) return 'Linux';
  return null;
}

export function browserFromUserAgent(ua: string | null): string | null {
  if (!ua) return null;
  // Order matters: Edge and Opera both claim to be Chrome, Chrome claims Safari.
  if (/edg\//i.test(ua)) return 'Edge';
  if (/opr\//i.test(ua)) return 'Opera';
  if (/chrome\//i.test(ua) && !/chromium/i.test(ua)) return 'Chrome';
  if (/firefox\//i.test(ua)) return 'Firefox';
  if (/safari\//i.test(ua)) return 'Safari';
  return null;
}

export function describeUserAgent(ua: string | null): string | null {
  const browser = browserFromUserAgent(ua);
  const platform = platformFromUserAgent(ua);
  if (browser && platform) return `${browser} on ${platform}`;
  return browser ?? platform ?? null;
}
