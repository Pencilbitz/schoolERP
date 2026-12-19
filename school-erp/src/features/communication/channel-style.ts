import {
  Bell,
  Mail,
  MessageCircle,
  MessageSquare,
  type AppIcon,
} from '@/components/icon-set';

/**
 * One source for what a channel looks like.
 *
 * The label, the glyph and the colour used to be written out three times — the
 * mailbox tabs, the row badges and the composer's reach cards — and they had
 * already drifted: "Notification" in one place, "Push" in another, and three
 * different shades for one channel. A campaign is read across all three screens in one
 * sitting, so they have to agree.
 *
 * ── Why `nav-chip` and not a tone token ──────────────────────────────────
 * The six tone tokens (primary/success/warning/info/destructive/neutral) say
 * how a figure should FEEL — good, risky, dangerous. A channel is none of
 * those: email is not "a warning", it is simply a different thing from a
 * notification.
 * That is identity, which is what `--nav-h` exists for, and it is the same
 * machinery the module rail already uses, so a channel chip is lit and themed
 * for free in both palettes.
 *
 * The class strings are LITERAL. Tailwind reads this file as text, so
 * `[--nav-h:${hue}]` would compile, pass review and produce a grey chip in
 * production — the same trap documented on `HUE_CHIP` in `nav-icon.tsx`.
 */
export interface ChannelMeta {
  value: 'push' | 'email' | 'sms' | 'whatsapp';
  label: string;
  icon: AppIcon;
  /** The lit tile the glyph sits in. */
  chip: string;
  /** What a recipient is missing when this channel cannot reach them. */
  missingLabel: string;
  /** The bar colour on the reach cards — the chip's own hue, at full chroma. */
  bar: string;
}

/**
 * SMS and WhatsApp stay listed so messages sent on them before they were
 * withdrawn (2026-12-18) keep their label and badge. Anything that OFFERS a
 * channel filters with `isOfferedChannel` first.
 */
export const CHANNEL_META: ChannelMeta[] = [
  {
    value: 'push',
    label: 'Notification',
    icon: Bell,
    chip: 'nav-chip [--nav-h:292]',
    missingLabel: 'no app',
    bar: 'bg-[oklch(0.62_0.115_292)]',
  },
  {
    value: 'email',
    label: 'Email',
    icon: Mail,
    chip: 'nav-chip [--nav-h:228]',
    missingLabel: 'no email',
    bar: 'bg-[oklch(0.62_0.115_228)]',
  },
  {
    value: 'sms',
    label: 'SMS',
    icon: MessageSquare,
    chip: 'nav-chip [--nav-h:38]',
    missingLabel: 'no number',
    bar: 'bg-[oklch(0.62_0.115_38)]',
  },
  {
    value: 'whatsapp',
    label: 'WhatsApp',
    icon: MessageCircle,
    chip: 'nav-chip [--nav-h:152]',
    missingLabel: 'no number',
    bar: 'bg-[oklch(0.62_0.115_152)]',
  },
];

export function channelMeta(value: string): ChannelMeta | undefined {
  return CHANNEL_META.find((entry) => entry.value === value);
}

/**
 * The module's own hue, 336 — the pink the navigation rail already draws
 * Communication in. Used for the crown over the figures and the composer's
 * header, so the screen is identifiably this module before a word is read.
 */
export const COMMUNICATION_CHIP = 'nav-chip [--nav-h:336]';

/**
 * The hairline over the figures and the composer.
 *
 * A sweep rather than a flat bar, and it runs the module's pink into the
 * brand's emerald by way of the notification violet — the three hues this
 * screen actually uses. One lightness across the whole ramp (oklch is
 * perceptual), so no stop reads as brighter than its neighbours.
 */
export const COMMUNICATION_CROWN =
  'bg-[linear-gradient(90deg,oklch(0.62_0.15_336),oklch(0.62_0.14_292)_45%,oklch(0.62_0.13_163))]';
