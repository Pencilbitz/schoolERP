'use client';

import {
  AlertCircle,
  Bell,
  Bold,
  Braces,
  Building2,
  CalendarClock,
  Check,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Eye,
  File,
  FileEdit,
  FileImage,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Heading,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Replace,
  Route,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Tag,
  TriangleAlert,
  Undo2,
  UserPlus,
  Users,
  X,
  Zap,
  type AppIcon,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Tickable } from '@/components/shared/board-atoms';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DLT_BLANK_MAX, fillBlanks, findBlanks, matchesRegistered, type Blank } from './blanks';
import {
  CHANNEL_META,
  COMMUNICATION_CHIP,
  COMMUNICATION_CROWN,
  channelMeta,
  type ChannelMeta,
} from './channel-style';
import { MARKERS, renderEmailHtml, renderPlainText } from './markup';
import { useTransition } from '@/hooks/use-transition';
import { createClient } from '@/lib/supabase/client';
import {
  composeCommunication,
  previewAudience,
  searchPeople,
  sendCommunication,
  type PersonHit,
} from './actions';
import {
  COMPOSE_PRIORITIES,
  GENDER_FILTERS,
  GENDER_LABELS,
  OFFERED_SEGMENT_KINDS,
  SEGMENT_KINDS,
  SEGMENT_LABELS,
  SMART_CASCADE,
  effectiveChannels,
  type SegmentKind,
} from './schema';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { CommunicationChannel } from '@/types/database';

/* -------------------------------------------------------------------------- */
/* What the picker offers                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The filters each group can be narrowed by.
 *
 * Supplied by the page rather than fetched here, because they are the same
 * departments and classes every other screen shows and a second source for them
 * is a second thing to be wrong. `id` is what travels into `segments`; `label`
 * is only ever displayed.
 */
export interface FilterOption {
  id: string;
  label: string;
  /** Sections nest under their class, and are chosen the same way. */
  children?: FilterOption[];
}

export interface AudienceCatalogue {
  parents: FilterOption[];
  staff: FilterOption[];
  students: FilterOption[];
  applicants: FilterOption[];
  others: FilterOption[];
  /** Staff roles. Nobody else in this system holds one. */
  roles: FilterOption[];
  /** The houses a school sorts children into. */
  houses: FilterOption[];
  /** Bus routes, for "everyone on the Palladam run". */
  routes: FilterOption[];
}

/** Which groups record a gender, and can therefore be narrowed by one.
 *
 *  Parents are on the list even though `guardians` has no gender column: for
 *  that group the facet means the CHILD's gender, which is what a school
 *  addressing "the parents of the girls" is actually asking for. */
const GENDERED: SegmentKind[] = ['students', 'staff', 'applicants', 'parents'];


interface Segment {
  kind: SegmentKind;
  filters: string[];
  roles: string[];
  genders: ('M' | 'F')[];
  ids: string[];
  /** Class or section ids — parents narrow by their children's class. */
  classes: string[];
  houses: string[];
  routes: string[];
  /** Named children, for "the parents of exactly these students". */
  children: string[];
}

/** Named individuals, kept beside the ids so the chips can show names. */
type PickedPeople = Record<string, { id: string; name: string }[]>;

/**
 * A selection handed over from another screen, ready to address.
 *
 * `selected` is what was ticked there and `people` is what came across; they
 * differ only when the handoff's cap bit, and the composer says so rather than
 * letting a sender believe all six hundred arrived. See `handoff.ts`.
 */
export interface CarriedAudience {
  kind: SegmentKind;
  people: { id: string; name: string }[];
  selected: number;
  /** Where the selection was made, in the sender's words. */
  origin: string;
}

interface ChannelReach {
  reachable: number;
  missing: number;
  invalid: number;
}

interface AudienceReach {
  total: number;
  /** Who may be notified at all: anybody with a login, device or not. */
  push: ChannelReach;
  /** Of those, how many a push will wake while the app or browser is closed. */
  devices: number;
  email: ChannelReach;
  sms: ChannelReach;
  unreachable: number;
  /** People per combination of channels held — see `audience.ts`. */
  combos: Record<string, number>;
  /**
   * What smart mode will actually buy, counted per person on the server with
   * the cascade's own tests. Never recomputed here from the per-channel
   * figures — those are independent counts over the same people, and
   * subtracting one from another is how this screen came to promise "no text
   * messages" for a send that bought five. See `audience.ts`.
   */
  cascade: { push: number; email: number; sms: number; unreachable: number };
}

const EMPTY_REACH: AudienceReach = {
  total: 0,
  push: { reachable: 0, missing: 0, invalid: 0 },
  devices: 0,
  email: { reachable: 0, missing: 0, invalid: 0 },
  sms: { reachable: 0, missing: 0, invalid: 0 },
  unreachable: 0,
  combos: {},
  cascade: { push: 0, email: 0, sms: 0, unreachable: 0 },
};

/**
 * How many people the CHOSEN channels reach between them.
 *
 * `reach.unreachable` answers a different question — reachable on nothing at
 * all — and using it once SMS has been dropped from the route reports a
 * hundred percent coverage for a campaign that will miss everybody who only
 * has a phone number. Summed off `combos`, so somebody holding two of the
 * chosen channels is counted once.
 */
function reachableBy(reach: AudienceReach, channels: readonly string[]): number {
  const wanted = new Set(channels.map((entry) => (entry === 'whatsapp' ? 'sms' : entry)));
  if (wanted.size === 0) return 0;

  let total = 0;
  for (const [signature, count] of Object.entries(reach.combos)) {
    if (signature === '') continue;
    if (signature.split(',').some((entry) => wanted.has(entry))) total += count;
  }
  return total;
}

/**
 * What this campaign will actually do, channel by channel — and therefore how
 * many of the audience it reaches.
 *
 * ── Why this is one function and not three ────────────────────────────────
 * The composer's green "reaches N of M" line, the review window's "how they
 * will get it" list and the toast after the send all answer the same question,
 * and they used to answer it in three different places with three different
 * sums. The review window's was wrong, in the direction that costs money:
 *
 *     let left = willReach;
 *     for (const step of [push, email, sms])
 *       left -= Math.min(left, reach[step].reachable);
 *
 * `reach.devices`, `reach.email.reachable` and `reach.sms.reachable` are
 * independent per-person counts over the SAME people, so the first rung
 * consumed people off `left` that it was not carrying. Ten recipients where
 * five hold a device and an email and five hold nothing but a phone: push took
 * 5, email took min(5,5) = 5, `left` hit zero and the "text message" line was
 * dropped altogether — for a send that buys five texts. `routeCascade` routes
 * 5 push and 5 SMS, which is what the school is billed for.
 *
 * So the cascade is no longer re-derived here at all: `reach.cascade` is
 * counted per person on the server, by `reachOf`, using the cascade's own
 * tests. This function only picks which of the three answers applies.
 */
function sendPlan(
  reach: AudienceReach,
  carriers: readonly string[],
  mode: 'smart' | 'normal',
): { plan: { label: string; count: number; note: string }[]; willReach: number } {
  /* ---- The board: published, not delivered -------------------------- */
  //
  // Nobody is "unreachable" on a notice — anybody who can open the portal can
  // read it — so the carrier arithmetic does not apply. Without this the
  // review window said "No one can be reached on the chosen channels" and
  // offered to send a notice to 0 people, because `reachableBy` counts
  // phones, emails and logins and a board needs none of them.
  if (carriers.length > 0 && carriers.every((entry) => entry === 'notice')) {
    return {
      plan:
        reach.total > 0
          ? [
              {
                label: 'the notice board',
                count: reach.total,
                note: 'free · on their portal, nothing sent',
              },
            ]
          : [],
      willReach: reach.total,
    };
  }

  if (mode === 'smart') {
    /*
     * The cascade, as the sender will actually walk it.
     *
     * Every rung is gated on `carriers` rather than assumed, because smart
     * mode's cascade is no longer invariably all three: a school with no DLT
     * registration drops the SMS rung and keeps the cascade (see
     * `effectiveChannels`). While that was impossible this listed
     * `cascade.sms` unconditionally, so the review window would have quoted
     * "47 by text message · costs money" for a send that buys none.
     */
    const plan: { label: string; count: number; note: string }[] = [];
    if (carriers.includes('push') && reach.cascade.push > 0) {
      plan.push({ label: 'the school app', count: reach.cascade.push, note: 'free' });
    }
    if (carriers.includes('email') && reach.cascade.email > 0) {
      plan.push({ label: 'email', count: reach.cascade.email, note: 'free' });
    }
    if (carriers.includes('sms') && reach.cascade.sms > 0) {
      plan.push({ label: 'text message', count: reach.cascade.sms, note: 'costs money' });
    }
    /*
     * The rungs this send actually walks, added up — not `total -
     * cascade.unreachable`.
     *
     * Not `reachableBy` either: that counts anybody holding a login, and the
     * cascade stops at the app only for a REGISTERED DEVICE. Somebody with a
     * login, no device, no email and no number is reachable by nothing here,
     * and `cascade.unreachable` is the only figure that knows it.
     *
     * The four cascade figures PARTITION the audience (`reachOf` routes each
     * person to exactly one of them), so with all three rungs in play this is
     * the same number the subtraction gave. With the SMS rung dropped it is
     * not: the people only a text could have reached are not "unreachable" by
     * the cascade's count, and subtracting alone would have promised the
     * sender the whole school for a send covering the half of it that holds a
     * device or an address.
     */
    const willReach =
      (carriers.includes('push') ? reach.cascade.push : 0) +
      (carriers.includes('email') ? reach.cascade.email : 0) +
      (carriers.includes('sms') ? reach.cascade.sms : 0);
    return { plan, willReach };
  }

  /* ---- Normal mode: everyone, on every ticked channel ---------------- */
  const plan: { label: string; count: number; note: string }[] = [];
  for (const channel of carriers) {
    if (channel === 'whatsapp') {
      if (reach.sms.reachable > 0) {
        plan.push({
          label: 'WhatsApp',
          count: reach.sms.reachable,
          note: 'counted from mobile numbers',
        });
      }
      continue;
    }
    if (channel !== 'push' && channel !== 'email' && channel !== 'sms') continue;
    const stat = reach[channel];
    if (stat.reachable === 0) continue;
    plan.push({
      label:
        channel === 'push' ? 'the school app' : channel === 'email' ? 'email' : 'text message',
      count: stat.reachable,
      note:
        channel === 'sms'
          ? 'costs money'
          : channel === 'push'
            ? // Said out loud, because the two halves reach differently: the
              // in-app copy is waiting when they open it, and only a
              // registered device is woken while the app is closed.
              reach.devices > 0
              ? `free · ${reach.devices} pushed while closed`
              : 'free · in the app; no devices registered for push yet'
            : 'free',
    });
  }

  return { plan, willReach: reachableBy(reach, carriers) };
}

const SEGMENT_ICONS: Record<SegmentKind, AppIcon> = {
  parents: Users,
  staff: Building2,
  students: GraduationCap,
  applicants: UserPlus,
  others: Users,
};

/**
 * The channels the composer offers, and what each one is missing when it
 * cannot reach somebody.
 *
 * WhatsApp became real in 0144. Its reach is counted from mobile numbers,
 * because that is the honest thing available: this system knows a number and
 * cannot know whether WhatsApp is installed on it. Meta refuses the ones that
 * are not, explicitly, and the log records the refusal — a truthful "we tried
 * and it bounced" rather than a reach figure invented here.
 */
/**
 * The board, as a tick of its own — and the composer's only door into it.
 *
 * ── What was missing ──────────────────────────────────────────────────────
 * `CHANNEL_META` holds the four CARRIERS (push, email, SMS, WhatsApp) because
 * that is what the mailbox's channel filter and the row badges are about. The
 * composer read its ticks straight off it, so the commonest free thing a
 * school does — putting something on the board — could not be composed in the
 * browser at all. The mailbox had a Notices folder, the dashboard had a
 * notices count and `landsIn('notices')` had a redirect, all pointing at a
 * folder whose only new occupants came from the phone (`/staff/notices/new`)
 * or from editing an existing campaign through the legacy dialog.
 *
 * It is declared here rather than added to `CHANNEL_META` deliberately: that
 * list is the carriers, and 0589's Notices folder exists precisely because a
 * notice is NOT one more way of sending something. The hue is the folder's own
 * (96) so the tick and the folder read as the same thing.
 *
 * The class strings are LITERAL — Tailwind reads this file as text, and an
 * interpolated hue compiles to a grey chip in production.
 */
const NOTICE_TICK: Omit<ChannelMeta, 'value'> & { value: 'notice' } = {
  value: 'notice',
  label: 'Notice board',
  icon: Megaphone,
  chip: 'nav-chip [--nav-h:96]',
  missingLabel: 'no portal login',
  bar: 'bg-[oklch(0.62_0.115_96)]',
};

type TickMeta = Omit<ChannelMeta, 'value'> & { value: CommunicationChannel };

/*
 * WhatsApp is not offered as a tick: the school chose not to send campaigns on
 * it from this screen. It stays in `CHANNEL_META`, which the mailbox's filter
 * and badges read, and the WhatsApp handling below is kept, so offering it
 * again is deleting this filter.
 */
const CHANNELS: (TickMeta & { available: boolean })[] = [
  ...CHANNEL_META.filter((entry) => entry.value !== 'whatsapp').map((entry) => ({
    ...entry,
    available: true,
  })),
  { ...NOTICE_TICK, available: true },
];

/**
 * The label and glyph for one chosen channel, the board included.
 *
 * `channelMeta` knows the four carriers only, and returned `undefined` for a
 * notice — which the summary strip rendered as the bare word "notice" under a
 * speech-bubble glyph.
 */
function tickMeta(value: string): TickMeta | undefined {
  return value === 'notice' ? NOTICE_TICK : channelMeta(value);
}

/**
 * What each channel IS, in the words a school office uses, and whether it
 * spends money.
 *
 * The picker used to offer four ticks labelled "Notification", "Email", "SMS"
 * and "WhatsApp" and nothing else — so the one fact that decides the choice,
 * that two of them are free and two are billed per message, was knowable only
 * by already knowing it. A clerk ticking all four to "be safe" was spending
 * the school's SMS balance on families who had the app open.
 */
const CHANNEL_HELP: Record<
  CommunicationChannel,
  { free: boolean; price: string; blurb: string }
> = {
  notice: {
    free: true,
    price: 'Free',
    // Said as what it IS, because this is the one tick that sends nothing:
    // the campaign is published and the portal reads it. It also cannot
    // bounce, and it can be taken down — neither is true of the other four.
    blurb: 'Put up on the portal board for the people chosen above. Nothing is sent, and it can be taken down.',
  },
  push: {
    free: true,
    price: 'Free',
    // Both halves, because they reach differently: everybody with a login
    // finds it in the app, and a registered device is additionally woken
    // while the app or the browser is closed. The old wording promised the
    // second to everybody and was read as promising nothing to a school with
    // no devices registered.
    blurb: 'Waiting in the app for anyone with a login, and pushed to registered devices even when the app is closed.',
  },
  email: {
    free: true,
    price: 'Free',
    blurb: 'The full message, and it is the only one that can carry a file.',
  },
  sms: {
    free: false,
    price: 'Costs money',
    blurb: 'A plain text. Reaches a parent with no app and no email.',
  },
  whatsapp: {
    free: false,
    price: 'Costs money',
    blurb: 'Needs wording Meta has already approved for your school.',
  },
};

/**
 * One panel's colour, in one place.
 *
 * Four properties have to agree for a card to read as a single coloured thing —
 * the crown over it, the tile behind its glyph, the wash under its heading and
 * the pill carrying its step number. They used to be written at the call site,
 * two of the four, which is how the page arrived at cards striped in one hue
 * and washed in none.
 *
 * The class strings are LITERAL and must stay that way. Tailwind reads this
 * file as text, so an interpolated hue compiles to nothing and produces a grey
 * card in production — the same trap `channel-style.ts` documents on its chips.
 */
interface PanelTone {
  /** The tile behind the panel's glyph. */
  chip: string;
  /** The 3px sweep across the top of the card, inside its rounding. */
  crown: string;
  /** A tint under the heading band, fading out before the content. */
  wash: string;
  /** The step number's pill. */
  pill: string;
}

const TONES: Record<'route' | 'audience' | 'message' | 'send', PanelTone> = {
  // Blue — the route, and the same hue the DLT notice and the reach bars use.
  route: {
    chip: 'nav-chip [--nav-h:228]',
    crown: 'bg-[linear-gradient(90deg,oklch(0.62_0.15_228),oklch(0.62_0.13_228/0.35)_45%,transparent)]',
    wash: 'bg-[linear-gradient(135deg,oklch(0.62_0.14_228/0.10),transparent_60%)] dark:bg-[linear-gradient(135deg,oklch(0.62_0.14_228/0.18),transparent_60%)]',
    pill: 'bg-[oklch(0.62_0.14_228/0.14)] text-[oklch(0.44_0.13_228)] dark:text-[oklch(0.84_0.09_228)]',
  },
  // Pink — the module's own hue, on the step that says who.
  audience: {
    chip: 'nav-chip [--nav-h:336]',
    crown: 'bg-[linear-gradient(90deg,oklch(0.62_0.15_336),oklch(0.62_0.13_336/0.35)_45%,transparent)]',
    wash: 'bg-[linear-gradient(135deg,oklch(0.62_0.14_336/0.10),transparent_60%)] dark:bg-[linear-gradient(135deg,oklch(0.62_0.14_336/0.18),transparent_60%)]',
    pill: 'bg-[oklch(0.62_0.14_336/0.14)] text-[oklch(0.44_0.13_336)] dark:text-[oklch(0.84_0.09_336)]',
  },
  // Violet — the notification hue, on the step that says what.
  message: {
    chip: 'nav-chip [--nav-h:292]',
    crown: 'bg-[linear-gradient(90deg,oklch(0.62_0.15_292),oklch(0.62_0.13_292/0.35)_45%,transparent)]',
    wash: 'bg-[linear-gradient(135deg,oklch(0.62_0.14_292/0.10),transparent_60%)] dark:bg-[linear-gradient(135deg,oklch(0.62_0.14_292/0.18),transparent_60%)]',
    pill: 'bg-[oklch(0.62_0.14_292/0.14)] text-[oklch(0.44_0.13_292)] dark:text-[oklch(0.84_0.09_292)]',
  },
  // The brand's emerald, on the one card that acts.
  send: {
    chip: 'nav-chip [--nav-h:163]',
    crown: 'bg-[linear-gradient(90deg,oklch(0.62_0.15_163),oklch(0.62_0.13_163/0.35)_45%,transparent)]',
    wash: 'bg-[linear-gradient(135deg,oklch(0.62_0.14_163/0.10),transparent_60%)] dark:bg-[linear-gradient(135deg,oklch(0.62_0.14_163/0.18),transparent_60%)]',
    pill: 'bg-[oklch(0.62_0.14_163/0.14)] text-[oklch(0.42_0.13_163)] dark:text-[oklch(0.84_0.09_163)]',
  },
};

