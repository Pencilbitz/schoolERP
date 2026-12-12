import {
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Users,
  type AppIcon,
} from '@/components/icon-set';

import type { AdmissionStage } from '@/types/database';

/**
 * How a stage looks, in one place.
 *
 * The office sees these four on Manage Admission and the parent sees the same
 * four on their own application. Two copies of that vocabulary would drift, and
 * the drift would be invisible until a parent rang to ask why "Under review" on
 * their screen is "Entrance exam" on the phone.
 *
 * Colour runs cool to warm across the four. It is not decoration: it is the
 * second encoding of an order, for the reader who skims rather than reads, and
 * it is the reason the sequence is legible before any of the words are.
 */

export const STAGE_ICON: Record<AdmissionStage, AppIcon> = {
  enquiry: Users,
  application: FileText,
  evaluation: ClipboardCheck,
  confirmation: CheckCircle2,
};

/** What the count in each stage is counting, in the reader's words. */
export const STAGE_COUNT_LABEL: Record<AdmissionStage, string> = {
  enquiry: 'new',
  application: 'submitted',
  evaluation: 'under review',
  confirmation: 'confirmed',
};

export const STAGE_SUMMARY: Record<AdmissionStage, string> = {
  enquiry: 'New enquiries',
  application: 'Applications submitted',
  evaluation: 'Under assessment',
  confirmation: 'Admissions confirmed',
};

/**
 * ── Why the run is neutral → blue → amber → green ─────────────────────────
 * Colour here is the second encoding of an ORDER, so each step needs a value
 * distinct from its neighbours. The four semantic families the design system
 * has (muted, info, warning, success) map onto the four steps exactly, which is
 * a happier fit than the five-step pipeline had: 0234 removed Registration, and
 * with it the tone that had to be borrowed from `primary` to make five.
 *
 * The ends carry meaning as well as order: enquiry, the least committed state,
 * is neutral, and confirmation — the one outcome a school is pleased about — is
 * green.
 */
export const STAGE_TONE: Record<AdmissionStage, { tile: string; text: string; pill: string }> = {
  enquiry: {
    tile: 'bg-muted text-muted-foreground',
    text: 'text-muted-foreground',
    pill: 'bg-muted text-muted-foreground',
  },
  application: {
    tile: 'bg-info text-info-foreground',
    text: 'text-info-strong',
    pill: 'bg-info-subtle text-info-strong',
  },
  evaluation: {
    tile: 'bg-warning text-warning-foreground',
    text: 'text-warning-strong',
    pill: 'bg-warning-subtle text-warning-strong',
  },
  confirmation: {
    tile: 'bg-success text-success-foreground',
    text: 'text-success-strong',
    pill: 'bg-success-subtle text-success-strong',
  },
};
