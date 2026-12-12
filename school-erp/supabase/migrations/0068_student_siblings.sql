-- =============================================================================
-- 0068 — SIBLINGS, AS LINKS RATHER THAN TYPED NAMES.
--
-- ── What was there ────────────────────────────────────────────────────────
-- Four text fields in `students.details`: sibling1_name, sibling1_class,
-- sibling2_name, sibling2_class. They answer nothing. A sibling concession
-- cannot find them, a transfer cannot follow them, a family with three children
-- overflows them, and when the elder child changes class the younger child's
-- record still says Class IV.
--
-- ── Two different things called "sibling" ─────────────────────────────────
-- A sibling AT THIS SCHOOL is another `students` row, and the link between them
-- is a fact the school can act on: a sibling concession, one fee challan per
-- family, a message to one parent about two children.
--
-- A sibling NOT at this school is not a record at all — it is four fields on an
-- admission form kept because the school asked. Storing both in one table would
-- mean a nullable student_id and every query wondering which kind it had.
--
-- ── Why the in-school link is stored twice ────────────────────────────────
-- A and B being siblings is one fact, and it could be stored once with an
-- ordered pair. Every read would then need `where a = :id or b = :id`, which no
-- index serves well and which every future query has to remember.
--
-- So the trigger writes both directions and keeps them in step. The cost is one
-- extra row per pair; the gain is that "who are this student's siblings" is a
-- single indexed lookup, and that removing the link from either side removes it
-- from both — which is what the X on the card means.
-- =============================================================================

create table if not exists public.student_siblings (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  sibling_id  uuid not null references public.students(id) on delete cascade,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),

  -- A child is not their own sibling. Cheap to state, and the alternative is a
  -- card on the Siblings tab pointing at the student whose tab it is.
  constraint student_siblings_not_self check (student_id <> sibling_id),
  unique (student_id, sibling_id)
);

create index if not exists idx_student_siblings_student
  on public.student_siblings (student_id);

create table if not exists public.student_external_siblings (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  student_id   uuid not null references public.students(id) on delete cascade,
  name         text not null check (length(btrim(name)) > 0),
  gender       text,
  dob          date,
  institution  text,
  course       text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_student_ext_siblings
  on public.student_external_siblings (student_id);

select public.apply_tenant_rls('student_siblings', 'students');
select public.apply_tenant_rls('student_external_siblings', 'students');

-- -----------------------------------------------------------------------------
-- Both directions, kept in step.
-- -----------------------------------------------------------------------------
create or replace function public.mirror_sibling_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.student_siblings (school_id, student_id, sibling_id, created_by)
  values (new.school_id, new.sibling_id, new.student_id, new.created_by)
  on conflict (student_id, sibling_id) do nothing;
  return new;
end $$;

drop trigger if exists trg_sibling_mirror on public.student_siblings;
create trigger trg_sibling_mirror after insert on public.student_siblings
  for each row execute function public.mirror_sibling_link();

create or replace function public.unmirror_sibling_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.student_siblings
   where student_id = old.sibling_id and sibling_id = old.student_id;
  return old;
end $$;

drop trigger if exists trg_sibling_unmirror on public.student_siblings;
create trigger trg_sibling_unmirror after delete on public.student_siblings
  for each row execute function public.unmirror_sibling_link();

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only. Behaviour is proven by
-- scripts/ci/student-siblings.mjs, inside a transaction that rolls back.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.student_siblings') is null
     or to_regclass('public.student_external_siblings') is null then
    raise exception '0068: the sibling tables were not created';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_sibling_mirror')
     or not exists (select 1 from pg_trigger where tgname = 'trg_sibling_unmirror') then
    raise exception '0068: a sibling link would be one-way';
  end if;
end $$;

notify pgrst, 'reload schema';