/**
 * The two ways a message can be routed, said as a decision rather than as a
 * setting. "Smart" and "Normal" are what the code calls them; neither word
 * tells a head teacher what will happen to four hundred families.
 */
const ROUTE_CHOICES = [
  {
    value: 'smart' as const,
    label: 'Cheapest way that works',
    icon: Zap,
    blurb: 'Free ways first. Pays for a text only when it must.',
    tag: 'Recommended',
  },
  {
    value: 'normal' as const,
    label: 'I will pick the ways',
    icon: Settings2,
    blurb: 'Send on exactly what you tick.',
    tag: null,
  },
];

/* -------------------------------------------------------------------------- */
/* SMS arithmetic                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The GSM 03.38 alphabet — the basic table plus the extension table.
 *
 * Written out rather than expressed as a character RANGE, which is how the
 * first version of this got it wrong: a range like `[^\x00-\x7F]` treats tab
 * and every control byte as sendable and, worse, embeds a literal NUL in the
 * source, which turns the file itself into something `grep` and `file` call
 * binary. Membership in an explicit set is both correct and greppable.
 */
const GSM_ALPHABET = new Set(
  '@\u00a3$\u00a5\u00e8\u00e9\u00f9\u00ec\u00f2\u00c7\n\u00d8\u00f8\r\u00c5\u00e5' +
    '\u0394_\u03a6\u0393\u039b\u03a9\u03a0\u03a8\u03a3\u0398\u039e\u00c6\u00e6\u00df\u00c9' +
    ' !"#\u00a4%&\'()*+,-./0123456789:;<=>?' +
    '\u00a1ABCDEFGHIJKLMNOPQRSTUVWXYZ\u00c4\u00d6\u00d1\u00dc\u00a7' +
    '\u00bfabcdefghijklmnopqrstuvwxyz\u00e4\u00f6\u00f1\u00fc\u00e0' +
    // Extension table: each of these costs TWO characters on the wire, which
    // the count below does not model — it is close enough to warn with, and a
    // school pasting a euro sign has bigger problems than one character.
    '\f^{}\\[~]|\u20ac',
);

function isGsmSafe(body: string): boolean {
  for (const character of body) {
    if (!GSM_ALPHABET.has(character)) return false;
  }
  return true;
}

/**
 * How many SMS one body costs.
 *
 * GSM 03.38 fits 160 characters in one message and 153 in each part of a
 * concatenated one; anything outside that alphabet forces UCS-2, where the
 * numbers are 70 and 67. A single rupee sign or a curly quote pasted from Word
 * therefore doubles the cost of a campaign, which is worth showing BEFORE the
 * send rather than explaining afterwards.
 */
function smsCost(body: string): { parts: number; characters: number; unicode: boolean } {
  const characters = body.length;
  const unicode = !isGsmSafe(body);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;

  if (characters === 0) return { parts: 0, characters, unicode };
  if (characters <= single) return { parts: 1, characters, unicode };
  return { parts: Math.ceil(characters / multi), characters, unicode };
}

/**
 * The tags a school reaches for.
 *
 * Free text is kept — every school has a word of its own — but an empty box
 * gets an empty column: nobody invents a taxonomy at the moment they are
 * trying to send a holiday notice, so nothing was ever tagged and the
 * mailbox's tag filter had nothing to filter by. A dozen chips is the whole
 * fix.
 */
const TAG_PRESETS = [
  'Fee reminder',
  'Holiday',
  'PTM',
  'Exam',
  'Result',
  'Attendance',
  'Event',
  'Transport',
  'Admission',
  'Emergency',
  'Health',
  'General',
];

/**
 * The placeholders `deliver.ts#personalise` knows how to substitute.
 *
 * Grouped, because a flat row of fourteen `{{tokens}}` in a toolbar is a wall
 * of braces nobody reads. The groups are the three questions a school is
 * actually answering — who is this to, who is it about, and what do they owe.
 *
 * Every token here must exist in `personalise`'s table. One that does not is
 * left in the text verbatim and BILLED for, because braces are characters an
 * SMS is charged by.
 */
const VARIABLE_GROUPS: {
  label: string;
  hint: string;
  items: { token: string; label: string }[];
}[] = [
  {
    label: 'Who it goes to',
    hint: 'The person holding the phone.',
    items: [
      { token: '{{name}}', label: "Recipient's full name" },
      { token: '{{first_name}}', label: 'First name only' },
      { token: '{{phone}}', label: 'Their number' },
      { token: '{{email}}', label: 'Their email' },
    ],
  },
  {
    label: 'Who it is about',
    hint: 'For a parent these are the child’s, not their own.',
    items: [
      { token: '{{student}}', label: 'Student name' },
      { token: '{{class}}', label: 'Class' },
      { token: '{{section}}', label: 'Section' },
      { token: '{{class_section}}', label: 'Class and section' },
      { token: '{{admission_no}}', label: 'Admission number' },
      { token: '{{roll_no}}', label: 'Roll number' },
    ],
  },
  {
    label: 'Fees',
    hint: 'Read from the fee card at the moment of sending.',
    items: [
      { token: '{{fee_due}}', label: 'Pending fee' },
      { token: '{{fee_overdue}}', label: 'Overdue amount' },
      { token: '{{fee_paid}}', label: 'Paid so far' },
      { token: '{{fee_total}}', label: 'Total payable' },
    ],
  },
  {
    label: 'School',
    hint: 'The same for everyone the message is sent to.',
    items: [
      { token: '{{school}}', label: 'School name' },
      { token: '{{date}}', label: "Today's date" },
      { token: '{{year}}', label: 'Current year' },
    ],
  },
];

/**
 * A saved notice the composer can start from.
 *
 * `common` marks the company's wording on its default SMS header (0638),
 * offered only to a school that sends on that header. It is not a row of the
 * school's own, so a campaign started from one records no `template_id` and
 * carries the DLT id alone.
 */
export type ComposerTemplate = {
  id: string;
  name: string;
  title: string;
  body: string;
  dlt_template_id: string | null;
  common?: boolean;
};

/** The names `personalise` answers, bare — a `{{token}}` outside these is a blank to fill. */
const KNOWN_TOKENS: ReadonlySet<string> = new Set(
  VARIABLE_GROUPS.flatMap((group) => group.items.map((item) => item.token.slice(2, -2))),
);

/* -------------------------------------------------------------------------- */
/* The wizard                                                                 */
/* -------------------------------------------------------------------------- */

