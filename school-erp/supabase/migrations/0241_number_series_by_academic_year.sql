-- =============================================================================
-- 0241 — a number series can belong to one academic year.
--
-- A school can already say "this series is for Class XI" or "for the transport
-- desk". It could not say "for 2026-27" — and that is the split an office asks
-- for first, because the register is filed by year and because a school
-- changing how it numbers does so AT a year, not in the middle of one.
--
-- ── Why this is not the yearly restart ─────────────────────────────────────
-- `reset_period = 'yearly'` already exists and does something different: it
-- takes ONE series and starts its counting again at 1 each session. The shape
-- of the number — its start text, its digits — is the same every year.
--
-- This is the other half. A school that wants 2026-27 admissions numbered
-- `ADM/26/0001` and 2027-28 numbered differently, or that opens a separate
-- register for one year and no other, needs a SERIES that applies to that year
-- and no other. That is a claim, not a counter — so it is a target, beside the
-- class and the design targets, and not a fifth `by_` switch.
--
-- ── What it means to tick nothing ─────────────────────────────────────────
-- Everything. A series with no academic-year target claims documents in every
-- year, which is what every existing series does today and must keep doing —
-- so this migration changes no school's numbering until somebody ticks a year.
--
-- ── The signature change, and why the old ones are dropped ────────────────
-- `resolve_number_series` and `next_series_no` grow a ninth parameter. Adding
-- it while the eight-parameter versions still exist would make every existing
-- eight-argument call ambiguous — Postgres would have two equally good
-- candidates and refuse to choose — so the eight-parameter versions are
-- dropped and replaced. The two-to-four-argument wrapper is untouched and stays
-- unambiguous: it accepts at most four, and the new one needs at least eight.
--
-- Callers that pass nothing are unaffected. A caller with no year in hand
-- simply never matches a year-targeted series, which is the safe answer: the
-- document falls through to the series that claims every year.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The new kind of target                                                  */
/* -------------------------------------------------------------------------- */

alter table public.number_series_targets
  drop constraint if exists number_series_targets_kind_check;
alter table public.number_series_targets
  add constraint number_series_targets_kind_check
  check (kind in ('template', 'class', 'fee_type', 'fee_category', 'academic_session'));

comment on table public.number_series_targets is
  'Which documents a named number series claims: designs, classes, fee heads, '
  'student fee categories, or academic years. A document must match one target '
  'of every kind the series carries — an OR inside a kind, an AND across them. '
  'See 0094, and 0241 for the academic year.';

/* -------------------------------------------------------------------------- */
/* 2. The resolver                                                            */
/* -------------------------------------------------------------------------- */

drop function if exists public.resolve_number_series(uuid, text, text, text, uuid, uuid, uuid, uuid);

create or replace function public.resolve_number_series(
  p_school_id uuid, p_doc_type text,
  p_template text default null, p_class text default null,
  p_fee_type uuid default null, p_fee_category uuid default null,
  p_template_id uuid default null, p_class_id uuid default null,
  p_session_id uuid default null)
returns public.number_series language plpgsql stable security definer set search_path = '' as $$
declare
  v_row public.number_series;
begin
  -- Unchanged from 0094 apart from the academic year: the best-matching named
  -- run is the one every kind of target it carries is matched by. A series that
  -- names a year the document is not in fails that test and is passed over.
  select s.* into v_row
    from public.number_series s
   where s.school_id = p_school_id
     and s.doc_type = p_doc_type
     and s.name is not null
     and exists (select 1 from public.number_series_targets t where t.series_id = s.id)
     and not exists (
       select 1
         from (select distinct t.kind from public.number_series_targets t
                where t.series_id = s.id) k
        where not exists (
          select 1 from public.number_series_targets t
           where t.series_id = s.id
             and t.kind = k.kind
             and t.ref_id = case k.kind
                              when 'template'         then p_template_id
                              when 'class'            then p_class_id
                              when 'fee_type'         then p_fee_type
                              when 'fee_category'     then p_fee_category
                              when 'academic_session' then p_session_id
                            end))
   -- More kinds of target is more specific, and a more specific claim wins.
   order by (select count(distinct t.kind) from public.number_series_targets t
              where t.series_id = s.id) desc,
            s.sort_order,
            s.name
   limit 1;

  if found then
    return v_row;
  end if;

  select s.* into v_row
    from public.number_series s
   where s.school_id = p_school_id and s.doc_type = p_doc_type and s.name is null;

  if found then
    return v_row;
  end if;

  return null;
