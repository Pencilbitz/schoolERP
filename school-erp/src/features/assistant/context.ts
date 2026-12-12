import 'server-only';

import { cache } from 'react';

import { canView, type PageKey, type PermissionMap } from '@/lib/auth/permissions';
import { parentCan, type ParentPageKey, type ParentPermissionMap } from '@/lib/auth/parent-permissions';
import { getParentPortalSession, type PortalChild } from '@/lib/auth/parent-session';
import { getSession } from '@/lib/auth/session';
import { getStudentPortalSession } from '@/lib/auth/student-session';
import { createClient } from '@/lib/supabase/server';
import type { AssistantAudience, AssistantSettingsRow } from '@/types/database';

/**
 * Who is asking, and what they are allowed to be told.
 *
 * ── Why the audience comes from the client and is then CHECKED ─────────────
 * The same person can hold a staff login and a parent login, and one browser
 * can be standing in both: the account switcher exists for exactly that. So the
 * shell says which door the question came through — and this module refuses the
 * combination that would be an escalation. A `parent` profile asking for the
 * staff tool set is turned away here, not trusted and gated later.
 *
 * ── What this object is NOT ────────────────────────────────────────────────
 * It is not the authorisation. It carries the caller's grants so the tool list
 * can be built, but every tool in `tools.ts` runs through the caller's own
 * RLS-bound client, so a bug in this file produces an empty answer rather than
 * somebody else's data. Both halves are deliberate; neither is sufficient.
 */

export interface AssistantStaffCaller {
  audience: 'staff';
  profileId: string;
  schoolId: string;
  name: string;
  schoolName: string;
  /** The coarse role — 'admin', 'staff', 'teacher'. */
  role: string;
  /** Every role held in this school, by name. Empty is possible. */
  roleNames: string[];
  permissions: PermissionMap;
  /** Page keys the school has switched off entirely. */
  hidden: PageKey[];
  holds: (page: PageKey) => boolean;
}

export interface AssistantFamilyCaller {
  audience: 'family';
  profileId: string;
  schoolId: string;
  name: string;
  schoolName: string;
  role: string;
  /** Every child this login may ask about, in the active year. */
  children: PortalChild[];
  activeChild: PortalChild | null;
  /** The year's name — "2026-2027". What the model should say out loud. */
  activeYear: string | null;
  /** The year's id. What the notice board and the calendar are keyed by. */
  activeYearId: string | null;
  /** True when the year on screen is not the school's current one. */
  isReadOnlyYear: boolean;
  /** No family attached — an administrator looking at the portal. */
  isPreview: boolean;
  permissions: ParentPermissionMap;
  holds: (page: ParentPageKey) => boolean;
}

export interface AssistantOperatorCaller {
  audience: 'operator';
  profileId: string;
  /** Always null. An operator holds no school — see 0619's note on the column. */
  schoolId: null;
  name: string;
  role: 'super_admin';
}

export type AssistantCaller =
  | AssistantStaffCaller
  | AssistantFamilyCaller
  | AssistantOperatorCaller;

/** Why the assistant will not answer, in a sentence the panel can show. */
export type AssistantRefusal = { refused: string };

export function isRefusal(value: unknown): value is AssistantRefusal {
  return typeof value === 'object' && value !== null && 'refused' in value;
}

/**
 * Resolves the caller for the audience the shell claims.
 *
 * Returns a refusal rather than throwing: every one of these is a sentence the
 * panel should show the person who asked, not a 500 for somebody to find in a
 * log later.
 */
