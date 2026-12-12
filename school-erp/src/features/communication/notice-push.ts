import 'server-only';

import { isFcmConfigured, sendFcmMulticast } from '@/lib/messaging/fcm';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Tell the people a notice is for that it has gone up — on their phone (the
 * app) and in their browser (web push). Nothing else: no SMS, no email.
 *
 * ── Why this is a doorbell and not a delivery ─────────────────────────────
 * The notice IS the board row. This push only says "there is something on the
 * board" and links to it, the same way `features/chat/push.ts` rings for a chat
 * line that already sits in its thread. So, like chat push:
 *   - it is not written to `message_log` — that table is what a school is
 *     billed from, and a free board post must not appear on the invoice;
 *   - it is not queued or retried — a phone that was off loses nothing, the
 *     notice is still on the board when it is next opened;
 *   - it never throws — the notice is already published.
 *
 * ── Who is rung ───────────────────────────────────────────────────────────
 * `profileIds` when the caller already resolved the audience (every campaign
 * composed under the segment model, 0143). Otherwise the legacy `audience`
 * word is resolved here, with the same meaning the board reads it with
 * (0117's `notice_visible_to_me`, 0592's staff rule).
 */

export interface NoticePushInput {
  communicationId: string;
  schoolId: string;
  /** Who it is for, already resolved. Omit to resolve from `audience`. */
  profileIds?: readonly (string | null | undefined)[];
  /** The author, who needs no notification about their own notice. */
  senderId?: string | null;
}

export interface NoticePushOutcome {
  recipients: number;
  reached: number;
  skipped: string | null;
}

type Admin = ReturnType<typeof createAdminClient>;

/** How many people's sends run at once. FCM pacing is `rate-limit.ts`'s job. */
const BATCH = 50;

function nothing(recipients: number, skipped: string): NoticePushOutcome {
  return { recipients, reached: 0, skipped };
}

/** Where tapping it lands, per shell. The app maps these onto its own routes. */
export function noticeLinkFor(role: string | null, communicationId: string): string {
  if (role === 'parent') return `/parent/notices/${communicationId}`;
  if (role === 'student') return `/my/notices/${communicationId}`;
  return `/communication?folder=inbox`;
}

/** Shorten the body for a lock screen; the post itself is one tap away. */
function preview(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > 160 ? `${flat.slice(0, 157)}…` : flat;
}

interface NoticeRow {
  id: string;
  school_id: string;
  title: string;
  body: string;
  audience: string | null;
  class_id: string | null;
  section_id: string | null;
  channel: string;
  status: string;
}

/** The legacy audience word, resolved to logins. */
async function profilesForAudience(admin: Admin, notice: NoticeRow): Promise<string[]> {
  const audience = notice.audience ?? 'all';
  const ids = new Set<string>();

  const wantsStaff = audience === 'all' || audience === 'staff';
  const wantsFamilies = audience !== 'staff';

  if (wantsStaff) {
    const staff = await selectAll<{ profile_id: string | null }>(
      () =>
        admin
          .from('staff')
          .select('profile_id')
          .eq('school_id', notice.school_id)
          .not('profile_id', 'is', null),
      { label: 'staff/notice-push' },
    );
    for (const row of staff) if (row.profile_id) ids.add(row.profile_id);
  }

  if (wantsFamilies) {
    const students = await selectAll<{ id: string; profile_id: string | null }>(
      () => {
        let query = admin
          .from('students')
          .select('id, profile_id')
          .eq('school_id', notice.school_id)
          .eq('status', 'active');
        if (audience === 'class') {
          if (!notice.class_id) return query.eq('id', '00000000-0000-0000-0000-000000000000');
          query = query.eq('class_id', notice.class_id);
          if (notice.section_id) query = query.eq('section_id', notice.section_id);
        }
        return query;
      },
      { label: 'students/notice-push' },
    );

    if (audience !== 'parents') {
      for (const row of students) if (row.profile_id) ids.add(row.profile_id);
    }

    if (audience !== 'students' && students.length > 0) {
      const links = await selectAllIn<{ guardian_id: string }>(
        students.map((row) => row.id),
        (chunk) =>
          admin
            .from('guardian_students')
            .select('guardian_id')
            .eq('school_id', notice.school_id)
            .in('student_id', chunk),
        { label: 'guardian_students/notice-push' },
      );
      const guardianIds = [...new Set(links.map((row) => row.guardian_id))];
      const guardians = await selectAllIn<{ profile_id: string | null }>(
        guardianIds,
        (chunk) =>
          admin
            .from('guardians')
            .select('profile_id')
            .eq('is_active', true)
            .in('id', chunk),
        { label: 'guardians/notice-push' },
      );
      for (const row of guardians) if (row.profile_id) ids.add(row.profile_id);
    }
  }

  return [...ids];
}

