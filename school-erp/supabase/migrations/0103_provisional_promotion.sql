-- =============================================================================
-- 0103 — THE PROMOTION THAT IS NOT YET FINAL.
--
-- ── What 0008 built ───────────────────────────────────────────────────────
-- `promote_students` copies a child's row forward into the new session and
-- marks the old one `promoted`, which makes it read-only history. It is one
-- decision, taken once, for a whole class at a time, and it cannot be taken
-- back: the new row carries no memory of where it came from, so nothing can
-- find its way home again.
--
-- That is not quite how a school year turns. A child whose result is under
-- re-evaluation, whose dues are outstanding, or who is short of the attendance
-- rule sits in the new class from the first day — on a condition. Weeks later
-- the school either clears that condition or it does not. Until now the
-- product had no way to say so: a conditional promotion and a final one were
-- the same row, and a class promoted into the wrong year stayed there.
--
-- ── What this adds ────────────────────────────────────────────────────────
--   * `promotion_kind` on the new row — 'permanent' or 'provisional' — with
--     the clearance that lifts it: who lifted it, when, and against what note.
--     The kind is NOT rewritten on clearance. A child who went up on a
--     condition went up on a condition whatever happened afterwards, and a
--     register that forgets that cannot answer for it later.
--   * `promoted_from_id`, the link home. It is what makes an undo possible at
--     all, and what lets a year's intake be told apart from a year's promotion.
--   * `clear_provisional_promotions` and `revert_promotions`. Both take a set,
--     so one child and a whole class go through the same call — the screen
--     decides which, not the database.
--   * `promotion_runs.action`, so the register reads promote / clear / undo
--     rather than only counting promotions.
--
-- ── Why undo counts dependants instead of trusting a flag ─────────────────
-- Nearly every table naming a student cascades on delete: attendance, invoices,
-- receipts, exam marks, challans, biometric enrolments. An undo deletes the
-- new-year row, so an undo taken a month into the session would quietly take a
-- term of attendance and a paid invoice with it. So the undo asks the
-- catalogue which tables reference `students`, and refuses any child that has
-- picked one up — reporting them back rather than failing the batch, because
-- in a class of forty the answer is usually "these thirty-seven yes, those
-- three no". Reading the catalogue rather than a hand-kept list means a table
-- added in a later migration protects itself without anyone remembering to
-- come back here.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Where a promoted row came from, and on what terms
-- -----------------------------------------------------------------------------
alter table public.students
  add column if not exists promoted_from_id uuid
    references public.students(id) on delete set null,
  add column if not exists promotion_run_id uuid
    references public.promotion_runs(id) on delete set null,
  add column if not exists promotion_kind text,
  add column if not exists provisional_reason text,
  add column if not exists provisional_cleared_at timestamptz,
  add column if not exists provisional_cleared_by uuid
    references public.profiles(id) on delete set null,
  add column if not exists provisional_cleared_note text;

comment on column public.students.promoted_from_id is
  'The previous-year row this one was promoted from. Null means the child was '
  'admitted into this session rather than promoted into it.';
comment on column public.students.promotion_kind is
  'How this row arrived: permanent, or provisional (conditional). Never '
  'rewritten — a cleared provisional promotion stays provisional in the '
  'record, with provisional_cleared_at saying when the condition was met.';

-- Constraints are added separately rather than inline, because `add column if
-- not exists` on a column that already exists skips the check too, and a
-- constraint that silently did not arrive is exactly the drift this repo has
-- been bitten by before.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'students_promotion_kind_chk') then
    alter table public.students
      add constraint students_promotion_kind_chk
      check (promotion_kind is null or promotion_kind in ('permanent', 'provisional'));
  end if;

  -- A clearance without a condition to clear is a contradiction, and the
  -- provisional register is read off exactly this pair.
  --
  -- `coalesce`, not a bare comparison. Written as
  -- `... or promotion_kind = 'provisional'`, a row with a clearance date and a
  -- NULL kind — the exact row this exists to reject, and what every
  -- pre-migration row looks like — evaluates the second arm to NULL, and a
  -- CHECK admits anything that is not false. The constraint would have existed,
  -- read correctly, and enforced nothing.
  if not exists (select 1 from pg_constraint where conname = 'students_provisional_clear_chk') then
    alter table public.students
      add constraint students_provisional_clear_chk
      check (provisional_cleared_at is null or coalesce(promotion_kind, '') = 'provisional');
  end if;
end $$;

create index if not exists students_promoted_from_idx
  on public.students (promoted_from_id)
  where promoted_from_id is not null;