export async function resolveAssistantCaller(
  audience: AssistantAudience,
): Promise<AssistantCaller | AssistantRefusal> {
  const session = await getSession();
  if (!session) return { refused: 'Please sign in again — your session has ended.' };

  const role = session.role;
  const isPortalLogin = role === 'parent' || role === 'student';

  if (audience === 'operator') {
    if (role !== 'super_admin') {
      return { refused: 'The console assistant is for platform operators.' };
    }
    return {
      audience: 'operator',
      profileId: session.userId,
      schoolId: null,
      name: session.profile.full_name ?? session.email ?? 'Operator',
      role: 'super_admin',
    };
  }

  if (audience === 'staff') {
    /*
      The escalation this check exists for.

      A portal login reaching the staff tool set would be offered `search_school`
      and the school's own figures. RLS would still refuse most of it — a parent
      profile holds no `role_id` and `can_access` answers false — but "mostly
      refused" is not the answer; the door should not open.
    */
    if (isPortalLogin) {
      return { refused: 'This assistant answers from your family’s own records — open it from the portal.' };
    }
    if (role === 'super_admin') {
      return { refused: 'Open the assistant from the platform console.' };
    }
    if (!session.school) {
      return { refused: 'Your login is not attached to a school yet.' };
    }

    const hidden = await hiddenPagesFor();

    return {
      audience: 'staff',
      profileId: session.userId,
      schoolId: session.schoolId,
      name: session.profile.full_name ?? session.email ?? 'there',
      schoolName: session.school.name,
      role,
      roleNames: session.roleNames,
      permissions: session.permissions,
      hidden,
      holds: (page) => canView({ role, permissions: session.permissions, hidden }, page),
    };
  }

  /* ── family ──────────────────────────────────────────────────────────────
     `getParentPortalSession` covers a guardian login AND a student's own
     (0093-era logins arrive with `relation: 'self'`), so it is asked first.
     The student portal's own resolver is the fallback for a login that has a
     `students.profile_id` link but no guardian row behind it. */
  const parent = await getParentPortalSession();
  if (parent) {
    return {
      audience: 'family',
      profileId: parent.userId,
      schoolId: parent.schoolId,
      name: parent.guardian?.full_name ?? parent.fullName ?? 'there',
      schoolName: await schoolNameFor(),
      role: parent.role,
      children: parent.children,
      activeChild: parent.activeChild,
      activeYear: parent.activeYear?.name ?? null,
      activeYearId: parent.activeYear?.id ?? null,
      isReadOnlyYear: parent.isReadOnlyYear,
      isPreview: parent.isAdminPreview,
      permissions: parent.permissions,
      holds: (page) => parentCan({ role: parent.role, permissions: parent.permissions }, page),
    };
  }

  const student = await getStudentPortalSession();
  if (student) {
    const child: PortalChild | null = student.student
      ? {
          id: student.student.id,
          first_name: student.student.first_name,
          last_name: student.student.last_name,
          admission_no: null,
          class_name: student.student.class_name,
          section: student.student.section,
          section_id: student.student.section_id,
          class_id: null,
          photo_url: null,
          roll_no: null,
          relation: 'self',
          is_primary: true,
          academic_session_id: null,
          academic_year: null,
          session_start: null,
          is_current_session: true,
          /* A student's own login is only ever minted against a live
             enrolment, so the year it is looking at is by definition open. */
          is_closed: false,
        }
      : null;

    return {
      audience: 'family',
      profileId: student.userId,
      schoolId: student.schoolId,
      name: session.profile.full_name ?? 'there',
      schoolName: await schoolNameFor(),
      role: student.role,
      children: child ? [child] : [],
      activeChild: child,
      activeYear: null,
      activeYearId: null,
      isReadOnlyYear: false,
      isPreview: student.isAdminPreview,
      permissions: student.permissions,
      holds: (page) => parentCan({ role: student.role, permissions: student.permissions }, page),
    };
  }

  return { refused: 'This login is not attached to a family record.' };
}

/**
 * The school's assistant switches, with the shipped defaults when the row is
 * somehow absent.
 *
 * 0619 backfills every school and seeds every new one from a trigger, so the
 * fallback is defence against a school created by a path that bypassed both —
 * not an expected state. It defaults to ON, because the alternative is a
 * feature that silently stops working for one tenant and nobody can see why.
 */
export const assistantSettingsFor = cache(async (
  schoolId: string | null,
): Promise<Pick<AssistantSettingsRow, 'is_enabled' | 'model' | 'effort' | 'daily_message_cap' | 'memory_enabled'>> => {
  const fallback = {
    is_enabled: true,
    model: 'claude-opus-5',
    effort: 'low' as const,
    daily_message_cap: 120,
    memory_enabled: true,
  };

  // An operator has no school, so there is no row to read and nothing a school
  // could have switched off — the console's assistant is the platform's own.
  if (!schoolId) return fallback;

  const supabase = await createClient();
  const { data } = await supabase
    .from('assistant_settings')
    .select('is_enabled, model, effort, daily_message_cap, memory_enabled')
    .eq('school_id', schoolId)
    .maybeSingle();

  return data ?? fallback;
});

/** The school's name, for the greeting and the prompt. One column. */
async function schoolNameFor(): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase.from('schools').select('name').maybeSingle();
  return data?.name ?? 'the school';
}

/**
 * Which pages the school has switched off.
 *
 * Read through the settings module the shells already use, so a module a school
 * has turned off does not come back as an assistant tool — the one place where
 * "the menu does not show it" and "the assistant will not answer about it" have
 * to agree.
 */
async function hiddenPagesFor(): Promise<PageKey[]> {
  const { getTenantSettings } = await import('@/features/settings/queries');
  const { hiddenPages } = await import('@/features/settings/modules');
  const settings = await getTenantSettings();
  return [...hiddenPages(settings?.features)];
}
