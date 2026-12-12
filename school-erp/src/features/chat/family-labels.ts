import 'server-only';

import type { createClient } from '@/lib/supabase/server';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * A parent is named by their child (0656).
 *
 * "Rajesh Agarwal" means nothing to a class teacher with forty families;
 * "Nitya Agarwal · Father (Rajesh Agarwal)" is who they are looking for. One
 * batched `family_labels` call per list — never one per row.
 *
 * The server decides who may see a label: staff of the school get one for
 * every guardian login they ask about, anybody else only for themselves. So a
 * parent's chat list keeps the plain names without this code checking roles.
 *
 * Any failure — including the function not existing yet because 0656 has not
 * been applied — is "no labels", and every caller falls back to the name it
 * already had.
 */
export async function familyLabelsFor(
  supabase: SupabaseClient,
  profileIds: Iterable<string>,
): Promise<Map<string, string>> {
  const ids = [...new Set(profileIds)].filter(Boolean);
  if (ids.length === 0) return new Map();
  try {
    const { data, error } = await supabase.rpc('family_labels', { p_profiles: ids });
    if (error || !data) return new Map();
    return new Map(
      data.filter((row) => row.profile_id && row.label).map((row) => [row.profile_id, row.label] as const),
    );
  } catch {
    return new Map();
  }
}

/**
 * The person with their family label as the display name. Their own name is
 * kept in `ownName` for the places that need just the person (an @mention).
 */
export function withFamilyLabel<T extends { id: string; fullName: string }>(
  person: T,
  labels: Map<string, string>,
): T & { ownName?: string } {
  const label = labels.get(person.id);
  return label ? { ...person, fullName: label, ownName: person.fullName } : person;
}
