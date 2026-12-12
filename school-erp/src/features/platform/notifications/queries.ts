import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import type { Broadcast, BroadcastRecipient } from '@/features/platform/notifications/types';

export async function listBroadcasts(): Promise<Broadcast[]> {
  const admin = createAdminClient();

  const [{ data: broadcasts }, { data: recipients }, { data: schools }] = await Promise.all([
    admin.from('platform_broadcasts').select('*').order('created_at', { ascending: false }),
    admin.from('platform_broadcast_recipients').select('*'),
    admin.from('schools').select('id, name'),
  ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s.name]));

  const byBroadcast = new Map<string, BroadcastRecipient[]>();
  for (const r of recipients ?? []) {
    const list = byBroadcast.get(r.broadcast_id) ?? [];
    list.push({
      id: r.id,
      schoolId: r.school_id,
      schoolName: r.school_id ? (schoolById.get(r.school_id) ?? 'Unknown school') : 'Unknown',
      address: r.address,
      status: r.status,
      error: r.error,
      sentAt: r.sent_at,
    });
    byBroadcast.set(r.broadcast_id, list);
  }

  return (broadcasts ?? []).map((b) => {
    const list = (byBroadcast.get(b.id) ?? []).sort((x, y) =>
      x.schoolName.localeCompare(y.schoolName),
    );
    return {
      id: b.id,
      subject: b.subject,
      body: b.body,
      channel: b.channel,
      audience: b.audience,
      audiencePlan: b.audience_plan,
      audienceSchools: b.audience_schools ?? [],
      status: b.status,
      scheduledFor: b.scheduled_for,
      sentAt: b.sent_at,
      createdAt: b.created_at,
      recipients: list,
      counts: {
        total: list.length,
        sent: list.filter((r) => r.status === 'sent').length,
        failed: list.filter((r) => r.status === 'failed').length,
        skipped: list.filter((r) => r.status === 'skipped').length,
        queued: list.filter((r) => r.status === 'queued').length,
      },
    };
  });
}

export async function listPlanCodes(): Promise<{ code: string; name: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin.from('subscription_plans').select('code, name').order('sort_order');
  return (data ?? []).map((p) => ({ code: p.code, name: p.name }));
}
