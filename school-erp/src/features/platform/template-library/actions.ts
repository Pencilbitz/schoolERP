"use server";

import { revalidatePath } from "next/cache";

import { failed, invalid, ok, type ActionResult } from "@/lib/actions/result";
import { requireModule } from "@/lib/platform/auth";
import { createAdminClient } from "@/lib/supabase/server";
import {
  deleteLibraryTemplateSchema,
  libraryTemplateSchema,
} from "@/features/platform/template-library/schema";

/**
 * The library's own mutations — console side only.
 *
 * Every one re-checks the operator's grant server-side; a hidden button is a
 * courtesy, not a control. Schools never reach these: taking a copy is a
 * separate action in the templates feature, which writes to the school's own
 * table and never to this one.
 */

function revalidateLibrary() {
  revalidatePath("/master/template-library");
}

export async function saveLibraryTemplate(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = libraryTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const operator = await requireModule(
      "template_library",
      parsed.data.id ? "edit" : "create",
    );
    const admin = createAdminClient();

    const row = {
      kind: parsed.data.kind,
      name: parsed.data.name,
      description: parsed.data.description || null,
      page_size: parsed.data.page_size,
      html: parsed.data.html,
      is_active: parsed.data.is_active,
      sort_order: parsed.data.sort_order,
    };

    if (parsed.data.id) {
      const { error } = await admin
        .from("template_library")
        .update(row)
        .eq("id", parsed.data.id);
      if (error) return failed(error, { action: 'saveLibraryTemplate' });
      revalidateLibrary();
      return ok({ id: parsed.data.id });
    }

    const { data, error } = await admin
      .from("template_library")
      .insert({ ...row, created_by: operator.operatorId })
      .select("id")
      .single();
    if (error) return failed(error, { action: 'saveLibraryTemplate' });

    revalidateLibrary();
    return ok({ id: (data as { id: string }).id });
  } catch (error) {
    return failed(error, { action: 'saveLibraryTemplate' });
  }
}

/**
 * Removing a design from the library.
 *
 * The copies schools already took are untouched — `source_library_id` is
 * `on delete set null`, so a school that adopted this design keeps printing it
 * and simply stops being able to say where it came from. Withdrawing a design
 * must never reach into a tenant and take away a document it prints.
 */
export async function deleteLibraryTemplate(
  input: unknown,
): Promise<ActionResult<null>> {
  const parsed = deleteLibraryTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule("template_library", "delete");
    const admin = createAdminClient();

    const { error } = await admin
      .from("template_library")
      .delete()
      .eq("id", parsed.data.id);
    if (error) return failed(error, { action: 'deleteLibraryTemplate' });

    revalidateLibrary();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteLibraryTemplate' });
  }
}
