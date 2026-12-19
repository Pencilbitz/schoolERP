import type { Metadata } from 'next';

import { canApprove, canEdit, isAdminRole } from '@/lib/auth/permissions';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CommunicationWorkspace } from './communication-workspace';
import { loadNoticeEngagement } from '@/features/communication/notice-engagement';
import { OFFERED_CHANNELS } from '@/features/communication/schema';

export const metadata: Metadata = { title: 'Communication' };

/** How many automatic messages the Alerts folder loads — see the read below. */
const ALERTS_FOR_ADMINS = 1000;
const ALERTS_FOR_OTHERS = 200;

export default async function CommunicationPage() {
  const session = await requirePage('communication');
  const supabase = await createClient();

  /**
   * Whose campaigns this person may read.
   *
   * A message is something a colleague WROTE, and most are not the whole
   * school's business — a class teacher's note to 8B is not the front desk's,
   * and a list showing everybody's drafts is how one goes out under the wrong
   * name.
   *
   * Admins see everything, as they do everywhere. So does anyone holding
   * `approve` on communication: that grant exists so a message can be signed
   * off before it goes out, and nobody can approve what they cannot see.
   * Everyone else sees their own.
   */
  const access = { role: session.role, permissions: session.permissions };
  const seesEveryone = isAdminRole(session.role) || canApprove(access, 'communication');

  /**
   * The year every folder on this page is filed under (0509).
   *
   * Awaited before the reads rather than beside them, because each of them is
   * narrowed by it. That costs one round trip and saves two: the class list and
   * the addressed-to-me read used to wait for this same answer in waves of
   * their own, and now travel with everything else.
   *
   * Class-targeted messages address the classes of the year on screen. Fixed to
   * the active year, a school looking at last year's records was offered a
   * class list that did not match anything else in front of them.
   */
  const year = await getAcademicYear();

  /**
   * Narrowing a list to that year — applied only when there is one to apply.
   *
   * A school that has declared no academic year has nothing selected in the
   * header either, and narrowing on a year it does not have would empty every
   * folder on the screen. The same guard the class list has always carried.
   */
  const filedUnder = <T,>(query: T): T =>
    year.selected
      ? (query as { eq(column: string, value: string): T }).eq(
          'academic_session_id',
          year.selected.id,
        )
      : query;

  /**
   * ...and the question the Inbox asks of the channels that leave the building.
   *
   * A message sent to this person's own mobile or email address is something
   * they RECEIVED, even though the row was written by the sender's side of the
   * system. Matched on the address rather than on a recipient id because
   * `message_log` stores what was dialled or written to — which is the only
   * thing the gateway was given.
   *
   * Skipped entirely when the profile carries neither, rather than run with an
   * empty list: `in('recipient', [])` matches nothing but still costs a round
   * trip on every page load for every user without a phone on file.
   */
  /**
   * ── Every address this person is actually reachable at ──────────────────
   *
   * This used to be `[session.profile.email, session.profile.phone]`, and that
   * is the LOGIN's address, which is routinely not the address anything was
   * sent to. A staff login on this deployment is a synthetic local one —
   * `emp0001@dev.staff.local` — while the campaign was addressed to the email
   * on the STAFF record, `eduorbiqtech@gmail.com`. `in('recipient', mine)` then
   * matched nothing, so a staff member who had the message sitting in their
   * real mailbox found an empty Inbox on the screen that promised to be the
   * record of it.
   *
   * It happened to half-work: `staff.phone` and `profiles.phone` usually agree,
   * so SMS rows did show. Only the channel that succeeded was invisible.
   *
   * So the addresses come from the records the SENDER resolves an audience out
   * of — `staff` for a colleague, `guardians` for a parent (192 of them carry a
   * `profile_id` here) — as well as the profile. Both are read: a person can
   * hold a staff row and a guardian row, and a teacher whose own child attends
   * the school should find both sets of post in one place.
   *
   * Scoped by profile, not by school: RLS on `message_log` already confines the
   * rows to this school, and an address is the same address whichever door the
   * session came through.
   */
  const [{ data: staffContacts }, { data: guardianContacts }] = await Promise.all([
    supabase.from('staff').select('email, phone').eq('profile_id', session.profile.id),
    supabase.from('guardians').select('email, phone').eq('profile_id', session.profile.id),
  ]);

  const mine = [
    ...new Set(
      [
        session.profile.email,
        session.profile.phone,
        ...(staffContacts ?? []).flatMap((row) => [row.email, row.phone]),
        ...(guardianContacts ?? []).flatMap((row) => [row.email, row.phone]),
      ]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ];

  const [
    { data: messages },
    { count: deviceCount },
    { count: accountCount },
    { data: templates },
    { data: alerts },
    { count: alertsTotal },
    { data: bell },
    { data: addressed },
    { data: classes },
    { data: sections },
  ] = await Promise.all([
      // Narrowed in the QUERY, not in the browser: a list filtered after the
      // fact has already shipped every row to somebody not entitled to them.
      filedUnder(
        seesEveryone
          ? supabase.from('communications').select('*')
          : supabase.from('communications').select('*').eq('created_by', session.profile.id),
      )
        .order('created_at', { ascending: false })
        .limit(100),
      supabase.from('device_tokens').select('id', { count: 'exact', head: true }),
      /**
       * How many people can be reached IN the app at all.
       *
       * Not the same question as `device_tokens`, and the screen was only
       * asking the second one. A registered device is what takes a PUSH — a
       * ping on a phone — and it needs that person to have granted their
       * browser permission, which nobody on this estate has. An account is what
       * takes the in-app copy: since a campaign started writing `notifications`
       * for every recipient holding a login, anyone who can sign in can open
       * the app and read what was sent, free, with no device involved.
       *
       * So the tile counts accounts and mentions devices, rather than reporting
       * zero to a school whose whole staff can already be reached.
       */
      supabase
        .from('school_members')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true),
      /**
       * The saved notices, so editing a draft can start from one.
       *
       * Not filed under a year, and deliberately: a template is a DESIGN, like
       * a report card's, and a school that had to re-write its fee-reminder
       * wording every April would stop using them by May.
       */
      supabase
        .from('communication_templates')
        .select('id, name, title, body, channel, audience')
        .in('channel', [...OFFERED_CHANNELS])
        .eq('is_active', true)
        .order('sort_order')
        .order('name'),
      /**
       * The Alerts folder.
       *
       * Everything this system sent WITHOUT a person pressing send — fee
       * reminders, portal credentials, published results. `communication.send` is
       * excluded because those rows are the per-recipient detail of campaigns
       * already listed in the other folders, and showing both would report one
       * campaign to four hundred families as four hundred and one messages.
       *
       * Not narrowed by author: nobody composed them, so there is no author to
       * narrow by. They are already scoped to this school by RLS.
       */
      /*
       * How many of them there are (0633).
       *
       * An administrator reads this folder as "everything the school sent", and
       * it is filtered on screen, in the browser — so it can only filter what it
       * was handed. Administrators are handed the newest thousand rather than
       * two hundred, and the folder says plainly when even that is not all of
       * the year, instead of letting a filter that finds nothing read as proof
       * that nothing was sent.
       */
      filedUnder(
        supabase.from('message_log').select('*').neq('purpose', 'communication.send'),
      )
        .order('created_at', { ascending: false })
        .limit(seesEveryone ? ALERTS_FOR_ADMINS : ALERTS_FOR_OTHERS),
      filedUnder(
        supabase
          .from('message_log')
          .select('id', { count: 'exact', head: true })
          .neq('purpose', 'communication.send'),
      ),
      /**
       * The Inbox — what this system sent to the PERSON reading the screen.
       *
       * Every other folder on this page answers "what did we send out". None of
       * them answered "what was I told", and the two are genuinely different
       * questions: a clerk copied on every fee bounce, a head of department
       * named on a leave application, a storekeeper warned about stock. Since
       * the alert dispatcher started routing `push` and `notice` into the
       * notification centre, that traffic existed and had no home on the one
       * screen called Communication — it was only visible under the bell.
       *
       * RLS on `notifications` is `user_id = auth.uid() and school_id =
       * current_school_id()` since 0508, so this is this person's own post, in
       * this school, and cannot be anybody else's or anywhere else's.
       */
      filedUnder(supabase.from('notifications').select('*'))
        .order('created_at', { ascending: false })
        .limit(100),
      /**
       * ── Identity first, address only as the fallback (0517) ─────────────
       *
       * An address is not a person. On this database `eduorbiqtech@gmail.com`
       * is a staff member AND a student, `deepakvj1810@gmail.com` is a
       * guardian and a staff member and a student, and 44 existing log rows
       * are addressed to something more than one kind of record shares. Matched
       * on the address alone, a note to somebody's CHILD appeared under their
       * own name as a teacher, indistinguishable from a staff circular.
       *
       * So a row that says who it was for is matched on that, and the address
       * is asked only of rows that do not — every row written before 0517, and
       * every message to somebody with no login. Those are exactly as good as
       * yesterday and no worse.
       *
       * This is NOT about hiding anything: mail sent to an address somebody
       * controls did reach them, and the Inbox showing it tells them nothing
       * their mailbox did not. It is about the row being filed under the right
       * person, so `recipient_kind` can say which hat it was addressed to
       * rather than leaving one person to read the same message three times.
       */
      mine.length
        ? filedUnder(
            supabase
              .from('message_log')
              .select('*')
              .or(
                `recipient_profile_id.eq.${session.profile.id},` +
                  // `recipient_kind is null` as well, and that is the whole of
                  // the fix. A row written since 0517 ALWAYS records a kind,
                  // even when the person has no login to record — every student
                  // here, most guardians. So `eduorbiqtech@gmail.com`, which is
                  // one staff member and two students, files the staff member's
                  // post under the staff member and leaves the students' post
                  // out of his Inbox, instead of handing him all three because
                  // the mailbox is the same. Only rows that record no identity
                  // at all — everything before today — are still matched on the
                  // address, because for those it is the only thing there is.
                  `and(recipient_profile_id.is.null,recipient_kind.is.null,recipient.in.(${mine
                    .map((value) => `"${value.replace(/"/g, '')}"`)
                    .join(',')}))`,
              ),
          )
            .order('created_at', { ascending: false })
            .limit(100)
        : filedUnder(
            supabase
              .from('message_log')
              .select('*')
              .eq('recipient_profile_id', session.profile.id),
          )
            .order('created_at', { ascending: false })
            .limit(100),
      // Ids as well as names (0115): a campaign is addressed by id so renaming a
      // class cannot make it quietly address nobody, and the section list has to
      // know which class each section belongs to.
      year.selected
        ? supabase
            .from('classes')
            .select('id, name')
            .eq('academic_session_id', year.selected.id)
            .order('sort_order')
        : Promise.resolve({ data: [] }),
      year.selected
        ? supabase.from('sections').select('id, name, class_id').order('sort_order')
        : Promise.resolve({ data: [] }),
    ]);

  const classList = (classes ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    sections: (sections ?? [])
      .filter((section) => section.class_id === row.id)
      .map((section) => ({ id: section.id, name: section.name })),
  }));

  /**
   * Who composed each campaign.
   *
   * Resolved here and passed as a plain map rather than joined in the select,
   * because `communications.created_by` points at `profiles` and that join is
   * refused by RLS for a non-admin — the campaign would silently lose its
   * author for exactly the people most likely to be reading the list.
   */
  // The people behind the alerts too (0633): an automatic message is often
  // caused by somebody — the clerk who sent a family its login, the office
  // that collected a fee — and an administrator filters the folder by them.
  const authorIds = [
    ...new Set(
      [...(messages ?? []), ...(alerts ?? [])].map((m) => m.created_by).filter(Boolean),
    ),
  ];
  const { data: authors } = authorIds.length
    ? await supabase.from('profiles').select('id, full_name').in('id', authorIds as string[])
    : { data: [] };

  const senders = Object.fromEntries(
    (authors ?? []).map((row) => [row.id, row.full_name ?? 'A colleague']),
  );

  // Likes and views on the notices that are up (0651), shown on their rows.
  const publishedNotices = (messages ?? [])
    .filter((m) => {
      const carries = m.channels?.length ? m.channels : [m.channel];
      return m.status === 'sent' && carries.every((c) => c === 'notice');
    })
    .map((m) => m.id);
  const engagementOf = await loadNoticeEngagement(publishedNotices);
  const engagement = Object.fromEntries(
    [...engagementOf].map(([id, e]) => [id, { views: e.views, likes: e.likes, liked: e.liked }]),
  );

  return (
    <CommunicationWorkspace
      messages={messages ?? []}
      classes={classList}
      templates={templates ?? []}
      alerts={alerts ?? []}
      alertsTotal={alertsTotal ?? (alerts ?? []).length}
      bell={bell ?? []}
      addressed={addressed ?? []}
      senders={senders}
      engagement={engagement}
      deviceCount={deviceCount ?? 0}
      accountCount={accountCount ?? 0}
      seesEveryone={seesEveryone}
      viewerId={session.profile.id}
      canEdit={canEdit(access, 'communication')}
      canDeleteAny={isAdminRole(session.role)}
    />
  );
}