export function ComposeWizard({
  catalogue,
  templates,
  initialTemplateId,
  smsHeader,
  schoolId,
  carried,
  onDone,
}: {
  catalogue: AudienceCatalogue;
  templates: ComposerTemplate[];
  /**
   * A template to open with, already applied (0638).
   *
   * "Use" on Communication → Templates lands here with the words in place, so
   * the sender only has to choose who it goes to and fill the blanks. An id
   * this list does not hold opens an empty composer.
   */
  initialTemplateId?: string | null;
  /** The header this school's SMS goes out as, to say so beside the picker. */
  smsHeader?: string | null;
  /**
   * A selection made on another screen and handed to this one.
   *
   * The admissions pipeline ticks eleven applicants and sends the sender here
   * with those eleven already addressed. Resolved on the server — see
   * `handoff.ts` and `catalogue.ts#loadHandoffPeople` — and passed down as a
   * prop rather than read from the browser here, so the chips are in the FIRST
   * paint: a recipient list that appears a render late is one a sender has
   * already started typing past.
   *
   * It only ever SEEDS the fields below. Every person in it arrives as a
   * removable chip and the group can be dropped altogether, because a list
   * carried in from elsewhere has to be reviewable before it is sent to.
   */
  carried?: CarriedAudience;
  /**
   * The school this session is standing in, from the server.
   *
   * It is the first folder of every attachment's path, and the storage policy
   * compares that folder to `current_school_id()` — so it has to be the SAME
   * school the database resolves, or the upload is refused.
   *
   * It used to be read in the browser from `user.user_metadata.school_id`,
   * which nothing has ever written: the value is `null` on every account, so
   * the path became `unknown/<uuid>.png` and storage answered "new row
   * violates row-level security policy" for a file the sender was perfectly
   * entitled to upload. Since 0343 the active school is session-scoped anyway
   * — it is not a property of the account and cannot be read off one.
   */
  schoolId: string;
  /** Only the dialog needs this; the page walks back through the router. */
  onDone?: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<'smart' | 'normal'>('smart');
  const [channels, setChannels] = useState<CommunicationChannel[]>([]);
  /**
   * "Send it, but not by text message" — smart mode's one escape.
   *
   * Only ever read in smart mode (see `withoutSms` below), so a sender who
   * uses it, switches to normal mode and ticks SMS deliberately is not
   * quietly having that tick dropped. In normal mode ticking SMS IS the
   * choice, and the DLT demand that follows it is correct.
   */
  const [dropSms, setDropSms] = useState(false);

  /* ── Who it goes to ─────────────────────────────────────────────────────
   *
   * ── Why one set of filters and not one per group ──────────────────────
   * Every group used to carry its own copy of every facet, and the screen
   * said so: adding Parents and Students meant two panels, twelve checkbox
   * blocks and the same class list ticked twice. Nobody wants "8B parents
   * and 6A students" — they want "8B", and whoever in it they picked.
   *
   * So the shared questions (class, gender, house, bus) are asked ONCE and
   * applied to every chosen group that can answer them; only the questions
   * that belong to one group alone — a guardian's relation, a staff role —
   * stay with it. `segments` is still built in the old shape below, so the
   * server contract and every stored campaign are untouched.
   */
  const [groups, setGroups] = useState<SegmentKind[]>(() =>
    carried ? [carried.kind] : [],
  );
  const [classes, setClasses] = useState<string[]>([]);
  const [genders, setGenders] = useState<('M' | 'F')[]>([]);
  const [houses, setHouses] = useState<string[]>([]);
  const [routes, setRoutes] = useState<string[]>([]);
  const [relations, setRelations] = useState<string[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [staffRoles, setStaffRoles] = useState<string[]>([]);
  const [stages, setStages] = useState<string[]>([]);
  /** Named individuals per group, ids beside names so a chip can say who. */
  const [picked, setPicked] = useState<PickedPeople>(() =>
    carried ? { [carried.kind]: carried.people } : {},
  );
  const [picking, setPicking] = useState(false);
  /**
   * When it goes out.
   *
   * Empty means now. A value is handed to `communications.scheduled_for` and
   * the campaign is left as a draft — `/api/communication/dispatch` sweeps
   * those up when their time passes, which is machinery that has existed
   * since 0115 with nothing in the UI able to set the column.
   */
  const [sendAt, setSendAt] = useState('');

  const [counted, setCounted] = useState<AudienceReach>(EMPTY_REACH);
  const [counting, startCounting] = useTransition();
  const [countError, setCountError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /** Saving to Drafts is its own spinner: it is not a send and must not
   *  put "Sending…" on a button that is doing the opposite. */
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  const [priority, setPriority] = useState<'low' | 'normal' | 'high'>('normal');
  /** The filing panel is shut until somebody wants it — see its header. */
  const [filingOpen, setFilingOpen] = useState(false);

  /**
   * Which of the two pages is on screen.
   *
   * Page one is who and how — both settings, both answered before a word is
   * written. Page two is the message and the send. Kept in state rather than
   * in the URL because a half-composed message is not a place you should be
   * able to link somebody to, or land on with an empty form after a refresh.
   */
  const [page, setPage] = useState<1 | 2>(1);
  const [tag, setTag] = useState('');
  const opening = initialTemplateId
    ? (templates.find((t) => t.id === initialTemplateId) ?? null)
    : null;
  const [templateId, setTemplateId] = useState<string>(opening?.id ?? '');
  const [title, setTitle] = useState(opening?.title ?? '');
  const [body, setBody] = useState(opening?.body ?? '');
  const [preview, setPreview] = useState(false);
  /** The "Replace variables" window — see `FillBlanksDialog`. */
  const [filling, setFilling] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<
    { path: string; name: string; size: number; type: string }[]
  >([]);
  const [uploading, setUploading] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  /**
   * The chosen groups in the shape the server has always taken.
   *
   * Memoised on the primitive state above rather than rebuilt each render, so
   * the recount effect below fires when a filter actually changes and not on
   * every keystroke in the subject box.
   */
  const segments = useMemo<Segment[]>(
    () =>
      groups.map((kind) => ({
        kind,
        // `filters` is whatever that group's own primary list is. Students
        // have always kept their class ids here, and stored campaigns say so,
        // which is why the shared class list lands in two different places.
        filters:
          kind === 'parents'
            ? relations
            : kind === 'staff'
              ? departments
              : kind === 'students'
                ? classes
                : kind === 'applicants'
                  ? stages
                  : [],
        roles: kind === 'staff' ? staffRoles : [],
        genders: kind === 'others' ? [] : genders,
        ids: (picked[kind] ?? []).map((person) => person.id),
        classes: kind === 'parents' ? classes : [],
        houses: kind === 'parents' || kind === 'students' ? houses : [],
        routes:
          kind === 'parents' || kind === 'students' || kind === 'staff' ? routes : [],
        children: [],
      })),
    [groups, relations, departments, classes, stages, staffRoles, genders, houses, routes, picked],
  );

  /**
   * Recount whenever the audience changes.
   *
   * The counts drive a spending decision — how many SMS credits this campaign
   * will burn — so they are read from the same rows the send will iterate
   * rather than estimated in the browser from a list it does not have.
   */
  useEffect(() => {
    if (segments.length === 0) return;
    startCounting(async () => {
      const result = await previewAudience(segments);
      if (result.ok) {
        setCounted(result.data);
        setCountError(null);
      } else {
        // A failed count used to leave the zeroes on screen, which reads as
        // "this group is empty" — the exact "no recipients is not an error"
        // trap the rest of this module is written to avoid. Say so instead.
        setCounted(EMPTY_REACH);
        setCountError(result.error ?? 'The recipient count could not be worked out.');
      }
    });
  }, [segments]);

  // With no groups chosen there is nothing to count — derived rather than
  // written from the effect, so the zeroes cannot lag a step behind the chips.
  const reach = segments.length === 0 ? EMPTY_REACH : counted;
  /**
   * Would the SMS rung carry anybody at all?
   *
   * ── Why this decides the CARRIERS and not just a warning ────────────────
   * Because the DLT demand hangs off `carriers.includes('sms')`, and a leg
   * that reaches nobody must not be able to block a send. A school whose
   * parents are all on the app was told "no text can legally go out" about a
   * campaign that was never going to buy a text.
   *
   * ── Failing safe ─────────────────────────────────────────────────────────
   * Answers YES while the count is in flight or absent. The registration rule
   * exists because an operator ACCEPTS unregistered wording and then drops it
   * silently, so the uncounted case keeps the leg — and the demand with it —
   * rather than quietly deciding no SMS is needed. The phone's composer draws
   * the line in the same place (`_smsCarriesAnyone`).
   */
  const smsCarriesAnyone =
    counting || reach.total === 0 ? true : reach.cascade.sms > 0;
  /* Smart mode only: see `dropSms`. */
  const withoutSms = mode === 'smart' && (dropSms || !smsCarriesAnyone);
  const carriers = useMemo(
    () => effectiveChannels(mode, channels, { withoutSms }),
    [mode, channels, withoutSms],
  );

  /**
   * Which folder this campaign has just landed in.
   *
   * A notice lives in Notices whatever state it is in — it is a different kind
   * of thing, not a different stage of one — so a notice saved as a draft must
   * not send somebody to Drafts, where it is not. Being told where something
   * went and then being shown a folder that does not hold it is the wrong turn
   * the send path used to make with Sent.
   *
   * `isNoticeOnly` draws the same line `Mailbox.isNotice` and the phone's
   * `Campaign.isNotice` draw: a campaign that is also texted is a message,
   * because it cost money and cannot be recalled.
   */
  const isNoticeOnly = carriers.length > 0 && carriers.every((c) => c === 'notice');
  const landsIn = (fallback: 'sent' | 'scheduled' | 'drafts') =>
    `/communication?folder=${isNoticeOnly ? 'notices' : fallback}`;

  /**
   * How many of the audience this campaign really reaches.
   *
   * The same figure the review window shows, from the same function — this
   * card and that one used to work it out separately, and a sender who read
   * "reaches 40" here and a plan adding up to 35 there had no way of knowing
   * which was true.
   */
  const { willReach } = sendPlan(reach, carriers, mode);

  const needsDlt = carriers.includes('sms');
  const chosenTemplate = templates.find((t) => t.id === templateId) ?? null;
  /**
   * Whether the words still say what the registration was approved to say.
   *
   * Only the blanks may change. A sender who rewords a registered template
   * gets "sent" from the gateway and nothing on the phone, or Spring Edge's
   * "Invalid Template Match". Compared on the text a phone receives, with the
   * formatting marks stripped, because that is what the operator matches.
   */
  const reworded =
    needsDlt &&
    Boolean(chosenTemplate?.dlt_template_id) &&
    !matchesRegistered(chosenTemplate!.body, renderPlainText(body));
  /** Whether picking a template is even a way out of the DLT wall. */
  const hasRegisteredTemplate = templates.some((t) => t.dlt_template_id);
  // Counted on what a PHONE receives, not on what is typed: the markers are
  // stripped before an SMS goes out, so counting them would quote a school a
  // second message it is not going to be charged for.
  const cost = smsCost(renderPlainText(body));

  /**
   * What the chosen template left for the sender to fill — `{#var#}` and any
   * `{{token}}` the send cannot answer. Read off the words themselves, not off
   * the template, so typing over a blank by hand clears it just as well as the
   * Replace variables window does. Nothing goes out while one is left.
   */
  const blanks = useMemo(
    () => [
      ...findBlanks(title, 'title', KNOWN_TOKENS),
      ...findBlanks(body, 'body', KNOWN_TOKENS),
    ],
    [title, body],
  );

  /** Write the window's answers back, each field against its own blanks. */
  function applyBlanks(values: string[]) {
    const inTitle = blanks.filter((blank) => blank.field === 'title');
    const inBody = blanks.filter((blank) => blank.field === 'body');
    setTitle(fillBlanks(title, inTitle, values.slice(0, inTitle.length)));
    setBody(fillBlanks(body, inBody, values.slice(inTitle.length)));
  }

  function toggleGroup(kind: SegmentKind) {
    setGroups((current) =>
      current.includes(kind) ? current.filter((k) => k !== kind) : [...current, kind],
    );
  }

  /** Toggle one id inside one of the filter lists. */
  function toggleIn<T extends string>(
    setter: (update: (current: T[]) => T[]) => void,
    value: T,
  ) {
    setter((current) =>
      current.includes(value) ? current.filter((v) => v !== value) : [...current, value],
    );
  }

  /**
   * Wrap or prefix whatever is selected.
   *
   * Operates on the textarea rather than a contentEditable, which is the whole
   * reason the body is never HTML — see the header of `markup.ts`. The caret is
   * restored afterwards so a school can bold three words in a row without
   * reaching for the mouse between each.
   */
  function applyMarker(key: keyof typeof MARKERS) {
    const marker = MARKERS[key];
    const field = bodyRef.current;
    if (!field) return;

    const start = field.selectionStart;
    const end = field.selectionEnd;
    const selected = body.slice(start, end);

    let next: string;
    let caret: number;

    if (marker.wrap) {
      const [open, close] = marker.wrap;
      next = body.slice(0, start) + open + selected + close + body.slice(end);
      // With nothing selected the caret lands BETWEEN the markers, ready to
      // type; with a selection it lands after it.
      caret = selected ? end + open.length + close.length : start + open.length;
    } else {
      // A prefix belongs at the start of the line, not at the caret.
      const lineStart = body.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      next = body.slice(0, lineStart) + marker.prefix + body.slice(lineStart);
      caret = start + (marker.prefix?.length ?? 0);
    }

    setBody(next);
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(caret, caret);
    });
  }

  function insertVariable(token: string) {
    const field = bodyRef.current;
    if (!field) {
      setBody((current) => current + token);
      return;
    }
    const start = field.selectionStart;
    const end = field.selectionEnd;
    setBody((current) => current.slice(0, start) + token + current.slice(end));
    // Put the caret after what was just inserted, so a school can type a
    // sentence without reaching for the mouse between every variable.
    requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function applyTemplate(id: string) {
    setTemplateId(id);
    const template = templates.find((t) => t.id === id);
    if (!template) return;
    // The registered body is the whole point of a DLT template: operators match
    // it character for character. Overwriting what was typed is the correct
    // and surprising behaviour, so the panel below says so in words.
    setTitle(template.title);
    setBody(template.body);
  }

  /**
   * Upload straight to storage from the browser.
   *
   * Not through a server action: a file would have to be base64'd into the
   * request, inflating it by a third and passing through the Node process for
   * no reason. The bucket is private and RLS scopes it to this school, so the
   * browser holding a signed session is exactly who should be writing here.
   */
  async function attach(chosen: FileList | null) {
    if (!chosen || chosen.length === 0) return;
    setUploadError(null);

    /*
     * A notice CAN carry a file now, and this guard is gone.
     *
     * It was here, and on the paperclip, for a real reason: the board's RPC
     * returned id, title, body, audience and `sent_at` and nothing else, so a
     * PDF attached to a notice was stored on the campaign, cost the school its
     * upload, appeared on neither surface, and the Annual Day circular had
     * been "published" to nobody. Refusing the attachment was the honest half
     * that lived in this file.
     *
     * 0608 put `attachments` on `portal_notice_board`; both web boards sign
     * and render it through `signBoardAttachments`. The other half of the
     * contract is still worth knowing: a notice is PUBLISHED, not delivered,
     * so a file on one is reached by opening the portal — there is no email to
     * carry the bytes and no SMS to carry a link.
     */

    /*
     * No school, no upload — and said so, rather than attempted.
     *
     * The path's first folder IS the tenant check. Writing a placeholder
     * there and letting storage refuse it produces "new row violates
     * row-level security policy" in the sender's face, which names a database
     * concept for a condition they cannot act on.
     */
    if (!schoolId) {
      setUploadError(
        'This session is not standing in a school, so a file cannot be attached. Sign in again.',
      );
      return;
    }

    setUploading(true);
    const supabase = createClient();

    const added: typeof files = [];
    for (const file of Array.from(chosen)) {
      if (files.length + added.length >= 5) {
        setUploadError('Five files is the limit — providers bounce larger mail outright.');
        break;
      }
      if (file.size > 10 * 1024 * 1024) {
        setUploadError(`${file.name} is over 10 MB.`);
        continue;
      }

      // The path's first folder is what the storage policy checks, so it has
      // to be the school — `crypto.randomUUID` keeps two files of the same
      // name from overwriting each other.
      const extension = file.name.includes('.') ? `.${file.name.split('.').pop()}` : '';
      const path = `${schoolId}/${crypto.randomUUID()}${extension}`;

      const { error } = await supabase.storage
        .from('communication-attachments')
        .upload(path, file, { contentType: file.type || undefined });

      if (error) {
        setUploadError(`${file.name} could not be uploaded — ${error.message}`);
        continue;
      }
      added.push({ path, name: file.name, size: file.size, type: file.type });
    }

    setFiles((current) => [...current, ...added]);
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function detach(path: string) {
    setFiles((current) => current.filter((file) => file.path !== path));
    // Removed from storage too: a file dropped from a draft that never sends
    // would otherwise sit in the bucket forever with nothing referencing it.
    await createClient().storage.from('communication-attachments').remove([path]);
  }

  /** The campaign as the server takes it. One shape, two callers. */
  function payload() {
    return {
      mode,
      channels,
      /* The dropped SMS rung travels as its own field: smart mode ignores
         `channels`, so the server cannot infer it from them. */
      skip_sms: withoutSms,
      segments,
      priority,
      tag: tag || null,
      dlt_template_id: chosenTemplate?.dlt_template_id ?? null,
      // A common template (0638) is not a row of this school's, and
      // `communications.template_id` points at `communication_templates`. Its
      // registration travels as `dlt_template_id` above, which is what the
      // send path reads.
      template_id: chosenTemplate && !chosenTemplate.common ? templateId : null,
      title,
      body,
      attachments: files,
      // `datetime-local` yields a wall-clock string with no zone; `new Date`
      // reads it as local, which is what a school means by "9 AM Monday", and
      // the ISO conversion is then the correct instant. (Date-ONLY fields are
      // the ones that must not go through here — those shift a day in IST.)
      scheduled_for: sendAt ? new Date(sendAt).toISOString() : null,
    };
  }

  async function submit() {
    setSending(true);

    const created = await composeCommunication(payload());

    if (!created.ok) {
      toastResult(created);
      setSending(false);
      return;
    }

    // A scheduled campaign is deliberately NOT dispatched here. It stays a
    // draft carrying its date, and the sweeper sends it when the time comes —
    // sending now and calling it scheduled would be a lie the mailbox would
    // then repeat.
    if (sendAt) {
      /*
       * ── And it may not be going out at that time after all ───────────
       *
       * This branch used to return straight after creating the row, which
       * made it the one door out of the composer that consulted no approval
       * policy at all: `messageNeedsApproval` lives on the send path, and
       * this path never reaches it. A school with approval switched on for
       * SMS/WhatsApp could put an unapproved campaign out simply by giving
       * it a time, and be told "Scheduled" while it did.
       *
       * `composeCommunication` asks the question now, because it is the act
       * that writes the date. All that is left here is to say which of the
       * two things actually happened — and to land in Drafts rather than
       * Scheduled, because that is where a campaign waiting for a signature
       * sits until it has one.
       */
      toastResult(
        created,
        created.data.queued
          ? `Sent for approval. It goes out on ${formatDateTime(new Date(sendAt).toISOString())} once somebody signs it off.`
          : `Scheduled for ${formatDateTime(new Date(sendAt).toISOString())}.`,
      );
      if (onDone) onDone();
      else router.push(landsIn(created.data.queued ? 'drafts' : 'scheduled'));
      router.refresh();
      setSending(false);
      return;
    }

    const sent = await sendCommunication(created.data.id);
    if (sent.ok) {
      toastResult(
        sent,
        sent.data.queued
          ? 'Sent for approval. It goes out once somebody signs it off.'
          : isNoticeOnly
            ? // A notice queues nothing and `outgoing` is nought for it, so
              // the delivery sentence below would have read "On their way to
              // 0 of 240" about a notice every one of those families can
              // read. It was published, not sent.
              'On the board now. Everybody it is addressed to can read it in the portal.'
            : // Written down, not delivered: the drain sends them within about
              // thirty seconds and the campaign's own counts fill in as it does.
              `On their way to ${sent.data.outgoing} of ${willReach}.`,
      );
      // Back to the mailbox, where the campaign now has a row. `refresh` alone
      // would leave a sent message sitting in a composer that can only send it
      // again.
      //
      // Onto SENT, not onto the mailbox's default folder: the one thing this
      // person wants to see is the message they just sent, and the Inbox is
      // the only folder that never contains it. A campaign waiting on approval
      // is still a draft, so that one lands where it actually is.
      if (onDone) onDone();
      else router.push(landsIn(sent.data.queued ? 'drafts' : 'sent'));
      router.refresh();
    } else {
      toastResult(sent);
    }
    setSending(false);
  }

  const canAdvance = segments.length > 0 && carriers.length > 0;
  const readyButBlanks =
    canAdvance &&
    title.trim().length >= 3 &&
    body.trim().length >= 3 &&
    Boolean(!needsDlt || chosenTemplate?.dlt_template_id);
  // A reworded registered SMS is refused by the operator, so it is held back
  // the same way an unfilled blank is (0638).
  const canSend = readyButBlanks && blanks.length === 0 && !reworded;
  /*
   * A draft may keep its blanks — it is not a send, and the send path refuses
   * it until they are filled. A DATED draft is a send (the sweeper puts it out
   * on the minute with nobody pressing anything), so that one may not.
   */
  const canSaveDraft = readyButBlanks && ((blanks.length === 0 && !reworded) || !sendAt);

  /* ---------------------------------------------------------------------- */


  /**
   * The audience, as removable chips.
   *
   * Every group and every filter value gets one, and taking a chip off undoes
   * exactly that narrowing — the same gesture an email client uses for a
   * recipient. It replaced a panel of eight dropdowns that were all on screen
   * whether or not they had been touched: the chips show only what was
   * actually chosen, so an untouched composer is one line rather than a form.
   */
  const chips: { key: string; label: string; onRemove: () => void }[] = [
    ...groups.map((kind) => ({
      key: `g:${kind}`,
      label: SEGMENT_LABELS[kind].title,
      onRemove: () => toggleGroup(kind),
    })),
    ...classes.map((id) => ({
      key: `c:${id}`,
      label: labelOf(catalogue.students, id),
      onRemove: () => toggleIn(setClasses, id),
    })),
    ...genders.map((value) => ({
      key: `x:${value}`,
      label: GENDER_LABELS[value],
      onRemove: () => toggleIn(setGenders, value),
    })),
    ...houses.map((id) => ({
      key: `h:${id}`,
      label: labelOf(catalogue.houses, id),
      onRemove: () => toggleIn(setHouses, id),
    })),
    ...routes.map((id) => ({
      key: `r:${id}`,
      label: labelOf(catalogue.routes, id),
      onRemove: () => toggleIn(setRoutes, id),
    })),
    ...relations.map((id) => ({
      key: `l:${id}`,
      label: labelOf(catalogue.parents, id),
      onRemove: () => toggleIn(setRelations, id),
    })),
    ...departments.map((id) => ({
      key: `d:${id}`,
      label: labelOf(catalogue.staff, id),
      onRemove: () => toggleIn(setDepartments, id),
    })),
    ...staffRoles.map((id) => ({
      key: `o:${id}`,
      label: labelOf(catalogue.roles, id),
      onRemove: () => toggleIn(setStaffRoles, id),
    })),
    ...stages.map((id) => ({
      key: `s:${id}`,
      label: labelOf(catalogue.applicants, id),
      onRemove: () => toggleIn(setStages, id),
    })),
    ...Object.entries(picked).flatMap(([kind, people]) =>
      people.map((person) => ({
        key: `p:${kind}:${person.id}`,
        label: person.name,
        onRemove: () =>
          setPicked((current) => ({
            ...current,
            [kind]: (current[kind] ?? []).filter((p) => p.id !== person.id),
          })),
      })),
    ),
  ];

  /**
   * How many of a carried-over selection are still addressed.
   *
   * Counted rather than remembered: the chips are removable, and a note
   * claiming eleven families while eight are chipped is the kind of small lie
   * that costs a sender their trust in the count beside it.
   */
  const carriedStill = useMemo(() => {
    if (!carried) return 0;
    const live = new Set((picked[carried.kind] ?? []).map((person) => person.id));
    return carried.people.filter((person) => live.has(person.id)).length;
  }, [carried, picked]);

  /** Scroll a step into view and put the caret where the work is. */
  function goTo(anchor: string, focus?: () => void) {
    document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (focus) requestAnimationFrame(focus);
  }

  /**
   * What is stopping the send, and the button that undoes it.
   *
   * It used to be a sentence alone — and one of the five sentences said "open
   * Delivery & schedule", which is an instruction to go and find a collapsed
   * panel the reader has to scroll for. A blocker that knows what is wrong
   * knows where the fix is, so it carries the gesture with it.
   *
   * The gesture is named rather than closed over: the fixes reach for the
   * subject and body refs, and a closure built during render that touches
   * `.current` is exactly what React asks components not to do. `resolve`
   * runs from the click instead.
   */
  type Fix =
    | 'audience'
    | 'channel'
    | 'subject'
    | 'body'
    | 'template'
    | 'drop-sms'
    | 'blanks'
    | 'reworded';

  const blocker: { message: string; cta: string; fix: Fix } | null = !canSend
    ? groups.length === 0
      ? { message: 'No one is on the To line yet.', cta: 'Choose recipients', fix: 'audience' }
      : carriers.length === 0
        ? { message: 'No way of sending it has been ticked.', cta: 'Pick a channel', fix: 'channel' }
        : title.trim().length < 3
          ? { message: 'The message has no subject.', cta: 'Write one', fix: 'subject' }
          : body.trim().length < 3
            ? { message: 'The message has no words in it.', cta: 'Write it', fix: 'body' }
            : readyButBlanks
              ? blanks.length > 0
                ? {
                    message:
                      blanks.length === 1
                        ? 'The message still has 1 variable to replace.'
                        : `The message still has ${blanks.length} variables to replace.`,
                    cta: 'Replace variables',
                    fix: 'blanks',
                  }
                : {
                    message:
                      'The words no longer match the approved template, so the SMS would be refused.',
                    cta: 'Put the approved words back',
                    fix: 'reworded',
                  }
              : /*
               * The DLT wall, and the two different situations behind it.
               *
               * A school that HAS registered notices simply has not picked
               * one, so the fix is to open the picker. A school with none at
               * all cannot be sent to step three and told to try harder — the
               * honest way out is to stop routing this message through SMS,
               * which is a decision it is entitled to make and which costs it
               * nothing but the parents who have no app and no email.
               */
              hasRegisteredTemplate
              ? {
                  message: 'Text messages carry only wording approved on the DLT portal.',
                  cta: 'Pick a registered notice',
                  fix: 'template',
                }
              : {
                  message:
                    'Nothing here is registered on the DLT portal, so no text can legally go out.',
                  cta: 'Send without SMS',
                  fix: 'drop-sms',
                }
    : null;

  function resolve(fix: Fix) {
    switch (fix) {
      case 'audience':
        goTo('compose-audience', () => setPicking(true));
        return;
      case 'channel':
        setMode('normal');
        setChannels(['push', 'email']);
        goTo('compose-route');
        return;
      case 'subject':
        goTo('compose-message', () => titleRef.current?.focus());
        return;
      case 'body':
        goTo('compose-message', () => bodyRef.current?.focus());
        return;
      case 'template':
        // The picker lives with the message on page two.
        setPage(2);
        setTimeout(() => goTo('compose-template'), 50);
        return;
      case 'blanks':
        setPreview(false);
        setFilling(true);
        return;
      case 'reworded':
        if (chosenTemplate) {
          setTitle(chosenTemplate.title);
          setBody(chosenTemplate.body);
        }
        goTo('compose-message', () => bodyRef.current?.focus());
        return;
      case 'drop-sms':
        /*
         * Stay in the cascade and take out one rung.
         *
         * This used to be `setMode('normal'); setChannels(['push','email'])`,
         * which is a DIFFERENT campaign: normal mode broadcasts, so everybody
         * with both a login and an address got an in-app copy AND an email —
         * two messages each where the cascade sends one. A school escaping the
         * DLT wall was quietly doubling its own post.
         */
        setDropSms(true);
    }
  }

  /**
   * Keep it without sending it.
   *
   * The mailbox has always had a Drafts folder and the composer had no way to
   * put anything in it: a half-written notice waiting on the principal's word
   * had to be sent, abandoned, or held open in a browser tab overnight.
   * `composeCommunication` already writes a draft — sending was a second call
   * on top of it — so this is that first call, and nothing else.
   */
  async function saveDraft() {
    setSaving(true);
    const created = await composeCommunication(payload());
    setSaving(false);
    if (!created.ok) {
      toastResult(created);
      return;
    }
    /*
     * ── A dated draft is a send, and may need signing off ──────────────
     *
     * "Save to Drafts" with a time on it writes exactly the row the Schedule
     * button writes — status `draft`, `scheduled_for` set — and the sweeper
     * reads nothing else. So this door was the quieter half of the same hole:
     * a clerk could set a time, press Save, be told "Scheduled", and have the
     * campaign go out unapproved. `composeCommunication` now asks the policy
     * whenever a date is written, whichever button asked for it, and
     * `queued` is its answer.
     */
    toastResult(
      created,
      created.data.queued
        ? `Sent for approval. It goes out on ${formatDateTime(new Date(sendAt).toISOString())} once somebody signs it off.`
        : isNoticeOnly
          ? sendAt
            ? 'Scheduled. It is in Notices until its date.'
            : 'Saved. It is in Notices, not on the board yet.'
          : sendAt
            ? 'Scheduled. It is in the Scheduled folder.'
            : 'Saved to Drafts.',
    );
    // Named the folder in the sentence above, so land on it. Being told where
    // something went and then being shown a different folder is the same
    // wrong turn the send path used to make. A campaign held for approval is
    // in Drafts whatever date it carries, which is why `queued` decides this
    // as well as the sentence.
    if (onDone) onDone();
    else router.push(landsIn(sendAt && !created.data.queued ? 'scheduled' : 'drafts'));
    router.refresh();
  }

  return (
    <div className="aurora grid min-w-0 scroll-smooth gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,27%)] lg:items-start xl:gap-6">
      {/* ── One sheet, three bands ──────────────────────────────────────
          These were three separate glass cards stacked in a `space-y-4`
          column — three borders, three shadows, three rounded rectangles for
          what is one message being written. That is what read as "stuffed":
          the boxing, not the content.

          One card now, with each step a band inside it, divided by a rule and
          still crowned in its own colour. The colour is what keeps them
          legible as three decisions; the shared border is what stops them
          looking like three documents. */}
      <div className="min-w-0 overflow-hidden rounded-xl border border-card-border bg-card shadow-xs">

      {/* ── The route, on the surface ─────────────────────────────────────
          How a message goes out is the one setting staff went looking for
          and could not find: it lived inside a collapsed panel, under a
          heading about scheduling, and a school that needed an email sent
          as an email had no way of knowing the control existed.

          So it sits above everything, open. It was a single dense strip for
          a while — two small buttons whose entire explanation lived in a
          `title` attribute, which a phone cannot show and a clerk in a hurry
          never hovers. It is now two stated choices with their consequence
          written underneath, because this is the decision that spends the
          school's money. Everything else that panel holds (priority, tag)
          genuinely is a rarity and stays in step three. */}

      {/* ── Page one: who, and how ──────────────────────────────────
          Recipients and the way it travels are both SETTINGS — they
          describe the send rather than compose it, and a clerk answers
          both before they have written anything. Together on one page,
          they are the whole of "set it up".

          This is not the wizard that was removed. That one made the
          audience four screens — mode cards, group cards, a filter grid —
          before a single word could be typed. This is two pages: set it
          up, then write it. */}
      {page === 1 && (
        <>
      {/* ── To ──────────────────────────────────────────────────────────────
          A recipient field, because that is what it is, and because everybody
          on earth already knows how one behaves. The wizard that stood here
          made the audience a whole screen of its own — mode cards, group
          cards, a filter grid — before a single word could be typed. */}
      <StepCard
        id="compose-audience"
        step={1}
        icon={Users}
        title="Who gets this?"
        hint="A group, narrowed if you need to."
        done={groups.length > 0}
        tone={TONES.audience}
      >
      <div className="glass-well">
        <div className="flex flex-wrap items-start gap-2 p-2.5 sm:flex-nowrap">
          <span className="w-10 shrink-0 py-1.5 text-sm font-medium text-muted-foreground">
            To
          </span>

          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            {chips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/25 bg-primary-subtle py-0.5 pr-1 pl-2.5 text-sm text-primary-subtle-foreground"
              >
                <span className="truncate">{chip.label}</span>
                <button
                  type="button"
                  onClick={chip.onRemove}
                  aria-label={`Remove ${chip.label}`}
                  className="flex size-4 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-primary/20"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </span>
            ))}

            <Button
              variant={chips.length === 0 ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setPicking(true)}
            >
              <Plus className="size-4" aria-hidden />
              {chips.length === 0 ? 'Choose recipients' : 'Add'}
            </Button>
            {/* A dialog, as the product's other pickers are, rather than the
                popover it was. The popover hung off the button over the next
                step's controls with nothing to set it apart from the page, and
                at full height (groups, eight filters, the name search) it was
                taller than the space below the To line. The dialog is centred
                over a dimmed page, banded like every other popup, and scrolls
                its middle so the header and Done always stay in view. */}
            <Dialog open={picking} onOpenChange={setPicking}>
              <DialogContent className="flex max-h-[min(46rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
                <AudiencePicker
                  catalogue={catalogue}
                  groups={groups}
                  onToggleGroup={toggleGroup}
                  classes={classes}
                  setClasses={setClasses}
                  genders={genders}
                  setGenders={setGenders}
                  houses={houses}
                  setHouses={setHouses}
                  routes={routes}
                  setRoutes={setRoutes}
                  relations={relations}
                  setRelations={setRelations}
                  departments={departments}
                  setDepartments={setDepartments}
                  staffRoles={staffRoles}
                  setStaffRoles={setStaffRoles}
                  stages={stages}
                  setStages={setStages}
                  picked={picked}
                  setPicked={setPicked}
                  total={reach.total}
                  counting={counting}
                  onClose={() => setPicking(false)}
                />
              </DialogContent>
            </Dialog>
          </div>

          {/* The count is the answer to "did that do what I meant", so it sits
              on the same line as the thing that changed it. */}
          <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-card-border bg-card px-2.5 py-1 text-sm whitespace-nowrap shadow-[var(--card-shadow)]">
            {counting ? (
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />
            ) : (
              <span className="font-semibold text-primary-strong tabular-nums">{reach.total}</span>
            )}
            <span className="text-muted-foreground">
              {reach.total === 1 ? 'person' : 'people'}
            </span>
          </span>
        </div>
      </div>

      {/* Where a carried-in list came from, said once and not repeated per
          chip. It counts what is STILL addressed rather than what arrived, so
          removing four of eleven is reflected here too, and it goes away
          entirely once the last of them is taken off. The cap is reported
          rather than applied quietly: a school that ticked six hundred records
          must not be left believing all six hundred came across. */}
      {carried && carriedStill > 0 && (
        <p className="mt-2 flex items-start gap-2 rounded-md border border-info/30 bg-info-subtle px-3 py-2 text-xs text-info-strong">
          <Users className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            {carriedStill} {SEGMENT_LABELS[carried.kind].title.toLowerCase()} carried over
            from {carried.origin} — each one a chip above, and removable.
            {carried.selected > carried.people.length
              ? ` ${carried.selected} were selected there; the first ${carried.people.length} came across.`
              : ''}
          </span>
        </p>
      )}
      </StepCard>
      {/* ── How it travels ──────────────────────────────────────────────
          THIRD, and it used to be first.

          The page numbered its own steps 1 and 2 — "Who gets this?" and
          "What does it say?" — and put this unnumbered block above both of
          them. So the first thing a clerk met, before choosing anybody or
          writing a word, was a routing decision with a cascade diagram and
          a DLT warning attached: the most technical part of the screen, in
          the position that reads as "start here".

          Audience, then words, then how it travels. That is the order a
          person composing a message already thinks in, and it is the order
          this choice is easiest to make in — the reach panel beside it can
          only say how many people each channel would actually get to once
          the To line has somebody on it. */}
      <section
        id="compose-route"
        className="relative scroll-mt-4 border-b border-border/60 last:border-b-0"
      >
        <span
          className={`absolute inset-x-0 top-0 h-[3px] ${COMMUNICATION_CROWN}`}
          aria-hidden
        />
        <div
          className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/60 px-4 py-3 ${TONES.route.wash}`}
        >
          <span className="flex items-center gap-3">
            <span
              className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${TONES.route.chip}`}
            >
              <Route className="size-4" aria-hidden />
            </span>
            <span className="min-w-0">
              {/* Step 3, in the same pill the other two wear.

                  `StepCard`'s own note says the composer is three decisions —
                  who, what and how — but only two of them were ever numbered.
                  The third sat above both, unmarked, so the page appeared to
                  begin at an unnumbered technical question and then start
                  counting. It is the same three decisions; now it says so.

                  Not converted to `StepCard` itself: that wraps its children
                  in padding, and this section holds full-bleed strips — the
                  DLT notice and the WhatsApp warning both run edge to edge
                  under a `border-t`. Borrowing the marker is the part worth
                  having; borrowing the padding would break the strips. */}
              <span className="flex items-center gap-2">
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide tabular-nums uppercase ${TONES.route.pill}`}
                >
                  Step 2
                </span>
                <span className="text-sm font-semibold">How does this reach them?</span>
              </span>
              {/* Not "free ways first" — the card directly beneath says that,
                  and a hint that repeats the control under it is a line the
                  eye has to read twice to learn nothing. */}
              <span className="block text-xs text-muted-foreground">
                Notification, email or text.
              </span>
            </span>
          </span>

          {/* The answer, stated — and stated in the channels' own colours, so
              it is read at the same glance as the ticks below it. A sentence
              of comma-separated names was a sentence nobody read. */}
          {carriers.length === 0 ? (
            <span className="rounded-full bg-warning-subtle px-2 py-1 text-xs font-medium text-warning-foreground">
              Nothing ticked yet — nothing can go out
            </span>
          ) : (
            <span className="flex flex-wrap items-center gap-1.5">
              {carriers.map((entry) => {
                const meta = tickMeta(entry);
                const Icon = meta?.icon ?? MessageSquare;
                return (
                  <span
                    key={entry}
                    className="inline-flex items-center gap-1.5 rounded-full border border-card-border bg-card py-0.5 pr-2.5 pl-0.5 text-xs font-medium shadow-[var(--card-shadow)]"
                  >
                    <span
                      className={`flex size-5 items-center justify-center rounded-full ${meta?.chip ?? ''}`}
                    >
                      <Icon className="size-2.5" aria-hidden />
                    </span>
                    {meta?.label ?? entry}
                  </span>
                );
              })}
            </span>
          )}
        </div>

        {/* ── The decision ──────────────────────────────────────────────
            Two cards, not a segmented pair of chips: each one says what it
            will DO, and a school picking between "Smart" and "Normal" was
            being asked to guess. */}
        <div
          className="grid gap-2 px-3 pb-3 sm:grid-cols-2"
          role="radiogroup"
          aria-label="How does this reach them"
        >
          {ROUTE_CHOICES.map((entry) => {
            const on = mode === entry.value;
            return (
              <button
                key={entry.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setMode(entry.value);
                  // Ticking nothing and calling it a choice blocks the send
                  // with no clue why, so switching to manual starts from the
                  // two free channels rather than from an empty set.
                  if (entry.value === 'normal' && channels.length === 0) {
                    setChannels(['push', 'email']);
                  }
                }}
                className={`rounded-card border-2 p-3 text-left shadow-[var(--card-shadow)] transition-colors ${
                  on
                    ? 'border-primary bg-primary-subtle/50'
                    : 'border-card-border bg-card hover:border-primary/40 hover:bg-accent/25'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`flex size-4.5 shrink-0 items-center justify-center rounded-full border-2 ${
                      on ? 'border-primary' : 'border-muted-foreground/40'
                    }`}
                    aria-hidden
                  >
                    {on && <span className="size-2 rounded-full bg-primary" />}
                  </span>
                  <entry.icon
                    className={`size-4 ${on ? 'text-primary-strong' : 'text-muted-foreground'}`}
                    aria-hidden
                  />
                  <span className="text-sm font-semibold">{entry.label}</span>
                  {entry.tag && (
                    <Badge variant="success" className="ml-auto">
                      {entry.tag}
                    </Badge>
                  )}
                </span>
                <span className="mt-1.5 block pl-6.5 text-xs leading-snug text-muted-foreground">
                  {entry.blurb}
                </span>
              </button>
            );
          })}
        </div>

        {mode === 'smart' ? (
          /* ── What "let it decide" actually does ──────────────────────
              The cascade was already drawn here, as three chips joined by
              arrows and a trailing half-sentence. Numbered steps with the
              price on each say the same thing without the reader having to
              know that an arrow means "otherwise". */
          <div className="border-t border-border/60 bg-surface/40 px-4 py-3">
            <p className="eyebrow mb-2">Each person is tried in this order</p>
            <ol className="flex flex-wrap items-center gap-1.5">
              {SMART_CASCADE.map((entry, index) => {
                const meta = channelMeta(entry);
                const Icon = meta?.icon ?? MessageSquare;
                const help = CHANNEL_HELP[entry];
                /* A rung this send is not walking. Drawn, struck through,
                   rather than removed: a sender who pressed "Send without
                   SMS" — or whose audience holds no number a text could
                   reach — has to be able to SEE that the cascade now stops at
                   two, and a rung that silently vanished from a numbered list
                   says nothing at all. */
                const left = !carriers.includes(entry);
                return (
                  <li key={entry} className="flex items-center gap-1.5">
                    {index > 0 && (
                      <span className="text-xs text-muted-foreground" aria-hidden>
                        →
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-card border border-card-border bg-card py-1 pr-2 pl-1 text-xs font-medium shadow-[var(--card-shadow)] ${
                        left ? 'line-through opacity-50' : ''
                      }`}
                    >
                      <span
                        className={`flex size-6 items-center justify-center rounded-md ${meta?.chip ?? ''}`}
                      >
                        <Icon className="size-3" aria-hidden />
                      </span>
                      <span className="text-muted-foreground tabular-nums">{index + 1}.</span>
                      {meta?.label ?? entry}
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold ${
                          help.free
                            ? 'bg-success-subtle text-success-strong'
                            : 'bg-warning-subtle text-warning-foreground'
                        }`}
                      >
                        {help.price}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="mt-2 text-xs leading-snug text-muted-foreground">
              Stops at the first one that reaches them.
            </p>
            {/* Said out loud, and with the way back, because leaving SMS out
                is the sender's own decision and the only other sign of it is
                a struck-through chip. */}
            {withoutSms && (
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs leading-snug text-warning-foreground">
                <span>
                  {dropSms
                    ? 'No text messages: this one goes by app and email only.'
                    : 'No text messages: nobody on the To line has a number a text could reach.'}
                </span>
                {dropSms && (
                  <button
                    type="button"
                    onClick={() => setDropSms(false)}
                    className="font-semibold underline underline-offset-4"
                  >
                    Put SMS back
                  </button>
                )}
              </p>
            )}
          </div>
        ) : (
          /* ── The ticks ───────────────────────────────────────────────
              They used to be four chips whose whole meaning was their name,
              and each one wrapped a Radix checkbox in a `<label>` — the shape
              that loops click-forwarding and hangs the tab. `Tickable` is one
              button that draws its own box.

              The count under each name is the thing the tick is actually
              about: ticking SMS for a group where every parent is on the app
              is money spent for nothing, and now the screen says so before
              the send rather than in the delivery report after it. */
          <div className="border-t border-border/60 bg-surface/40 px-4 py-3">
            <p className="eyebrow mb-2">Tick every way this must go out</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {CHANNELS.map((channel) => {
                const value = channel.value as CommunicationChannel;
                const on = channels.includes(value);
                const help = CHANNEL_HELP[channel.value];
                // WhatsApp has no reach column of its own: it rides on the
                // mobile number, which is the honest figure available. The
                // board has none either, and for a different reason — it
                // reaches everybody who can open the portal, so there is no
                // address to be missing.
                const stat =
                  channel.value === 'notice'
                    ? null
                    : reach[channel.value === 'whatsapp' ? 'sms' : channel.value];
                return (
                  <Tickable
                    key={channel.value}
                    on={on}
                    onToggle={() =>
                      setChannels((current) => {
                        if (current.includes(value)) return current.filter((c) => c !== value);
                        /*
                         * ── The board is exclusive ──────────────────────
                         *
                         * `Mailbox.isNotice` and the phone's
                         * `Campaign.isNotice` both read "carries only
                         * notice", and 0589's folder rests on it: a campaign
                         * that is also texted is a MESSAGE, because it cost
                         * money and cannot be recalled. Letting the two be
                         * ticked together would file a paid campaign on the
                         * board — and the board itself is read off the
                         * legacy `channel` column, which takes the first of
                         * the list, so whether the notice appeared at all
                         * would depend on tick order.
                         *
                         * The phone asks the same question first and calls
                         * it a kind rather than a channel. This is the web's
                         * half of that, said with the ticks it already has.
                         */
                        if (value === 'notice') return ['notice'];
                        return [...current.filter((c) => c !== 'notice'), value];
                      })
                    }
                    className={`items-start rounded-card border-2 px-2.5 py-2 shadow-[var(--card-shadow)] ${
                      on
                        ? 'border-primary bg-primary-subtle/40'
                        : 'border-card-border bg-card hover:border-primary/40'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`flex size-5 shrink-0 items-center justify-center rounded ${channel.chip}`}
                        >
                          <channel.icon className="size-3" aria-hidden />
                        </span>
                        <span className="text-sm font-medium">{channel.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold ${
                            help.free
                              ? 'bg-success-subtle text-success-strong'
                              : 'bg-warning-subtle text-warning-foreground'
                          }`}
                        >
                          {help.price}
                        </span>
                      </span>
                      <span className="mt-1 block text-[0.6875rem] leading-snug text-muted-foreground">
                        {help.blurb}
                      </span>
                      {reach.total > 0 && (
                        <span className="mt-0.5 block text-[0.6875rem] font-medium tabular-nums text-muted-foreground">
                          {stat
                            ? `${stat.reachable} of ${reach.total} can be reached this way`
                            : `All ${reach.total} can read it in the portal`}
                        </span>
                      )}
                    </span>
                  </Tickable>
                );
              })}
            </div>
            <p className="mt-2 text-xs leading-snug text-muted-foreground">
              Everyone gets it by every way you tick. Two ticks means a parent on both is
              written to twice. The notice board is on its own — a notice is
              put up, not sent, so it cannot be combined with the three that
              are.
            </p>
          </div>
        )}

        {/* The two warnings that belong to the route, said where the route is
            chosen rather than a screen away from it. */}
        {carriers.includes('whatsapp') && (
          <p className="flex items-start gap-2 border-t border-border/60 bg-info-subtle px-3 py-2 text-xs text-info-strong">
            <MessageCircle className="mt-px size-3.5 shrink-0" aria-hidden />
            WhatsApp only carries an approved template on a broadcast — Meta allows free
            text only within 24 hours of a parent writing first. Your platform administrator sets the template name on the
            WhatsApp account.
          </p>
        )}
      </section>
        </>
      )}

      {/* ── Page two: write it, and send ────────────────────────────
          The message gets the page to itself, with the attachments under
          it and the send card beside it. Nothing here is a setting. */}
      {/* ── Off page one ────────────────────────────────────────────────
          Inside the sheet, under the last band, because it belongs to the
          page rather than to the rail — the rail holds what is true of the
          whole message.

          Not disabled when nobody is chosen. A clerk who wants to draft the
          words first and pick the class afterwards is not making a mistake,
          and the send button on page two refuses an empty To line anyway. */}
      {page === 1 && (
        <div className="flex items-center justify-between gap-3 border-t border-border/60 px-4 py-3">
          <span className="text-xs text-muted-foreground">
            {groups.length === 0
              ? 'Nobody chosen yet — you can come back to this.'
              : `${reach?.total ?? 0} will be written to.`}
          </span>
          <Button size="sm" onClick={() => setPage(2)}>
            Write the message
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      )}

      {page === 2 && <>
      {/* ── Subject and body ────────────────────────────────────────────── */}
      <StepCard
        id="compose-message"
        step={3}
        icon={Pencil}
        title="What does it say?"
        hint="Email keeps the formatting. Text does not."
        done={title.trim().length >= 3 && body.trim().length >= 3}
        tone={TONES.message}
        action={
          /* ── Start from something already written ────────────────────
             The saved notices existed, and the composer offered them in
             exactly one place: inside the SMS registration box, which only
             appears when SMS is in play. A school with a Half-day Friday
             template on file was retyping it to send an email. */
          templates.length > 0 ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <ClipboardList className="size-4" aria-hidden />
                  Use a saved notice
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="flex max-h-[min(26rem,60dvh)] w-[min(24rem,calc(100vw-2rem))] flex-col p-0"
              >
                <header className="shrink-0 border-b border-border bg-surface/60 px-3 py-2">
                  <p className="text-sm font-semibold">Start from a saved notice</p>
                  <p className="text-xs text-muted-foreground">
                    It replaces the subject and the message. Both stay editable.
                  </p>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
                  {templates.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => applyTemplate(template.id)}
                      className={`flex w-full flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left transition-colors ${
                        templateId === template.id
                          ? 'border-primary/40 bg-primary-subtle'
                          : 'border-transparent hover:bg-accent/40'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {template.name}
                        </span>
                        {template.common && (
                          <Badge variant="outline" className="shrink-0">
                            Common
                          </Badge>
                        )}
                        {template.dlt_template_id && (
                          <Badge variant="secondary" className="shrink-0 gap-1">
                            <ShieldCheck className="size-3" aria-hidden />
                            SMS-safe
                          </Badge>
                        )}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {template.body}
                      </span>
                    </button>
                  ))}
                </div>
                <footer className="shrink-0 border-t border-border bg-surface/60 px-3 py-2">
                  <p className="text-xs text-muted-foreground">
                    Only a notice marked SMS-safe carries a DLT registration. That is what an
                    Indian operator checks before it will deliver a text.
                  </p>
                </footer>
              </PopoverContent>
            </Popover>
          ) : undefined
        }
      >
      {/* ── The registered wording ────────────────────────────────────
          Here, with the words it replaces, rather than on page one: picking
          a notice overwrites the subject and the message, so the sender
          should see that happen. The picker shows each notice exactly as
          the phone will before it is chosen. */}
      {needsDlt && (
        <div
          id="compose-template"
          className={`scroll-mt-4 rounded-lg border px-3 py-2.5 ${
            chosenTemplate?.dlt_template_id
              ? 'border-success/30 bg-success-subtle/40'
              : 'border-warning/30 bg-warning-subtle'
          }`}
        >
          <p
            className={`flex items-start gap-2 text-xs ${
              chosenTemplate?.dlt_template_id ? 'text-success-strong' : 'text-warning-foreground'
            }`}
          >
            <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden />
            <span>
              {chosenTemplate?.dlt_template_id
                ? `Going out as the registered notice "${chosenTemplate.name}".`
                : 'A text can only carry wording registered on the DLT portal.'}
            </span>
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <RegisteredNoticePicker
              templates={templates}
              chosen={chosenTemplate}
              smsHeader={smsHeader ?? null}
              onPick={(id) => {
                applyTemplate(id);
                setPreview(false);
              }}
            />
            {!hasRegisteredTemplate && (
              <button
                type="button"
                onClick={() => resolve('drop-sms')}
                className="text-xs font-semibold underline underline-offset-4"
              >
                Leave SMS out
              </button>
            )}
            <span className="text-[0.6875rem] text-muted-foreground">
              Replaces the subject and message.
            </span>
          </div>
        </div>
      )}

      <div className="glass-well flex items-center gap-2 px-2.5">
        <label
          htmlFor="compose-subject"
          className="w-14 shrink-0 text-sm font-medium text-muted-foreground"
        >
          Subject
        </label>
        <Input
          ref={titleRef}
          id="compose-subject"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={200}
          placeholder="What is this about?"
          className="h-11 flex-1 border-0 bg-transparent px-1 text-base shadow-none focus-visible:ring-0"
        />
        {title.length > 0 && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {title.length}/200
          </span>
        )}
      </div>

      {/* ── Message ─────────────────────────────────────────────────────── */}
      <div className="glass-well overflow-hidden">
        <div className="flex flex-wrap items-center gap-0.5 border-b border-border/60 bg-surface/70 p-1.5">
          {Object.entries(MARKERS).map(([key, marker]) => (
            <Button
              key={key}
              variant="ghost"
              size="icon-sm"
              title={`${marker.label} — ${marker.hint}`}
              aria-label={marker.label}
              onClick={() => applyMarker(key as keyof typeof MARKERS)}
            >
              {key === 'bold' && <Bold className="size-4" aria-hidden />}
              {key === 'italic' && <Italic className="size-4" aria-hidden />}
              {key === 'bullet' && <List className="size-4" aria-hidden />}
              {key === 'number' && <ListOrdered className="size-4" aria-hidden />}
              {key === 'heading' && <Heading className="size-4" aria-hidden />}
              {key === 'link' && <Link2 className="size-4" aria-hidden />}
            </Button>
          ))}

          <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden />

          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm">
                <Braces className="size-4" aria-hidden />
                Insert detail
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              className="flex max-h-[min(26rem,60dvh)] w-[min(22rem,calc(100vw-2rem))] flex-col p-0"
            >
              <header className="shrink-0 border-b border-border bg-surface/60 px-3 py-2">
                <p className="text-sm font-semibold">Insert a detail</p>
                <p className="text-xs text-muted-foreground">
                  Each one is replaced per person when the message goes out.
                </p>
              </header>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
                {VARIABLE_GROUPS.map((group) => (
                  <div key={group.label} className="mb-3 last:mb-0">
                    <p className="eyebrow px-1">{group.label}</p>
                    <p className="mb-1.5 px-1 text-xs text-muted-foreground">{group.hint}</p>
                    <div className="space-y-0.5">
                      {group.items.map((variable) => (
                        <button
                          key={variable.token}
                          type="button"
                          onClick={() => insertVariable(variable.token)}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent/40"
                        >
                          <span className="min-w-0 flex-1 truncate">{variable.label}</span>
                          <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[0.6875rem] text-muted-foreground">
                            {variable.token}
                          </code>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <footer className="shrink-0 border-t border-border bg-surface/60 px-3 py-2">
                <p className="text-xs text-muted-foreground">
                  A detail this school has not recorded comes out blank rather than as
                  {' '}
                  <code className="font-mono">{'{{class}}'}</code>.
                </p>
              </footer>
            </PopoverContent>
          </Popover>

          <Button
            variant="ghost"
            size="icon-sm"
            className="ml-auto"
            /*
             * The notice board carries files now — 0608.
             *
             * This was disabled on a notice-only campaign, because
             * `portal_notice_board` (0451) returned five columns and neither
             * board could show a sixth: a PDF went up with the notice,
             * appeared nowhere, and the school was told it had been attached.
             * 0608 returns the manifest and both boards render it, so the
             * paperclip is the ordinary control again on every route.
             */
            disabled={uploading || files.length >= 5}
            onClick={() => fileRef.current?.click()}
            title={
              isNoticeOnly
                ? 'Attach a file — families open it from the notice board'
                : 'Attach a file'
            }
            aria-label="Attach a file"
          >
            {uploading ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Paperclip className="size-4" aria-hidden />
            )}
          </Button>
          <Button
            variant={preview ? 'soft' : 'ghost'}
            size="sm"
            onClick={() => setPreview((v) => !v)}
          >
            <Eye className="size-4" aria-hidden />
            {preview ? 'Edit' : 'Preview'}
          </Button>
        </div>

        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => attach(event.target.files)}
        />

        {/* ── Reworded outside the blanks (0638) ─────────────────────────
            The registration covers the words around the blanks, exactly.
            Said where the words are, with the way back, because the send
            would otherwise look fine and arrive nowhere. */}
        {reworded && chosenTemplate && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-destructive/30 bg-destructive-subtle px-3 py-2.5">
            <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-destructive">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                <span className="font-semibold">
                  The words no longer match “{chosenTemplate.name}”.
                </span>{' '}
                The SMS company only carries the approved wording, so this SMS will be refused.
                Change only the {'{#var#}'} parts.
              </span>
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setTitle(chosenTemplate.title);
                setBody(chosenTemplate.body);
              }}
            >
              <Undo2 className="size-4" aria-hidden />
              Put the approved words back
            </Button>
          </div>
        )}

        {/* ── What the template left blank ──────────────────────────────
            Said where the blanks are, with the button that fills them. A
            registered SMS keeps its wording and lets each blank carry the
            part that changes; sent as picked, every parent reads the braces.
            The Send button stays off until this strip has gone. */}
        {blanks.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/30 bg-warning-subtle px-3 py-2.5">
            <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-warning-foreground">
              <Braces className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                <span className="font-semibold">
                  {blanks.length === 1
                    ? '1 variable to replace'
                    : `${blanks.length} variables to replace`}
                </span>{' '}
                — fill each one with a detail or your own words. The message cannot be sent
                until they are replaced.
                <span className="mt-1 flex flex-wrap gap-1">
                  {blanks.slice(0, 6).map((blank) => (
                    <code
                      key={`${blank.field}:${blank.start}`}
                      className="rounded bg-card/80 px-1.5 py-0.5 font-mono text-[0.6875rem] text-warning-strong"
                    >
                      {blank.text}
                    </code>
                  ))}
                  {blanks.length > 6 && (
                    <span className="text-xs">+{blanks.length - 6} more</span>
                  )}
                </span>
              </span>
            </p>
            <Button
              onClick={() => {
                setPreview(false);
                setFilling(true);
              }}
            >
              <Replace className="size-4" aria-hidden />
              Replace variables
            </Button>
          </div>
        )}

        {preview ? (
          <MessagePreview title={title} body={body} carriers={carriers} files={files} />
        ) : (
          <>
            <Textarea
              ref={bodyRef}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              rows={9}
              maxLength={2000}
              placeholder="Write the message…"
              className="min-h-[14rem] rounded-none border-0 text-base focus-visible:ring-0"
            />

            {/* ── What it costs, where it is typed ──────────────────────
                The SMS arithmetic used to live in the settings panel, two
                sections away from the words that decide it. A sender who
                pastes a paragraph and turns one text message into four
                learns about it here, while the paragraph is still selected. */}
            <div
              className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 px-3 py-1.5 text-xs transition-colors ${
                carriers.includes('sms') && cost.parts > 1
                  ? 'bg-warning-subtle text-warning-foreground'
                  : 'bg-surface/50 text-muted-foreground'
              }`}
            >
              <span className="tabular-nums">{body.length}/2000 characters</span>
              {carriers.includes('sms') && body.trim() !== '' && (
                <span
                  className={`tabular-nums ${cost.parts > 1 ? 'font-medium text-warning-strong' : ''}`}
                >
                  · {cost.parts} text message{cost.parts === 1 ? '' : 's'} per person
                  {cost.unicode ? ' (a special character shortened each to 70 characters)' : ''}
                </span>
              )}
              {reach.total > 0 && carriers.includes('sms') && cost.parts > 0 && (
                <span className="tabular-nums">
                  · about {cost.parts * reach.sms.reachable} in total
                </span>
              )}
            </div>
          </>
        )}

        {/* ── Documents ─────────────────────────────────────────────────
            A drop target as well as a button. A circular, a fee slip and a
            consent form are the three things a school attaches, and every one
            of them starts life as a file already on the desktop — asking
            somebody to find it again through a picker is a step for nothing.
            The row shows what kind of file it is, because "SCAN_0043.pdf"
            tells a sender nothing about whether it is the right one. */}
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDropping(false);
            attach(event.dataTransfer.files);
          }}
          className={`border-t border-border p-2.5 transition-colors ${
            dropping ? 'bg-primary-subtle' : ''
          }`}
        >
          {files.length === 0 && !uploadError ? (
            /* One drop zone for every route now. It used to branch here and
               refuse a notice outright, because the board's RPC returned five
               columns and could not show a sixth — 0608 returns the attachment
               manifest and both boards render it. */
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-3 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent/25"
            >
              {uploading ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Paperclip className="size-3.5" aria-hidden />
              )}
              {isNoticeOnly
                ? 'Drop a document here, or click to attach — families open it from the board'
                : 'Drop a document here, or click to attach — up to 5 files, 10 MB each'}
            </button>
          ) : (
            <div className="space-y-1.5">
              <ul className="space-y-1.5">
                {files.map((file) => {
                  const kind = documentKind(file.name, file.type);
                  return (
                    <li
                      key={file.path}
                      className="flex items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2"
                    >
                      <span
                        className={`flex size-8 shrink-0 items-center justify-center rounded-md ${kind.chip}`}
                      >
                        <kind.icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{file.name}</span>
                        <span className="block text-[0.6875rem] text-muted-foreground tabular-nums">
                          {kind.label} · {Math.max(1, Math.round(file.size / 1024))} KB
                        </span>
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => detach(file.path)}
                        aria-label={`Remove ${file.name}`}
                        title="Remove"
                        className="hover:text-destructive"
                      >
                        <X className="size-3.5" aria-hidden />
                      </Button>
                    </li>
                  );
                })}
              </ul>

              {files.length < 5 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  {uploading ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Paperclip className="size-3.5" aria-hidden />
                  )}
                  Add another document
                </Button>
              )}

              {uploadError && <p className="text-xs text-destructive">{uploadError}</p>}
              <p className="text-[0.6875rem] text-muted-foreground">
                These are attached to the email. A text message cannot carry a file, so a
                link is added to the words instead.
              </p>
            </div>
          )}
        </div>
      </div>
      </StepCard>
        <div className="flex items-center gap-3 border-t border-border/60 px-4 py-3">
          <Button variant="ghost" size="sm" onClick={() => setPage(1)}>
            <ArrowLeft className="size-4" aria-hidden />
            Who and how
          </Button>
          <span className="truncate text-xs text-muted-foreground">
            {groups.length === 0 ? 'No recipients yet' : chips.map((c) => c.label).join(', ')}
          </span>
        </div>
      </>}


      </div>

      {/* ── The rail ─────────────────────────────────────────────────────
          Reach and Send, pinned. On a page the figures can sit BESIDE the
          words instead of under them, which is the whole reason this stopped
          being a dialog: a school deciding whether to spend four hundred SMS
          should not have to scroll away from the message to see the number. */}
      {/* The rail now carries the reach, the send, the time and the filing, so
          on a short laptop it can be taller than the window — and a sticky
          block taller than its viewport hides its own bottom, which would put
          Discard somewhere no scroll can reach. It scrolls inside itself. */}
      <aside className="min-w-0 space-y-3 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:pr-0.5">
        <ReachPanel reach={reach} carriers={carriers} counting={counting} mode={mode} error={countError} />

        {/* ── Send belongs to page two ──────────────────────────────────
            The reach panel stays on both, because "how many people, on which
            channels" is the answer page one is choosing. Send does not: on
            page one there is nothing written to send, so a live Send button
            beside an empty message is an invitation to a mistake and a
            disabled one is furniture. Page two is where the message exists
            and where the act belongs. */}
        {page === 2 && (
        <>
        {/* ── The act ───────────────────────────────────────────────────
            Everything on this card either presses Send or decides what Send
            will do, so it carries the brand's emerald the way every other
            panel carries its own hue — a crown, a washed head and a lit tile.
            It used to be the one card on the page with no colour at all,
            which on a screen of four coloured cards read as unfinished. */}
        <div className="glass relative overflow-hidden">
          <span
            className={`absolute inset-x-0 top-0 h-[3px] ${TONES.send.crown}`}
            aria-hidden
          />
          <header
            className={`flex items-center gap-3 border-b border-border/60 px-4 py-3 ${TONES.send.wash}`}
          >
            <span
              className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${TONES.send.chip}`}
            >
              <Send className="size-4" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Send it</span>
              {/* Only when it is WAITING, which is the state nothing else on
                  the rail announces. "Goes out the moment you press it" was
                  said three times over: by this line, by the Send now toggle
                  under it, and by the warning at the foot of the card. */}
              {sendAt && (
                <span className="block truncate text-xs text-muted-foreground">
                  Waiting for the time you set.
                </span>
              )}
            </span>
          </header>

          <div className="p-4">
          {blocker ? (
            <div className="mb-3 rounded-lg border border-warning/30 bg-warning-subtle px-3 py-2.5">
              <p className="flex items-start gap-2 text-xs text-warning-foreground">
                <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />
                {blocker.message}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2 w-full bg-card"
                onClick={() => resolve(blocker.fix)}
              >
                {blocker.cta}
              </Button>
            </div>
          ) : (
            <p className="mb-3 flex items-start gap-2 rounded-lg border border-success/25 bg-success-subtle px-3 py-2 text-xs text-success-strong">
              <Check className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
              {sendAt
                ? `Waits until ${formatDateTime(new Date(sendAt).toISOString())}, then reaches `
                : 'Ready to go. Reaches '}
              <strong className="tabular-nums">{willReach}</strong> of{' '}
              <strong className="tabular-nums">{reach.total}</strong>
              {carriers.length > 0
                ? ` by ${carriers.map((c) => tickMeta(c)?.label ?? c).join(', ')}`
                : ''}
              .
              </span>
            </p>
          )}

          <Button
            className="w-full"
            size="lg"
            disabled={!canSend || sending || saving}
            onClick={() => setReviewing(true)}
          >
            {sending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : sendAt ? (
              <CalendarClock className="size-4" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            {sending
              ? sendAt
                ? 'Scheduling…'
                : isNoticeOnly
                  ? 'Putting it up…'
                  : 'Sending…'
              : sendAt
                ? 'Schedule it'
                : isNoticeOnly
                  ? `Put it up for ${willReach}`
                  : `Send to ${willReach}`}
          </Button>

          {/* ── When ──────────────────────────────────────────────────────
              `communications.scheduled_for` and the dispatch sweeper have
              both existed since 0115; nothing in the composer could ever set
              the column, so every campaign in the system went out the instant
              it was written.

              It first appeared inside step three's collapsed panel, which is
              the one place a sender never looks: "later, not now" is decided
              with a finger already over Send, so the two words sit directly
              UNDER that button and re-label it as they are pressed. */}
          <div className="mt-2 overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            <div className="grid grid-cols-2 gap-px bg-border/60" role="group" aria-label="When does it go out">
              {(
                [
                  { later: false, label: 'Send now', icon: Zap },
                  { later: true, label: 'Later', icon: CalendarClock },
                ] as const
              ).map((entry) => {
                const on = entry.later === (sendAt !== '');
                return (
                  <button
                    key={entry.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setSendAt(entry.later ? defaultSendAt() : '')}
                    className={`flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-semibold transition-colors ${
                      on
                        ? entry.later
                          ? 'bg-info-subtle text-info-strong'
                          : 'bg-success-subtle text-success-strong'
                        : 'bg-card text-muted-foreground hover:bg-accent/30 hover:text-foreground'
                    }`}
                  >
                    <entry.icon className="size-3.5" aria-hidden />
                    {entry.label}
                  </button>
                );
              })}
            </div>

            {sendAt !== '' && (
              <div className="border-t border-border/60 bg-info-subtle/40 p-2.5">
                <Input
                  id="compose-send-at"
                  type="datetime-local"
                  value={sendAt}
                  min={defaultSendAt()}
                  onChange={(event) => setSendAt(event.target.value)}
                  className="h-9 w-full text-sm"
                  aria-label="Send at"
                />
                <p className="mt-1.5 text-[0.6875rem] leading-snug text-muted-foreground">
                  Nothing goes out when you press the button. It waits in Scheduled, and the
                  dispatcher picks it up at the time you set.
                </p>
              </div>
            )}
          </div>

          {/* ── How it is filed ───────────────────────────────────────────
              Priority and the tag. Neither changes who gets the message, but
              both are decided about THIS message and both were, until now, a
              step of their own three scrolls down the page — a card titled
              "How is this message filed?" that a sender reached only after
              passing the Send button.

              They are two small fields. They belong in the same place as the
              send time: under the button, where a person checks their work
              before pressing it. */}
          <div className="mt-2 overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            {/* The send card's own hue, not the route's: a panel striped in one
                colour and washed in another reads as two panels. */}
            {/* ── Closed until it is wanted ──────────────────────────────
                Priority, a tag box and twelve tag chips is four rows of
                chrome under a heading that says "Optional". On a rail that
                already carries the send button, the schedule, Save and
                Discard, it was the densest thing on the page and the least
                often used — so it opens on a press, and says what it holds
                when it is shut. */}
            <button
              type="button"
              onClick={() => setFilingOpen((v) => !v)}
              aria-expanded={filingOpen}
              className={`flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-accent/20 ${
                filingOpen ? `border-b border-border/60 ${TONES.send.wash}` : ''
              }`}
            >
              <span
                className={`flex size-6 shrink-0 items-center justify-center rounded-md ${TONES.send.chip}`}
              >
                <Settings2 className="size-3" aria-hidden />
              </span>
              <span className="text-xs font-semibold">How is it filed?</span>
              <span className="ml-auto flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
                {/* Shut, it still answers "did I set anything?" — otherwise a
                    collapsed panel hides a choice somebody made. */}
                {!filingOpen && (priority !== 'normal' || tag.trim() !== '')
                  ? [priority !== 'normal' ? priority : null, tag.trim() || null]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Optional'}
                {filingOpen ? (
                  <ChevronUp className="size-3" aria-hidden />
                ) : (
                  <ChevronDown className="size-3" aria-hidden />
                )}
              </span>
            </button>
            <div className={filingOpen ? 'space-y-2 p-2.5' : 'hidden'}>
              <div className="flex items-center gap-2">
                <Label className="w-16 shrink-0 text-xs text-muted-foreground">Priority</Label>
                <Select value={priority} onValueChange={(v) => setPriority(v as typeof priority)}>
                  <SelectTrigger className="h-8 flex-1 text-xs">
                    <SelectValue>{priority[0].toUpperCase() + priority.slice(1)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {COMPOSE_PRIORITIES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {value[0].toUpperCase() + value.slice(1)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center gap-2">
                <Label
                  className="w-16 shrink-0 text-xs text-muted-foreground"
                  htmlFor="compose-tag"
                >
                  Tag
                </Label>
                <Input
                  id="compose-tag"
                  value={tag}
                  onChange={(event) => setTag(event.target.value)}
                  placeholder="e.g. Fee reminder"
                  maxLength={60}
                  className="h-8 flex-1 text-xs"
                />
              </div>

              {/* One press instead of a typed word nobody standardises. The
                  box above still takes anything a school prefers. */}
              <div className="flex flex-wrap gap-1">
                {TAG_PRESETS.map((preset) => {
                  const on = tag === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTag(on ? '' : preset)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium transition-colors ${
                        on
                          ? 'border-primary/40 bg-primary-subtle text-primary-subtle-foreground'
                          : 'border-border bg-card text-muted-foreground hover:border-primary/30 hover:bg-accent/30'
                      }`}
                    >
                      <Tag className="size-2.5" aria-hidden />
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* ── Keep it, don't send it ────────────────────────────────────
              The way out that did not exist. Anything unfinished had to be
              sent, abandoned or left open in a tab, and the Drafts folder in
              the mailbox could only ever be filled by the old quick-compose
              dialog. */}
          <Button
            variant="outline"
            className="mt-2 w-full"
            disabled={!canSaveDraft || sending || saving}
            onClick={() => void saveDraft()}
          >
            {saving ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <FileEdit className="size-4" aria-hidden />
            )}
            {saving ? 'Saving…' : 'Save as a draft'}
          </Button>

          <Button
            variant="ghost"
            className="mt-1 w-full"
            disabled={sending || saving}
            onClick={() => (onDone ? onDone() : router.push('/communication'))}
          >
            Discard
          </Button>

          <p className="mt-3 text-center text-xs text-muted-foreground">
            {sendAt
              ? 'A scheduled message can still be edited or deleted from Scheduled.'
              : 'Once it goes out it cannot be taken back.'}
          </p>
          </div>
        </div>
        </>
        )}
      </aside>

      {/* On a phone the rail is at the bottom of a long scroll, so Send also
          rides above the fold as a bar. */}
      <div
        className={`sticky bottom-0 -mx-4 flex items-center gap-3 border-t border-border px-4 py-3 shadow-[0_-8px_24px_-18px_oklch(0.3_0.05_163/0.5)] lg:hidden ${
          blocker ? 'bg-warning-subtle' : 'bg-card'
        }`}
      >
        {blocker ? (
          <button
            type="button"
            onClick={() => resolve(blocker.fix)}
            className="flex-1 text-left text-xs text-warning-foreground underline-offset-4 hover:underline"
          >
            {blocker.message} <span className="font-semibold">{blocker.cta}</span>
          </button>
        ) : (
          <span className="flex-1 text-xs text-muted-foreground">
            {reach.total} recipient{reach.total === 1 ? '' : 's'}
          </span>
        )}
        <Button disabled={!canSend || sending || saving} onClick={() => setReviewing(true)}>
          {sending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : sendAt ? (
            <CalendarClock className="size-4" aria-hidden />
          ) : (
            <Send className="size-4" aria-hidden />
          )}
          {sendAt ? 'Schedule' : 'Send'}
        </Button>
      </div>

      {/* ── One last look ─────────────────────────────────────────────────
          A send cannot be recalled, and until now the only thing between
          writing it and four hundred families receiving it was one button.
          Everything the sender decided is restated here in the words a person
          would use — no "carriers", no "cascade", no percentages. */}
      <SendReview
        open={reviewing}
        onOpenChange={setReviewing}
        onConfirm={() => {
          setReviewing(false);
          void submit();
        }}
        sending={sending}
        audience={chips.map((chip) => chip.label)}
        reach={reach}
        carriers={carriers}
        mode={mode}
        smsParts={cost.parts}
        title={title}
        body={body}
        files={files}
        sendAt={sendAt}
        priority={priority}
        tag={tag}
      />

      <FillBlanksDialog
        open={filling}
        onOpenChange={setFilling}
        blanks={blanks}
        title={title}
        body={body}
        onApply={(values) => {
          applyBlanks(values);
          setFilling(false);
        }}
      />
    </div>
  );
}

