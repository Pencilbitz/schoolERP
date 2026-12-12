import 'server-only';

import { headers } from 'next/headers';
import { cache } from 'react';

import { createClient } from '@/lib/supabase/server';
import { MASTER_BRANDING } from '@/lib/auth/master-code';
import { publicStorageUrl } from '@/lib/storage/public';
import { isMasterHost, subdomainFromHost } from '@/lib/tenant-host';
import type { SchoolBranding } from '@/features/auth/actions';

/**
 * The school this sign-in page belongs to, if the address named one — or the
 * platform itself, when the address is the master door.
 *
 * ── Why this can fail quietly and must ─────────────────────────────────────
 * Sign-in has to work. A school whose logo cannot be fetched — because the
 * subdomain is unregistered, the tenant was suspended, or the database is
 * having a bad minute — still needs a form its staff can type into. So every
 * failure path returns null and the shell draws its plain self, which is
 * correct for everyone rather than broken for one school.
 *
 * That is also why nothing here throws: this runs in a layout, and a layout
 * that throws takes the form down with it.
 *
 * Wrapped in React `cache` because the layout, its metadata and the page all
 * ask the same question in one request, and each asking is a database call.
 */
export const brandingForHost = cache(async (): Promise<SchoolBranding | null> => {
  try {
    const list = await headers();
    const host = list.get('x-forwarded-host') ?? list.get('host');

    /**
     * The platform's own door is an address like any other.
     *
     * Returned as branding rather than handled separately, because everything
     * downstream already knows what to do with a school-shaped object whose
     * code is `MASTER`: the crest draws "Platform Administration", `signIn`
     * reads `hostSchool.code`, `isMasterCode` says yes, and the operator gate
     * that was already there does the rest. No second path, and no second place
     * for the two to drift apart.
     *
     * It never reaches `school_by_subdomain`, so no tenant row can shadow it.
     */
    if (isMasterHost(host)) return { ...MASTER_BRANDING };

    const subdomain = subdomainFromHost(host);
    if (!subdomain) return null;

    const supabase = await createClient();
    // SECURITY DEFINER (0090) — `anon` has no select grant on `schools`, and
    // giving it one so a page could draw a crest would expose every tenant's
    // address, phone and board affiliation to the internet.
    const { data, error } = await supabase.rpc('school_by_subdomain', {
      p_subdomain: subdomain,
    });

    if (error) return null;
    const school = data?.[0];
    return school ? { ...school, logo_url: publicStorageUrl('logos', school.logo_url) } : null;
  } catch {
    return null;
  }
});
