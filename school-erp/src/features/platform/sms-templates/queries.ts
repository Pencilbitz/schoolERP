import 'server-only';

import { createAdminClient, createClient } from '@/lib/supabase/server';
import type { PlatformSmsTemplateRow } from '@/types/database';

/**
 * Every common template, hidden ones included, for the console.
 *
 * The admin client because the console plane is in no tenant. The page above
 * this checks the grant with `requireModule`.
 */
export async function listPlatformSmsTemplates(): Promise<PlatformSmsTemplateRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('platform_sms_templates')
    .select('*')
    .order('sort_order')
    .order('name');
  return (data ?? []) as PlatformSmsTemplateRow[];
}

/**
 * The common templates a school may send from, read under its own session.
 *
 * RLS returns active rows to any signed-in user (0638), so the request client
 * is enough and a school never sees the hidden ones. Whether they FIT the
 * school's header is a separate question for `smsSenderPlan`: this only says
 * what exists.
 *
 * Returns an empty list on any error, including "relation does not exist".
 * Between this deploy and 0638 being applied, a composer with no common
 * templates is the old behaviour. A composer that fails to load is an outage.
 */
export async function activeCommonSmsTemplates(): Promise<PlatformSmsTemplateRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('platform_sms_templates')
    .select('*')
    .eq('is_active', true)
    .order('sort_order')
    .order('name');
  if (error) return [];
  return (data ?? []) as PlatformSmsTemplateRow[];
}
