import type { SupabaseClient } from '@supabase/supabase-js';

import { CHAT_SETTING_KEYS, getChatSettings } from '@/features/chat/settings';
import type { CommunicationSettingKey } from './settings-catalogue';

export interface CommunicationSettingStatus {
  /** The shortest true sentence about this tile — "3 of 5 allowed". */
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
  const chat = await getChatSettings(supabase, schoolId);

  const status: CommunicationSettingsStatus = {};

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
