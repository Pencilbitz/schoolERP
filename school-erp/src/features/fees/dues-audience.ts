/**
 * Who a fee reminder goes to, and how it travels.
 *
 * A PLAIN module, like `sms-template.ts` and for the same reason: the dialog a
 * clerk ticks boxes in is a client component, the code that resolves a phone
 * number and dials it is `server-only`, and both have to agree on the same four
 * words. Putting the vocabulary in either half would mean the other retypes it,
 * and a reminder sent to "guardian" that the picker calls "Guardian " is a bug
 * nobody sees until a family is not told what they owe.
 *
 * ── Why four recipients rather than one ────────────────────────────────────
 * The old reminder took `guardian_phone or phone`, one number, one message.
 * That is not how a school chases money: the fee conversation in most families
 * is had with one parent and the money is paid by the other, and an office that
 * can only reach whichever number was typed at admission ends up ringing round
 * by hand. Both parents, the named guardian and — for a boarder or a college
 * student — the student themselves are each separately addressable, and the
 * school decides which of them to trouble.
 */

export const DUES_AUDIENCES = ['father', 'mother', 'guardian', 'student'] as const;
export type DuesAudience = (typeof DUES_AUDIENCES)[number];

export const DUES_AUDIENCE_LABELS: Record<DuesAudience, string> = {
  father: 'Father',
  mother: 'Mother',
  guardian: 'Guardian',
  student: 'Student',
};

/**
 * One line each, and that is a layout constraint as much as an editorial one.
 *
 * These sit in a two-column grid of four cells. The old wording ran to three
 * lines for the guardian and one for the student, so the grid's rows took the
 * height of their tallest cell and the block below it moved every time a
 * different class was opened. Saying where the number comes from is worth a
 * line; repeating the recipient's own name back at them in the hint under their
 * name was what made it two.
 */
export const DUES_AUDIENCE_HINTS: Record<DuesAudience, string> = {
  father: 'From the guardian record, or the admission form',
  mother: 'From the guardian record, or the admission form',
  guardian: 'Often the same number as a parent',
  student: 'Their own contact and portal login',
};

/**
 * Everyone but the student, which is the sensible opening position: a fee
 * demand is addressed to whoever pays it. Deduplication by address (see
 * `reminders.ts`) means ticking all three does not send one parent the same
 * SMS twice when the guardian number is also theirs.
 */
export const DEFAULT_DUES_AUDIENCES: DuesAudience[] = ['father', 'mother', 'guardian'];

/**
 * The five ways of saying it.
 *
 * The first three are `lib/messaging` channels and cost the school money per
 * message. The last two cost nothing and travel inside this product: the bell
 * writes a row in `notifications`, which the parent portal already reads
 * (0012), and chat posts into the family's own thread (0111). That difference
 * is why neither free channel is ever the only one pre-ticked — a family who
 * has not activated a portal login would be "reminded" into a page they cannot
 * open.
 *
 * ── Why chat is a channel and the notice board is not ──────────────────
 * A fee reminder names a child and a sum of money. Chat is addressed to one
 * family and nobody else can read it, which is the same privacy the SMS has.
 * The notice board is not: `communications` is targeted at an AUDIENCE — whole
 * school, parents, one class — with no per-student row, so publishing a dues
 * reminder there would tell a class what one family owes. The communication
 * module offers `notice` because a notice is public by nature; this screen
 * cannot borrow it without turning a private debt into a broadcast.
 */
export const DUES_CHANNELS = ['sms', 'whatsapp', 'email', 'notification', 'chat'] as const;
export type DuesChannel = (typeof DUES_CHANNELS)[number];

export const DUES_CHANNEL_LABELS: Record<DuesChannel, string> = {
  sms: 'SMS',
  whatsapp: 'WhatsApp',
  email: 'Email',
  notification: 'Portal notification',
  chat: 'Chat',
};

export const DUES_CHANNEL_HINTS: Record<DuesChannel, string> = {
  sms: 'The registered DLT template. Charged per message.',
  whatsapp: 'Sent to the same mobile numbers, through the school’s WhatsApp account.',
  email: 'The full statement — outstanding, overdue and the date it was read on.',
  notification: 'The bell inside the parent portal. Free, and only reaches an activated login.',
  chat: 'A message in the family’s thread with you. Free, and they can reply to it.',
};


export interface ChannelTally {
  channel: DuesChannel;
  sent: number;
  failed: number;
  skipped: number;
}

export interface ReminderSummary {
  /** Families a message was actually attempted for. */
  families: number;
  sent: number;
  failed: number;
  skipped: number;
  byChannel: ChannelTally[];
  /** What went wrong, once per distinct reason rather than once per family. */
  notes: string[];
}
