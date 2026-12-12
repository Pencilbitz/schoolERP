import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import { queueOrder, type Ticket, type TicketContext, type TicketMessage, type TicketSource } from '@/features/platform/support/types';

/**
 * The support queue, with each ticket's conversation.
 *
 * Internal notes ARE loaded here — this is the operator's view, and the whole
 * point of an internal note is that we can read it. They are kept visually
 * distinct in the UI and excluded from the tenant's own RLS policy, which is
 * where the separation actually has to hold.
 */
export async function listTickets(): Promise<Ticket[]> {
  const admin = createAdminClient();

  const [{ data: tickets }, { data: messages }, { data: schools }, { data: profiles }] =
    await Promise.all([
      admin.from('platform_support_tickets').select('*'),
      admin.from('platform_support_messages').select('*').order('created_at', { ascending: true }),
      admin.from('schools').select('id, name, code'),
      admin.from('profiles').select('id, full_name, email'),
    ]);

  const schoolById = new Map((schools ?? []).map((s) => [s.id, s]));
  const nameById = new Map(
    (profiles ?? []).map((p) => [p.id, p.full_name ?? p.email ?? 'Unknown']),
  );

  const byTicket = new Map<string, TicketMessage[]>();
  for (const m of messages ?? []) {
    const list = byTicket.get(m.ticket_id) ?? [];
    list.push({
      id: m.id,
      body: m.body,
      isInternal: m.is_internal,
      fromSchool: m.from_school,
      authorName: m.author_name ?? (m.author_id ? (nameById.get(m.author_id) ?? null) : null),
      whatsappStatus: (m.whatsapp_status ?? null) as 'sent' | 'failed' | 'skipped' | null,
      whatsappError: m.whatsapp_error ?? null,
      page: (() => {
        const context = (m.context ?? null) as { path?: string; screen?: string; title?: string } | null;
        return context?.screen ?? context?.path ?? null;
      })(),
      createdAt: m.created_at,
    });
    byTicket.set(m.ticket_id, list);
  }

  return (tickets ?? [])
    .map((t) => {
      const school = t.school_id ? schoolById.get(t.school_id) : null;
      return {
        id: t.id,
        reference: t.reference,
        schoolId: t.school_id,
        schoolName: school?.name ?? null,
        schoolCode: school?.code ?? null,
        subject: t.subject,
        category: t.category,
        priority: t.priority,
        status: t.status,
        requesterName: t.requester_name,
        requesterEmail: t.requester_email,
        source: (['whatsapp', 'web', 'app'].includes(t.source) ? t.source : 'console') as TicketSource,
        requesterPhone: t.requester_phone ?? null,
        requesterProfileId: t.requester_profile_id ?? null,
        requesterRole: t.requester_role ?? null,
        context: (t.context ?? {}) as TicketContext,
        rating: t.rating ?? null,
        feedback: t.feedback ?? null,
        ratedAt: t.rated_at ?? null,
        assignedToName: t.assigned_to ? (nameById.get(t.assigned_to) ?? null) : null,
        firstResponseAt: t.first_response_at,
        pendingSince: t.pending_since,
        resolvedAt: t.resolved_at,
        createdAt: t.created_at,
        updatedAt: t.updated_at,
        messages: byTicket.get(t.id) ?? [],
      };
    })
    .sort(queueOrder);
}

export async function listSchoolOptions(): Promise<{ id: string; label: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('schools')
    .select('id, name, code')
    .eq('is_active', true)
    .order('name');
  return (data ?? []).map((s) => ({ id: s.id, label: s.code ? `${s.name} (${s.code})` : s.name }));
}

export async function listOperators(): Promise<{ id: string; label: string }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('profiles')
    .select('id, full_name, email')
    .eq('role', 'super_admin')
    .order('full_name');
  return (data ?? []).map((p) => ({
    id: p.id,
    label: p.full_name ?? p.email ?? 'Operator',
  }));
}
