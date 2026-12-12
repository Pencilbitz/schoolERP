import 'server-only';

import type { createAdminClient } from '@/lib/supabase/server';
import { TENANT_DOMAIN } from '@/lib/tenant-host';
import {
  extractMobile,
  splitNameAndNumber,
  linkedSchools,
  numberIcon,
  numberVariants,
  ROUTING_COMPANY,
  ROUTING_PRODUCT,
  type LinkRole,
} from '@/lib/messaging/whatsapp-routing';
import {
  addSupportMessage,
  deliverHeldReplies,
  openSupportChat,
  SUPPORT_TEXT,
  takeRating,
} from '@/lib/messaging/whatsapp-support';

/**
 * A parent raises a helpdesk ticket on WhatsApp (2026-12-09, 0665).
 *
 * Runs once a parent's chat belongs to a school (`whatsapp-routing.ts`), and
 * only for a school that switched it on (`school_settings.whatsapp_ticket_menu`).
 *
 *   menu ─┬─ 1 "Raise a ticket" → child? → topic? → category? → title → details
 *         │                       → the ticket is filed; its number and link sent
 *         ├─ 2 "Check a ticket" → which one (their own only) → its status and link
 *         ├─ 3 "Message the office", or anything else typed → chatting
 *         ├─ 5 "A different school" (or SWITCH) → choose / name and verify again
 *         └─ 4 "SchoolRadar support" → a ticket on EduOrbiq's own support desk
 *                                     (whatsapp-support.ts); stays there until MENU
 *
 * `chatting` is the ordinary conversation: messages go to the school's
 * WhatsApp inbox and nothing answers automatically. After 30 quiet minutes
 * (neither side writing) the parent's next message shows the menu again; MENU shows it at any time and CANCEL
 * abandons a ticket half-way.
 *
 * The ticket is filed the way the parent portal files one (`raiseFamilyTicket`):
 * raised as the parent, about their child, in a queue the school opened to
 * parents, at that queue's own priority. It also keeps the WhatsApp number
 * (`tickets.whatsapp_number`), which is where its later replies and status
 * changes are sent (`helpdesk/notify.ts`).
 *
 * Every question is a plain-text WhatsApp inside the window the parent's own
 * message opened. The caller supplies `say`, which sends through the school's
 * WhatsApp and logs it, so the school sees the whole exchange in its inbox.
 */

type Admin = ReturnType<typeof createAdminClient>;

/**
 * Quiet this long in `chatting` — neither the parent nor the office writing —
 * and the parent's next message shows the menu again. Override with
 * `WHATSAPP_MENU_AFTER_MINUTES`.
 */
const DEFAULT_MENU_AFTER_MINUTES = 30;
/** A question left unanswered this long abandons the ticket (the dispatch sweep). */
const DEFAULT_IDLE_MINUTES = 15;
const MAX_ATTEMPTS = 3;
/** A file sent this soon after a ticket is filed is added to it. */
const ATTACH_AFTER_MS = 30 * 60 * 1000;
const FILE_TYPES = new Set(['image', 'document', 'audio', 'video']);
/** The stages that are building a ticket, where a file is kept for it. */
const BUILDING = new Set<DeskStage>(['pick_student', 'pick_queue', 'pick_category', 'ask_subject', 'ask_description']);
const SUBJECT_MIN = 5;
const SUBJECT_MAX = 200;
const DESCRIPTION_MIN = 10;
const DESCRIPTION_MAX = 4000;

export type DeskStage =
  | 'menu'
  | 'pick_student'
  | 'pick_queue'
  | 'pick_category'
  | 'ask_subject'
  | 'ask_description'
  | 'ask_ticket_no'
  | 'find_student'
  | 'verify_guardian'
  | 'support'
  | 'chatting'
  | 'closed';

/** The stages that are waiting on an answer to a question. */
export const DESK_ASKING: DeskStage[] = [
  'pick_student',
  'pick_queue',
  'pick_category',
  'ask_subject',
  'ask_description',
  'ask_ticket_no',
  'find_student',
  'verify_guardian',
];

interface Option {
  id: string;
  name: string;
  /** For a child: the guardian row linking them to this number. */
  guardian_id?: string;
}

interface Draft {
  /** WhatsApp messages carrying files, to attach when the ticket is filed (0680). */
  attachments?: string[];
  /** In `chatting`, right after a ticket: a file sent now is added to it. */
  last_ticket_id?: string;
  last_ticket_no?: string;
  last_ticket_at?: string;
  last_ticket_by?: string | null;
  /** In `support`: the platform support ticket the chat is on. */
  support_ticket_id?: string;
  guardian_id?: string;
  student_id?: string;
  queue_id?: string;
  category_id?: string | null;
  subject?: string;
}

const SIGN_OFF = `\n\n— *${ROUTING_PRODUCT}* by ${ROUTING_COMPANY}`;
const numbered = (options: readonly Option[]) =>
  options.map((option, index) => `${numberIcon(index)} ${option.name}`).join('\n');
const REPLY_NUMBER = '👉 Reply with the number.';

/** Who is writing, for the menu's greeting. */
export interface DeskWho {
  name: string | null;
  role: LinkRole | null;
}