-- The provisional register: one class of one session, uncleared. Partial, so it
-- stays small however many years the school accumulates.
create index if not exists students_provisional_idx
  on public.students (school_id, academic_session_id, class_name)
  where promotion_kind = 'provisional' and provisional_cleared_at is null;

-- -----------------------------------------------------------------------------
-- 2. The register records what was done, not only how many
-- -----------------------------------------------------------------------------
alter table public.promotion_runs
  add column if not exists action text not null default 'promote',
  add column if not exists kind   text not null default 'permanent',
  add column if not exists note   text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'promotion_runs_action_chk') then
    alter table public.promotion_runs
      add constraint promotion_runs_action_chk
      check (action in ('promote', 'clear', 'revert'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'promotion_runs_kind_chk') then
    alter table public.promotion_runs
      add constraint promotion_runs_kind_chk
      check (kind in ('permanent', 'provisional'));
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 3. Promotion, now with terms
--
-- The 3-argument signature is DROPPED rather than left beside the new one.
-- PostgREST resolves an RPC by the argument names supplied, so a client calling
-- the old three would keep reaching a function that knows nothing about
-- provisional promotion — every conditional promotion silently recorded as
-- final, with no error anywhere to say so.
-- -----------------------------------------------------------------------------
drop function if exists public.promote_students(uuid[], uuid, text);

create or replace function public.promote_students(
  p_student_ids   uuid[],
  p_to_session_id uuid,
  p_to_class_name text,
  p_kind          text default 'permanent',
  p_reason        text default null
)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_school_id    uuid := public.current_school_id();
  v_count        int  := 0;
  v_from_session uuid;
  v_from_class   text;
  v_kind         text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'permanent');
  v_reason       text := nullif(btrim(coalesce(p_reason, '')), '');
  v_run_id       uuid;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to promote students';
  end if;
  if v_kind not in ('permanent', 'provisional') then
    raise exception 'Unknown promotion kind: %', p_kind;
  end if;
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    return 0;
  end if;

  -- The target session must belong to the caller's school.
  if not exists (
    select 1 from public.academic_sessions
    where id = p_to_session_id and school_id = v_school_id
  ) then
    raise exception 'Target session does not belong to this school';
  end if;

  select academic_session_id, class_name into v_from_session, v_from_class
  from public.students
  where id = p_student_ids[1] and school_id = v_school_id;

  -- Promoting into the year the child is already in puts two rows for one
  -- child inside one session, which no amount of undoing tidies afterwards.
  -- It has always been rejected in practice — the admission-number index
  -- refuses the second row — but only for children who have a number, and
  -- only as a duplicate-key error nobody could act on. Say it plainly instead.
  if v_from_session is not distinct from p_to_session_id then
    raise exception 'These students are already in that academic session';
  end if;

  -- The run is written first so every row it creates can name it, which is
  -- what lets one batch be found again and undone as a batch.
  insert into public.promotion_runs (
    school_id, from_session_id, to_session_id, from_class_name, to_class_name,
    student_count, performed_by, action, kind, note)
  values (v_school_id, v_from_session, p_to_session_id, v_from_class, p_to_class_name,
          0, auth.uid(), 'promote', v_kind, v_reason)
  returning id into v_run_id;

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name, gender,
    dob, email, phone, guardian_name, guardian_phone, father_name, mother_name,
    class_name, section, religion, blood_group, date_of_admission, status,
    promoted, username, login_enabled, photo_url, details, custom_fields,
    promoted_from_id, promotion_run_id, promotion_kind, provisional_reason
  )
  select
    s.school_id, p_to_session_id, s.admission_no, s.first_name, s.last_name, s.gender,
    s.dob, s.email, s.phone, s.guardian_name, s.guardian_phone, s.father_name, s.mother_name,
    p_to_class_name,
    null,              -- section is re-assigned in the new year
    s.religion, s.blood_group, s.date_of_admission, 'active',
    false, s.username, s.login_enabled, s.photo_url, s.details, s.custom_fields,
    s.id, v_run_id, v_kind,
    case when v_kind = 'provisional' then v_reason end
  from public.students s
  where s.id = any (p_student_ids)
    and s.school_id = v_school_id
    and not s.promoted;

  get diagnostics v_count = row_count;

  update public.students
     set promoted = true
   where id = any (p_student_ids)
     and school_id = v_school_id
     and not promoted;

  update public.promotion_runs set student_count = v_count where id = v_run_id;

  return v_count;
end $$;

