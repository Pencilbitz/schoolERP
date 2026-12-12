import type { SupabaseClient } from '@supabase/supabase-js';

import { CHAT_SETTING_KEYS, getChatSettings } from '@/features/chat/settings';
import {
  CHANNEL_LABELS,
  getRoutingSettings,
} from '@/features/communication/routing-settings';
import type { CommunicationSettingKey } from './settings-catalogue';

export interface CommunicationSettingStatus {
  /** The shortest true sentence about this tile — "On · SMS, WhatsApp". */
  label: string;
  /**
   * `on` is configured and working, `off` is a legitimate nothing, and
   * `attention` is the case a school would want to know about without asking:
   * chat permissions that still need review.
   */
  tone: 'on' | 'off' | 'attention';
}

export type CommunicationSettingsStatus = Partial<
  Record<CommunicationSettingKey, CommunicationSettingStatus>
>;

export async function communicationSettingsStatus(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<CommunicationSettingsStatus> {
  const [chat, routing] = await Promise.all([
    getChatSettings(supabase, schoolId),
    getRoutingSettings(supabase, schoolId),
  ]);

  const status: CommunicationSettingsStatus = {};

  /* ── Channel policy ────────────────────────────────────────────────────── */
  //
  // `off` rather than `attention` when it has never been set. Every school on
  // this platform is in that state and none of them is misconfigured — it is
  // the behaviour they have always had. A hub that flagged five hundred schools
  // amber for not having taken a commercial decision would teach everybody to
  // ignore amber.
  status.routing = routing.settings.is_enabled
    ? { label: `${CHANNEL_LABELS[routing.settings.preferred_channel]} first`, tone: 'on' }
    : { label: 'Every ticked channel sends', tone: 'off' };

  const onFlags = CHAT_SETTING_KEYS.filter((key) => chat.flags[key]).length;
  status.chat = !chat.configured
    ? // Not a nothing: until this screen is saved the role matrix decides
      // alone, so "off" would be a lie about what is being enforced.
      { label: 'Never saved · roles decide', tone: 'attention' }
    : onFlags === 0
      ? { label: 'Every relationship closed', tone: 'off' }
      : { label: `${onFlags} of ${CHAT_SETTING_KEYS.length} allowed`, tone: 'on' };

  return status;
}