/*
  Every message the parent reads in a school's chat. Short sentences, plain
  words, and one thing to do next — marked 👉.
*/
export const DESK_TEXT = {
  menu: (school: string, who: DeskWho | null = null) => {
    const first = who?.name?.trim().split(/\s+/)[0];
    const as = who?.role ? ` (your number is registered here as *${who.role.toLowerCase()}*)` : '';
    return [
      `Hello${first ? ` ${first}` : ''}! 👋`,
      `You are talking to *${school}*${as}.`,
      '',
      'What would you like to do?',
      '',
      `${numberIcon(0)} Raise a complaint or request`,
      `${numberIcon(1)} Check the status of your request`,
      `${numberIcon(2)} Send a message to the school office`,
      `${numberIcon(3)} Get help with the ${ROUTING_PRODUCT} app`,
      `${numberIcon(4)} Talk to a different school`,
      '',
      `${REPLY_NUMBER} You can type *MENU* any time to see this list again.`,
    ].join('\n');
  },
  askTicketNo: (tickets: readonly Option[]) =>
    `🔎 Which request do you want to check?\n\n${numbered(tickets)}\n\n👉 Reply with the number, or type the ticket number (for example: TKT-2027-28-0001).`,
  noTickets: 'We could not find any request from you yet.\n👉 Type *1* to raise one, or *MENU* to see all options.',
  ticketNotFound: 'Sorry, we could not find that ticket among yours. 🤔\n👉 Please check the number and type it again.',
  ticketStatus: (ticket: { ticketNo: string; subject: string; status: string; raisedOn: string; updatedOn: string; link: string }) =>
    `🎫 *${ticket.ticketNo}*\n📝 ${ticket.subject}\n\n📌 Status: *${ticket.status}*\n📅 Raised: ${ticket.raisedOn}\n🔄 Last update: ${ticket.updatedOn}\n\n🔗 See full details:\n${ticket.link}\n\nType *MENU* to do something else.`,
  pickStudent: (students: readonly Option[]) => `Which child is this about? 🧒\n\n${numbered(students)}\n\n${REPLY_NUMBER}`,
  pickQueue: (queues: readonly Option[]) => `What is it about? 📋\n\n${numbered(queues)}\n\n${REPLY_NUMBER}`,
  pickCategory: (categories: readonly Option[]) =>
    `Please choose the closest match:\n\n${numbered(categories)}\n\n${REPLY_NUMBER}`,
  askSubject:
    '✏️ *Step 1 of 2* — Please type a short title for your request.\nExample: _School bus is late every morning_\n\n(Type *CANCEL* to stop.)',
  subjectLength: `Please type a title between ${SUBJECT_MIN} and ${SUBJECT_MAX} letters long.`,
  askDescription:
    '✏️ *Step 2 of 2* — Now please explain the problem.\nTell us what happened, when, and anything else the school should know.\n\n📎 You can also send photos or documents.',
  descriptionLength: `Please write a little more (at least ${DESCRIPTION_MIN} letters), so the school understands the problem.`,
  needText: 'Please type your answer as a message.',
  wrongChoice: 'Sorry, that number is not in the list.',
  fileNoted: '📎 Got your file! It will be added to your request.\n👉 Please answer the question above to continue.',
  fileAdded: (ticketNo: string) => `📎 File added to your ticket *${ticketNo}*.`,
  created: (ticketNo: string, school: string, link: string, files = 0) =>
    `✅ *Your request has been sent to ${school}!*\n\n🎫 Ticket number: *${ticketNo}*${files ? `\n📎 ${files} file${files === 1 ? '' : 's'} attached` : ''}\n\n🔗 Track it here:\n${link}\nYou can also see it in the ${ROUTING_PRODUCT} app under *Helpdesk*.\n\nWe will send you updates on this chat. Type *MENU* to do something else.${SIGN_OFF}`,
  chatting:
    '💬 Please type your message.\nThe school office will read it here and reply to you.\n\n(Type *MENU* any time to see the options again.)',
  officeOnly: (school: string, canSwitch: boolean) =>
    `💬 Thank you! Your message has been sent to *${school}*.\nThe school office will read it and reply to you here.${canSwitch ? '\n\n(To talk to a different school, type *SWITCH*.)' : ''}`,
  passedOn:
    '💬 Thank you! Your message has been sent to the school office. They will reply to you here.\n\n(Type *MENU* to see other options.)',
  cancelled: 'Okay, cancelled. Nothing was sent. 👍\nType *MENU* to see the options again.',
  gaveUp: 'Sorry, we could not complete your request. 😕\nType *MENU* to try again, or just type your message for the school office.',
  findStudent:
    'First, let us find your child. 🔍\n(This number is not linked to a student at this school yet.)\n\n👉 Please type your child’s *admission number* or *full name*.\n\n(Type *CANCEL* to stop.)',
  studentNotFound:
    'Sorry, we could not find that student. 🤔\n👉 Please check and type the admission number or full name again (for example: 2024/0153, or Ravi Kumar).',
  sameName: 'More than one student has that name.\n👉 Please type your child’s *admission number* instead.',
  verifyGuardian: (first: string) =>
    `Found *${first}*! ✅\n\nTo keep ${first}’s details safe, we need to check that you are their parent.\n👉 Please type the *mobile number* the school has for ${first}.`,
  guardianMismatch: (first: string) =>
    `Sorry, that number does not match the school’s records for ${first}. 😕\n👉 Please check it and type it again, or type *MENU* to go back.`,
  verified: (first: string) => `✅ Thank you! You are now linked to *${first}*.`,
  notRegistered:
    'Sorry, a request can only be raised from a number registered with the school. 💬 Please type your message instead, and the school office will help you.',
  noTopics:
    'Sorry, this school is not taking requests on WhatsApp right now.\n💬 Please type your message, and the school office will help you.',
  supportFailed:
    'Sorry, we could not reach the support team just now. 😕\nPlease try again in a few minutes, or type your message for the school office.',
  failed:
    'Sorry, something went wrong and your request was not sent. 😕\nPlease try again in a few minutes, or type your message for the school office.',
  abandoned: `We have not heard from you, so your request was not sent. 👋\nType *MENU* any time to start again.${SIGN_OFF}`,
  update: (ticketNo: string, what: string, link: string) =>
    `🎫 *Update on your ticket ${ticketNo}*\n\n${what}\n\n🔗 ${link}${SIGN_OFF}`,
};


