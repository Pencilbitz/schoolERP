-- =============================================================================
-- 0326 — THE COLOURS AND TYPE A REPORT CARD IS DRAWN IN.
--
-- 0324 gave the card a block list. A block list says WHAT is on the card and in
-- what order; it says nothing about what the card looks like, and a school's
-- report card is one of the few documents it puts its own colours on.
--
-- ── Why this is not more fields on every block ─────────────────────────────
-- The accent colour of a card is one decision, not eleven. Storing it per block
-- means a school that changes its house colour edits every block and misses
-- one, and the miss is a single mismatched table heading nobody sees until it
-- is printed four hundred times.
--
-- So the palette is card-level and each block may override a colour where it
-- genuinely differs. That is the same split every design tool makes, and it is
-- the one that makes "change the colour" a single act.
--
-- ── Why a column and not the first element of design_blocks ────────────────
-- It would have fitted: `design_blocks` is a jsonb array and a `{type:'theme'}`
-- entry that compiles to nothing would have needed no migration. It would also
-- have meant every reader of the block list had to know that one of the blocks
-- is not a block, and the reorder code — which is a drag-and-drop list — would
-- have had to refuse to move it. A separate column costs one migration and no
-- special cases anywhere.
-- =============================================================================

alter table public.document_templates
  add column if not exists design_theme jsonb;

comment on column public.document_templates.design_theme is
  'Card-level palette and typography for a block-built report card (0326): '
  'accent, ink, rule, page colours plus font family and base size. NULL means '
  'the compiler''s defaults. Like design_blocks, no print path reads this — it '
  'is compiled into the `html` column, which stays the single source.';

/**
 * An object, not a list and not a scalar.
 *
 * The mirror of 0324's check on `design_blocks`, for the same reason: a wrong
 * shape here does not error, it renders a designer with no palette over a card
 * the school can still see, which reads as the feature being broken.
 */
alter table public.document_templates
  drop constraint if exists document_templates_design_theme_is_an_object;

alter table public.document_templates
  add constraint document_templates_design_theme_is_an_object
  check (design_theme is null or jsonb_typeof(design_theme) = 'object');

notify pgrst, 'reload schema';

-- =============================================================================
-- Self-verification.
-- =============================================================================

do $$
declare
  v_school uuid;
  v_id     uuid;
  v_theme  jsonb;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0326: no school — column created, behaviour unverified';
    return;
  end if;

  -- Every existing card keeps the compiler's defaults, which is what makes
  -- this change invisible to a school that has not asked for colours.
  if exists (select 1 from public.document_templates where design_theme is not null) then
    raise exception '0326: an existing template was given a theme';
  end if;

  insert into public.document_templates (school_id, kind, name, html, design_theme)
  values (v_school, 'report_card', '0326 verification card', '<div>x</div>',
          '{"accent":"#1d4ed8","ink":"#111111","fontFamily":"Georgia"}'::jsonb)
  returning id into v_id;

  select design_theme into v_theme from public.document_templates where id = v_id;
  if v_theme ->> 'accent' <> '#1d4ed8' then
    raise exception '0326: the theme did not store, got %', v_theme;
  end if;

  begin
    update public.document_templates set design_theme = '["accent"]'::jsonb where id = v_id;
    raise exception '0326: a list was accepted where an object is required';
  exception
    when check_violation then null;
  end;

  -- Null stays legal: that is a card drawn in the defaults.
  update public.document_templates set design_theme = null where id = v_id;

  delete from public.document_templates where id = v_id;

  raise notice '0326: verified — existing cards untouched, an object stores, a list is refused, null stays legal';
end $$;

notify pgrst, 'reload schema';