/**
 * Replace variables — fill a template's blanks one by one.
 *
 * Each blank takes either a DETAIL, which `personalise` fills per person as the
 * message goes out (`{{student}}` becomes each family's own child), or plain
 * WORDS, the same for everybody ("Annual Day", "15 December"). Shown with the
 * words either side of it, because a bare list of "{#var#}, {#var#}, {#var#}"
 * does not say which one is the date.
 *
 * The form is mounted with the window (Radix unmounts the content on close),
 * so every opening starts from the blanks as they are now.
 */
function FillBlanksDialog({
  open,
  onOpenChange,
  blanks,
  title,
  body,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  blanks: Blank[];
  title: string;
  body: string;
  onApply: (values: string[]) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-2xl">
        <FillBlanksForm
          blanks={blanks}
          title={title}
          body={body}
          onApply={onApply}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function FillBlanksForm({
  blanks: live,
  title,
  body,
  onApply,
  onCancel,
}: {
  blanks: Blank[];
  title: string;
  body: string;
  onApply: (values: string[]) => void;
  onCancel: () => void;
}) {
  // Taken once, at opening. Applying changes the text underneath while the
  // window fades out, and rows re-reading it would jump for a frame.
  const [snapshot] = useState(() => ({ blanks: live, title, body }));
  const [choices, setChoices] = useState(() =>
    snapshot.blanks.map(() => ({ detail: '', words: '' })),
  );

  const values = choices.map((choice) =>
    choice.detail ? `{{${choice.detail}}}` : choice.words.trim(),
  );
  const filled = values.filter(Boolean).length;
  const total = snapshot.blanks.length;
  const hasDlt = snapshot.blanks.some((blank) => blank.kind === 'dlt');

  function choose(index: number, next: { detail: string; words: string }) {
    setChoices((current) => current.map((choice, i) => (i === index ? next : choice)));
  }

  /** The words either side of a blank, trimmed to whole words. */
  function around(blank: Blank) {
    const source = blank.field === 'title' ? snapshot.title : snapshot.body;
    const reach = 48;
    let before = source.slice(Math.max(0, blank.start - reach), blank.start);
    let after = source.slice(blank.end, blank.end + reach);
    const cutBefore = blank.start > reach;
    const cutAfter = blank.end + reach < source.length;
    if (cutBefore) before = before.replace(/^\S*\s/, '');
    if (cutAfter) after = after.replace(/\s\S*$/, '');
    return {
      before: `${cutBefore ? '…' : ''}${before.replace(/\s+/g, ' ')}`,
      after: `${after.replace(/\s+/g, ' ')}${cutAfter ? '…' : ''}`,
    };
  }

  return (
    <>
      <DialogHeader className="shrink-0 border-b border-border px-6 pt-6 pb-4">
        <DialogTitle className="flex items-center gap-2">
          <Replace className="size-4" aria-hidden />
          Replace variables
        </DialogTitle>
        <DialogDescription>
          Fill each one with a <span className="font-medium text-foreground">detail</span>,
          which changes for every person it goes to, or type{' '}
          <span className="font-medium text-foreground">your own words</span>, which are the
          same for everyone.
          {hasDlt &&
            ` On a registered SMS, keep each variable to ${DLT_BLANK_MAX} characters or the operator will not match it.`}
        </DialogDescription>
      </DialogHeader>

      <ol className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-4">
        {snapshot.blanks.map((blank, index) => {
          const choice = choices[index];
          const value = values[index];
          const { before, after } = around(blank);
          return (
            <li
              key={`${blank.field}:${blank.start}`}
              className={`rounded-lg border p-3 transition-colors ${
                value ? 'border-success/35 bg-success-subtle/30' : 'border-border bg-card'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">Variable {index + 1}</span>
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.6875rem] text-muted-foreground">
                  {blank.text}
                </code>
                <span className="text-xs text-muted-foreground">
                  in the {blank.field === 'title' ? 'subject' : 'message'}
                </span>
                {value && <Check className="ml-auto size-4 text-success-strong" aria-label="Filled" />}
              </div>

              {/* Where it sits, with the answer shown in place as it is chosen. */}
              <p className="mt-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-sm leading-relaxed text-muted-foreground">
                {before}
                <mark
                  className={`rounded px-1 font-medium ${
                    value
                      ? 'bg-success-subtle text-success-strong'
                      : 'bg-warning-subtle text-warning-strong'
                  }`}
                >
                  {value || blank.text}
                </mark>
                {after}
              </p>

              <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center">
                <Select
                  value={choice.detail}
                  onValueChange={(detail) => choose(index, { detail, words: '' })}
                >
                  <SelectTrigger
                    className="h-9 w-full bg-card text-sm"
                    aria-label={`Variable ${index + 1}: a detail`}
                  >
                    <SelectValue placeholder="Use a detail (per person)…" />
                  </SelectTrigger>
                  <SelectContent>
                    {VARIABLE_GROUPS.map((group) => (
                      <SelectGroup key={group.label}>
                        <SelectLabel>{group.label}</SelectLabel>
                        {group.items.map((item) => (
                          <SelectItem key={item.token} value={item.token.slice(2, -2)}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-center text-xs text-muted-foreground">or</span>
                <Input
                  value={choice.words}
                  onChange={(event) => choose(index, { detail: '', words: event.target.value })}
                  maxLength={blank.kind === 'dlt' ? DLT_BLANK_MAX : 200}
                  placeholder="Type the words…"
                  aria-label={`Variable ${index + 1}: your own words`}
                  className="h-9 text-sm"
                />
              </div>
            </li>
          );
        })}
      </ol>

      <DialogFooter className="shrink-0 items-center border-t border-border px-6 py-4 sm:justify-between">
        <span className="text-xs text-muted-foreground tabular-nums">
          {filled} of {total} filled
          {filled > 0 && filled < total && ' — the rest stay as they are'}
        </span>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={filled === 0} onClick={() => onApply(values)}>
            <Check className="size-4" aria-hidden />
            {filled === 0 || filled === total ? 'Replace all' : `Replace ${filled}`}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

/**
 * The window that opens when somebody presses Send.
 *
 * Written as sentences, not as a settings dump. The person about to send has
 * already made every one of these decisions in a form; what they need now is
 * to be told what those decisions ADD UP TO, in the words they would use
 * themselves — "36 will get a free app notification, 3 will get a text
 * message" rather than "push: 36, sms: 3".
 */
function SendReview({
  open,
  onOpenChange,
  onConfirm,
  sending,
  audience,
  reach,
  carriers,
  mode,
  smsParts,
  title,
  body,
  files,
  sendAt,
  priority,
  tag,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onConfirm: () => void;
  sending: boolean;
  audience: string[];
  reach: AudienceReach;
  carriers: CommunicationChannel[];
  mode: 'smart' | 'normal';
  smsParts: number;
  title: string;
  body: string;
  files: { path: string; name: string; size: number; type: string }[];
  sendAt: string;
  priority: string;
  tag: string;
}) {
  /**
   * How many people each channel will actually carry, and how many that comes
   * to between them.
   *
   * Both figures come from `sendPlan`, which the composer's own "reaches N of
   * M" line also uses — the review window used to work the cascade out again
   * here, with arithmetic that could promise "no text messages" for a send
   * that bought five. See `sendPlan`.
   */
  const { plan, willReach } = sendPlan(reach, carriers, mode);
  const posting = carriers.length > 0 && carriers.every((entry) => entry === 'notice');

  const texts = plan.find((entry) => entry.label === 'text message');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          {/* A notice is a different act and is asked about differently: it
              is put up rather than sent, it costs nothing, and — unlike every
              other channel on this screen — it can be taken down again. The
              "cannot be taken back" warning was the wrong thing to say about
              it, and the wrong thing to say is worse than nothing here. */}
          <DialogTitle>
            {posting
              ? sendAt
                ? 'Put this on the board then?'
                : 'Put this on the board?'
              : sendAt
                ? 'Schedule this message?'
                : 'Send this message?'}
          </DialogTitle>
          <DialogDescription>
            {posting
              ? 'Check it over. A notice can be edited or taken down after it goes up.'
              : sendAt
                ? 'Check it over. You can still edit or delete it before it goes out.'
                : 'Check it over. Once it goes out it cannot be taken back.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <ReviewRow label="Going to">
            <p>
              <strong className="tabular-nums">{reach.total}</strong>{' '}
              {reach.total === 1 ? 'person' : 'people'}
              {audience.length > 0 ? ` — ${audience.join(', ')}` : ''}
            </p>
            {reach.total - willReach > 0 && (
              <p className="mt-1 text-destructive">
                {reach.total - willReach} of them will not receive it —{' '}
                {reach.total - willReach === reach.unreachable
                  ? 'there is no phone number, email address or app on file for them.'
                  : 'the only channel on file for them is not one this message is going out on.'}
              </p>
            )}
          </ReviewRow>

          <ReviewRow label="How they will get it">
            {plan.length === 0 ? (
              <p className="text-muted-foreground">
                {posting
                  ? 'Nobody is addressed yet, so the notice would go up for no class.'
                  : 'No one can be reached on the chosen channels.'}
              </p>
            ) : (
              <ul className="space-y-1">
                {plan.map((entry) => (
                  <li key={entry.label}>
                    <strong className="tabular-nums">{entry.count}</strong> by {entry.label}{' '}
                    <span className="text-muted-foreground">({entry.note})</span>
                  </li>
                ))}
              </ul>
            )}
            {texts && texts.count > 0 && smsParts > 0 && (
              <p className="mt-1.5 text-muted-foreground">
                That is about{' '}
                <strong className="text-foreground tabular-nums">{texts.count * smsParts}</strong>{' '}
                text messages in total, at {smsParts} per person.
              </p>
            )}
          </ReviewRow>

          <ReviewRow label="When">
            <p>
              {sendAt
                ? `On ${formatDateTime(new Date(sendAt).toISOString())}.`
                : 'Straight away, as soon as you press the button.'}
            </p>
          </ReviewRow>

          <ReviewRow label="Subject">
            <p className="font-medium">{title || <em className="text-muted-foreground">Empty</em>}</p>
          </ReviewRow>

          <ReviewRow label="Message">
            <div className="max-h-40 overflow-y-auto rounded-md border border-border bg-surface/60 p-3 text-sm whitespace-pre-wrap">
              {body}
            </div>
            {/\{\{[a-z_]+\}\}/i.test(body) && (
              <p className="mt-1.5 text-muted-foreground">
                The words in braces are filled in for each person when it goes out.
              </p>
            )}
          </ReviewRow>

          {files.length > 0 && (
            <ReviewRow label="Attached">
              <ul className="space-y-0.5">
                {files.map((file) => (
                  <li key={file.path} className="truncate">
                    {file.name}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-muted-foreground">
                {posting
                  ? // Published, not delivered: a file on a notice is reached by
                    // opening the portal, because there is no email to carry the
                    // bytes and no text message to carry a link. (It used to say
                    // the board could not show one at all, which was true until
                    // 0608 returned the manifest.)
                    'On the board with the notice. Families open it from the portal.'
                  : 'Sent with the email. People reached by text message get a link instead.'}
              </p>
            </ReviewRow>
          )}

          {(priority !== 'normal' || tag) && (
            <ReviewRow label="Also">
              <p>
                {priority !== 'normal' ? `Marked ${priority} priority. ` : ''}
                {tag ? `Filed under "${tag}".` : ''}
              </p>
            </ReviewRow>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            Go back and edit
          </Button>
          <Button onClick={onConfirm} disabled={sending}>
            {sending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : sendAt ? (
              <CalendarClock className="size-4" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            {posting
              ? sendAt
                ? 'Yes, schedule it'
                : 'Yes, put it up'
              : sendAt
                ? 'Yes, schedule it'
                : `Yes, send to ${willReach}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
      <p className="eyebrow sm:pt-0.5">{label}</p>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * One numbered step of the page.
 *
 * The composer is three decisions — who, what, and how — and on a page tall
 * enough to scroll they need to look like three. The tick is the point: a
 * school scanning back up the page can see which of them it has answered
 * without re-reading the fields.
 */
function StepCard({
  id,
  step,
  icon: Icon,
  title,
  hint,
  done,
  tone,
  action,
  children,
}: {
  /** Anchors the blocker's "take me there" button. */
  id: string;
  step: number;
  icon: AppIcon;
  title: string;
  hint: string;
  done: boolean;
  /** The card's own colour, all four properties of it. Three bands in three
   *  colours read as three decisions; one hue repeated reads as one long
   *  form — and a card striped in one hue and washed in another reads as a
   *  mistake, which is why the two arrive together. */
  tone: PanelTone;
  /** Optional control on the header's right. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className="relative scroll-mt-4 border-b border-border/60 last:border-b-0"
    >
      <span className={`absolute inset-x-0 top-0 h-[3px] ${tone.crown}`} aria-hidden />
      <header
        className={`flex items-center gap-3 border-b border-border/60 px-4 py-3 ${tone.wash}`}
      >
        <span
          className={`flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
            done ? 'bg-success-subtle text-success-strong' : tone.chip
          }`}
        >
          {done ? <Check className="size-4" aria-hidden /> : <Icon className="size-4" aria-hidden />}
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            {/* A bare grey "1" beside a heading reads as part of the heading.
                A pill in the card's own colour reads as a step marker, and
                ties the number to the band above it. */}
            <span
              className={`rounded-full px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide tabular-nums uppercase ${tone.pill}`}
            >
              Step {step}
            </span>
            <span className="text-sm font-semibold">{title}</span>
            {done && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success-subtle px-1.5 py-0.5 text-[0.625rem] font-semibold text-success-strong">
                <Check className="size-2.5" aria-hidden />
                Done
              </span>
            )}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{hint}</span>
        </span>
        {action && <span className="ml-auto shrink-0">{action}</span>}
      </header>
      <div className="space-y-3 p-3">{children}</div>
    </section>
  );
}

/**
 * Everything behind the "+" on the To line.
 *
 * One dialog rather than a screen: pick the groups, then narrow them if the
 * send actually needs narrowing. The filter rows appear only for the questions
 * the chosen groups can answer, so a staff-only message never shows a house
 * list and a parents-only one never shows a staff role.
 */
function AudiencePicker({
  catalogue,
  groups,
  onToggleGroup,
  classes,
  setClasses,
  genders,
  setGenders,
  houses,
  setHouses,
  routes,
  setRoutes,
  relations,
  setRelations,
  departments,
  setDepartments,
  staffRoles,
  setStaffRoles,
  stages,
  setStages,
  picked,
  setPicked,
  total,
  counting,
  onClose,
}: {
  catalogue: AudienceCatalogue;
  groups: SegmentKind[];
  onToggleGroup: (kind: SegmentKind) => void;
  classes: string[];
  setClasses: React.Dispatch<React.SetStateAction<string[]>>;
  genders: ('M' | 'F')[];
  setGenders: React.Dispatch<React.SetStateAction<('M' | 'F')[]>>;
  houses: string[];
  setHouses: React.Dispatch<React.SetStateAction<string[]>>;
  routes: string[];
  setRoutes: React.Dispatch<React.SetStateAction<string[]>>;
  relations: string[];
  setRelations: React.Dispatch<React.SetStateAction<string[]>>;
  departments: string[];
  setDepartments: React.Dispatch<React.SetStateAction<string[]>>;
  staffRoles: string[];
  setStaffRoles: React.Dispatch<React.SetStateAction<string[]>>;
  stages: string[];
  setStages: React.Dispatch<React.SetStateAction<string[]>>;
  picked: PickedPeople;
  setPicked: React.Dispatch<React.SetStateAction<PickedPeople>>;
  /** The live reach, so the panel can answer itself while it covers the To line. */
  total: number;
  counting: boolean;
  onClose: () => void;
}) {
  const [naming, setNaming] = useState(false);

  const has = {
    parents: groups.includes('parents'),
    students: groups.includes('students'),
    staff: groups.includes('staff'),
    applicants: groups.includes('applicants'),
  };
  const gendered = groups.some((kind) => GENDERED.includes(kind));

  function toggle<T extends string>(
    setter: React.Dispatch<React.SetStateAction<T[]>>,
    value: T,
  ) {
    setter((current) =>
      current.includes(value) ? current.filter((v) => v !== value) : [...current, value],
    );
  }

  return (
    <>
      <DialogHeader icon={Users} className="shrink-0">
        <DialogTitle>Who gets this?</DialogTitle>
        <DialogDescription>
          Tap one or more groups, then narrow them down if you need to.
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-smooth">
      <div className="grid gap-2 p-5 sm:grid-cols-2">
        {SEGMENT_KINDS.filter((kind) => OFFERED_SEGMENT_KINDS.includes(kind) || groups.includes(kind)).map((kind) => {
          const Icon = SEGMENT_ICONS[kind];
          const on = groups.includes(kind);
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={on}
              onClick={() => onToggleGroup(kind)}
              className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                on
                  ? 'border-primary/40 bg-primary-subtle'
                  : 'border-border bg-card hover:border-primary/30 hover:bg-accent/25'
              }`}
            >
              <span
                className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${COMMUNICATION_CHIP}`}
              >
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {SEGMENT_LABELS[kind].title}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {SEGMENT_LABELS[kind].hint}
                </span>
              </span>
              {on && <Check className="size-4 shrink-0 text-primary-strong" aria-hidden />}
            </button>
          );
        })}
      </div>

      {groups.length > 0 && (
        <>
          <div className="border-t border-border px-5 pt-4 pb-2">
            <p className="text-sm font-semibold">Narrow it down</p>
            <p className="text-xs text-muted-foreground">
              Optional — leave these to reach the whole group.
            </p>
          </div>

          <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2">
            {(has.parents || has.students) && (
              <PickerField
                label="Class & section"
                allLabel="All classes"
                noun="classes"
                options={catalogue.students}
                chosen={classes}
                onToggle={(id) => toggle(setClasses, id)}
                onClear={() => setClasses([])}
              />
            )}
            {gendered && (
              <PickerField
                label="Gender"
                hint={has.parents ? "The child's" : undefined}
                allLabel="Any gender"
                noun="genders"
                options={GENDER_FILTERS.map((value) => ({
                  id: value,
                  label: GENDER_LABELS[value],
                }))}
                chosen={genders}
                onToggle={(id) => toggle(setGenders, id as 'M' | 'F')}
                onClear={() => setGenders([])}
              />
            )}
            {(has.parents || has.students) && (
              <PickerField
                label="House"
                allLabel="All houses"
                noun="houses"
                options={catalogue.houses}
                chosen={houses}
                onToggle={(id) => toggle(setHouses, id)}
                onClear={() => setHouses([])}
              />
            )}
            {(has.parents || has.students || has.staff) && (
              <PickerField
                label="Bus route"
                hint="Whoever rides it today"
                allLabel="All routes"
                noun="routes"
                options={catalogue.routes}
                chosen={routes}
                onToggle={(id) => toggle(setRoutes, id)}
                onClear={() => setRoutes([])}
              />
            )}
            {has.parents && (
              <PickerField
                label="Relation"
                allLabel="Every guardian"
                noun="relations"
                options={catalogue.parents}
                chosen={relations}
                onToggle={(id) => toggle(setRelations, id)}
                onClear={() => setRelations([])}
              />
            )}
            {has.staff && (
              <PickerField
                label="Department"
                allLabel="All departments"
                noun="departments"
                options={catalogue.staff}
                chosen={departments}
                onToggle={(id) => toggle(setDepartments, id)}
                onClear={() => setDepartments([])}
              />
            )}
            {has.staff && (
              <PickerField
                label="Role"
                allLabel="All roles"
                noun="roles"
                options={catalogue.roles}
                chosen={staffRoles}
                onToggle={(id) => toggle(setStaffRoles, id)}
                onClear={() => setStaffRoles([])}
              />
            )}
            {has.applicants && (
              <PickerField
                label="Admission stage"
                allLabel="Every stage"
                noun="stages"
                options={catalogue.applicants}
                chosen={stages}
                onToggle={(id) => toggle(setStages, id)}
                onClear={() => setStages([])}
              />
            )}
          </div>

          <div className="border-t border-border">
            <button
              type="button"
              onClick={() => setNaming((v) => !v)}
              className="flex w-full items-center gap-2 px-5 py-3 text-left text-sm transition-colors hover:bg-accent/25"
            >
              <UserPlus className="size-4 text-muted-foreground" aria-hidden />
              <span className="font-medium">Pick people by name</span>
              <ChevronDown
                className={`ml-auto size-4 text-muted-foreground transition-transform ${
                  naming ? 'rotate-180' : ''
                }`}
                aria-hidden
              />
            </button>

            {naming && (
              <div className="space-y-2.5 border-t border-border bg-surface/40 px-5 py-4">
                <p className="text-xs text-muted-foreground">
                  Naming anybody here sends to exactly those people and ignores the filters
                  above.
                </p>
                {groups.map((kind) => (
                  <PersonSearch
                    key={kind}
                    kind={kind}
                    label={SEGMENT_LABELS[kind].title}
                    placeholder="Search by name"
                    chosen={(picked[kind] ?? []).map((person) => person.id)}
                    onPick={(person) =>
                      setPicked((current) => {
                        const held = current[kind] ?? [];
                        return {
                          ...current,
                          [kind]: held.some((p) => p.id === person.id)
                            ? held.filter((p) => p.id !== person.id)
                            : [...held, person],
                        };
                      })
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
      </div>

      {/* The count lives HERE as well as on the To line, because while this
          panel is open it covers the To line. It used to say "close this to
          see the count update", which was untrue — the count was already
          live — and sent people out of the panel to read a number that was
          two inches behind it. */}
      <DialogFooter className="shrink-0 flex-row items-center sm:justify-between">
        <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
          {groups.length === 0 ? (
            'Pick at least one group.'
          ) : counting ? (
            <>
              <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
              Counting…
            </>
          ) : (
            <>
              <span className="font-semibold text-foreground tabular-nums">{total}</span>
              {total === 1 ? 'person selected' : 'people selected'}
            </>
          )}
        </span>
        <Button className="ml-auto" onClick={onClose}>
          <Check className="size-4" aria-hidden />
          Done
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * What each channel will actually deliver.
 *
 * ── Why one preview was not enough ────────────────────────────────────────
 * Preview used to render the EMAIL, and only the email — the one channel
 * where bold survives. So the thing on screen was the best-looking of the
 * three, shown to a sender whose message is mostly going out as a text: the
 * asterisks around `**Sports Day**` are stripped before an SMS leaves, the
 * bullets become plain lines, and a push notification is cut to a couple of
 * lines by the operating system, not by us. None of that was visible until a
 * parent had already received it.
 *
 * So there is a frame per channel, each drawn the way that channel is read —
 * an inbox row, a phone bubble, a lock-screen card — and only for the
 * channels this campaign is actually using.
 */
function MessagePreview({
  title,
  body,
  carriers,
  files,
}: {
  title: string;
  body: string;
  carriers: CommunicationChannel[];
  files: { path: string; name: string; size: number; type: string }[];
}) {
  // WhatsApp reads as plain text like SMS does, and shares its frame; notice
  // board postings are rendered by the portal from the same email markup.
  const tabs = (['push', 'email', 'sms', 'whatsapp'] as const).filter((entry) =>
    carriers.includes(entry),
  );
  const [tab, setTab] = useState<CommunicationChannel>(tabs[0] ?? 'email');
  const active = tabs.includes(tab as (typeof tabs)[number]) ? tab : (tabs[0] ?? 'email');

  const plain = renderPlainText(body);
  const subject = title.trim() || 'No subject yet';
  const cost = smsCost(plain);

  if (body.trim() === '') {
    return (
      <div className="flex min-h-[14rem] items-center justify-center p-4">
        <p className="text-sm text-muted-foreground">
          Nothing written yet. The preview fills in as you type.
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-[14rem] bg-surface/40 p-3">
      {tabs.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {tabs.map((entry) => {
            const meta = channelMeta(entry);
            const Icon = meta?.icon ?? MessageSquare;
            const on = entry === active;
            return (
              <button
                key={entry}
                type="button"
                onClick={() => setTab(entry)}
                aria-pressed={on}
                className={`inline-flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-xs font-medium transition-colors ${
                  on
                    ? 'border-primary/40 bg-primary-subtle text-primary-subtle-foreground'
                    : 'border-border bg-card text-muted-foreground hover:border-primary/30'
                }`}
              >
                <span className={`flex size-5 items-center justify-center rounded-full ${meta?.chip ?? ''}`}>
                  <Icon className="size-3" aria-hidden />
                </span>
                {meta?.label ?? entry}
              </button>
            );
          })}
        </div>
      )}

      {active === 'email' && (
        <div className="mx-auto max-w-xl overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <div className="flex items-center gap-2.5 border-b border-border bg-surface/70 px-3 py-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
              S
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{subject}</span>
              <span className="block truncate text-xs text-muted-foreground">
                From your school · to one parent
              </span>
            </span>
          </div>
          <div className="p-4 text-sm">
            {/*
              Safe because this HTML is GENERATED by `markup.ts` from plain
              text, never accepted from one. That module escapes first and
              applies its markers afterwards, so there is no input that
              produces a tag it did not write.
            */}
            <div dangerouslySetInnerHTML={{ __html: renderEmailHtml(body) }} />
          </div>
          {files.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-t border-border bg-surface/50 px-3 py-2">
              {files.map((file) => (
                <span
                  key={file.path}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-xs"
                >
                  <Paperclip className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{file.name}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {(active === 'sms' || active === 'whatsapp') && (
        <div className="mx-auto max-w-sm">
          <div className="rounded-xl rounded-bl-md border border-border bg-card px-3.5 py-2.5 text-sm whitespace-pre-wrap shadow-xs">
            {plain}
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground tabular-nums">
            {active === 'sms'
              ? `${cost.parts} text message${cost.parts === 1 ? '' : 's'} · ${cost.characters} characters`
              : 'Delivered against an approved WhatsApp template'}
            {files.length > 0 ? ' · files become a link' : ''}
          </p>
          <p className="mt-1 text-center text-xs text-muted-foreground">
            Bold, bullets and headings are stripped before this leaves.
          </p>
        </div>
      )}

      {active === 'push' && (
        <div className="mx-auto max-w-sm">
          <div className="flex gap-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg nav-chip [--nav-h:336]">
              <Bell className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{subject}</span>
                <span className="shrink-0 text-[0.6875rem] text-muted-foreground">now</span>
              </span>
              {/* Two lines, because that is what a locked phone gives it. */}
              <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                {plain}
              </span>
            </span>
          </div>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            A phone shows about two lines. The whole message is in the app.
          </p>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Registered notice picker                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The DLT notices, each previewed the way a phone receives it.
 *
 * A dropdown of names asked the sender to choose wording they could not see;
 * picking one then overwrote whatever they had typed. Here the list sits
 * beside a live preview — hover or arrow through the names and the bubble
 * changes — and nothing is replaced until "Use this notice" is pressed.
 */
function RegisteredNoticePicker({
  templates,
  chosen,
  smsHeader,
  onPick,
}: {
  templates: ComposerTemplate[];
  chosen: ComposerTemplate | null;
  smsHeader: string | null;
  onPick: (id: string) => void;
}) {
  const registered = templates.filter((t) => t.dlt_template_id);
  const [open, setOpen] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const shown =
    registered.find((t) => t.id === focusId) ??
    (chosen?.dlt_template_id ? chosen : null) ??
    registered[0] ??
    null;

  const plain = shown ? renderPlainText(shown.body) : '';
  const cost = smsCost(plain);
  // Split on the blanks so they can be marked in the bubble.
  const parts = plain.split(/(\{#[^{}#\n]{0,40}#\}|\{\{\s*[a-z_]+\s*\}\})/gi);

  const groups = [
    {
      label: `Common templates${smsHeader ? ` · ${smsHeader}` : ''}`,
      items: registered.filter((t) => t.common),
    },
    { label: 'Your school’s templates', items: registered.filter((t) => !t.common) },
  ].filter((group) => group.items.length > 0);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFocusId(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-9 w-full justify-between bg-card text-sm font-normal sm:w-72">
          <span className={`truncate ${chosen?.dlt_template_id ? '' : 'text-muted-foreground'}`}>
            {chosen?.dlt_template_id ? chosen.name : 'Pick a registered notice…'}
          </span>
          <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[min(44rem,calc(100vw-2rem))] p-0"
      >
        {registered.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">
            No notice carries a DLT id yet. Add one under Communication → Templates.
          </p>
        ) : (
          <div className="grid max-h-[min(28rem,65dvh)] sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            <div className="min-h-0 overflow-y-auto overscroll-contain border-b border-border p-1.5 sm:border-r sm:border-b-0">
              {groups.map((group) => (
                <div key={group.label} className="mb-2 last:mb-0">
                  <p className="eyebrow px-2 py-1">{group.label}</p>
                  {group.items.map((template) => {
                    const on = shown?.id === template.id;
                    return (
                      <button
                        key={template.id}
                        type="button"
                        onMouseEnter={() => setFocusId(template.id)}
                        onFocus={() => setFocusId(template.id)}
                        onClick={() => setFocusId(template.id)}
                        onDoubleClick={() => {
                          onPick(template.id);
                          setOpen(false);
                        }}
                        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                          on ? 'bg-primary-subtle text-primary-subtle-foreground' : 'hover:bg-accent/40'
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate">{template.name}</span>
                        {chosen?.id === template.id && (
                          <Check className="size-3.5 shrink-0" aria-hidden />
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            {shown && (
              <div className="flex min-h-0 flex-col bg-surface/40">
                <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
                  <Eye className="size-4 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                    {shown.name}
                  </span>
                  <Badge variant="secondary" className="shrink-0 gap-1">
                    <ShieldCheck className="size-3" aria-hidden />
                    DLT {shown.dlt_template_id}
                  </Badge>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  <p className="mb-1.5 text-xs text-muted-foreground">
                    Subject: <span className="font-medium text-foreground">{shown.title}</span>
                  </p>
                  <div className="rounded-xl rounded-bl-md border border-border bg-card px-3.5 py-2.5 text-sm whitespace-pre-wrap shadow-xs">
                    {parts.map((part, index) =>
                      index % 2 === 1 ? (
                        <mark
                          key={index}
                          className="rounded bg-warning-subtle px-0.5 font-mono text-[0.8125rem] text-warning-strong"
                        >
                          {part}
                        </mark>
                      ) : (
                        <span key={index}>{part}</span>
                      ),
                    )}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground tabular-nums">
                    {cost.parts} text message{cost.parts === 1 ? '' : 's'} · {cost.characters}{' '}
                    characters
                    {parts.length > 1 &&
                      ` · ${(parts.length - 1) / 2} variable${parts.length === 3 ? '' : 's'} to fill after picking`}
                  </p>
                </div>
                <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-surface/60 px-3 py-2">
                  <span className="mr-auto text-xs text-muted-foreground">
                    Replaces the subject and message.
                  </span>
                  <Button
                    size="sm"
                    onClick={() => {
                      onPick(shown.id);
                      setOpen(false);
                    }}
                  >
                    {chosen?.id === shown.id ? 'Use again' : 'Use this notice'}
                  </Button>
                </footer>
              </div>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * What kind of document a file is, in a school's vocabulary.
 *
 * Read from the extension first and the browser's MIME type second: a file
 * dragged off a network share often arrives with an empty `type`, and
 * "SCAN_0043" with a grey clip beside it tells a sender nothing about whether
 * they picked up the right circular.
 */
function documentKind(name: string, mime: string): {
  label: string;
  icon: AppIcon;
  chip: string;
} {
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';

  if (extension === 'pdf' || mime === 'application/pdf') {
    return { label: 'PDF document', icon: FileText, chip: 'nav-chip [--nav-h:16] [--nav-c:0.132]' };
  }
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'].includes(extension) || mime.startsWith('image/')) {
    return { label: 'Image', icon: FileImage, chip: 'nav-chip [--nav-h:292]' };
  }
  if (['xls', 'xlsx', 'csv'].includes(extension) || mime.includes('spreadsheet')) {
    return { label: 'Spreadsheet', icon: FileSpreadsheet, chip: 'nav-chip [--nav-h:152]' };
  }
  if (['doc', 'docx', 'rtf', 'odt'].includes(extension) || mime.includes('word')) {
    return { label: 'Document', icon: FileText, chip: 'nav-chip [--nav-h:228]' };
  }
  return { label: extension ? `${extension.toUpperCase()} file` : 'File', icon: File, chip: 'nav-chip [--nav-h:232] [--nav-c:0.022]' };
}

/**
 * The value a fresh "schedule this" starts at — the next whole hour.
 *
 * Built from the LOCAL fields rather than sliced out of `toISOString`, which
 * in IST reports 00:30 tonight as yesterday's date and would open the picker
 * on a time already in the past.
 */
function defaultSendAt(): string {
  const when = new Date();
  when.setMinutes(0, 0, 0);
  when.setHours(when.getHours() + 1);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(
    when.getHours(),
  )}:${pad(when.getMinutes())}`;
}

/** The label an id carries in a catalogue list, sections included. */
function labelOf(options: FilterOption[], id: string): string {
  for (const option of options) {
    if (option.id === id) return option.label;
    const child = option.children?.find((entry) => entry.id === id);
    if (child) return child.label;
  }
  return id;
}

/* -------------------------------------------------------------------------- */
/* Pieces                                                                     */
/* -------------------------------------------------------------------------- */


/**
 * One narrowing question, as a dropdown.
 *
 * ── Why not the checkbox rows this replaced ───────────────────────────────
 * The old panel laid every option of every facet on the screen at once:
 * forty ticks for a school with a dozen classes, and no way to tell at a
 * glance whether a question had been answered — an untouched block and a
 * fully-ticked one look the same until you read them.
 *
 * A closed dropdown states its own answer. "All classes" is the default said
 * out loud, which is the thing people got wrong most often: an untouched
 * filter reads as "nobody selected" to almost everybody, and the panel used
 * to need a sentence explaining that it meant the opposite.
 */
function PickerField({
  label,
  hint,
  allLabel,
  noun,
  options,
  chosen,
  onToggle,
  onClear,
}: {
  label: string;
  hint?: string;
  /** What the closed control says when nothing is picked. */
  allLabel: string;
  /** Plural for the "3 classes" summary. */
  noun: string;
  options: FilterOption[];
  chosen: string[];
  onToggle: (id: string) => void;
  onClear: () => void;
}) {
  const flat = useMemo(
    () => options.flatMap((option) => [option, ...(option.children ?? [])]),
    [options],
  );

  const summary =
    chosen.length === 0
      ? allLabel
      : chosen.length === 1
        ? (flat.find((option) => option.id === chosen[0])?.label ?? `1 ${noun}`)
        : `${chosen.length} ${noun}`;

  return (
    <div className="space-y-1.5">
      <Label className="eyebrow">{label}</Label>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className={`h-9 w-full justify-between font-normal ${
              chosen.length > 0 ? 'border-primary/40 bg-primary-subtle' : ''
            }`}
          >
            <span className="truncate">{summary}</span>
            <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] p-0">
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <p className="text-xs font-medium">{label}</p>
            {chosen.length > 0 && (
              <Button variant="link" size="sm" className="h-auto p-0" onClick={onClear}>
                Clear
              </Button>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto p-1.5">
            {options.length === 0 ? (
              <p className="px-2 py-3 text-sm text-muted-foreground">Nothing set up yet.</p>
            ) : (
              options.map((option) => (
                <div key={option.id}>
                  <PickerRow
                    label={option.label}
                    checked={chosen.includes(option.id)}
                    onToggle={() => onToggle(option.id)}
                  />
                  {option.children?.map((child) => (
                    <PickerRow
                      key={child.id}
                      indented
                      label={child.label}
                      checked={chosen.includes(child.id)}
                      onToggle={() => onToggle(child.id)}
                    />
                  ))}
                </div>
              ))
            )}
          </div>
        </PopoverContent>
      </Popover>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function PickerRow({
  label,
  checked,
  onToggle,
  indented,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  indented?: boolean;
}) {
  /*
   * One button, not `<label><Checkbox/></label>`.
   *
   * The wrapping form freezes the tab: Radix's checkbox renders a `<button>`,
   * a label forwards activation to the control it wraps, and the two re-fire
   * at each other until the main thread stops answering. Every filter row in
   * this popover was that shape.
   */
  return (
    <Tickable on={checked} onToggle={onToggle} className={indented ? 'pl-7' : ''}>
      <span className="truncate">{label}</span>
    </Tickable>
  );
}

/**
 * The three channel reaches this system can actually count.
 *
 * The tones come from the channel table rather than from raw Tailwind colours,
 * so a chip here is the same pink/violet/amber the mailbox draws that channel
 * in — one vocabulary across the module.
 */
const REACH_CARDS = [
  { key: 'push' as const, ...CHANNEL_META[0] },
  { key: 'email' as const, ...CHANNEL_META[1] },
  { key: 'sms' as const, ...CHANNEL_META[2] },
];

/**
 * The reach rail — the same panel on both steps.
 *
 * It used to be two components: three wide cards on step one and a stack of
 * one-liners on step two. They drifted (one showed invalid addresses, the
 * other did not) and they answered the same question, so there is one now,
 * sized for a 20rem rail and pinned beside whatever is being edited.
 *
 * `carriers` dims the channels this campaign will not use, so a school looking
 * at "16 reachable by SMS" on an email-only campaign is not misled into
 * thinking sixteen texts are about to go out.
 */
function ReachPanel({
  reach,
  carriers,
  counting,
  mode,
  onChange,
  error,
}: {
  reach: AudienceReach;
  carriers: CommunicationChannel[];
  counting?: boolean;
  mode?: 'smart' | 'normal';
  onChange?: () => void;
  /** Why the count is missing, when it is. */
  error?: string | null;
}) {
  // Reachable by SOMETHING. `unreachable` is the figure the server already
  // worked out — nobody on file for any channel — so this is not three
  // percentages added together, which would count everyone holding both an
  // email and a number twice.
  // Counted against the chosen route, not against every channel that exists:
  // a campaign that no longer goes by SMS does not reach the parents who
  // only have a phone number, and saying "100%" there is a lie the sender
  // acts on.
  // Through `sendPlan`, so this panel's percentage is the same arithmetic the
  // review window and the Send button use. `reachableBy` alone counts anybody
  // holding a LOGIN as reached, which smart mode does not — its app rung needs
  // a registered device — and counts a notice board as reaching nobody, which
  // is the opposite of true.
  const covered = sendPlan(reach, carriers, mode ?? 'normal').willReach;
  const coverage = reach.total > 0 ? Math.round((covered / reach.total) * 100) : 0;
  const missed = Math.max(0, reach.total - covered);

  /*
   * Nothing chosen yet.
   *
   * The panel used to render its full furniture against zero — a 0% bar, three
   * empty channel meters and "0 no email" three times over. Every one of those
   * is a real finding when it is real, which is exactly why a screen that shows
   * them before anybody has been picked teaches a sender to ignore them.
   */
  if (reach.total === 0 && !counting && !error) {
    return (
      <div className="glass relative flex flex-col items-center gap-2 overflow-hidden px-4 py-8 text-center">
        <span className={`absolute inset-x-0 top-0 h-[3px] ${COMMUNICATION_CROWN}`} aria-hidden />
        <span
          className={`flex size-10 items-center justify-center rounded-xl ${COMMUNICATION_CHIP}`}
        >
          <Users className="size-5" aria-hidden />
        </span>
        <p className="text-sm font-semibold">No recipients yet</p>
        <p className="max-w-[15rem] text-xs text-muted-foreground">
          Add a group on the To line to see the numbers.
        </p>
      </div>
    );
  }

  return (
    <div className="glass relative overflow-hidden">
      <span className={`absolute inset-x-0 top-0 h-[3px] ${COMMUNICATION_CROWN}`} aria-hidden />
      <div
        className={`flex items-baseline justify-between gap-2 border-b border-border/60 px-4 py-3 ${TONES.audience.wash}`}
      >
        <p className="flex items-baseline gap-2">
          <span className="text-2xl leading-none font-semibold tracking-tight text-primary-strong tabular-nums">
            {reach.total}
          </span>
          <span className="text-sm text-muted-foreground">
            recipient{reach.total === 1 ? '' : 's'}
          </span>
          {counting && (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />
          )}
        </p>
        {onChange && (
          <Button variant="link" size="sm" onClick={onChange}>
            Change
          </Button>
        )}
      </div>

      {error && (
        <p className="border-b border-border/60 bg-destructive-subtle px-4 py-2 text-xs text-destructive">
          {error}
        </p>
      )}

      <div className="space-y-4 p-4">
        {/* ── What the whole audience adds up to ─────────────────────────
            The channel rows answer "how many by SMS"; this answers the one
            actually asked before a send — how many of the people just picked
            will hear about this at all. */}
        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <p className="eyebrow">Can be reached</p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {covered} of {reach.total}
            </p>
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <span
              className="block h-full bg-primary transition-[width] duration-300"
              style={{ width: `${coverage}%` }}
            />
            {missed > 0 && (
              <span
                className="block h-full bg-destructive/70 transition-[width] duration-300"
                style={{ width: `${100 - coverage}%` }}
              />
            )}
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-primary" aria-hidden />
              {coverage}% on this route
            </span>
            {missed > 0 && (
              <span className="inline-flex items-center gap-1.5 text-destructive">
                <span className="size-2 rounded-full bg-destructive/70" aria-hidden />
                {/* Two different problems, and the sender can only fix one of
                    them here: somebody on file for nothing at all is an office
                    task, somebody skipped because their only channel was left
                    out of the route is a decision made two inches away. */}
                {missed === reach.unreachable
                  ? `${missed} have no phone, email or app`
                  : `${missed} are not on a channel this route uses`}
              </span>
            )}
          </p>
        </div>

        {mode && (
          <div>
            <p className="eyebrow mb-1.5">Going out by</p>
            <div className="flex flex-wrap gap-1.5">
              {carriers.map((entry) => {
                const meta = tickMeta(entry);
                const Icon = meta?.icon ?? MessageSquare;
                return (
                  <span
                    key={entry}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card py-1 pr-2.5 pl-1 text-xs font-medium"
                  >
                    <span
                      className={`flex size-5 items-center justify-center rounded ${meta?.chip ?? ''}`}
                    >
                      <Icon className="size-3" aria-hidden />
                    </span>
                    {meta?.label ?? entry}
                  </span>
                );
              })}
              {mode === 'smart' && <Badge variant="info">Cheapest first</Badge>}
            </div>
          </div>
        )}

        {/* ── Channel by channel ───────────────────────────────────────── */}
        <div>
          <p className="eyebrow mb-2">How many we can reach</p>
          <ul className="space-y-2.5">
            {REACH_CARDS.map((card) => {
              const stat = reach[card.key];
              const used = carriers.length === 0 || carriers.includes(card.key);
              const share = reach.total > 0 ? Math.round((stat.reachable / reach.total) * 100) : 0;

              return (
                <li
                  key={card.key}
                  className={`transition-opacity ${used ? '' : 'opacity-40'}`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`flex size-6 shrink-0 items-center justify-center rounded-md ${card.chip}`}
                    >
                      <card.icon className="size-3" aria-hidden />
                    </span>
                    <span className="text-sm text-muted-foreground">{card.label}</span>
                    {!used && (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[0.625rem] font-medium tracking-wide text-muted-foreground uppercase">
                        Unused
                      </span>
                    )}
                    <span className="ml-auto text-sm font-semibold tabular-nums">
                      {stat.reachable}
                    </span>
                    <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">
                      {share}%
                    </span>
                  </div>

                  <div className="mt-1.5 ml-8 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <span
                      className={`block h-full rounded-full transition-[width] duration-300 ${card.bar}`}
                      style={{ width: `${share}%` }}
                    />
                  </div>

                  <p className="mt-1 ml-8 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      {stat.missing} {card.missingLabel}
                    </span>
                    {stat.invalid > 0 && (
                      <span className="font-medium text-destructive tabular-nums">
                        {stat.invalid} invalid
                      </span>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

/**
 * Search one kind of person and tick the ones wanted.
 *
 * Its own component because the parents group asks it twice — once for the
 * guardians themselves, once for their children — and the two need separate
 * queries, separate debounces and separate result lists.
 */
function PersonSearch({
  kind,
  label,
  hint,
  placeholder,
  chosen,
  onPick,
}: {
  kind: SegmentKind;
  label: string;
  hint?: string;
  placeholder: string;
  chosen: string[];
  onPick: (person: { id: string; name: string }) => void;
}) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PersonHit[]>([]);
  const [searching, startSearch] = useTransition();

  // Debounced so a five-letter name is one query and not five.
  useEffect(() => {
    const timer = setTimeout(() => {
      startSearch(async () => {
        const result = await searchPeople(kind, query);
        if (result.ok) setHits(result.data);
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [query, kind]);

  return (
    <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-3">
      <p className="eyebrow">{label}</p>
      {hint && <p className="mt-0.5 mb-2 text-xs text-muted-foreground">{hint}</p>}

      <div className="relative">
        <Search
          className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={placeholder}
          className="h-9 pl-8 text-sm"
        />
      </div>

      <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
        {searching && <p className="text-sm text-muted-foreground">Searching…</p>}
        {!searching && hits.length === 0 && (
          <p className="text-sm text-muted-foreground">Nobody matched.</p>
        )}
        {hits.map((hit) => {
          const ticked = chosen.includes(hit.id);
          return (
            <button
              key={hit.id}
              type="button"
              onClick={() => onPick({ id: hit.id, name: hit.name })}
              className={`flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                ticked
                  ? 'border-primary/40 bg-primary-subtle'
                  : 'border-border hover:border-primary/30 hover:bg-accent/30'
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{hit.name}</span>
                {hit.detail && (
                  <span className="block truncate text-xs text-muted-foreground">{hit.detail}</span>
                )}
              </span>
              {ticked && <Check className="size-4 shrink-0 text-primary-strong" aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

