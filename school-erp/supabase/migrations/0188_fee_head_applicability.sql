-- =============================================================================
-- 0188 — A HEAD DOES NOT REACH EVERY CHILD IN THE CLASS.
--
-- ── What the class map could not say ───────────────────────────────────────
-- Since 0044 a head is mapped to classes (`fee_type_classes`) and that is the
-- only question asked about who it reaches. A school's real answer is narrower
-- and it is narrower in four different directions:
--
--   "Girls' Hostel Fee applies to Classes 6-12 — the girls."
--   "RTE children pay no Activity Fee. Everything else, yes."
--   "The Smart Class levy starts in October. Not from April."
--   "Admission Fee is for the children who joined this year, not the class."
--
-- Every one of those is handled today by NOT putting the head on the class's
-- price list — which works only while the exception is the whole class. The
-- moment it is half a class, the office bills everybody and refunds the ones
-- who complain, and the ones who do not complain have paid a fee they never
-- owed. That is the failure this migration exists to remove.
--
-- ── Four narrowings, and why they are four and not one rules engine ────────
-- A general "eligibility rule" column holding an expression would cover all
-- four and be unreadable, untestable and unexplainable to a bursar. These are
-- the four dimensions schools actually use, each is a plain column or a plain
-- mapping table, and each can be shown on the editor as a sentence.
--
--   applies_to_gender    null means everyone. Otherwise the one gender.
--   effective_from/to    the window inside the year. Null ends are open.
--   fee_type_categories  no rows means every category — the same convention
--                        `fee_fine_heads` uses (0180), and the state every
--                        existing head is already in.
--   nature='new_admission'  reaches only children admitted inside the session
--                        being billed.
--
-- ── The fourth one is not a new column, and that is deliberate ─────────────
-- `nature = 'new_admission'` has existed since 0044 and its comment has always
-- read "charged once, in the year the student joins". Nothing enforced it: it
-- was a label on a card. Adding a `new_admissions_only` boolean beside it would
-- give one question two answers and leave the label still lying — the drift
-- this module has a comment about on nearly every screen. So the existing
-- nature is what binds, and it binds against `students.date_of_admission`
-- falling inside the session's own dates.
--
-- ── Nothing changes for a school that has not opened the screen ────────────
-- Every column added here defaults to the answer the module gave before it
-- existed: no gender restriction, no window, and no category rows — which
-- reads as every category. The one behaviour that does change is the
-- `new_admission` nature, and it changes from doing nothing to doing what its
-- own label has promised since 0044.
-- =============================================================================

alter table public.fee_types
  add column if not exists applies_to_gender text,
  add column if not exists effective_from    date,
  add column if not exists effective_to      date;

comment on column public.fee_types.applies_to_gender is
  'Null reaches everyone, and that is what every head starts as. Otherwise the '
  'one gender it is charged to — matched case-insensitively, because '
  'students.gender is free text written as "Male" and "Female".';

comment on column public.fee_types.effective_from is
  'The first day this head is charged. Null is open — charged from the start of '
  'whatever session it is priced in. This narrows an existing head inside a '
  'year; it is not how a head is retired (see archived_at, 0126).';

comment on column public.fee_types.effective_to is
  'The last day this head is charged, inclusive. Null is open.';

-- Case-insensitive, on the same reasoning as 0168's leave-policy restriction:
-- the column being matched against is free text a clerk typed, and holding this
-- one to lowercase while `students.gender` holds "Male" would compare two
-- spellings of the same fact and find them different.
alter table public.fee_types drop constraint if exists fee_types_gender_check;
alter table public.fee_types
  add constraint fee_types_gender_check
  check (applies_to_gender is null
         or lower(applies_to_gender) in ('male', 'female', 'other'));

-- A window that ends before it starts charges nobody, ever, and looks like a
-- head that is simply not working. Refused at the point it is typed instead.
alter table public.fee_types drop constraint if exists fee_types_window_check;
alter table public.fee_types
  add constraint fee_types_window_check
  check (effective_from is null
         or effective_to is null
         or effective_to >= effective_from);

-- Restated, because it stopped being a description on 0188 and became a rule.
comment on column public.fee_types.nature is
  'mandatory: mapped automatically to every student of a mapped class. '
  'optional: offered, and the family may decline it. '
  'adhoc: raised case by case and never from a structure. '
  'new_admission: charged only to students whose date_of_admission falls '
  'inside the session being billed. Enforced from 0188 — before that it was a '
  'label on a card and reached the whole class like any other head.';


