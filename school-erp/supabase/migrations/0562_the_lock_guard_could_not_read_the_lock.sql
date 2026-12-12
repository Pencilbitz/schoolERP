-- =============================================================================
-- 0562 — THE LOCK GUARD COULD NOT READ THE LOCK.
--
-- Since 0550, EVERY mark save in the product has failed. Not a class of them, not
-- one role's: every `exam_activity_marks` insert, update and delete by every
-- signed-in user, on every tenant. Measured on DEMO, admin@gmail.com, an `open`
-- assessment, a subject mapped to that class:
--
--     upsert exam_activity_marks -> 42501
--     "permission denied for function exam_batch_status"
--
-- The screen turns 42501 into "You do not have permission to perform this
-- action." (`lib/actions/result.ts`), which is why this reads as a permission
-- problem with the person rather than a broken trigger — and why the marks then
-- appear nowhere: `exam_marks` is written by the roll-up trigger on the row that
-- never landed, so the publish screen honestly reports a class with no results
-- keyed.
--
-- ── Why 0550's reasoning did not hold ─────────────────────────────────────
-- 0550 revoked nine internal helpers from `anon, authenticated` on the stated
-- grounds that each "is reached only from a trigger or from another
-- `security definer` function, which is authorised by that function's OWNER and
-- so does not consult these grants at all".
--
-- That is exactly right for a SECURITY DEFINER function. Every one of the nine
-- callers it had in mind is one — `exam_activity_marks_recalc`,
-- `exam_subject_maps_recalc`, `guard_exam_activity_mark_grade` and the rest all
-- carry `security definer`.
--
-- `guard_exam_activity_marks_locked` does not. 0105 wrote it as a plain
-- `language plpgsql set search_path = ''`, so it runs with the INVOKER's
-- privileges, and the invoker is the teacher. It is the only function in the
-- schema that calls any of the nine without owner rights:
--
--     select proname, prosecdef from pg_proc
--      where prosrc ~ 'exam_(activity_score|batch_status|recalc_subject|…)\s*\('
--     → guard_exam_activity_marks_locked | f        ← the one
--       every other caller                | t
--
-- ── Why the answer is DEFINER, not a re-grant ─────────────────────────────
-- Handing `exam_batch_status` back to `authenticated` would undo 0550's actual
-- finding, which was not hypothetical: a DEMO parent reading a DEMO child who is
-- not theirs passed every school-level test and still got answers out of these
-- helpers. The revoke is the door, and it should stay shut.
--
-- Owner rights are also what this guard SHOULD have had from the start, and for
-- a second reason nobody had noticed. As an invoker it read `public.exams`
-- through RLS — so for a caller who cannot see the exam row, `v_exam` came back
-- null and the guard waved the write through. A lock that is enforced only
-- against people who can already see it is not a lock. Reading as owner is what
-- makes "this exam is locked" true for everybody.
--
-- Nothing about what it ALLOWS changes: the function only reads and raises, it
-- writes nothing, and the three refusals it can make are the same three.
--
-- ── Why the direct-call door is shut anyway ───────────────────────────────
-- A SECURITY DEFINER function left executable by `public` is worth a second
-- look. This one takes no arguments and dereferences `new`/`old`, so Postgres
-- refuses a direct call outright ("trigger functions can only be called as
-- triggers") — but the grants come off regardless, because a trigger's own
-- firing does not consult them and there is therefore nothing to lose.
-- =============================================================================

begin;

create or replace function public.guard_exam_activity_marks_locked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    public.exam_activity_marks%rowtype := coalesce(new, old);
  v_exam   text;
  v_batch  text;
begin
  select e.status into v_exam from public.exams e where e.id = v_row.exam_id;

  if v_exam in ('locked', 'published') then
    raise exception
      'Marks for this exam are % and cannot be changed. Re-open the exam first.', v_exam;
  end if;
  if v_exam = 'draft' then
    raise exception
      'This exam is still a draft. Open it for marks before entering any.';
  end if;

  v_batch := public.exam_batch_status(v_row.subject_map_id, v_row.section_id);

  if v_batch in ('approved', 'locked') then
    raise exception
      'These marks have been approved and are locked. They must be unlocked before they can change.';
  end if;

  return coalesce(new, old);
end $$;

revoke all on function public.guard_exam_activity_marks_locked() from public, anon, authenticated;

-- ── Prove it, rather than assume it ─────────────────────────────────────────
-- Two claims, both checked against the catalogue rather than restated: the guard
-- now carries owner rights, and no function anywhere still calls one of 0550's
-- nine revoked helpers without them. The second is the one that matters — it is
-- the check whose absence let this ship.
do $$
declare
  v_def  boolean;
  v_open text;
begin
  select p.prosecdef into v_def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'guard_exam_activity_marks_locked';

  if not coalesce(v_def, false) then
    raise exception '0562: the lock guard is still an invoker-rights function';
  end if;

  select string_agg(p.proname, ', ' order by p.proname) into v_open
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and not p.prosecdef
     and p.prosrc ~ ('exam_(current_remarks|activity_score|batch_status|rank_config'
                     || '|scale_for_map|scale_for_activity|entry_mode_for_activity'
                     || '|recalc_map|recalc_subject)\s*\(');

  if v_open is not null then
    raise exception
      '0562: % calls a helper revoked by 0550 without owner rights', v_open;
  end if;

  raise notice '0562: the lock guard reads the lock again — mark entry works.';
end $$;

commit;