/** Where a parent follows a ticket: their school's own address, or the platform's. */
export function ticketLink(subdomain: string | null | undefined, ticketId: string): string {
  const host = subdomain ? `${subdomain}.${TENANT_DOMAIN}` : `www.${TENANT_DOMAIN}`;
  return `https://${host}/parent/helpdesk/${ticketId}`;
}

/** "2", "2.", "option 2" from a numbered list; null for anything else. */
export function pickNumber<T>(options: readonly T[], typed: string | null | undefined): T | null {
  const match = /^\D{0,10}(\d{1,2})\W*$/.exec((typed ?? '').trim());
  return match ? options[Number(match[1]) - 1] ?? null : null;
}

const keyword = (text: string | null | undefined) => (text ?? '').trim().toLowerCase().replace(/[^a-z]/g, '');

/** A hello starts over: the parent sees the menu, never silence. */
const GREETINGS = new Set([
  'hi', 'hii', 'hiii', 'hai', 'hello', 'helo', 'hey', 'heyy', 'hlo', 'start',
  'goodmorning', 'goodafternoon', 'goodevening', 'gm', 'vanakkam', 'vannakam', 'namaste', 'namaskar',
]);

/**
 * A school without the menu: every message goes to its office. The parent is
 * told so once per conversation (first message, after a quiet spell, or a
 * hello), never left with silence; SWITCH still works on the shared number.
 */
async function officeOnly(
  admin: Admin,
  schoolId: string,
  message: DeskMessage,
  now: Date,
  deps: DeskDeps,
  options: { connected?: boolean },
): Promise<boolean> {
  const word = keyword(message.body);
  if ((word === 'switch' || word === 'changeschool') && deps.switchSchool) {
    await deps.switchSchool();
    return true;
  }
  const { data: row } = await admin
    .from('whatsapp_desk')
    .select('school_id, stage, updated_at')
    .eq('from_number', message.from)
    .maybeSingle();
  const ongoing =
    row &&
    row.school_id === schoolId &&
    row.stage === 'chatting' &&
    now.getTime() - new Date(row.updated_at).getTime() < menuAfterMinutes() * 60_000;
  await admin.from('whatsapp_desk').upsert({
    from_number: message.from,
    school_id: schoolId,
    stage: 'chatting',
    draft: {} as never,
    options: [] as never,
    attempts: 0,
    updated_at: now.toISOString(),
  });
  // Just connected: the routing message already said the office will reply.
  if (options.connected || (ongoing && !GREETINGS.has(word))) return true;
  await deps.say(DESK_TEXT.officeOnly(await schoolName(admin, schoolId), Boolean(deps.switchSchool)));
  return true;
}

/** Whether the school offers the menu at all. */
export async function deskEnabled(admin: Admin, schoolId: string): Promise<boolean> {
  const { data } = await admin
    .from('school_settings')
    .select('whatsapp_ticket_menu')
    .eq('school_id', schoolId)
    .maybeSingle();
  // On unless the school switched it off (0709); no settings row is on too.
  return data?.whatsapp_ticket_menu !== false;
}

export interface DeskMessage {
  from: string;
  type: string;
  body: string | null;
  /** The name on their WhatsApp profile, when it came with the message. */
  contactName?: string | null;
  /** The stored `whatsapp_inbound` row, for a message carrying a file. */
  inboundId?: string;
}

export interface DeskDeps {
  /** Send the parent one WhatsApp text, through the school, logged. */
  say: (text: string) => Promise<void>;
  /** Tell the helpdesk a ticket arrived (`notifyTicketRaised`). */
  /** Hand the chat back to choosing a school (`startSchoolSwitch`). */
  switchSchool?: () => Promise<void>;
  /** Attach stored WhatsApp files to a ticket; returns how many (0680). */
  attach?: (ticketId: string, inboundIds: string[], uploadedBy: string | null) => Promise<number>;
  raised?: (ticket: {
    schoolId: string;
    ticketId: string;
    ticketNo: string;
    subject: string;
    queueId: string;
    queueName: string | null;
    raisedByProfileId: string | null;
    studentId: string;
  }) => Promise<void>;
}

/**
 * Carry a parent's chat with their school on by one message.
 *
 * `connected` is true for the message that has just matched the parent to the
 * school, which always opens with the menu. Returns false when the school has
 * not switched the menu on, so nothing was said.
 */