/**
 * The realtime topic an open app listens on to hear that a notice went up in
 * its school. Kept in step with `home_badges.dart` in the app.
 */
export function noticeTopic(schoolId: string): string {
  return `notices:${schoolId}`;
}

/**
 * Tell every app open at this school, right now, that a notice went up — so
 * the Notices badge re-counts live, whether or not a push reaches the device
 * (no token, notifications off, an emulator).
 *
 * A Supabase Realtime BROADCAST, not a table change: `communications` is not
 * published to realtime and should not be — every delivery tick on every
 * campaign would become an event for every subscriber. The payload is the
 * notice id and nothing else, so a listener learns only that something was
 * put up; it reads the notice itself through RLS like any other read.
 *
 * Best effort and never throws: the badge also re-counts on the next visit to
 * home.
 */
export async function announceNotice(schoolId: string, communicationId: string): Promise<void> {
  const admin = createAdminClient();
  const channel = admin.channel(noticeTopic(schoolId));
  try {
    const sent = await channel.httpSend('posted', { id: communicationId }, { timeout: 5000 });
    if (!sent.success) console.error('[notice-push] announce failed:', sent.status, sent.error);
  } catch (error) {
    console.error('[notice-push] announce failed:', error);
  } finally {
    await admin.removeChannel(channel);
  }
}

export async function pushNotice(input: NoticePushInput): Promise<NoticePushOutcome> {
  try {
    // First, and whatever becomes of the push: open apps re-count their badge.
    await announceNotice(input.schoolId, input.communicationId);

    if (!isFcmConfigured()) return nothing(0, 'not-configured');

    const admin = createAdminClient();

    const { data: notice } = await admin
      .from('communications')
      .select('id, school_id, title, body, audience, class_id, section_id, channel, status')
      .eq('id', input.communicationId)
      .eq('school_id', input.schoolId)
      .maybeSingle<NoticeRow>();
    if (!notice) return nothing(0, 'no-notice');
    // Only a notice that is actually up. A draft or a cancelled one rings nobody.
    if (notice.status !== 'sent') return nothing(0, 'not-published');

    const resolved = input.profileIds
      ? input.profileIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : await profilesForAudience(admin, notice);

    const audience = [...new Set(resolved)].filter((id) => id !== input.senderId);
    if (audience.length === 0) return nothing(0, 'no-recipients');

    /* ── Their devices, in this school — app and browser alike ─────────── */
    const devices = await selectAllIn<{ profile_id: string; token: string }>(
      audience,
      (chunk) =>
        admin
          .from('device_tokens')
          .select('profile_id, token')
          .eq('school_id', notice.school_id)
          .in('profile_id', chunk),
      { label: 'device_tokens/notice-push' },
    );
    const tokensOf = new Map<string, string[]>();
    for (const row of devices) {
      tokensOf.set(row.profile_id, [...(tokensOf.get(row.profile_id) ?? []), row.token]);
    }
    const reachable = [...tokensOf.keys()];
    if (reachable.length === 0) return nothing(audience.length, 'no-devices');

    const roles = await selectAllIn<{ id: string; role: string | null }>(
      reachable,
      (chunk) => admin.from('profiles').select('id, role').in('id', chunk),
      { label: 'profiles/notice-push' },
    );
    const roleOf = new Map(roles.map((row) => [row.id, row.role]));

    const title = `📢 ${notice.title}`;
    const body = preview(notice.body);

    let reached = 0;
    const dead: string[] = [];

    for (let at = 0; at < reachable.length; at += BATCH) {
      const outcomes = await Promise.all(
        reachable.slice(at, at + BATCH).map((profileId) =>
          sendFcmMulticast(tokensOf.get(profileId) ?? [], {
            title,
            body,
            link: noticeLinkFor(roleOf.get(profileId) ?? null, notice.id),
            data: {
              purpose: 'notice.posted',
              glyph: 'communication',
              communication_id: notice.id,
              // Which login on a shared phone this is for, as chat push sends.
              profile_id: profileId,
              school_id: notice.school_id,
            },
          }),
        ),
      );
      for (const outcome of outcomes) {
        if (outcome.ok) reached += 1;
        dead.push(...outcome.deadTokens);
      }
    }

    if (dead.length > 0) {
      const { error } = await admin.from('device_tokens').delete().in('token', dead);
      if (error) console.error('[notice-push] pruning dead devices failed:', error.message);
    }

    return { recipients: audience.length, reached, skipped: null };
  } catch (error) {
    console.error('[notice-push] could not notify for notice', input.communicationId, error);
    return nothing(0, 'error');
  }
}
