-- =============================================================================
-- 0109 — Renumbering a section that already has roll numbers.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- `generate_roll_numbers` fails with
--
--   duplicate key value violates unique constraint "idx_students_roll_no"
--
-- on any section whose students already hold roll numbers — which is to say,
-- on every section it is worth running on twice.
--
-- 0015 created both halves and they do not fit together. The index
--
--   unique (academic_session_id, class_name, section, roll_no)
--          where roll_no is not null and not promoted
--
-- is a UNIQUE INDEX, and a unique index is checked per row as the statement
-- walks. The function assigns `row_number()` across the whole section in one
-- UPDATE, so the moment the new numbering disagrees with the old one — a child
-- admitted mid-year, a name corrected, a different sort order chosen — some
-- row is briefly given a number another row still holds, and the statement
-- aborts. Only a re-run that happened to produce the identical permutation
-- could ever succeed.
--
-- A deferrable constraint would be the textbook fix and is not available: a
-- partial index cannot back a UNIQUE CONSTRAINT, and only constraints defer.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- Clear the section first, then number it. The partial index only covers rows
-- where `roll_no is not null`, so nulling them out empties that slice of the
-- index and the second statement writes into a clean space.
--
-- Both statements are inside one function, therefore one transaction, so no
-- other session ever observes the section mid-clear. On any failure the whole
-- thing rolls back and the old numbers stand.
--
-- ── Why this was never caught ──────────────────────────────────────────────
-- Nothing called it. The function has existed since 0015 and the server action
-- wrapping it since — with a docstring describing a confirmation dialog that
-- was never built — so `students.roll_no` was read by the ID card, the report
-- card, the attendance register and the exam screens, and written by nothing.
-- The seed data sets roll numbers directly, so every screen looked right.
--
-- Found by exercising the RPC while wiring up that missing UI: the first call
-- against a real section failed on the first try.
--
-- ── BEHAVIOUR CHANGE ───────────────────────────────────────────────────────
-- The function starts working. Its contract is unchanged — same arguments,
-- same return (rows numbered), same permission check.
-- =============================================================================

create or replace function public.generate_roll_numbers(
  p_class_name text,
  p_section    text,
  p_session_id uuid default null,
  p_order      text default 'name'
)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_count     integer;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('students', true) then
    raise exception 'Not permitted to renumber students';
  end if;

  -- Empty this section's slice of the partial unique index before writing into
  -- it. Same WHERE as the numbering below, so exactly the rows about to be
  -- renumbered are cleared and no others.
  update public.students s
     set roll_no = null
   where s.school_id  = v_school_id
     and s.class_name = p_class_name
     and s.section    = p_section
     and s.status     = 'active'
     and not s.promoted
     and (p_session_id is null or s.academic_session_id = p_session_id)
     and s.roll_no is not null;

  with ordered as (
    select
      s.id,
      row_number() over (
        order by
          case when p_order = 'admission' then s.admission_no end nulls last,
          case when p_order = 'dob'       then s.dob            end nulls last,
          -- Alphabetical is the fallback, and the tie-break for the others.
          lower(s.first_name), lower(coalesce(s.last_name, ''))
      ) as rn
    from public.students s
    where s.school_id = v_school_id
      and s.class_name = p_class_name
      and s.section = p_section
      and s.status = 'active'
      and not s.promoted
      and (p_session_id is null or s.academic_session_id = p_session_id)
  )
  update public.students s
  set roll_no = ordered.rn
  from ordered
  where s.id = ordered.id;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.generate_roll_numbers(text, text, uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* Prove it                                                                    */
/*                                                                            */
/* Statically. The obvious test — seed a colliding numbering, renumber, check  */
/* the result — cannot run here: `generate_roll_numbers` is SECURITY DEFINER   */
/* and opens with `current_school_id()`, which is null for the migration role, */
/* so it raises "No tenant context" before doing anything. A DO block would be */
/* testing the guard, not the fix.                                            */
/*                                                                            */
/* The behavioural proof is a round trip through the client, signed in, which  */
/* is the only context where this function does anything at all.              */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_def text;
begin
  select pg_get_functiondef(oid) into v_def
    from pg_proc
   where proname = 'generate_roll_numbers'
     and pronargs = 4;

  if v_def is null then
    raise exception '0108: generate_roll_numbers(text,text,uuid,text) is missing';
  end if;

  -- The clearing pass is the whole fix. Without it the function is 0015's, and
  -- 0015's cannot renumber a section that already has numbers.
  if v_def not like '%set roll_no = null%' then
    raise exception '0108: generate_roll_numbers has no clearing pass — the fix did not apply';
  end if;

  -- And the clear must come before the numbering, or it erases the new numbers.
  if position('set roll_no = null' in v_def) > position('set roll_no = ordered.rn' in v_def) then
    raise exception '0108: the clearing pass runs AFTER the numbering — it would wipe the result';
  end if;

  -- The index this works around must still be there; if it were dropped, the
  -- clearing pass is dead weight and somebody should know.
  if not exists (select 1 from pg_indexes where indexname = 'idx_students_roll_no') then
    raise exception '0108: idx_students_roll_no is gone — revisit whether this workaround is still needed';
  end if;
end $$;

notify pgrst, 'reload schema';