export async function deskConverse(
  admin: Admin,
  schoolId: string,
  message: DeskMessage,
  now: Date,
  deps: DeskDeps,
  options: { connected?: boolean } = {},
): Promise<boolean> {
  if (message.type === 'reaction') return false;
  // Both at once: the switch and where the chat is.
  const [enabled, { data: row }] = await Promise.all([
    deskEnabled(admin, schoolId),
    admin.from('whatsapp_desk').select('*').eq('from_number', message.from).maybeSingle(),
  ]);
  if (!enabled) return officeOnly(admin, schoolId, message, now, deps, options);

  const save = (stage: DeskStage, extra: { draft?: Draft; options?: Option[]; attempts?: number } = {}) =>
    admin.from('whatsapp_desk').upsert({
      from_number: message.from,
      school_id: schoolId,
      stage,
      draft: (extra.draft ?? {}) as never,
      options: (extra.options ?? []) as never,
      attempts: extra.attempts ?? 0,
      updated_at: now.toISOString(),
    });

  const word = keyword(message.body);
  const live =
    row &&
    row.school_id === schoolId &&
    row.stage !== 'closed' &&
    (row.stage !== 'chatting' || now.getTime() - new Date(row.updated_at).getTime() < menuAfterMinutes() * 60_000);

  const greeting = GREETINGS.has(word) && !(row && BUILDING.has(row.stage as DeskStage)) && row?.stage !== 'support';
  if (!live || options.connected || word === 'menu' || greeting) {
    const [, menu] = await Promise.all([save('menu'), menuFor(admin, schoolId, message.from)]);
    await deps.say(menu);
    return true;
  }

  const stage = row.stage as DeskStage;
  let draft = (row.draft ?? {}) as Draft;
  const shown = (row.options ?? []) as unknown as Option[];
  const attempts = row.attempts + 1;

  if (word === 'support' && stage !== 'support') return beginSupport(admin, schoolId, message, deps, save);
  if ((word === 'switch' || word === 'changeschool') && deps.switchSchool) {
    await deps.switchSchool();
    return true;
  }

  /* A file (0680). */
  const file = FILE_TYPES.has(message.type) && message.inboundId ? message.inboundId : null;
  if (file && BUILDING.has(stage)) {
    draft = { ...draft, attachments: [...(draft.attachments ?? []), file] };
    const caption = (message.body ?? '').trim();
    // A photo captioned with the whole story answers the last question too.
    if (!(stage === 'ask_description' && caption.length >= DESCRIPTION_MIN && caption.length <= DESCRIPTION_MAX)) {
      await save(stage, { draft, options: shown, attempts: row.attempts });
      await deps.say(DESK_TEXT.fileNoted);
      return true;
    }
  }
  if (
    file &&
    stage === 'chatting' &&
    draft.last_ticket_id &&
    draft.last_ticket_at &&
    now.getTime() - new Date(draft.last_ticket_at).getTime() < ATTACH_AFTER_MS &&
    deps.attach
  ) {
    const added = await deps.attach(draft.last_ticket_id, [file], draft.last_ticket_by ?? null);
    await save('chatting', { draft });
    if (added > 0) await deps.say(DESK_TEXT.fileAdded(draft.last_ticket_no ?? 'your ticket'));
    return true;
  }

  if (stage === 'support') {
    const { data: ticket } = await admin
      .from('platform_support_tickets')
      .select('id, status')
      .eq('id', draft.support_ticket_id ?? '')
      .maybeSingle();
    const settled = !ticket || ticket.status === 'resolved' || ticket.status === 'closed';
    // 0702: a closed chat asked for a rating takes "1"–"5", then a sentence.
    if (ticket && settled) {
      const answer = await takeRating(admin, ticket.id, message.body, now);
      if (answer) {
        await deps.say(answer);
        await save('support', { draft });
        return true;
      }
    }
    const quiet = now.getTime() - new Date(row.updated_at).getTime() >= menuAfterMinutes() * 60_000;
    if (!ticket || (settled && quiet)) {
      await save('menu');
      await deps.say(await menuFor(admin, schoolId, message.from));
      return true;
    }
    const body = message.body?.trim() || `[${message.type}]`;
    // Back after a quiet spell: say where they are, so it is never silence.
    if (quiet) {
      const { data: ref } = await admin.from('platform_support_tickets').select('reference').eq('id', ticket.id).maybeSingle();
      await deps.say(SUPPORT_TEXT.resumed(ref?.reference ?? null));
    }
    await addSupportMessage(admin, ticket.id, body, message.contactName ?? null);
    await deliverHeldReplies(admin, ticket.id);
    await save('support', { draft });
    return true;
  }

  if (stage === 'chatting') {
    // The ordinary conversation. Kept alive while the parent writes.
    await save('chatting', { draft });
    return true;
  }

  if (stage === 'menu') {
    const choice =
      pickNumber(['ticket', 'status', 'message', 'support', 'switch'] as const, message.body) ??
      (word.includes('status') ? 'status' : word.includes('ticket') ? 'ticket' : null);
    if (choice === 'ticket') return beginTicket(admin, schoolId, message.from, deps, save);
    if (choice === 'support') return beginSupport(admin, schoolId, message, deps, save);
    if (choice === 'switch' && deps.switchSchool) {
      await deps.switchSchool();
      return true;
    }
    if (choice === 'status') {
      const tickets = await parentTickets(admin, schoolId, message.from);
      if (tickets.length === 0) {
        await save('menu');
        await deps.say(DESK_TEXT.noTickets);
        return true;
      }
      const recent = tickets.slice(0, 5).map((t) => ({ id: t.id, name: `${t.ticket_no} — ${t.subject}` }));
      await save('ask_ticket_no', { options: recent });
      await deps.say(DESK_TEXT.askTicketNo(recent));
      return true;
    }
    // "3", or a message typed straight away: it is for the office, and it is there.
    await save('chatting');
    await deps.say(choice === 'message' ? DESK_TEXT.chatting : DESK_TEXT.passedOn);
    return true;
  }

  /* Building a ticket. */
  if (word === 'cancel' || word === 'stop') {
    await save('chatting');
    await deps.say(DESK_TEXT.cancelled);
    return true;
  }

  const wrong = async (again: string) => {
    if (attempts >= MAX_ATTEMPTS) {
      await save('chatting');
      await deps.say(DESK_TEXT.gaveUp);
    } else {
      await save(stage, { draft, options: shown, attempts });
      await deps.say(again);
    }
    return true;
  };

  /*
    The child's name (or admission number) and the parent's mobile may come
    together in one message — "Ravi Kumar 98765 43210" — and then both steps
    are done at once. The number is taken out before the name is looked up,
    so it never makes the name "not found".
  */
  let typedMobile: string | null = null;
  if (stage === 'find_student') {
    const { name: typed, mobile } = splitNameAndNumber(message.body);
    if (!typed) return wrong(DESK_TEXT.findStudent);
    const found = await findStudent(admin, schoolId, typed);
    if (found === 'many') return wrong(DESK_TEXT.sameName);
    if (!found) return wrong(DESK_TEXT.studentNotFound);
    draft = { student_id: found.id };
    if (!mobile) {
      await save('verify_guardian', { draft, options: [{ id: found.id, name: found.first }] });
      await deps.say(DESK_TEXT.verifyGuardian(found.first));
      return true;
    }
    typedMobile = mobile;
    shown.splice(0, shown.length, { id: found.id, name: found.first });
  }

  if (stage === 'verify_guardian' || typedMobile) {
    const first = shown[0]?.name ?? 'your child';
    const mobile = typedMobile ?? extractMobile(message.body);
    if (!mobile) return wrong(DESK_TEXT.verifyGuardian(first));
    const guardianId = await guardianOfStudent(admin, schoolId, draft.student_id ?? '', mobile);
    if (!guardianId && typedMobile) {
      // The child is found; only the number is wrong. Ask for it on its own.
      await save('verify_guardian', { draft, options: shown, attempts });
      await deps.say(DESK_TEXT.guardianMismatch(first));
      return true;
    }
    if (!guardianId) return wrong(DESK_TEXT.guardianMismatch(first));
    // Remembered, so the next ticket — and checking one — needs no questions.
    await admin.from('whatsapp_routing').upsert({
      from_number: message.from,
      stage: 'assigned',
      school_id: schoolId,
      verified_number: mobile,
      updated_at: now.toISOString(),
    });
    await deps.say(DESK_TEXT.verified(first));
    return askTopic(admin, schoolId, { student_id: draft.student_id, guardian_id: guardianId }, deps, save);
  }

  if (stage === 'ask_ticket_no') {
    const tickets = await parentTickets(admin, schoolId, message.from);
    const picked = pickNumber(shown, message.body);
    const typed = (message.body ?? '').toUpperCase().replace(/\s+/g, '');
    const ticket =
      (picked && tickets.find((t) => t.id === picked.id)) ||
      tickets.find((t) => t.ticket_no.toUpperCase() === typed) ||
      (/^\d{1,6}$/.test(typed) ? tickets.find((t) => t.ticket_no.endsWith(`-${typed.padStart(4, '0')}`)) : undefined);
    if (!ticket) return wrong(DESK_TEXT.ticketNotFound);
    await save('chatting');
    await deps.say(await describeTicket(admin, schoolId, ticket));
    return true;
  }

  if (stage === 'pick_student' || stage === 'pick_queue' || stage === 'pick_category') {
    const picked = pickNumber(shown, message.body);
    const list =
      stage === 'pick_student'
        ? DESK_TEXT.pickStudent(shown)
        : stage === 'pick_queue'
          ? DESK_TEXT.pickQueue(shown)
          : DESK_TEXT.pickCategory(shown);
    if (!picked) return wrong(`${DESK_TEXT.wrongChoice} ${list}`);
    if (stage === 'pick_student') {
      return askTopic(
        admin,
        schoolId,
        { ...draft, student_id: picked.id, guardian_id: picked.guardian_id ?? draft.guardian_id },
        deps,
        save,
      );
    }
    if (stage === 'pick_queue') {
      return askCategory(admin, schoolId, { ...draft, queue_id: picked.id }, deps, save);
    }
    await save('ask_subject', { draft: { ...draft, category_id: picked.id } });
    await deps.say(DESK_TEXT.askSubject);
    return true;
  }

  const text = (message.body ?? '').trim();
  if (stage === 'ask_subject') {
    if (!text) return wrong(DESK_TEXT.needText);
    if (text.length < SUBJECT_MIN || text.length > SUBJECT_MAX) return wrong(DESK_TEXT.subjectLength);
    await save('ask_description', { draft: { ...draft, subject: text } });
    await deps.say(DESK_TEXT.askDescription);
    return true;
  }

  /* ask_description: the last answer, so the ticket is filed. */
  if (!text) return wrong(DESK_TEXT.needText);
  if (text.length < DESCRIPTION_MIN || text.length > DESCRIPTION_MAX) return wrong(DESK_TEXT.descriptionLength);
  return fileTicket(admin, schoolId, message.from, draft, text, deps, save, now);
}

