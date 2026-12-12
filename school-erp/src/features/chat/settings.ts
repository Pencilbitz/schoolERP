import type { SupabaseClient } from '@supabase/supabase-js';

import type { ChatSettingsRow } from '@/types/database';

/** The switches, as the settings screen and the database both name them. */
export type ChatSettingsFlags = Omit<ChatSettingsRow, 'school_id' | 'updated_at' | 'updated_by'>;

export const CHAT_SETTING_KEYS = [
  'staff_group_creation',
  'staff_direct_messages',
  'teacher_parent_group_creation',
  'class_teacher_initiates',
  'subject_teacher_initiates',
  'parent_initiates_class_teacher',
  'parent_initiates_subject_teacher',
  'additional_class_teacher',
  'additional_subject_teacher',
  'staff_class_group_creation',
  'staff_transport_group_creation',
] as const satisfies readonly (keyof ChatSettingsFlags)[];

/**
 * Every flag off. This is what a school that has never opened the screen shows
 * — but it is NOT what such a school enforces, and since 0297 the difference is
 * larger than it was. `chat_settings_allow_conversation` returns TRUE when it
 * finds no row for the school, so an unconfigured school has chat wide open,
 * not closed and not deferred to the role matrix (which 0297 retired).
 *
 * 0297 wrote a row for every school that existed, so this only applies to a
 * school created since. The screen says so out loud, because a wall of "off"
 * switches over a wide-open policy is the one wrong impression this module can
 * give that a school will not discover until it matters.
 */
export const CHAT_SETTINGS_DEFAULTS: ChatSettingsFlags = {
  staff_group_creation: false,
  staff_direct_messages: false,
  teacher_parent_group_creation: false,
  class_teacher_initiates: false,
  subject_teacher_initiates: false,
  parent_initiates_class_teacher: false,
  parent_initiates_subject_teacher: false,
  additional_class_teacher: false,
  additional_subject_teacher: false,
  staff_class_group_creation: false,
  staff_transport_group_creation: false,
};

export interface ChatSettingsState {
  flags: ChatSettingsFlags;
  /** False until an administrator has saved once — the switches do not bind yet. */
  configured: boolean;
}

export async function getChatSettings(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<ChatSettingsState> {
  const { data } = await supabase
    .from('chat_settings')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();

  if (!data) return { flags: { ...CHAT_SETTINGS_DEFAULTS }, configured: false };

  const row = data as ChatSettingsRow;
  const flags = { ...CHAT_SETTINGS_DEFAULTS };
  for (const key of CHAT_SETTING_KEYS) flags[key] = row[key];
  return { flags, configured: true };
}
