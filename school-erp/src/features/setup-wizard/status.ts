import 'server-only';

import { cookies } from 'next/headers';

import type { SessionContext } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * Is this school set up enough to use?
 *
 * A school is ready once it has an active academic year with classes and
 * terms in it. One created from the EduOrbiq CRM's set-up wizard arrives
 * ready; one created without it (or with a step that failed) arrives empty,
 * and its administrator is walked through the gaps on first sign-in.
 *
 * Two cookies keep this off the dashboard's hot path: `sr_setup_done` once a
 * check has found the school ready, and `sr_setup_later` when the
 * administrator chose to finish another time.
 */

export const SETUP_DONE_COOKIE = 'sr_setup_done';
export const SETUP_LATER_COOKIE = 'sr_setup_later';

export interface SetupStatus {
  session: { id: string; name: string; start: string | null; end: string | null } | null;
  classCount: number;
  termCount: number;
  ready: boolean;
}

export async function getSetupStatus(): Promise<SetupStatus> {
  const supabase = await createClient();
  const { data: active } = await supabase
    .from('academic_sessions')
    .select('id, name, start_date, end_date')
    .eq('is_active', true)
    .order('start_date', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  if (!active) return { session: null, classCount: 0, termCount: 0, ready: false };

  const [classes, terms] = await Promise.all([
    supabase.from('classes').select('id', { count: 'exact', head: true }).eq('academic_session_id', active.id),
    supabase.from('terms').select('id', { count: 'exact', head: true }).eq('academic_session_id', active.id),
  ]);
  const classCount = classes.count ?? 0;
  const termCount = terms.count ?? 0;
  return {
    session: { id: active.id, name: active.name, start: active.start_date, end: active.end_date },
    classCount,
    termCount,
    ready: classCount > 0 && termCount > 0,
  };
}

/**
 * Should the dashboard send this person to the set-up wizard?
 *
 * Only the school's administrator, only while the school is not ready, and
 * not after they said "later". A ready school is remembered in a cookie so
 * the dashboard stops asking.
 */
export async function shouldOfferSetup(session: Pick<SessionContext, 'role'>): Promise<boolean> {
  if (session.role !== 'admin') return false;
  const jar = await cookies();
  if (jar.get(SETUP_DONE_COOKIE) || jar.get(SETUP_LATER_COOKIE)) return false;
  const status = await getSetupStatus();
  return !status.ready;
}
