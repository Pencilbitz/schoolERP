/*
 * 0577 — a release is only news to its own school.
 *
 * ── The hole ───────────────────────────────────────────────────────────────
 * `exam_result_published(p_exam_id, p_student_id)` is SECURITY DEFINER and
 * granted to every authenticated login, and it asked no question about WHOSE
 * exam it was being handed. So an administrator of one school could pass
 * another school's exam id and student id and be told, truthfully, whether
 * that child's result had been released — and by varying the release window,
 * when. A boolean is a small leak, but it is a leak out of a tenant boundary
 * the rest of this module spends 0550 closing, and `ci:exams` has been red on
 * it since 2026-09-18.
 *
 * ── Why `false` rather than an exception ───────────────────────────────────
 * This function is evaluated INSIDE an RLS self-select expression (0110 puts
 * it in `iam.scope_map.self_select_expr` for `exam_marks` and `exam_remarks`),
 * and a `raise` inside a policy fails the whole read rather than filtering the
 * row. The honest answer to "may I know whether this was published" from a
 * school that cannot see the exam at all is the same as the answer for an
 * unpublished one: no. So the guard returns false, which is both the safe
 * answer and the one the policy can use.
 *
 * `is_my_school` already answers true for anything that is not an
 * `authenticated` session — the service role, the sweeps, the print paths —
 * so no server-side caller changes behaviour. For a parent, 0343's
 * session-scoped identity resolves the same school their child is in, so the
 * portal is untouched.
 */

CREATE OR REPLACE FUNCTION public.exam_result_published(p_exam_id uuid, p_student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select p.status = 'published'
              and (p.release_at is null or p.release_at <= now())
              and (p.release_until is null or p.release_until > now())
       from public.exam_publications p
       join public.students s on s.id = p_student_id
       join public.exams e on e.id = p.exam_id
      where p.exam_id = p_exam_id
        and p.class_id = s.class_id
        and (p.section_id = s.section_id or p.section_id is null)
        -- 0577: the exam has to be this school's before its release is news.
        and (select public.is_my_school(e.school_id))
        -- …and so does the child, or a shared class id across two tenants
        -- would answer about the wrong one.
        and (select public.is_my_school(s.school_id))
      order by (p.section_id is not null) desc
      limit 1),
    false)
$function$;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'exam_result_published';

  if v_def not like '%is_my_school(e.school_id)%' then
    raise exception '0577: exam_result_published still answers about any school''s exam';
  end if;
  if v_def not like '%is_my_school(s.school_id)%' then
    raise exception '0577: exam_result_published still answers about any school''s child';
  end if;

  /*
    The policy that composes it must still be in place — a guard that silently
    stopped being applied would leave this looking fixed and reading nothing.
  */
  if not exists (
    select 1 from iam.scope_map
     where table_name in ('exam_marks', 'exam_remarks')
       and self_select_expr like '%exam_result_published%'
  ) then
    raise exception '0577: the family self-select policy no longer composes exam_result_published';
  end if;
end $$;
