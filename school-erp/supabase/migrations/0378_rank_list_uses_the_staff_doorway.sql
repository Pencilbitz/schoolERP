/* ==========================================================================
   0378 — six examination reports that answered "No records found" to everybody

   ── What was broken ──────────────────────────────────────────────────────
   Rank List, Pass / Fail Summary, Student Progress and the three comparison
   reports returned NOTHING to every signed-in user, in every tenant. Not a
   permission message — an empty table reading "No records found", which says
   "this school has no data" rather than "you were refused".

   PostgREST was answering 403:

       {"code":"42501","message":"permission denied for function exam_results_all"}

   and `@supabase/supabase-js` folds a failed request into `data: null`, which
   the page renders as an empty report. Six of the fifteen §7 reports have been
   dead this way, silently.

   ── Why it happened ──────────────────────────────────────────────────────
   Nobody wrote a call to the ungated function. 0112 defined
   `vw_exam_rank_list` calling `public.exam_results(...)`, which at the time was
   the only such function and was granted to `authenticated`.

   0140 then closed a disclosure hole by splitting that function in two:

     * `exam_results_all()` — the old body, RENAMED, ungated, granted to nobody
     * `exam_results()`     — NEW, security definer, gated on can_access('exams')

   A view does not store the NAME of the function it calls; it stores the OID.
   So `alter function ... rename to exam_results_all` re-pointed this view at
   the ungated function, in place, without touching a line of its source — and
   the freshly created `exam_results()` it was supposed to land on was never
   wired back in. The view's own text in 0112 still reads `exam_results(`, which
   is why five years of reading these migrations would not find it; only asking
   the database (`pg_get_viewdef`) shows the truth.

   The `revoke` is correct and stays. `exam_results_all` must not be callable by
   `authenticated` — 0140 asserts exactly that at the end of its own run, and
   `ci:exams` G13 asserts it again ("the ungated whole-class function is not
   reachable by a signed-in user"). The bug is not that the door is locked; it
   is that this view was leaning on the locked one.

   ── The fix ──────────────────────────────────────────────────────────────
   Re-run 0112's definition verbatim. Re-creating the view re-resolves the name
   `public.exam_results` against today's catalogue, which binds it to the gated
   staff doorway that has been sitting there unused since 0140.

   Nothing else needs touching: `vw_exam_passfail_summary` reads this view, and
   Student Progress and the three comparisons reach it too — so all six come
   back together. And the report is no less safe for it. `exam_results()` opens
   only for a caller who may read the Examinations page, and the view stays
   `security_invoker`, so the join to `students` still cuts every row the
   caller's RLS would not hand them.
   ========================================================================== */

create or replace view public.vw_exam_rank_list
with (security_invoker = true) as
with scope as (
  select distinct em.exam_id, em.school_id, em.class_id, em.section_id
    from public.exam_marks em
   where em.class_id is not null
)
select
  scope.school_id,
  scope.exam_id,
  e.name          as exam_name,
  scope.class_id,
  c.name          as class_name,
  scope.section_id,
  sec.name        as section_name,
  r.student_id,
  st.admission_no,
  r.roll_no,
  r.student_name,
  r.subjects_counted,
  r.subjects_failed,
  r.total,
  r.out_of,
  r.percent,
  r.grade,
  r.grace_marks,
  r.result_status,
  r.rank,
  r.rank_of
  from scope
  join public.exams e           on e.id = scope.exam_id
  left join public.classes c    on c.id = scope.class_id
  left join public.sections sec on sec.id = scope.section_id
  -- The gated doorway, by name, today. See the header: this is the whole fix.
  cross join lateral public.exam_results(scope.exam_id, scope.class_id, scope.section_id) r
  -- Invoker-side, and therefore the boundary: a caller sees only their children.
  join public.students st on st.id = r.student_id;

comment on view public.vw_exam_rank_list is
  '§7 Rank List. One row per student per exam, ranked by the school''s own '
  'scope and tie-break. Reaches results through exam_results() — the page-gated '
  'staff doorway — and NOT exam_results_all(), which is granted to nobody. 0378 '
  'restored that binding after 0140''s rename silently moved it.';

/* -------------------------------------------------------------------------- */
/* Did it land?                                                               */
/*                                                                            */
/* Asking the catalogue rather than trusting the text above, because the text  */
/* above is exactly what was already true while the view was broken.          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_def text := pg_get_viewdef('public.vw_exam_rank_list'::regclass);
begin
  if v_def like '%exam_results_all%' then
    raise exception
      '0378: vw_exam_rank_list still resolves to exam_results_all - the six reports are still dead';
  end if;

  if v_def not like '%exam_results%' then
    raise exception '0378: vw_exam_rank_list no longer reads results at all';
  end if;

  -- The lock that had to stay locked.
  if has_function_privilege(
       'authenticated', 'public.exam_results_all(uuid, uuid, uuid)', 'execute') then
    raise exception
      '0378: exam_results_all became executable by authenticated - that is the hole 0140 closed';
  end if;
end $$;