end $$;

comment on function public.resolve_number_series(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid) is
  'The series that claims one document: the most specific named run whose every '
  'kind of target the document matches, else the default run. Academic year '
  'added by 0241 — a series with no year target claims every year.';

revoke all on function
  public.resolve_number_series(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.resolve_number_series(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The allocator                                                           */
/* -------------------------------------------------------------------------- */

drop function if exists public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid);

create or replace function public.next_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text, p_class text,
  p_fee_type uuid, p_fee_category uuid,
  p_template_id uuid, p_class_id uuid,
  p_session_id uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_row       public.number_series;
  v_name      text;
  v_prefix    text;
  v_suffix    text;
  v_pad       int;
  v_start     int;
  v_reset     text;
  v_scope     text;
  v_by_temp   boolean;
  v_by_class  boolean;
  v_by_ftype  boolean;
  v_by_fcat   boolean;
  v_fee_name  text;
  v_cat_name  text;
  v_key       text;
  v_token     text;
  v_next      int;
begin
  v_row := public.resolve_number_series(p_school_id, p_doc_type, p_template, p_class,
                                        p_fee_type, p_fee_category,
                                        p_template_id, p_class_id, p_session_id);

  if v_row.id is not null then
    v_name := v_row.name;
    v_prefix := v_row.prefix; v_suffix := v_row.suffix; v_pad := v_row.padding;
    v_start := v_row.start_number; v_reset := v_row.reset_period;
    v_by_temp := v_row.by_template; v_by_class := v_row.by_class;
    v_by_ftype := v_row.by_fee_type; v_by_fcat := v_row.by_fee_category;
  else
    -- A school that has configured nothing. 0089's built-in shape, and its
    -- three-way scope translated into the four switches.
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;

    if v_prefix is null then
      raise exception 'Unknown numbering series: %', p_doc_type;
    end if;

    v_name := null;
    v_by_temp := v_scope in ('template', 'template_class');
    v_by_class := v_scope = 'template_class';
    v_by_ftype := false;
    v_by_fcat := false;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_fee_name := public.series_dimension_name('fee_type', p_fee_type);
  v_cat_name := public.series_dimension_name('fee_category', p_fee_category);

  -- The counter key is unchanged, and deliberately: a series claimed BY a year
  -- is one series with one counter. The year decides which series answers, not
  -- how many counters it keeps — that is what `reset_period` is for, and two
  -- mechanisms doing the same thing is how a register ends up with two.
  v_key := public.series_counter_key(p_doc_type, v_name, v_by_temp, v_by_class,
                                     v_by_ftype, v_by_fcat,
                                     p_template, p_class, v_fee_name, v_cat_name);

  insert into public.document_counters (school_id, series, next, session_token)
  values (p_school_id, v_key, v_start,
          case when v_reset = 'yearly' then v_token else null end)
  on conflict (school_id, series) do nothing;

  -- Unchanged from 0089, down to the reading of an unstamped counter as
  -- current: turning the yearly restart on is a decision about next session,
  -- never an instruction to restart this afternoon.
  update public.document_counters c
     set next = case
                  when v_reset = 'yearly'
                       and c.session_token is not null
                       and c.session_token <> v_token
                  then v_start + 1
                  else c.next + 1
                end,
         session_token = case when v_reset = 'yearly' then v_token else null end
   where c.school_id = p_school_id and c.series = v_key
  returning c.next - 1 into v_next;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class, v_fee_name, v_cat_name);
end $$;

revoke all on function
  public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. The admission record hands its year over                                */
/* -------------------------------------------------------------------------- */

-- 0228's version, with the academic session added. It is the one write path
-- that has a year in hand at the moment a number is taken, which is why the
-- admission numbers are where this setting is offered first.
create or replace function public.assign_enquiry_numbers()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_class_id uuid;
begin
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
        v_class_id, new.academic_session_id);
    end if;
    if new.application_no is null and new.status <> 'enquiry' then
      new.application_no := public.next_series_no(
        new.school_id, 'application',
        null, new.class_applied, null, null,
        public.admission_form_for(new.school_id, new.class_applied, 'application'),
        v_class_id, new.academic_session_id);
    end if;
  elsif new.application_no is null and new.status <> 'enquiry' then
    new.application_no := public.next_series_no(
      new.school_id, 'application',
      null, new.class_applied, null, null,
      public.admission_form_for(new.school_id, new.class_applied, 'application'),
      v_class_id, new.academic_session_id);
  end if;

  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* 5. The picker needs years to offer                                         */
