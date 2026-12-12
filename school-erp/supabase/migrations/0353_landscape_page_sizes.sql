/*
 * 0353 — a document could only ever be portrait.
 *
 * ── Why this is needed ──────────────────────────────────────────────────────
 * `page_size` has offered A4, A5, A6 and Letter since 0072, and every one of
 * them is portrait. That is fine for a letter and a receipt, and wrong for a
 * report card the moment a school adds columns: a term card carrying subject,
 * max, marks, percent, grade, result AND a combined column per assessment group
 * is nine or ten columns, and 210mm of paper renders that as a grid of
 * two-character cells with the subject names wrapped onto three lines.
 *
 * Landscape is the answer schools have always used for a mark sheet, and the
 * product had no way to say it.
 *
 * ── Why a new page size and not an orientation column ───────────────────────
 * Every reader already switches on `page_size` alone — `PAGE_SIZE_CSS`, the
 * `@page { size: … }` rule the admission portal writes, the card sheet, the
 * template library. A second column would mean finding all of them and making
 * each one read two fields, and the first one missed prints portrait silently.
 * The value IS the page, and "A4 Landscape" is a page.
 *
 * The names are also valid CSS on their own — `@page { size: A4 Landscape }` is
 * what the spec asks for, keywords being case-insensitive — so the one place
 * that interpolates the stored value straight into a stylesheet keeps working
 * without knowing this migration happened.
 *
 * Both tables that carry the column are widened together; `template_library` is
 * where a starter comes from and a starter that could not be landscape would
 * mean no school ever met the new sizes.
 */

alter table public.document_templates
  drop constraint if exists document_templates_page_size_check;

alter table public.document_templates
  add constraint document_templates_page_size_check
  check (page_size = any (array[
    'A4'::text, 'A5'::text, 'A6'::text, 'Letter'::text,
    'A4 Landscape'::text, 'A5 Landscape'::text, 'Letter Landscape'::text
  ]));

alter table public.template_library
  drop constraint if exists template_library_page_size_check;

alter table public.template_library
  add constraint template_library_page_size_check
  check (page_size = any (array[
    'A4'::text, 'A5'::text, 'A6'::text, 'Letter'::text,
    'A4 Landscape'::text, 'A5 Landscape'::text, 'Letter Landscape'::text
  ]));
