-- =============================================================================
-- 0227 — one application form, and one enquiry form, per class.
--
-- ── The rule ───────────────────────────────────────────────────────────────
-- An admission design is mapped to the classes it prints for
-- (`document_template_classes`, 0007) and carries the stage it belongs to —
-- `enquiry`, `application`, or `both`. Nothing stopped a class being mapped to
-- two designs of the same stage, and the resolver that picks a form for a class
-- takes the first row it finds: which of the two a parent was handed came down
-- to insertion order.
--
-- That is not a preference. A school printing two different application forms
-- for Class 1 — one asking for a birth certificate, one not — has two versions
-- of the same legal document in circulation and no way to tell which a given
-- family filled in.
--
-- ── Why `both` collides with everything ────────────────────────────────────
-- `both` is not a third stage beside the other two; it is a design that serves
-- as the enquiry form AND the application form. So it overlaps `enquiry`, it
-- overlaps `application`, and it overlaps another `both`. Only `enquiry` and
-- `application` are genuinely disjoint, and they are the one pair a class may
-- legitimately hold at once.
--
-- ── Why a trigger and not a unique index ───────────────────────────────────
-- The thing that must be unique — (class, stage) — is split across two tables:
-- the class is on `document_template_classes`, the stage is on
-- `document_templates`. A unique index cannot span a join, and the overlap rule
-- for `both` is not an equality test in any case. The application checks first
-- and reports which design already holds the class; this is the backstop that
-- makes the rule true no matter who is writing.
--
-- Only `kind = 'admission'` is constrained. A school genuinely does map several
-- letters, ID cards and report-card designs to the same class — those are
-- picked by term, assessment or the person printing, not by the class alone.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Report what is already broken                                           */
/* -------------------------------------------------------------------------- */

-- Existing duplicates are NOT deleted. Which of two application forms a school
-- meant to keep is the school's decision, and a migration that picks one
-- silently discards a design somebody built. The trigger below only guards new
-- writes, so a school already holding a clash keeps it until it re-saves the
-- mapping — at which point it is told.
do $$
declare
  v_count int;
begin
  select count(*) into v_count
    from public.document_template_classes a
    join public.document_templates ta on ta.id = a.template_id
    join public.document_template_classes b on b.class_id = a.class_id
                                           and b.template_id <> a.template_id
    join public.document_templates tb on tb.id = b.template_id
   where ta.kind = 'admission' and tb.kind = 'admission'
     and (ta.stage = tb.stage or ta.stage = 'both' or tb.stage = 'both');

  if v_count > 0 then
    raise notice '0227: % existing class mapping(s) already clash; they are left alone and will be refused on re-save', v_count;
  end if;
end $$;

/* -------------------------------------------------------------------------- */
/* 2. The guard                                                               */
/* -------------------------------------------------------------------------- */

create or replace function public.refuse_duplicate_admission_form()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_stage text;
  v_clash text;
  v_class text;
begin
  select t.stage into v_stage
    from public.document_templates t
   where t.id = new.template_id and t.kind = 'admission';

  -- Not an admission design: letters, cards and report cards are free to share
  -- a class, and are told apart by term, assessment or the person printing.
  if v_stage is null then
    return new;
  end if;

  select t.name into v_clash
    from public.document_template_classes c
    join public.document_templates t on t.id = c.template_id
   where c.class_id = new.class_id
     and c.template_id <> new.template_id
     and t.kind = 'admission'
     -- The overlap rule. `both` serves as either form, so it collides with
     -- every stage including itself; `enquiry` and `application` are the one
     -- disjoint pair.
     and (t.stage = v_stage or t.stage = 'both' or v_stage = 'both')
   limit 1;

  if v_clash is not null then
    select c.name into v_class from public.classes c where c.id = new.class_id;
    raise exception
      '% is already on “%” for this stage. A class can have only one enquiry form and one application form — take the class off that design first.',
      coalesce(v_class, 'That class'), v_clash
      using errcode = '23505';
  end if;

  return new;
