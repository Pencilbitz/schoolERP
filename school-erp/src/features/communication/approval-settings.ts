import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import { OFFERED_CHANNELS, isOfferedChannel } from '@/features/communication/schema';
import type {
  CommunicationApprovalSettingsRow,
  CommunicationApprovalStatus,
  CommunicationChannel,
} from '@/types/database';

/**
 * Message approval (0303) — the settings half.
 *
 * Kept out of `approval-actions.ts` because that module is `'use server'` and
 * may export only async functions: a constant exported from it arrives at the
 * client as `undefined`, and a form reading its defaults renders blank.
 */

export type MessageApprovalSettings = Omit<
  CommunicationApprovalSettingsRow,
  'school_id' | 'updated_at' | 'updated_by'
>;

export const MESSAGE_APPROVAL_FLAGS = [
  'is_enabled',
  'exempt_admins',
  'allow_self_approval',
  'allow_approver_edit',
  'require_reject_remark',
] as const satisfies readonly (keyof MessageApprovalSettings)[];

/**
 * What a school that has never opened the screen is running.
 *
 * Off, and the channels pre-ticked at the two that cannot be unsent — so the
 * first thing an administrator does is flip one switch rather than fill in a
 * form. The column default in 0303 still names the two channels withdrawn on
 * 2026-12-18; nothing reads it while approval is off, and saving writes this.
 */
export const MESSAGE_APPROVAL_DEFAULTS: MessageApprovalSettings = {
  is_enabled: false,
  channels: ['push', 'email'],
  exempt_admins: true,
  allow_self_approval: false,
  allow_approver_edit: true,
  require_reject_remark: true,
};

export interface MessageApprovalState {
  settings: MessageApprovalSettings;
  /** False until an administrator has saved once. */
  configured: boolean;
  updatedAt: string | null;
}

export const messageApprovalSchema = z.object({
  is_enabled: z.boolean().default(false),
  channels: z.array(z.enum(OFFERED_CHANNELS)).max(5).default([]),
  exempt_admins: z.boolean().default(true),
  allow_self_approval: z.boolean().default(false),
  allow_approver_edit: z.boolean().default(true),
  require_reject_remark: z.boolean().default(true),
})
  /**
   * On, with nothing ticked, is the shape of this feature people report as
   * broken: every message sails past a screen the school believes is guarding
   * it. Refused at the door rather than saved and silently inert.
   */
  .refine((values) => !values.is_enabled || values.channels.length > 0, {
    message: 'Tick at least one channel, or approval will apply to nothing',
    path: ['channels'],
  });

export type MessageApprovalInput = z.input<typeof messageApprovalSchema>;

export async function getMessageApprovalSettings(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<MessageApprovalState> {
  const { data } = await supabase
    .from('communication_approval_settings')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();

  if (!data) {
    return { settings: { ...MESSAGE_APPROVAL_DEFAULTS }, configured: false, updatedAt: null };
  }

  const row = data as CommunicationApprovalSettingsRow;
  return {
    settings: {
      is_enabled: row.is_enabled,
      // A row saved before 2026-12-18 may still tick SMS or WhatsApp.
      channels: ((row.channels ?? []) as CommunicationChannel[]).filter(isOfferedChannel),
      exempt_admins: row.exempt_admins,
      allow_self_approval: row.allow_self_approval,
      allow_approver_edit: row.allow_approver_edit,
      require_reject_remark: row.require_reject_remark,
    },
    configured: true,
    updatedAt: row.updated_at,
  };
}

/**
 * Does THIS campaign need signing off?
 *
 * Answered from the channels the campaign actually uses, not from its legacy
 * `channel` column alone — a segment campaign (0143) carries several and the
 * single column holds only the first of them, so reading it would let a
 * three-channel message through on the strength of its cheapest one.
 */
export function messageNeedsApproval({
  settings,
  channels,
  authorIsAdmin,
}: {
  settings: MessageApprovalSettings;
  channels: readonly string[];
  authorIsAdmin: boolean;
}): boolean {
  if (!settings.is_enabled) return false;
  if (settings.exempt_admins && authorIsAdmin) return false;
  return channels.some((channel) => settings.channels.includes(channel as CommunicationChannel));
}

/* -------------------------------------------------------------------------- */
/* How the four states read on screen                                         */
/* -------------------------------------------------------------------------- */

export const APPROVAL_STATUS_LABELS: Record<CommunicationApprovalStatus, string> = {
  not_required: 'No approval needed',
  pending: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const APPROVAL_STATUS_TONE: Record<
  CommunicationApprovalStatus,
  'neutral' | 'warning' | 'success' | 'destructive'
> = {
  not_required: 'neutral',
  pending: 'warning',
  approved: 'success',
  rejected: 'destructive',
};