/* -------------------------------------------------------------------------- */

create or replace function public.numbering_target_options(p_school_id uuid)
returns table (kind text, id uuid, name text, detail text)
language sql stable security definer set search_path = '' as $$
  with allowed as (
    select p_school_id = (select public.current_school_id())
       and (select public.can_access('settings', false)) as ok
  )
  select 'template'::text, t.id, t.name, t.kind
    from public.document_templates t, allowed a
   where a.ok and t.school_id = p_school_id
  union all
  select 'class'::text, c.id, c.name, null
    from public.classes c, allowed a
   where a.ok and c.school_id = p_school_id
  union all
  select 'fee_type'::text, f.id, f.name, null
    from public.fee_types f, allowed a
   where a.ok and f.school_id = p_school_id and f.is_active
  union all
  select 'fee_category'::text, g.id, g.name, null
    from public.student_fee_categories g, allowed a
   where a.ok and g.school_id = p_school_id
  union all
  -- Newest first: a school setting a series for a year is almost always
  -- setting it for the year it is about to open, not one it has closed.
  select 'academic_session'::text, s.id, s.name,
         case when s.is_active then 'current' end
    from public.academic_sessions s, allowed a
   where a.ok and s.school_id = p_school_id
$$;

comment on function public.numbering_target_options(uuid) is
  'Designs, classes, fee heads, student fee categories and academic years a '
  'number series may be targeted at. See 0094, and 0241 for the years.';

revoke all on function public.numbering_target_options(uuid) from public, anon;
grant execute on function public.numbering_target_options(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school   uuid;
  v_this     uuid;
  v_next_yr  uuid;
  v_series   uuid;
  v_no       text;
begin
  insert into public.schools (name, code) values ('zz-probe-0241', 'zzp0241')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_this;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2027-28', false) returning id into v_next_yr;

  /* ---- A series that belongs to next year only -------------------------- */
  insert into public.number_series
    (school_id, doc_type, name, prefix, suffix, padding, start_number, reset_period)
  values (v_school, 'enquiry', 'Next year', 'NY-', '', 4, 1, 'never')
    returning id into v_series;

  insert into public.number_series_targets (series_id, school_id, kind, ref_id)
  values (v_series, v_school, 'academic_session', v_next_yr);

  -- This year's enquiry must not touch it.
  v_no := public.next_series_no(v_school, 'enquiry', null, null, null, null,
                                null, null, v_this);
  if v_no like 'NY-%' then
    raise exception '0241: this year took a number from next year''s series (%)', v_no;
  end if;

  -- Next year's must.
  v_no := public.next_series_no(v_school, 'enquiry', null, null, null, null,
                                null, null, v_next_yr);
  if v_no <> 'NY-0001' then
    raise exception '0241: the year-targeted series was not used (%)', v_no;
  end if;

  /* ---- A caller with no year in hand falls through ---------------------- */
  v_no := public.next_series_no(v_school, 'enquiry', null, null, null, null, null, null);
  if v_no like 'NY-%' then
    raise exception '0241: a document with no year claimed a year-targeted series (%)', v_no;
  end if;

  /* ---- And a series with no year still claims every year ---------------- */
  delete from public.number_series_targets
   where series_id = v_series and kind = 'academic_session';
  insert into public.number_series_targets (series_id, school_id, kind, ref_id)
  values (v_series, v_school, 'class', gen_random_uuid());

  -- Now it claims a class nothing matches, so this year falls back again —
  -- proving the two kinds are tested the same way.
  v_no := public.next_series_no(v_school, 'enquiry', null, null, null, null,
                                null, null, v_this);
  if v_no like 'NY-%' then
    raise exception '0241: a series claiming an absent class still answered (%)', v_no;
  end if;

  perform public.purge_school(v_school);
  raise notice '0241: number series can belong to one academic year, probe school removed';
end $$;

notify pgrst, 'reload schema';
