-- =============================================================================
-- 0324 — A REPORT CARD DESIGNED WITHOUT WRITING HTML.
--
-- The template designer is CKEditor over a `{{token}}` document. That is the
-- right tool for a letter and the wrong one for a report card: the card's whole
-- structure is a marks table whose repeating row must mention `{{line_…}}`
-- tokens, a totals strip, a grade legend and a remarks block — and getting the
-- repeating row wrong produces a card that prints one subject, or twelve blank
-- ones, with no message either way. Schools do not author that; they ask us to.
--
-- ── Why the HTML column still holds the answer ──────────────────────────────
-- This does NOT introduce a second rendering path. `design_blocks` is the
-- SOURCE the builder edits; `html` stays the compiled output and remains the
-- only thing `report-card-print.ts`, the parent portal and the publish stamp
-- ever read. A second renderer would mean two designs for one card that can
-- disagree — the exact failure 0072 refused to allow for stored cards.
--
-- So: blocks compile to HTML on every save. A template with `design_blocks`
-- null is a hand-authored one and keeps its editor. Nothing that works today
-- changes behaviour, and a card built here prints through the path that has
-- been printing cards all along.
--
-- ── Why jsonb and not columns ───────────────────────────────────────────────
-- A block list is an ordered heterogeneous tree: a header, a table with chosen
-- columns, a remarks block that knows which voices it shows. It has no fixed
-- width, and every new block type would otherwise be a migration. Nothing in
-- the database reads inside this value — it is opaque state for one editor,
-- and the compiled HTML beside it is what everything else consumes.
-- =============================================================================

alter table public.document_templates
  add column if not exists design_blocks jsonb;

comment on column public.document_templates.design_blocks is
  'The block list a no-code designer edits (0324), or NULL for a template whose '
  'HTML was authored by hand. Never read by any print path: `html` is the '
  'compiled output and stays the single source every renderer uses, so a card '
  'cannot have two designs that disagree.';

/**
 * A block list is a list.
 *
 * Cheap, and it stops the one shape that would break the editor on load — an
 * object or a scalar stored where an array is expected, which renders as a
 * blank canvas over a design the school can still see in the preview.
 */
alter table public.document_templates
  drop constraint if exists document_templates_design_blocks_is_a_list;

alter table public.document_templates
  add constraint document_templates_design_blocks_is_a_list
  check (design_blocks is null or jsonb_typeof(design_blocks) = 'array');

notify pgrst, 'reload schema';

-- =============================================================================
-- Self-verification.
-- =============================================================================

do $$
declare
  v_school uuid;
  v_id     uuid;
  v_blocks jsonb;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0324: no school — column created, behaviour unverified';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- Every template that existed keeps its hand-authored HTML and gets no
  -- blocks, which is what makes this change invisible to them.
  ---------------------------------------------------------------------------
  if exists (select 1 from public.document_templates where design_blocks is not null) then
    raise exception '0324: an existing template was given a block list';
  end if;

  insert into public.document_templates (school_id, kind, name, html, design_blocks)
  values (
    v_school, 'report_card', '0324 verification card',
    '<div>{{student_name}}</div>',
    '[{"type":"marks_table","columns":["line_subject","line_max","line_marks"]}]'::jsonb
  )
  returning id into v_id;

  select design_blocks into v_blocks from public.document_templates where id = v_id;
  if jsonb_typeof(v_blocks) <> 'array' or jsonb_array_length(v_blocks) <> 1 then
    raise exception '0324: the block list did not store, got %', v_blocks;
  end if;

  -- A non-list is refused, whatever it is.
  begin
    update public.document_templates set design_blocks = '{"type":"header"}'::jsonb
     where id = v_id;
    raise exception '0324: an object was accepted where a list is required';
  exception
    when check_violation then null;
  end;

  -- Null stays legal: that is a hand-authored template.
  update public.document_templates set design_blocks = null where id = v_id;

  delete from public.document_templates where id = v_id;

  raise notice '0324: verified — existing templates untouched, a block list stores, an object is refused, null stays legal';
end $$;

notify pgrst, 'reload schema';