/**
 * Hand the chat to SchoolRadar's own support team: open (or carry on) the
 * number's ticket on the platform desk, with who is asking for the team.
 */
async function beginSupport(admin: Admin, schoolId: string, message: DeskMessage, deps: DeskDeps, save: Save) {
  const guardians = await guardianFor(admin, schoolId, message.from);
  const [{ data: school }, { data: route }, { data: links }] = await Promise.all([
    admin.from('schools').select('name, code').eq('id', schoolId).maybeSingle(),
    admin.from('whatsapp_routing').select('verified_number').eq('from_number', message.from).maybeSingle(),
    guardians.length
      ? admin
          .from('guardian_students')
          .select('student_id')
          .eq('school_id', schoolId)
          .in('guardian_id', guardians.map((g) => g.id))
      : Promise.resolve({ data: [] as { student_id: string }[] }),
  ]);
  const studentIds = [...new Set((links ?? []).map((link) => link.student_id))];
  const { data: students } = studentIds.length
    ? await admin.from('students').select('first_name, last_name, admission_no').eq('school_id', schoolId).in('id', studentIds)
    : { data: [] as { first_name: string; last_name: string | null; admission_no: string | null }[] };

  const guardian = guardians[0] ?? null;
  const name = guardian?.full_name ?? message.contactName ?? null;
  const details = [
    `Customer: ${guardian ? `${guardian.full_name} (parent)` : `not matched to a guardian${message.contactName ? ` — WhatsApp name “${message.contactName}”` : ''}`}`,
    `WhatsApp: +${message.from.replace(/\D/g, '')}`,
    ...(route?.verified_number ? [`Registered number given: ${route.verified_number}`] : []),
    ...(guardian?.email ? [`Email: ${guardian.email}`] : []),
    `School: ${school?.name ?? 'unknown'}${school?.code ? ` (${school.code})` : ''}`,
    ...((students ?? []).length
      ? [
          `Children: ${(students ?? [])
            .map((s) => `${[s.first_name, s.last_name].filter(Boolean).join(' ')}${s.admission_no ? ` (adm. ${s.admission_no})` : ''}`)
            .join(', ')}`,
        ]
      : []),
  ];

  const chat = await openSupportChat(admin, { schoolId, from: message.from, name, details });
  if (!chat) {
    await save('chatting');
    await deps.say(DESK_TEXT.supportFailed);
    return true;
  }
  await save('support', { draft: { support_ticket_id: chat.ticketId } });
  await deps.say(chat.reused ? SUPPORT_TEXT.resumed(chat.reference) : SUPPORT_TEXT.connected(chat.reference));
  await deliverHeldReplies(admin, chat.ticketId);
  return true;
}

