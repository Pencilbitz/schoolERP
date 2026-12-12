/* -------------------------------------------------------------------------- */
/* 0575 — a report card may serve several terms and several assessments        */
/* -------------------------------------------------------------------------- */
/*
 * A design pinned to ONE assessment is the wrong shape for how schools work.
 *
 * `document_templates.term_id` and `exam_id` are scalar, so "this card is for
 * the three unit tests" could not be said at all — the school had to duplicate
 * the design three times, and three copies of one card is three places to fix
 * a typo and three chances for them to drift. Classes already escaped this:
 * `document_template_classes` has been a join table since the beginning, with
 * the convention that NO rows means "every class".
 *
 * So terms and assessments get the same treatment, and the same convention:
 *
 *     no rows  →  every term / every assessment   (what NULL meant before)
 *     one row  →  exactly what the scalar meant
 *     several  →  the new thing, which is the point
 *
 * ── Why the scalar columns stay ───────────────────────────────────────────
 * They are backfilled INTO the new tables and then kept as a mirror of the
 * first member, not dropped. Two reasons. A column cannot be un-dropped, and
 * `resolveCard()` is read by seven call sites across the exam module — if one
 * of them is missed, a stale reader seeing `term_id` still behaves the way it
 * did yesterday rather than resolving every card to "every term", which is the
 * failure that would print the wrong card for a family. The scalar is the
 * safety net under the migration, not a second source of truth: the resolver
 * reads the TABLES when they are given to it.
 *
 * ── What this migration deliberately does not do ──────────────────────────
 * It does not touch the overlap rule. "One class on one assessment is served
 * by one card" is unchanged and is now checked over every (class × term ×
 * assessment) triple a design claims rather than over one pair — but that is
 * application code, where the rule already lives.
 */

create table if not exists public.document_template_terms (
  school_id   uuid not null references public.schools(id) on delete cascade,
  template_id uuid not null references public.document_templates(id) on delete cascade,
  term_id     uuid not null references public.terms(id) on delete cascade,
  primary key (template_id, term_id)
);

create table if not exists public.document_template_exams (
  school_id   uuid not null references public.schools(id) on delete cascade,
  template_id uuid not null references public.document_templates(id) on delete cascade,
  exam_id     uuid not null references public.exams(id) on delete cascade,
  primary key (template_id, exam_id)
);

comment on table public.document_template_terms is
  'Which terms a design serves. NO ROWS means every term — the same convention '
  'document_template_classes uses for classes, and what document_templates.term_id '
  'NULL meant before 0575.';

comment on table public.document_template_exams is
  'Which assessments a design serves. NO ROWS means every assessment.';

create index if not exists idx_document_template_terms_term
  on public.document_template_terms (term_id);

create index if not exists idx_document_template_exams_exam
  on public.document_template_exams (exam_id);

/* -------------------------------------------------------------------------- */
/* Backfill — every design keeps exactly what it claimed yesterday             */
/* -------------------------------------------------------------------------- */

insert into public.document_template_terms (school_id, template_id, term_id)
select t.school_id, t.id, t.term_id
  from public.document_templates t
 where t.term_id is not null
on conflict do nothing;

insert into public.document_template_exams (school_id, template_id, exam_id)
select t.school_id, t.id, t.exam_id
  from public.document_templates t
 where t.exam_id is not null
on conflict do nothing;

/* -------------------------------------------------------------------------- */
/* RLS — the same grant document_template_classes answers to                   */
/* -------------------------------------------------------------------------- */
/*
 * Mirrored from `document_template_classes`, minus its fee-document branch:
 * only a report card has terms and assessments, and a fee receipt never
 * reaches these tables, so a disjunct about `fees` here would be dead logic
 * pretending to be a permission.
 */

alter table public.document_template_terms enable row level security;
alter table public.document_template_exams enable row level security;

do $$
declare
  v_table text;
  v_read  text := '(school_id = (select public.current_school_id())) and ('
                || '((not (select iam.rls_enabled())) and (select public.can_access(''admission_forms'', false)))'
                || ' or ((select iam.rls_enabled()) and (select iam.can(''admission.forms'', ''view''))))';
  v_write text;
begin
  foreach v_table in array array['document_template_terms', 'document_template_exams'] loop
    execute format('drop policy if exists %1$s_select on public.%1$s', v_table);
    execute format('drop policy if exists %1$s_insert on public.%1$s', v_table);
    execute format('drop policy if exists %1$s_update on public.%1$s', v_table);
    execute format('drop policy if exists %1$s_delete on public.%1$s', v_table);

    execute format('create policy %1$s_select on public.%1$s for select using (%2$s)', v_table, v_read);

    foreach v_write in array array['create:insert', 'edit:update', 'delete:delete'] loop
      declare
        v_grant text := split_part(v_write, ':', 1);
        v_cmd   text := split_part(v_write, ':', 2);
        v_expr  text := '(school_id = (select public.current_school_id())) and ('
                     || '((not (select iam.rls_enabled())) and (select public.can_access(''admission_forms'', true)))'
                     || ' or ((select iam.rls_enabled()) and (select iam.can(''admission.forms'', ' || quote_literal(v_grant) || '))))';
      begin
        if v_cmd = 'insert' then
          execute format('create policy %1$s_insert on public.%1$s for insert with check (%2$s)', v_table, v_expr);
        elsif v_cmd = 'update' then
          execute format('create policy %1$s_update on public.%1$s for update using (%2$s) with check (%2$s)', v_table, v_expr);
        else
          execute format('create policy %1$s_delete on public.%1$s for delete using (%2$s)', v_table, v_expr);
        end if;
      end;
    end loop;
  end loop;
end $$;

grant select, insert, update, delete on public.document_template_terms to authenticated;
grant select, insert, update, delete on public.document_template_exams to authenticated;

revoke all on public.document_template_terms from anon;
revoke all on public.document_template_exams from anon;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing int;
  v_policies int;
begin
  -- Every scalar claim must have become a row, or a design silently widened
  -- from "Term I only" to "every term", which prints the wrong card.
  select count(*) into v_missing
    from public.document_templates t
   where t.term_id is not null
     and not exists (
       select 1 from public.document_template_terms x
        where x.template_id = t.id and x.term_id = t.term_id);
  if v_missing > 0 then
    raise exception '0575: % designs kept a term the join table did not receive', v_missing;
  end if;

  select count(*) into v_missing
    from public.document_templates t
   where t.exam_id is not null
     and not exists (
       select 1 from public.document_template_exams x
        where x.template_id = t.id and x.exam_id = t.exam_id);
  if v_missing > 0 then
    raise exception '0575: % designs kept an assessment the join table did not receive', v_missing;
  end if;

  -- And nothing may be readable across the tenant boundary.
  select count(*) into v_policies
    from pg_policy
   where polrelid in ('public.document_template_terms'::regclass,
                      'public.document_template_exams'::regclass);
  if v_policies <> 8 then
    raise exception '0575: expected 8 policies across the two tables, found %', v_policies;
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.document_template_terms'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.document_template_exams'::regclass) then
    raise exception '0575: row level security is not on';
  end if;
end $$;
