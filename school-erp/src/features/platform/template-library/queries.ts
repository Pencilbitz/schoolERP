import "server-only";

import { createAdminClient, createClient } from "@/lib/supabase/server";
import type { TemplateKind, TemplateLibraryRow } from "@/types/database";

/**
 * The library, as the console sees it.
 *
 * Read through the admin client rather than the request-scoped one because the
 * console plane is not inside any tenant: the operator has no `current_school_id`
 * and the library has no `school_id` to match against. The grant is checked by
 * `requireModule` on the page above this, which is where console authorisation
 * lives for every other module too.
 */
export async function listLibraryTemplates(): Promise<TemplateLibraryRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("template_library")
    .select("*")
    .order("kind")
    .order("sort_order")
    .order("name");
  return (data ?? []) as TemplateLibraryRow[];
}

/** How many schools have taken a copy of each design — the only usage figure worth showing. */
export async function countAdoptions(): Promise<Record<string, number>> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("document_templates")
    .select("source_library_id")
    .not("source_library_id", "is", null);

  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    const id = (row as { source_library_id: string | null }).source_library_id;
    if (id) counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

export async function getLibraryTemplate(
  id: string,
): Promise<TemplateLibraryRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("template_library")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return (data as TemplateLibraryRow | null) ?? null;
}

/**
 * The designs a SCHOOL may copy, for one gallery.
 *
 * Deliberately the request-scoped client, not the admin one: this runs inside a
 * tenant request, and the read policy on `template_library` (0240) already
 * answers it — published rows are visible to any signed-in user, drafts only to
 * operators. Reaching for the admin client here would hand a school the
 * console's unfinished drafts.
 */
export async function listLibraryForKind(
  kind: TemplateKind,
): Promise<TemplateLibraryRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("template_library")
    .select("*")
    .eq("kind", kind)
    .eq("is_active", true)
    .order("sort_order")
    .order("name");
  return (data ?? []) as TemplateLibraryRow[];
}
