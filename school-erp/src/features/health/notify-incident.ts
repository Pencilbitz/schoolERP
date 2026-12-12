import 'server-only';

import { notifyUsers } from '@/features/notifications/actions';
import { sendEmail, sendSms, sendWhatsapp, type SendOutcome } from '@/lib/messaging/send';
import { createAdminClient, createClient } from '@/lib/supabase/server';

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * The automatic half of §4.2's "Parent Notification": fired the instant a
 * Major (or Serious — at least as severe, and the PDF naming a threshold
 * cannot mean the tier above it gets less urgency) incident exists, from
 * either place one can be created — a direct entry (`saveIncident`) or an
 * escalation off a major nurse visit (`saveNurseVisit`'s DB trigger). Neither
 * caller waits for a human to press a "notify" button first.
 *
 * Every reachable channel is attempted — SMS, WhatsApp, email, and now the
 * parent portal's own notification bell — the same way `deliverDuesReminder`
 * fires more than one channel without asking. A channel with nothing
 * configured (or nobody to send to) reports 'skipped', not an error, exactly
 * as `lib/messaging/send.ts` already handles. There is still no automatable
 * phone call — that one is inherently a human action.
 *
 * ── Why the portal bell, not just SMS/email ─────────────────────────────────
 * A parent's number can be wrong, unreachable, or on a network with no
 * SMS/WhatsApp integration configured; the ONE channel this product fully
 * controls end-to-end is its own portal, which a guardian who has activated
 * their login can always open. `parent-header.tsx` left the bell out because
 * "nothing writes portal notifications yet" — this is the first writer.
 * Every guardian linked to the student with an activated portal login
 * (`guardians.profile_id` set, `login_enabled`) gets one, via the same
 * `notifications` table and RLS (`profile_id = auth.uid()`) the staff
 * dashboard's bell already uses — no new infrastructure, one more recipient
 * list.
 *
 * The manual "Notify via …" buttons in `incident-escalation-panel.tsx` stay:
 * this covers first contact, they cover a deliberate re-send or a
 * lower-severity incident somebody decides to escalate anyway.
 */
export async function autoNotifyIncidentParent(
  supabase: Supabase,
  params: {
    schoolId: string;
    actorId: string | null;
    incidentId: string;
    studentId: string;
    category: string;
    description: string;
  },
): Promise<SendOutcome[]> {
  const { data: student } = await supabase
    .from('students')
    .select('first_name, last_name, phone, guardian_phone, email')
    .eq('id', params.studentId)
    .maybeSingle();

  if (!student) return [];

  const name = [student.first_name, student.last_name].filter(Boolean).join(' ');
  const body = `${name} was involved in a ${params.category} incident at school: ${params.description}. Please contact the school office.`;
  const phone = student.guardian_phone || student.phone || null;

  const target = {
    schoolId: params.schoolId,
    actorId: params.actorId,
    purpose: 'incident_alert',
    entityType: 'student_incidents',
    entityId: params.incidentId,
  };

  const [smsOutcome, whatsappOutcome, emailOutcome] = await Promise.all([
    sendSms(target, phone, body),
    sendWhatsapp(target, phone, body),
    sendEmail(target, student.email, 'Incident notification', `<p>${body}</p>`, body),
    notifyGuardianPortal(params.schoolId, params.studentId, name, body, params.incidentId),
  ]);

  const outcomes = [smsOutcome, whatsappOutcome, emailOutcome];

  if (outcomes.some((outcome) => outcome.status === 'sent')) {
    await supabase
      .from('student_incidents')
      .update({ parents_informed: true, informed_on: new Date().toISOString().slice(0, 10) })
      .eq('id', params.incidentId)
      .eq('parents_informed', false);
  }

  return outcomes;
}

/**
 * The "app" leg. Every guardian record linked to this student whose portal
 * login is activated gets a bell notification — not only the primary
 * guardian, unlike the single-recipient SMS/email above: an in-app
 * notification costs nothing extra per recipient, so there is no reason to
 * pick one parent over the other the way a phone number forces you to.
 *
 * Reads `guardians`/`guardian_students` with the admin client, not the
 * caller's own. Both tables are gated on the `'accounts'` page (0133) — the
 * user-account-management screen, not something a nurse or a class teacher
 * logging an incident holds. The same reasoning `lib/messaging/send.ts` gives
 * for reading `school_integrations` applies here: the person causing a
 * notification must not need a permission that only exists to let someone
 * ELSE manage logins, just to look up who to notify. `notify_users` itself
 * still only inserts for profiles in the caller's own school (0012), and the
 * `school_id` filter below is belt-and-suspenders on top of that: the admin
 * client bypasses tenant RLS entirely, so this scopes itself explicitly
 * rather than trusting `student_id` alone to have come from the right tenant.
 */
async function notifyGuardianPortal(
  schoolId: string,
  studentId: string,
  studentName: string,
  body: string,
  incidentId: string,
): Promise<void> {
  const admin = createAdminClient();

  const { data: links } = await admin
    .from('guardian_students')
    .select('guardian_id')
    .eq('school_id', schoolId)
    .eq('student_id', studentId);

  const guardianIds = (links ?? []).map((row) => row.guardian_id);
  if (guardianIds.length === 0) return;

  const { data: guardians } = await admin
    .from('guardians')
    .select('profile_id')
    .eq('school_id', schoolId)
    .in('id', guardianIds)
    .eq('login_enabled', true)
    .not('profile_id', 'is', null);

  const profileIds = (guardians ?? [])
    .map((row) => row.profile_id)
    .filter((id): id is string => id != null);

  if (profileIds.length === 0) return;

  await notifyUsers({
    userIds: profileIds,
    title: `Incident: ${studentName}`,
    body,
    kind: 'warning',
    category: 'health',
    entityType: 'student_incidents',
    entityId: incidentId,
  });
}

/** Major and Serious both qualify — see the header above. */
export function warrantsAutoNotification(severity: string): boolean {
  return severity === 'major' || severity === 'serious';
}