end $$;

comment on function public.refuse_duplicate_admission_form() is
  'One admission design per class per stage; `both` overlaps every stage (0227).';

drop trigger if exists trg_one_admission_form_per_class on public.document_template_classes;
create trigger trg_one_admission_form_per_class
  before insert or update on public.document_template_classes
  for each row execute function public.refuse_duplicate_admission_form();

/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Proved on rows this block creates, inside a sub-block that is rolled back.
 *
 * The same shape 0226 settled on, and for the same reason: a proof that writes
 * over real configuration and then puts it back is one trigger bug away from
 * leaving a school's mapping wrong. Raising a sentinel at the end rewinds every
 * row this touched; a genuine assertion failure is stashed and re-raised
 * outside, where the rollback cannot swallow it.
 */
do $$
declare
  v_school  uuid;
  v_class   uuid;
  v_app     uuid;
  v_app2    uuid;
  v_enq     uuid;
  v_both    uuid;
  v_error   text;
  v_allowed boolean;
begin
  select id into v_school from public.schools order by created_at limit 1;

  -- A class the school has NOT already mapped to an admission design. Grabbing
  -- the first class in the table collided with the school's real "Application
  -- Forum" mapping on the first insert — the trigger working, but proving
  -- nothing this block set up. The probe has to start from a clean class.
  select c.id into v_class
    from public.classes c
   where c.school_id = v_school
     and not exists (
       select 1
         from public.document_template_classes tc
         join public.document_templates t on t.id = tc.template_id
        where tc.class_id = c.id and t.kind = 'admission'
     )
   limit 1;

  if v_school is null or v_class is null then
    raise notice '0227: no school with an unmapped class to prove against, skipping';
    return;
  end if;

  begin
    insert into public.document_templates (school_id, kind, name, stage)
    values (v_school, 'admission', '0227 probe application', 'application')
    returning id into v_app;
    insert into public.document_templates (school_id, kind, name, stage)
    values (v_school, 'admission', '0227 probe application two', 'application')
    returning id into v_app2;
    insert into public.document_templates (school_id, kind, name, stage)
    values (v_school, 'admission', '0227 probe enquiry', 'enquiry')
    returning id into v_enq;
    insert into public.document_templates (school_id, kind, name, stage)
    values (v_school, 'admission', '0227 probe both', 'both')
    returning id into v_both;

    insert into public.document_template_classes (school_id, template_id, class_id)
    values (v_school, v_app, v_class);

    -- An enquiry form for the same class is the one pair that IS allowed.
    insert into public.document_template_classes (school_id, template_id, class_id)
    values (v_school, v_enq, v_class);

    -- A second application form for that class must be refused.
    v_allowed := false;
    begin
      insert into public.document_template_classes (school_id, template_id, class_id)
      values (v_school, v_app2, v_class);
      v_allowed := true;
    exception when unique_violation then
      null;  -- what should happen
    end;
    if v_allowed then
      raise exception 'a second application form was accepted for the same class';
    end if;

    -- And a `both` design must collide with either of the two already there.
    v_allowed := false;
    begin
      insert into public.document_template_classes (school_id, template_id, class_id)
      values (v_school, v_both, v_class);
      v_allowed := true;
    exception when unique_violation then
      null;
    end;
    if v_allowed then
      raise exception 'a `both` design was accepted beside an existing application form';
    end if;

    raise exception 'ZZ_0227_ROLLBACK';
  exception
    when others then
      if sqlerrm <> 'ZZ_0227_ROLLBACK' then
        v_error := sqlerrm;
      end if;
  end;

  if v_error is not null then
    raise exception '0227 verification failed: %', v_error;
  end if;

  raise notice '0227: one admission form per class per stage verified';
end $$;

notify pgrst, 'reload schema';