-- -----------------------------------------------------------------------------
-- Which fee categories a head reaches.
--
-- School-level rather than session-scoped, unlike `fee_type_classes`. A class
-- belongs to a year and a category does not: "RTE" is the same allocation in
-- 2025-26 and 2026-27, so a head excluded from RTE is excluded from it in both,
-- and making a school re-tick it every April would be a promise they did not
-- make being quietly withdrawn.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_type_categories (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  fee_type_id uuid not null references public.fee_types(id) on delete cascade,
  category_id uuid not null references public.student_fee_categories(id) on delete cascade,
  created_at  timestamptz not null default now(),

  unique (fee_type_id, category_id)
);

comment on table public.fee_type_categories is
  'The fee categories a head is charged to. NO ROWS means every category — a '
  'school whose heads reach everybody should not have to enumerate its '
  'categories to say so, and no-rows is the state every head created before '
  '0188 is already in.';

create index if not exists idx_fee_type_categories_type
  on public.fee_type_categories (fee_type_id);

-- What the fee card and the dues register ask: every head-to-category mapping
-- in this school, read once for the whole screen.
create index if not exists idx_fee_type_categories_school
  on public.fee_type_categories (school_id);


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other fee table.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_type_categories', 'fees',
   'The fee categories a head is charged to. No rows means every category.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_type_categories', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_head   uuid;
  v_rte    uuid;
  v_gen    uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0188 probe', 'ZZ0188') returning id into v_school;

  insert into public.fee_types (school_id, name)
  values (v_school, '0188 Activity') returning id into v_head;

  -- A head arrives reaching everybody. Every head that existed before this
  -- migration is in exactly this state, which is why nothing changes for them.
  if (select applies_to_gender is null and effective_from is null and effective_to is null
        from public.fee_types where id = v_head) is not true then
    raise exception '0188: a new head was born already narrowed';
  end if;

  if exists (select 1 from public.fee_type_categories where fee_type_id = v_head) then
    raise exception '0188: a new head was born naming categories it was never given';
  end if;

  -- Gender, in the spelling the students table actually holds.
  update public.fee_types set applies_to_gender = 'Female' where id = v_head;

  begin
    update public.fee_types set applies_to_gender = 'girls' where id = v_head;
    raise exception '0188: a head was restricted to a gender nothing is stored as';
  exception when check_violation then null;
  end;

  -- A window that ends before it opens.
  begin
    update public.fee_types
       set effective_from = date '2026-10-01', effective_to = date '2026-09-01'
     where id = v_head;
    raise exception '0188: a head was given a window that charges nobody';
  exception when check_violation then null;
  end;

  -- The window the school meant, and a one-day window, which is legal: a
  -- one-off levy collected on a named date is a real thing.
  update public.fee_types
     set effective_from = date '2026-10-01', effective_to = date '2026-10-01'
   where id = v_head;

  -- Open ends, from both sides.
  update public.fee_types set effective_to = null where id = v_head;
  update public.fee_types set effective_from = null where id = v_head;

  insert into public.student_fee_categories (school_id, name)
  values (v_school, '0188 RTE') returning id into v_rte;
  insert into public.student_fee_categories (school_id, name)
  values (v_school, '0188 General') returning id into v_gen;

  insert into public.fee_type_categories (school_id, fee_type_id, category_id)
  values (v_school, v_head, v_gen);

  -- The same category twice is one fact stated twice.
  begin
    insert into public.fee_type_categories (school_id, fee_type_id, category_id)
    values (v_school, v_head, v_gen);
    raise exception '0188: one category was named twice on one head';
  exception when unique_violation then null;
  end;

  if (select count(*) from public.fee_type_categories where fee_type_id = v_head) <> 1 then
    raise exception '0188: a head could not be narrowed to one category';
  end if;

  -- A category is retired, never deleted (0126), and retiring one LEAVES it on
  -- the heads that named it — same reasoning as 0180. Restoring the category
  -- restores what the school meant rather than an emptied list.
  update public.student_fee_categories set archived_at = now() where id = v_rte;

  insert into public.fee_type_categories (school_id, fee_type_id, category_id)
  values (v_school, v_head, v_rte);

  update public.student_fee_categories set archived_at = now() where id = v_gen;

  if (select count(*) from public.fee_type_categories where fee_type_id = v_head) <> 2 then
    raise exception '0188: retiring a category silently unpicked a head''s mapping';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
