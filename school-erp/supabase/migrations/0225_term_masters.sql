-- =============================================================================
-- 0225 — terms get a code and a class list.
--
-- ── Why a term needed more than a name ─────────────────────────────────────
-- `terms` (0015) held a name, two dates, a sort order and later a weightage,
-- and was edited on a tab of the Academic Structure screen beside houses and
-- streams. Two things it could not say:
--
--   * What to print. "Term 1" is the name a school types; "T1" is what fits in
--     a report-card column, a mark-sheet header and an exam code. Screens were
--     abbreviating the name themselves, differently.
--   * Who it applies to. Every school with a primary and a senior wing runs
--     different reporting periods for each — three terms downstairs, two
--     semesters upstairs — and the only way to express that was to create two
--     terms and rely on nobody picking the wrong one.
--
-- ── Why the class list is its own table ────────────────────────────────────
-- A `class_ids` array on `terms` would have been smaller and unjoinable: every
-- "which terms does Grade 6 have?" would scan every term of the session and
-- unnest. The junction is the shape the question is actually asked in, and it
-- is the shape `fee_type_classes` (0044) already uses for the same question
-- about fees.
--
-- ── The session is carried, not inferred ───────────────────────────────────
-- `term_classes` carries `academic_session_id` and points BOTH foreign keys at
-- it — (term_id, academic_session_id) and (class_id, academic_session_id). A
-- plain pair of single-column keys would have let a 2026-2027 class be mapped
-- to a 2025-2026 term, and nothing in the schema would have objected; a report
-- would simply have come out with a class in it that the term never covered.
-- Composite keys make that impossible to write down, which is the only kind of
-- guarantee worth having about data three modules read.
--
-- An empty class list is not an error. It means "every class in the session" —
-- the common case, and the one a school with one wing never has to think about.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The code                                                                */
/* -------------------------------------------------------------------------- */

alter table public.terms add column if not exists code text;

comment on column public.terms.code is
  'Short printable form — "T1", "SEM2". Optional, unique within its session (0225).';

-- Case-insensitive, because "t1" and "T1" are the same column heading to
-- everyone except a unique index that was told to compare bytes. Partial, so
-- the schools that never fill it in are not all colliding on null.
create unique index if not exists terms_session_code_uniq
  on public.terms (academic_session_id, lower(code))
  where code is not null;

/* -------------------------------------------------------------------------- */
/* 2. The class list                                                          */
/* -------------------------------------------------------------------------- */

-- The target half of the composite foreign key below. `classes` grew the same
-- constraint in 0044 for the same reason.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'terms_id_session_uniq'
  ) then
    alter table public.terms
      add constraint terms_id_session_uniq unique (id, academic_session_id);
  end if;
end $$;

create table if not exists public.term_classes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  term_id             uuid not null,
  class_id            uuid not null,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  created_at          timestamptz not null default now(),

  unique (term_id, class_id),

  constraint term_classes_term_fk
    foreign key (term_id, academic_session_id)
    references public.terms (id, academic_session_id) on delete cascade,

  constraint term_classes_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade
);

comment on table public.term_classes is
  'Which classes a term covers. No rows for a term means every class in its session (0225).';

create index if not exists idx_term_classes_term on public.term_classes(term_id);
create index if not exists idx_term_classes_class on public.term_classes(class_id);

/* -------------------------------------------------------------------------- */
/* 3. Scope and RLS                                                           */
/*                                                                            */
/* Narrowed only by its parent term, exactly like `library_book_authors`      */
/* (0207) — no `iam.scope_map` row. A term's class list is configuration      */
/* every teacher who enters marks has to be able to read; narrowing it to the */
/* reader's own classes would hide the term itself from the wing that runs    */
/* it, which is the opposite of what the mapping is for.                      */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('term_classes', 'academics');

/* -------------------------------------------------------------------------- */
/* 4. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_other    uuid;
  v_term     uuid;
  v_class    uuid;
  v_crossed  boolean := false;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0225: no school to prove against, skipping';
    return;
  end if;

  select id into v_session from public.academic_sessions
   where school_id = v_school order by start_date desc nulls last limit 1;
  select id into v_class from public.classes where academic_session_id = v_session limit 1;
  if v_session is null or v_class is null then
    raise notice '0225: no session with classes to prove against, skipping';
    return;
  end if;

  insert into public.terms (school_id, academic_session_id, name, code)
  values (v_school, v_session, '__probe__', '__P__')
  returning id into v_term;

  -- A class from another session must not be mappable onto this term.
  select id into v_other from public.academic_sessions
   where school_id = v_school and id <> v_session limit 1;

  if v_other is not null then
    begin
      insert into public.term_classes (school_id, term_id, class_id, academic_session_id)
      values (v_school, v_term, v_class, v_other);
      v_crossed := true;
    exception when foreign_key_violation then
      null;  -- what should happen
    end;

    if v_crossed then
      raise exception '0225: a class was mapped to a term in another session';
    end if;
  end if;

  delete from public.terms where id = v_term;
  raise notice '0225: term code + class mapping verified';
end $$;