revoke all on function public.promote_students(uuid[], uuid, text, text, text) from public, anon;
grant execute on function public.promote_students(uuid[], uuid, text, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Clearing a provisional promotion
--
-- Lifts the condition. `promotion_kind` is deliberately left as 'provisional' —
-- the clearance is recorded beside it, not over it, so next year's office can
-- still see that this child went up on terms and that the terms were met.
-- -----------------------------------------------------------------------------
create or replace function public.clear_provisional_promotions(
  p_student_ids uuid[],
  p_note        text default null
)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_count     int  := 0;
  v_session   uuid;
  v_class     text;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to clear a promotion';
  end if;
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    return 0;
  end if;

  with cleared as (
    update public.students
       set provisional_cleared_at   = now(),
           provisional_cleared_by   = auth.uid(),
           provisional_cleared_note = v_note
     where id = any (p_student_ids)
       and school_id = v_school_id
       and promotion_kind = 'provisional'
       and provisional_cleared_at is null
    returning academic_session_id, class_name
  )
  select count(*)::int, (array_agg(academic_session_id))[1], (array_agg(class_name))[1]
    into v_count, v_session, v_class
    from cleared;

  if v_count > 0 then
    insert into public.promotion_runs (
      school_id, from_session_id, to_session_id, from_class_name, to_class_name,
      student_count, performed_by, action, kind, note)
    values (v_school_id, v_session, v_session, v_class, v_class,
            v_count, auth.uid(), 'clear', 'provisional', v_note);
  end if;

  return v_count;
end $$;

revoke all on function public.clear_provisional_promotions(uuid[], text) from public, anon;
grant execute on function public.clear_provisional_promotions(uuid[], text) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Undoing a promotion
--
-- Takes the ids of the NEW-year rows. Deletes them and un-marks the rows they
-- came from, so the class can be promoted again correctly.
--
-- The batch is never failed as a whole. Children who cannot be sent back are
-- reported by id and by what is holding them, so the screen can say "37 undone,
-- 3 kept — they already have attendance" instead of refusing forty.
-- -----------------------------------------------------------------------------
create or replace function public.revert_promotions(p_student_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_school_id    uuid   := public.current_school_id();
  v_ids          uuid[] := '{}';
  v_not_promoted int    := 0;
  v_blocked      uuid[] := '{}';
  v_blocked_by   text[] := '{}';
  v_ok           uuid[] := '{}';
  v_hit          uuid[];
  v_to_session   uuid;
  v_to_class     text;
  v_from_session uuid;
  v_from_class   text;
  v_kind         text;
  r              record;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to undo a promotion';
  end if;
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    return jsonb_build_object('reverted', 0, 'blocked', 0,
                              'blocked_by', '[]'::jsonb, 'not_promoted', 0);
  end if;

  -- Only rows this school owns that arrived here by promotion. One whose source
  -- row has since been deleted has nowhere to go back to, so it is reported
  -- rather than quietly dropped from the count.
  select coalesce(array_agg(id) filter (where promoted_from_id is not null), '{}'::uuid[]),
         count(*) filter (where promoted_from_id is null)::int
    into v_ids, v_not_promoted
    from public.students
   where id = any (p_student_ids) and school_id = v_school_id;

  if cardinality(v_ids) = 0 then
    return jsonb_build_object('reverted', 0, 'blocked', 0,
                              'blocked_by', '[]'::jsonb, 'not_promoted', v_not_promoted);
  end if;

  -- Every single-column foreign key pointing at `students`, read from the
  -- catalogue so a table added later is covered without editing this function.
  -- The self-reference is included on purpose: a child already promoted on into
  -- a third year must not have the middle year pulled out from under them.
  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a
        on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid = 'public.students'::regclass
       and cardinality(c.conkey) = 1
  loop
    execute format(
      'select coalesce(array_agg(distinct t.%I), ''{}''::uuid[]) from %s t where t.%I = any($1)',
      r.col, r.tbl, r.col)
      into v_hit using v_ids;

    if cardinality(v_hit) > 0 then
      v_blocked    := v_blocked || v_hit;
      v_blocked_by := v_blocked_by || r.tbl;
    end if;
  end loop;

  select coalesce(array_agg(t.sid), '{}'::uuid[]) into v_ok
    from unnest(v_ids) as t(sid)
   where t.sid <> all (v_blocked);

  if cardinality(v_ok) > 0 then
    -- Read the run's shape before the rows go, so the register can say where
    -- these children were sent back from and to.
    select (array_agg(n.academic_session_id))[1], (array_agg(n.class_name))[1],
           (array_agg(n.promotion_kind))[1],
           (array_agg(o.academic_session_id))[1], (array_agg(o.class_name))[1]
      into v_to_session, v_to_class, v_kind, v_from_session, v_from_class
      from public.students n
      join public.students o on o.id = n.promoted_from_id
     where n.id = any (v_ok);

    with removed as (
      delete from public.students
       where id = any (v_ok) and school_id = v_school_id
      returning promoted_from_id
    )
    update public.students s
       set promoted = false
      from removed r2
     where s.id = r2.promoted_from_id
       and s.school_id = v_school_id;

    insert into public.promotion_runs (
      school_id, from_session_id, to_session_id, from_class_name, to_class_name,
      student_count, performed_by, action, kind)
    values (v_school_id, v_to_session, v_from_session, v_to_class, v_from_class,
            cardinality(v_ok), auth.uid(), 'revert', coalesce(v_kind, 'permanent'));
  end if;

  return jsonb_build_object(
    'reverted', cardinality(v_ok),
    'blocked', (select count(distinct b) from unnest(v_blocked) as u(b)),
    'blocked_by', coalesce(
      (select jsonb_agg(distinct t) from unnest(v_blocked_by) as u2(t)), '[]'::jsonb),
    'not_promoted', v_not_promoted
  );
end $$;

revoke all on function public.revert_promotions(uuid[]) from public, anon;
grant execute on function public.revert_promotions(uuid[]) to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_refs   int;
begin
  -- The pre-provisional signature must be gone, not merely shadowed. Left in
  -- place, a three-argument call would still resolve to it and every
  -- conditional promotion would be recorded as final with nothing to show it.
  --
  -- Counted by arity rather than matched against a signature string:
  -- `pg_get_function_identity_arguments` includes the PARAMETER NAMES on this
  -- server, so comparing it to a bare type list ('uuid[], uuid, text') can
  -- never match — a check written that way passes whatever is really there.
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'promote_students'
       and p.pronargs = 3
  ) then
    raise exception '0103: the pre-provisional promote_students is still callable';
  end if;

  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'promote_students'
       and p.pronargs = 5
       and pg_get_function_identity_arguments(p.oid)
             like '%p_kind text, p_reason text'
  ) then
    raise exception '0103: promote_students did not gain the promotion kind';
  end if;

  -- The tenant guard is in the path of both new calls. This block runs as the
  -- migration owner, who has no profile and therefore no school, so a call
  -- that returns instead of raising is a call that would run for anybody.
  begin
    perform public.clear_provisional_promotions(array[gen_random_uuid()]);
    raise exception '0103: clear_provisional_promotions ran without a tenant';
  exception when others then
    if sqlerrm not like '%No tenant context%' then raise; end if;
  end;

  begin
    perform public.revert_promotions(array[gen_random_uuid()]);
    raise exception '0103: revert_promotions ran without a tenant';
  exception when others then
    if sqlerrm not like '%No tenant context%' then raise; end if;
  end;

  -- The undo's dependant scan must actually see the tables that cascade. If
  -- this query ever returned nothing the undo would delete a child's
  -- attendance, invoices and marks in silence, which is the one outcome it
  -- exists to prevent — so assert it finds the references, students' own
  -- included.
  select count(*) into v_refs
    from pg_constraint c
   where c.contype = 'f'
     and c.confrelid = 'public.students'::regclass
     and cardinality(c.conkey) = 1;
  if v_refs < 8 then
    raise exception '0103: the dependant scan sees only % references to students', v_refs;
  end if;

  if not exists (
    select 1 from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid = 'public.students'::regclass
       and c.conrelid = 'public.students'::regclass
       and a.attname = 'promoted_from_id'
  ) then
    raise exception '0103: a child promoted twice would not block an undo';
  end if;

  -- Round-trip the constraints rather than reading their definitions: a check
  -- that exists and a check that fires are not the same fact.
  select id into v_school from public.schools limit 1;
  if v_school is not null then
    begin
      insert into public.students (school_id, first_name, promotion_kind)
      values (v_school, 'Constraint probe', 'sideways');
      raise exception '0103: students accepted an unknown promotion kind';
    exception when check_violation then null;
    end;

    begin
      insert into public.students (school_id, first_name, provisional_cleared_at)
      values (v_school, 'Constraint probe', now());
      raise exception '0103: a clearance was accepted with no condition to clear';
    exception when check_violation then null;
    end;
  end if;
end $$;

notify pgrst, 'reload schema';
