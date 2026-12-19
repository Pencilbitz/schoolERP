import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

/**
 * Every lookup list the Add/Edit Book form needs, fetched once and shared by
 * both `/library/books/new` and `/library/books/[id]/edit` — they would
 * otherwise each repeat the same six queries.
 */
export async function loadBookFormLookups(schoolId: string) {
  const supabase = await createClient();

  const [
    { data: bookTypes },
    { data: categories },
    { data: publishers },
    { data: languages },
    { data: classes },
    { data: subjects },
    { data: authors },
    { data: sections },
    { data: suppliers },
    year,
  ] = await Promise.all([
    supabase
      .from('library_book_types')
      .select('id, name')
      .eq('school_id', schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('library_categories')
      .select('id, name')
      .eq('school_id', schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('library_publishers')
      .select('id, name')
      .eq('school_id', schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('library_languages')
      .select('id, name')
      .eq('school_id', schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('classes')
      .select('id, name, academic_session_id')
      .eq('school_id', schoolId)
      .order('sort_order'),
    supabase.from('subjects').select('id, name').eq('school_id', schoolId).eq('is_active', true).order('name'),
    supabase
      .from('library_authors')
      .select('id, name')
      .eq('school_id', schoolId)
      .is('archived_at', null)
      .order('name'),
    supabase
      .from('sections')
      .select('id, name, class_id')
      .eq('school_id', schoolId)
      .order('name'),
    supabase
      .from('inventory_suppliers')
      .select('id, company_name, display_name')
      .eq('school_id', schoolId)
      .order('company_name'),
    getAcademicYear(),
  ]);

  return {
    bookTypes: bookTypes ?? [],
    categories: categories ?? [],
    publishers: publishers ?? [],
    languages: languages ?? [],
    // Every year's, because the form keeps a book's own class on offer whatever
    // year it belongs to. `classChoices` narrows them.
    classes: classes ?? [],
    years: year.years.map((row) => ({ id: row.id, name: row.name })),
    yearId: year.selected?.id ?? null,
    subjects: subjects ?? [],
    authors: authors ?? [],
    sections: sections ?? [],
    suppliers: (suppliers ?? []).map((s) => ({
      id: s.id,
      name: s.display_name || s.company_name,
    })),
  };
}

export type BookFormLookups = Awaited<ReturnType<typeof loadBookFormLookups>>;