function menuAfterMinutes(): number {
  const raw = Number(process.env.WHATSAPP_MENU_AFTER_MINUTES);
  return Number.isFinite(raw) && raw >= 1 && raw <= 24 * 60 ? raw : DEFAULT_MENU_AFTER_MINUTES;
}

interface ParentTicket {
  id: string;
  ticket_no: string;
  subject: string;
  status: string;
  created_at: string;
  updated_at: string;
}

/**
 * The tickets this parent may ask about: raised from this WhatsApp number, or
 * by their guardian record (in the portal, the app, or by the office for them).
 * Never anybody else's — the number they type is looked up only among these.
 */
async function parentTickets(admin: Admin, schoolId: string, from: string): Promise<ParentTicket[]> {
  const guardians = await guardianFor(admin, schoolId, from);
  const columns = 'id, ticket_no, subject, status, created_at, updated_at';
  const [{ data: byNumber }, { data: byGuardian }] = await Promise.all([
    admin
      .from('tickets')
      .select(columns)
      .eq('school_id', schoolId)
      .eq('whatsapp_number', from)
      .order('created_at', { ascending: false })
      .limit(50),
    guardians.length
      ? admin
          .from('tickets')
          .select(columns)
          .eq('school_id', schoolId)
          .in('guardian_id', guardians.map((g) => g.id))
          .order('created_at', { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [] as ParentTicket[] }),
  ]);
  const all = new Map<string, ParentTicket>();
  for (const ticket of [...(byNumber ?? []), ...(byGuardian ?? [])]) all.set(ticket.id, ticket);
  return [...all.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

const indianTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

async function describeTicket(admin: Admin, schoolId: string, ticket: ParentTicket): Promise<string> {
  const [{ data: status }, { data: school }] = await Promise.all([
    admin.from('ticket_statuses').select('name').eq('school_id', schoolId).eq('slug', ticket.status).maybeSingle(),
    admin.from('schools').select('subdomain').eq('id', schoolId).maybeSingle(),
  ]);
  const tidy = ticket.status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return DESK_TEXT.ticketStatus({
    ticketNo: ticket.ticket_no,
    subject: ticket.subject,
    status: status?.name ?? tidy,
    raisedOn: indianTime(ticket.created_at),
    updatedOn: indianTime(ticket.updated_at),
    link: ticketLink(school?.subdomain, ticket.id),
  });
}

type Save = (stage: DeskStage, extra?: { draft?: Draft; options?: Option[]; attempts?: number }) => PromiseLike<unknown>;

/** The menu, greeting the person by name and saying how they belong here. */
async function menuFor(admin: Admin, schoolId: string, from: string): Promise<string> {
  const [school, { data: route }] = await Promise.all([
    schoolName(admin, schoolId),
    admin.from('whatsapp_routing').select('verified_number').eq('from_number', from).maybeSingle(),
  ]);
  const numbers = [from, ...(route?.verified_number ? [route.verified_number] : [])];
  const [guardians, links] = await Promise.all([
    guardianFor(admin, schoolId, from, route?.verified_number ?? null),
    linkedSchools(admin, numbers, [schoolId]),
  ]);
  const role = links.get(schoolId) ?? null;
  let name: string | null = guardians[0]?.full_name ?? null;
  if (!name && role) {
    const { data: staff } = await admin
      .from('staff')
      .select('first_name')
      .eq('school_id', schoolId)
      .in('phone', numbers.flatMap(numberVariants))
      .limit(1);
    name = staff?.[0]?.first_name ?? null;
  }
  return DESK_TEXT.menu(school, { name, role });
}

async function schoolName(admin: Admin, schoolId: string): Promise<string> {
  const { data } = await admin.from('schools').select('name').eq('id', schoolId).maybeSingle();
  return data?.name ?? 'your school';
}

/**
 * The guardian writing, at this school: by the number they write from, or by
 * the registered number they typed to prove their school.
 */
async function guardianFor(admin: Admin, schoolId: string, from: string, known?: string | null) {
  // `known`: the verified number, when the caller has already read it.
  const verified =
    known !== undefined
      ? known
      : (await admin.from('whatsapp_routing').select('verified_number').eq('from_number', from).maybeSingle()).data
          ?.verified_number ?? null;
  const variants = [...numberVariants(from), ...(verified ? numberVariants(verified) : [])];
  const { data } = await admin
    .from('guardians')
    .select('id, full_name, phone, email, profile_id')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .in('phone', variants)
    .limit(5);
  return data ?? [];
}

async function beginTicket(admin: Admin, schoolId: string, from: string, deps: DeskDeps, save: Save) {
  const guardians = await guardianFor(admin, schoolId, from);
  if (guardians.length === 0) {
    // Not a number the school has: find the child, then confirm with the
    // number the school has for them.
    await save('find_student');
    await deps.say(DESK_TEXT.findStudent);
    return true;
  }

  const { data: links } = await admin
    .from('guardian_students')
    .select('guardian_id, student_id')
    .eq('school_id', schoolId)
    .in('guardian_id', guardians.map((g) => g.id));
  const studentIds = [...new Set((links ?? []).map((link) => link.student_id))];
  const { data: students } = studentIds.length
    ? await admin
        .from('students')
        .select('id, first_name, last_name, status')
        .eq('school_id', schoolId)
        .in('id', studentIds)
    : { data: [] };
  const children = (students ?? [])
    .filter((student) => student.status === 'active')
    .map((student) => ({
      id: student.id,
      name: [student.first_name, student.last_name].filter(Boolean).join(' '),
      // The guardian row linking this child to the number — the one the ticket names.
      guardian_id: (links ?? []).find((link) => link.student_id === student.id)?.guardian_id ?? guardians[0].id,
    }));

  if (children.length === 0) {
    await save('find_student');
    await deps.say(DESK_TEXT.findStudent);
    return true;
  }

  if (children.length > 1) {
    await save('pick_student', { draft: { guardian_id: guardians[0].id }, options: children });
    await deps.say(DESK_TEXT.pickStudent(children));
    return true;
  }
  return askTopic(admin, schoolId, { guardian_id: children[0].guardian_id, student_id: children[0].id }, deps, save);
}

const normalName = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * One active student at this school, by admission number or full name.
 * 'many' when a name is shared — then the admission number is asked for, and
 * no list of other people's children is ever shown.
 */
async function findStudent(
  admin: Admin,
  schoolId: string,
  typed: string,
): Promise<{ id: string; first: string } | 'many' | null> {
  const columns = 'id, first_name, last_name, admission_no, status';
  const compact = typed.replace(/\s+/g, '');
  const { data: byNumber } = await admin
    .from('students')
    .select(columns)
    .eq('school_id', schoolId)
    .in('admission_no', [...new Set([typed, compact, compact.toUpperCase()])])
    .limit(3);
  const numbered = (byNumber ?? []).filter((s) => s.status === 'active');
  if (numbered.length === 1) return { id: numbered[0].id, first: numbered[0].first_name };

  const want = normalName(typed);
  const firstWord = want.split(' ')[0];
  if (!firstWord || firstWord.length < 2) return null;
  const { data: byName } = await admin
    .from('students')
    .select(columns)
    .eq('school_id', schoolId)
    .ilike('first_name', `${firstWord}%`)
    .limit(200);
  const named = (byName ?? []).filter(
    (s) => s.status === 'active' && normalName([s.first_name, s.last_name].filter(Boolean).join(' ')) === want,
  );
  if (named.length > 1) return 'many';
  return named.length === 1 ? { id: named[0].id, first: named[0].first_name } : null;
}

/** The guardian of this student whose registered number is the one typed. */
async function guardianOfStudent(admin: Admin, schoolId: string, studentId: string, mobile: string) {
  const { data: links } = await admin
    .from('guardian_students')
    .select('guardian_id')
    .eq('school_id', schoolId)
    .eq('student_id', studentId);
  const ids = (links ?? []).map((link) => link.guardian_id);
  if (ids.length === 0) return null;
  const { data: guardians } = await admin
    .from('guardians')
    .select('id')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .in('id', ids)
    .in('phone', numberVariants(mobile))
    .limit(1);
  return guardians?.[0]?.id ?? null;
}

async function askTopic(admin: Admin, schoolId: string, draft: Draft, deps: DeskDeps, save: Save) {
  const { data: queues } = await admin
    .from('ticket_queues')
    .select('id, name, sort_order')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .eq('open_to_parents', true)
    .order('sort_order')
    .order('name');
  const topics = (queues ?? []).map((queue) => ({ id: queue.id, name: queue.name }));
  if (topics.length === 0) {
    await save('chatting');
    await deps.say(DESK_TEXT.noTopics);
    return true;
  }
  if (topics.length === 1) return askCategory(admin, schoolId, { ...draft, queue_id: topics[0].id }, deps, save);
  await save('pick_queue', { draft, options: topics });
  await deps.say(DESK_TEXT.pickQueue(topics));
  return true;
}

async function askCategory(admin: Admin, schoolId: string, draft: Draft, deps: DeskDeps, save: Save) {
  const { data: categories } = await admin
    .from('ticket_categories')
    .select('id, name, sort_order')
    .eq('school_id', schoolId)
    .eq('queue_id', draft.queue_id!)
    .eq('is_active', true)
    .order('sort_order')
    .order('name');
  const kinds = (categories ?? []).map((category) => ({ id: category.id, name: category.name }));
  if (kinds.length > 0) {
    await save('pick_category', { draft, options: kinds });
    await deps.say(DESK_TEXT.pickCategory(kinds));
    return true;
  }
  await save('ask_subject', { draft: { ...draft, category_id: null } });
  await deps.say(DESK_TEXT.askSubject);
  return true;
}

async function fileTicket(
  admin: Admin,
  schoolId: string,
  from: string,
  draft: Draft,
  description: string,
  deps: DeskDeps,
  save: Save,
  now: Date,
) {
  const [{ data: queue }, { data: guardian }, { data: school }] = await Promise.all([
    admin
      .from('ticket_queues')
      .select('id, name, default_priority')
      .eq('school_id', schoolId)
      .eq('id', draft.queue_id ?? '')
      .eq('is_active', true)
      .eq('open_to_parents', true)
      .maybeSingle(),
    admin
      .from('guardians')
      .select('id, full_name, phone, email, profile_id')
      .eq('school_id', schoolId)
      .eq('id', draft.guardian_id ?? '')
      .maybeSingle(),
    admin.from('schools').select('name, subdomain').eq('id', schoolId).maybeSingle(),
  ]);

  if (!queue || !guardian || !draft.student_id || !draft.subject) {
    await save('chatting');
    await deps.say(DESK_TEXT.failed);
    return true;
  }

  const { data: ticket, error } = await admin
    .from('tickets')
    .insert({
      school_id: schoolId,
      subject: draft.subject,
      description,
      queue_id: queue.id,
      category_id: draft.category_id ?? null,
      priority: queue.default_priority,
      raised_by: guardian.profile_id,
      raised_as: 'parent',
      student_id: draft.student_id,
      guardian_id: guardian.id,
      contact_name: guardian.full_name,
      contact_phone: guardian.phone,
      contact_email: guardian.email,
      whatsapp_number: from,
    })
    .select('id, ticket_no, subject')
    .single();

  if (error || !ticket) {
    console.error('WhatsApp ticket could not be filed', error?.message);
    await save('chatting');
    await deps.say(DESK_TEXT.failed);
    return true;
  }

  const files = draft.attachments?.length && deps.attach
    ? await deps.attach(ticket.id, draft.attachments, guardian.profile_id)
    : 0;
  await save('chatting', {
    draft: {
      last_ticket_id: ticket.id,
      last_ticket_no: ticket.ticket_no,
      last_ticket_at: now.toISOString(),
      last_ticket_by: guardian.profile_id,
    },
  });
  await deps.say(
    DESK_TEXT.created(ticket.ticket_no, school?.name ?? 'your school', ticketLink(school?.subdomain, ticket.id), files),
  );
  try {
    await deps.raised?.({
      schoolId,
      ticketId: ticket.id,
      ticketNo: ticket.ticket_no,
      subject: ticket.subject,
      queueId: queue.id,
      queueName: queue.name,
      raisedByProfileId: guardian.profile_id,
      studentId: draft.student_id,
    });
  } catch (caught) {
    console.error('WhatsApp ticket notification failed', caught);
  }
  return true;
}

function idleMinutes(): number {
  const raw = Number(process.env.WHATSAPP_ROUTING_IDLE_MINUTES);
  return Number.isFinite(raw) && raw >= 1 && raw <= 600 ? raw : DEFAULT_IDLE_MINUTES;
}

/**
 * The dispatch sweep's half for the menu. A ticket left half-way is abandoned
 * with a note; a menu nobody answered quietly becomes the ordinary chat (what
 * they wrote is already with the office, so there is nothing to close).
 */
export async function closeIdleDeskChats(
  admin: Admin,
  now: Date,
  sayFor: (schoolId: string, to: string) => (text: string) => Promise<void>,
): Promise<{ closed: number; error?: string }> {
  const idleSince = new Date(now.getTime() - idleMinutes() * 60_000).toISOString();
  const { data: idle, error } = await admin
    .from('whatsapp_desk')
    .select('from_number, school_id, stage, updated_at')
    .in('stage', ['menu', ...DESK_ASKING])
    .lt('updated_at', idleSince)
    .limit(50);
  if (error) return { closed: 0, error: error.message };

  let closed = 0;
  for (const row of idle ?? []) {
    const asking = row.stage !== 'menu';
    const { data: claimed } = await admin
      .from('whatsapp_desk')
      // A menu nobody answered closes too (not "chatting"), so the next
      // message is greeted with the menu instead of passing silently.
      .update({ stage: 'closed', draft: {} as never, options: [] as never, updated_at: now.toISOString() })
      .eq('from_number', row.from_number)
      .eq('stage', row.stage)
      .select('from_number');
    if (!claimed || claimed.length === 0) continue;
    closed += 1;
    const withinWindow = now.getTime() - new Date(row.updated_at).getTime() < 23 * 60 * 60 * 1000;
    if (asking && withinWindow) await sayFor(row.school_id, row.from_number)(DESK_TEXT.abandoned);
  }
  return { closed };
}
