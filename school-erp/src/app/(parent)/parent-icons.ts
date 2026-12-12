import {
  BookOpen,
  Bus,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  FileText,
  GraduationCap,
  Headset,
  House,
  Inbox,
  Megaphone,
  MessageCircle,
  ShieldAlert,
  UserRound,
  Wallet,
  type AppIcon,
} from '@/components/icons';
import { CalendarClock, CalendarDays } from '@/components/icon-set';

/**
 * `ParentNavItem.icon` resolved to a component.
 *
 * A PLAIN module, shared by the launcher and the dock, for the same reason
 * `parent-nav.ts` is one: it is imported across the client boundary in two
 * directions and a constant living inside a `'use client'` file reads as
 * `undefined` on the other side, with no error anywhere.
 *
 * The dock draws these strokes directly; the launcher hands them to `NavIcon`,
 * which swaps in the rendered 3D object for the ten destinations that have one
 * and falls back to the stroke for the three that do not (Leave, Calendar and
 * Documents — see `NAV_GLYPH_3D` for why).
 *
 * `House`, not `LayoutDashboard`, for Overview: this is a home screen now, and
 * the dock's first tab is the way back to it.
 */
export const PARENT_ICONS: Record<string, AppIcon> = {
  home: House,
  attendance: ClipboardCheck,
  results: GraduationCap,
  // The date sheet: a span of days, not a single date — `CalendarDays` is
  // already the school calendar's and the two sit in the same launcher.
  exams: CalendarRange,
  fees: Wallet,
  library: BookOpen,
  leave: CalendarClock,
  notices: Megaphone,
  // Conduct, not Discipline, and a shield rather than a gavel: the page a
  // family opens is the school's account of an incident and what it did about
  // it, which is pastoral care. A gavel would promise a judgement they are
  // being handed, and the one thing this page must not read as is a sentence.
  conduct: ShieldAlert,
  // The delivery record, not the notice board: a tray of post rather than a
  // loudhailer. `Megaphone` is already Notices and the two pages are next to
  // each other in the launcher, so they must not be the same glyph.
  messages: Inbox,
  forms: ClipboardList,
  calendar: CalendarDays,
  transport: Bus,
  documents: FileText,
  chat: MessageCircle,
  helpdesk: Headset,
  profile: UserRound,
};
