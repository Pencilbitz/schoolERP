-- =============================================================================
-- 0566 — THE KEYWORD PALETTE STOPS SHORT OF THE ENGINE.
--
-- `report-card-print.ts` publishes, for every card:
--
--     ASSESSMENT_SLOTS = 8     exam_1..8_{name,total,out_of,percent,grade,result}
--     COMPONENT_SLOTS  = 6     col_1..6_{name,max}  and  line_col_1..6_*
--
-- `seed_template_merge_fields` stops at SIX assessments and FOUR components,
-- and has never had `col_N_max` at all. So a school running a seventh and
-- eighth assessment in a year — three terms of two unit tests and an exam is
-- ordinary — cannot find the keywords for them, and a subject split into five
-- or six components cannot head the last two columns.
--
-- Worse than absent: `template_merge_fields` is ALSO the "is this a real token"
-- check behind the designer's unresolved-token warning. So `{{exam_7_total}}`
-- resolves perfectly at print time and is reported to the designer as a
-- mistake — which is how a school learns to ignore that warning, and then
-- ignores it for a token that really is misspelt.
--
-- ── What is deliberately NOT added ────────────────────────────────────────
-- The twenty subject slots stay at twelve tokens of five, exactly as 0359
-- argued: the engine publishes twenty slots of thirteen — 260 near-identical
-- rows — and "a searchable palette with 260 rows in it is not a palette". That
-- reasoning is sound and this migration does not overturn it.
--
-- What 0359 promised INSTEAD was that the unlisted families would be
-- "documented on the panel's own heading rather than listed twenty times", and
-- that documentation was never written — so `subject_3_percent`,
-- `subject_3_class_percent`, `subject_3_bar`, `subject_3_group_2` and
-- `subject_3_col_1` are undiscoverable. That half is fixed in the panel, not
-- here.
--
-- Per 0363: the vocabulary is this function, and the backfill at the bottom is
-- how every existing school gets it. No `insert … select from public.schools`.
-- =============================================================================

begin;

