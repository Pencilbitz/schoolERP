-- =============================================================================
-- 0228 — an admission form's own numbering run, honoured.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- Since 0094 a school may keep several named runs per document type and point
-- individual DESIGNS at them (`number_series_targets`, kind = 'template'). Every
-- document numbered at print time honours that: a bonafide design on the "Class
-- 11" run takes its numbers from there.
--
-- Admission forms could not. `assign_enquiry_numbers` (0005) calls
-- `next_admission_number`, which calls the TWO-argument `next_series_no` —
-- passing no template and no class — so a run claiming an admission design was
-- never consulted. The setting was not offered on the screen, and the catalogue
-- said why: "nothing is DESIGNED as an enquiry".
--
-- ── Why it can be honoured now ─────────────────────────────────────────────
-- Because 0227 made the answer unambiguous. A class holds at most ONE
-- application form and at most one enquiry form, so "which design serves this
-- enquiry?" has exactly one answer: the admission design mapped to the class
-- being applied for, at the stage the number belongs to. Before 0227 a class
-- could carry two application forms and the question had no single answer,
-- which is the real reason this was never wired up.
--
-- ── What resolves what ─────────────────────────────────────────────────────
-- The enquiry number looks for a design at stage `enquiry` or `both`; the
-- application number looks for `application` or `both`. A design mapped to no
-- class serves every class (0007's rule, unchanged), so it is the fallback when
-- no class-specific design claims the enquiry.
--
-- A school that has pointed nothing anywhere is unaffected: no design is found,
-- or the design is on no run, and the default run answers exactly as before.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Which design serves a class at a stage                                  */
/* -------------------------------------------------------------------------- */

/**
 * The admission design a given class uses at a given stage, or null.
 *
 * Class-specific mapping wins over the catch-all: a design mapped to no class
 * is the school's general form, and a design mapped to THIS class is the one it
 * made for this class. `order by` puts the specific first and `limit 1` takes
 * it — 0227 guarantees there is at most one of those, so the ordering only ever
 * chooses between "specific" and "general", never between two rivals.
 *
 * `p_stage` is the stage the NUMBER belongs to. A `both` design serves as
 * either form, so it matches whichever is asked for.
 */
create or replace function public.admission_form_for(
  p_school_id uuid,
  p_class_name text,
  p_stage text
)
returns uuid language sql stable security definer set search_path = '' as $$
  select t.id
    from public.document_templates t
    left join public.document_template_classes tc on tc.template_id = t.id
    left join public.classes c on c.id = tc.class_id
   where t.school_id = p_school_id
     and t.kind = 'admission'
     and (t.stage = p_stage or t.stage = 'both')
     and (
       -- Mapped to this class, or mapped to nothing and so serving all.
       (p_class_name is not null and c.name = p_class_name)
       or tc.template_id is null
     )
   -- Specific before general.
   order by (tc.template_id is not null) desc, t.name
   limit 1;
$$;

comment on function public.admission_form_for(uuid, text, text) is
  'The one admission design serving a class at a stage (0228). Unambiguous because of 0227.';

revoke all on function public.admission_form_for(uuid, text, text) from public, anon;
grant execute on function public.admission_form_for(uuid, text, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. Stamp through the design                                                */
/* -------------------------------------------------------------------------- */

-- Replaces 0005's version. Same two rules about WHEN a number is taken; the
-- change is WHICH run it is taken from.
create or replace function public.assign_enquiry_numbers()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_class_id uuid;
begin
  -- Resolved once. `class_applied` is a name (it survives a session rollover),
  -- and the allocator wants an id for its class targets, so both are passed:
  -- the name for a run claiming classes by name, the id for one claiming rows.
  select c.id into v_class_id
    from public.classes c
   where c.school_id = new.school_id and c.name = new.class_applied
   limit 1;

  if tg_op = 'INSERT' then
    if new.enquiry_no is null then
      new.enquiry_no := public.next_series_no(
        new.school_id, 'enquiry',
        null, new.class_applied, null, null,
        public.admission_form_for(new.school_id, new.class_applied, 'enquiry'),
        v_class_id);
    end if;
    if new.application_no is null and new.status <> 'enquiry' then
      new.application_no := public.next_series_no(
        new.school_id, 'application',
        null, new.class_applied, null, null,
        public.admission_form_for(new.school_id, new.class_applied, 'application'),
        v_class_id);
    end if;
  elsif new.application_no is null and new.status <> 'enquiry' then
    new.application_no := public.next_series_no(
      new.school_id, 'application',
      null, new.class_applied, null, null,
      public.admission_form_for(new.school_id, new.class_applied, 'application'),
      v_class_id);
  end if;

  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* 2b. The SQL copy of the kind → series map                                  */
/* -------------------------------------------------------------------------- */

/**
 * `admission` joins the map, pointing at the application number.
 *
 * This is the SQL half of `SERIES_FOR_TEMPLATE_KIND` (0101), and G14 checks the
 * two agree. `set_template_series` reads it to decide whether a design may be
 * put on a run at all — so without this line the TypeScript side offers the
 * picker, the client posts a claim, and the function raises "nothing numbers
 * this kind of design" AFTER the template row is already written.
 *
 * An admission design carries the APPLICATION number: it is the form a family
 * fills in, and the application number is the one printed on it. The enquiry
 * number belongs to the record before any form exists, and keeps its default
 * run — 0228's trigger resolves the design for both stages, but only the
 * application number is a design's own to claim.
 */
create or replace function public.template_series_doc_type(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case p_kind
           when 'admission'            then 'application'
           when 'letter'               then 'letter'
           when 'transfer_certificate' then 'transfer_certificate'
           when 'receipt'              then 'receipt'
           when 'fee_challan'          then 'challan'
           when 'fee_paid_certificate' then 'fee_paid_certificate'
           when 'fee_due_certificate'  then 'fee_due_certificate'
           when 'staff_letter'         then 'staff_letter'
         end;
$$;

/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Proved on rows this block creates, inside a sub-block that is rolled back —
 * the shape 0226 and 0227 settled on. Nothing this writes survives, and a real
 * assertion failure is stashed and re-raised where the rollback cannot eat it.
 */
do $$
declare
  v_school uuid;
  v_class  uuid;
  v_cname  text;
  v_tpl    uuid;
  v_series uuid;
  v_no     text;
  v_error  text;
begin
  select id into v_school from public.schools order by created_at limit 1;

  select c.id, c.name into v_class, v_cname
    from public.classes c
   where c.school_id = v_school
     and not exists (
       select 1 from public.document_template_classes tc
         join public.document_templates t on t.id = tc.template_id
        where tc.class_id = c.id and t.kind = 'admission'
     )
   limit 1;

  if v_school is null or v_class is null then
    raise notice '0228: no school with an unmapped class to prove against, skipping';
    return;
  end if;

  begin
    insert into public.document_templates (school_id, kind, name, stage)
    values (v_school, 'admission', '0228 probe form', 'application')
    returning id into v_tpl;

    insert into public.document_template_classes (school_id, template_id, class_id)
    values (v_school, v_tpl, v_class);

    -- The design must be the one found for its class at its stage.
    if public.admission_form_for(v_school, v_cname, 'application') is distinct from v_tpl then
      raise exception 'the design mapped to the class was not the one resolved';
    end if;

    -- A run of its own, claiming that design.
    insert into public.number_series
      (school_id, doc_type, name, prefix, suffix, padding, start_number, reset_period, sort_order)
    values (v_school, 'application', '0228 probe run', 'ZZP/', '', 4, 1, 'never', 0)
    returning id into v_series;

    insert into public.number_series_targets (school_id, series_id, kind, ref_id)
    values (v_school, v_series, 'template', v_tpl);

    -- And a number taken for that class must come out of it.
    v_no := public.next_series_no(
      v_school, 'application', null, v_cname, null, null, v_tpl, v_class);

    if v_no is null or v_no not like 'ZZP/%' then
      raise exception 'the design''s own run was not used, got %', coalesce(v_no, '<null>');
    end if;

    -- And the RPC the dialog actually calls must accept an admission design.
    -- Without `template_series_doc_type` knowing the kind this raises, which is
    -- how the first attempt shipped a template that saved and a mapping that
    -- did not.
    if public.template_series_doc_type('admission') is distinct from 'application' then
      raise exception 'an admission design has no series doc type';
    end if;

    raise exception 'ZZ_0228_ROLLBACK';
  exception
    when others then
      if sqlerrm <> 'ZZ_0228_ROLLBACK' then
        v_error := sqlerrm;
      end if;
  end;

  if v_error is not null then
    raise exception '0228 verification failed: %', v_error;
  end if;

  raise notice '0228: an admission design''s own numbering run is honoured';
end $$;

notify pgrst, 'reload schema';
