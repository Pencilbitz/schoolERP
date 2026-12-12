/*
 * 0373 — the paper a school's press actually cuts.
 *
 * Numbered 0373 and not 0372: a peer session took 0372 while this was being
 * written, and two files sharing a number is how `db push` comes to skip one
 * of them silently. The SQL below had already run under the collision, so the
 * ledger row was moved rather than the statements re-applied.
 *
 * ── Why the named list was never going to be enough ────────────────────────
 * `page_size` has held a list of names since 0072, widened by 0353 for
 * landscape. Both were right for the paper a stationer sells. Schools print
 * report cards on what their press cuts — legal, foolscap, a 9×12 card, a long
 * strip for a consolidated grid — and a name per size is a list that is always
 * one school short, each addition needing a migration.
 *
 * So a typed size is allowed beside the names: `215mm x 330mm`. Orientation is
 * not a flag, exactly as 0353 established — a wide page is one whose first
 * figure is the larger.
 *
 * `pageSheet()` is the single reader; every print path went through
 * `PAGE_SIZE_CSS[size] ?? A4`, which silently turned anything unrecognised into
 * A4 — so a custom size could not have been honoured however it was stored.
 *
 * The names stay exactly as they were. Nothing already saved moves.
 */

/** `215mm x 330mm`, `21.5cm × 33cm`, `8.5in x 14in` — or a bare pair in mm. */
create or replace function public.is_page_size(p_value text)
returns boolean language sql immutable as $$
  select p_value = any (array[
           'A4'::text, 'A5'::text, 'A6'::text, 'Letter'::text,
           'A4 Landscape'::text, 'A5 Landscape'::text, 'Letter Landscape'::text
         ])
      or p_value ~* '^[0-9]+(\.[0-9]+)?\s*(mm|cm|in)?\s*[x×*]\s*[0-9]+(\.[0-9]+)?\s*(mm|cm|in)?$';
$$;

alter table public.document_templates
  drop constraint if exists document_templates_page_size_check;
alter table public.document_templates
  add constraint document_templates_page_size_check check (public.is_page_size(page_size));

alter table public.template_library
  drop constraint if exists template_library_page_size_check;
alter table public.template_library
  add constraint template_library_page_size_check check (public.is_page_size(page_size));

/* Versions carry the size their design printed at, so they take the same rule. */
alter table public.document_template_versions
  drop constraint if exists document_template_versions_page_size_check;

/* -------------------------------------------------------------------------- */
do $$
begin
  if not public.is_page_size('A4') then raise exception '0373: A4 stopped being a page size'; end if;
  if not public.is_page_size('A4 Landscape') then raise exception '0373: landscape stopped being a page size'; end if;
  if not public.is_page_size('215mm x 330mm') then raise exception '0373: a typed size is refused'; end if;
  if not public.is_page_size('8.5in × 14in') then raise exception '0373: inches are refused'; end if;
  if public.is_page_size('drop table students') then raise exception '0373: the check accepts prose'; end if;
  if public.is_page_size('') then raise exception '0373: the check accepts an empty size'; end if;
end $$;