create or replace function public.seed_template_merge_fields_0566(p_school_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
begin
  insert into public.template_merge_fields
    (school_id, category, label, token, source_key, sort_order)
  select p_school_id, v.category, v.label, v.token, v.source_key, v.sort_order
  from (values
    -- ── Assessments 7 and 8, to the engine's ASSESSMENT_SLOTS ──────────────
    ('Examination-Across-The-Year', 'Assessment 7 — Name',       'exam_7_name',   'exam_7_name',   531),
    ('Examination-Across-The-Year', 'Assessment 7 — Total',      'exam_7_total',  'exam_7_total',  532),
    ('Examination-Across-The-Year', 'Assessment 7 — Out of',     'exam_7_out_of', 'exam_7_out_of', 533),
    ('Examination-Across-The-Year', 'Assessment 7 — Percentage', 'exam_7_percent','exam_7_percent',534),
    ('Examination-Across-The-Year', 'Assessment 7 — Grade',      'exam_7_grade',  'exam_7_grade',  535),
    ('Examination-Across-The-Year', 'Assessment 7 — Result',     'exam_7_result', 'exam_7_result', 536),
    ('Examination-Across-The-Year', 'Assessment 8 — Name',       'exam_8_name',   'exam_8_name',   541),
    ('Examination-Across-The-Year', 'Assessment 8 — Total',      'exam_8_total',  'exam_8_total',  542),
    ('Examination-Across-The-Year', 'Assessment 8 — Out of',     'exam_8_out_of', 'exam_8_out_of', 543),
    ('Examination-Across-The-Year', 'Assessment 8 — Percentage', 'exam_8_percent','exam_8_percent',544),
    ('Examination-Across-The-Year', 'Assessment 8 — Grade',      'exam_8_grade',  'exam_8_grade',  545),
    ('Examination-Across-The-Year', 'Assessment 8 — Result',     'exam_8_result', 'exam_8_result', 546),

    -- The per-subject row of the year grid, for the same two.
    ('Examination-Across-The-Year', 'This subject in assessment 7',         'line_exam_7',       'line_exam_7',       461),
    ('Examination-Across-The-Year', 'This subject in assessment 7 — Grade', 'line_exam_7_grade', 'line_exam_7_grade', 462),
    ('Examination-Across-The-Year', 'This subject in assessment 8',         'line_exam_8',       'line_exam_8',       471),
    ('Examination-Across-The-Year', 'This subject in assessment 8 — Grade', 'line_exam_8_grade', 'line_exam_8_grade', 472),

    -- ── Component columns 5 and 6, to the engine's COMPONENT_SLOTS ─────────
    ('Examination-Components', 'Component 5 — Heading', 'col_5_name', 'col_5_name', 255),
    ('Examination-Components', 'Component 6 — Heading', 'col_6_name', 'col_6_name', 256),
    ('Examination-Components', 'This subject — component 5 Marks', 'line_col_5',       'line_col_5',       341),
    ('Examination-Components', 'This subject — component 5 Grade', 'line_col_5_grade', 'line_col_5_grade', 342),
    ('Examination-Components', 'This subject — component 5 Out of','line_col_5_max',   'line_col_5_max',   343),
    ('Examination-Components', 'This subject — component 5 Name',  'line_col_5_name',  'line_col_5_name',  344),
    ('Examination-Components', 'This subject — component 6 Marks', 'line_col_6',       'line_col_6',       351),
    ('Examination-Components', 'This subject — component 6 Grade', 'line_col_6_grade', 'line_col_6_grade', 352),
    ('Examination-Components', 'This subject — component 6 Out of','line_col_6_max',   'line_col_6_max',   353),
    ('Examination-Components', 'This subject — component 6 Name',  'line_col_6_name',  'line_col_6_name',  354),

    -- ── What each column is out of. Published since 0360, never offered ────
    ('Examination-Components', 'Component 1 — Out of', 'col_1_max', 'col_1_max', 261),
    ('Examination-Components', 'Component 2 — Out of', 'col_2_max', 'col_2_max', 262),
    ('Examination-Components', 'Component 3 — Out of', 'col_3_max', 'col_3_max', 263),
    ('Examination-Components', 'Component 4 — Out of', 'col_4_max', 'col_4_max', 264),
    ('Examination-Components', 'Component 5 — Out of', 'col_5_max', 'col_5_max', 265),
    ('Examination-Components', 'Component 6 — Out of', 'col_6_max', 'col_6_max', 266)
  ) as v(category, label, token, source_key, sort_order)
  on conflict (school_id, token) do nothing;
end $$;

revoke all on function public.seed_template_merge_fields_0566(uuid) from public, anon;

-- ── Every school that exists today, and every one made from now on ──────────
-- The second half is what 0363 insisted on: one owner for the vocabulary. The
-- helper above is folded into it so a new school is seeded in one call.
do $$
declare s record;
begin
  for s in select id from public.schools loop
    perform public.seed_template_merge_fields_0566(s.id);
  end loop;
end $$;

/*
  0363's list is renamed rather than retyped — it is ~200 rows and copying it
  here would create the second vocabulary that migration exists to prevent. The
  school-created trigger calls `seed_template_merge_fields` by name, so it keeps
  working: the name is recreated below, over both halves.
*/
alter function public.seed_template_merge_fields(uuid)
  rename to seed_template_merge_fields_0363;

create or replace function public.seed_template_merge_fields(p_school_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
begin
  perform public.seed_template_merge_fields_0363(p_school_id);
  perform public.seed_template_merge_fields_0566(p_school_id);
end $$;

revoke all on function public.seed_template_merge_fields(uuid) from public, anon;

-- ── Prove it ────────────────────────────────────────────────────────────────
do $$
declare
  v_school uuid;
  v_missing text;
begin
  select id into v_school from public.schools order by created_at limit 1;

  select string_agg(want.token, ', ' order by want.token) into v_missing
    from (values
      ('exam_7_total'), ('exam_8_result'), ('line_exam_8_grade'),
      ('col_5_name'), ('col_6_max'), ('col_1_max'), ('line_col_6_name')
    ) as want(token)
   where not exists (
     select 1 from public.template_merge_fields f
      where f.school_id = v_school and f.token = want.token);

  if v_missing is not null then
    raise exception '0566: % is still missing from the palette', v_missing;
  end if;

  raise notice '0566: the palette reaches the engine''s eight assessments and six components.';
end $$;

commit;
