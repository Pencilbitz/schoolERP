-- =============================================================================
-- 0594 — an applicant may see who signs her leave
--
-- "Who is going to decide this?" is the question every applicant asks before
-- they send the form, and until now the answer depended on holding the key to
-- administer the leave module.
--
-- ── The lie this fixes ─────────────────────────────────────────────────────
-- `preview_leave_chain_for(p_staff)` opens with
--
--     if v_school is null or not public.can_do('leave_management','view') then
--       raise exception 'You do not have access to leave management';
--
-- `starting_role_grants()` (0482) gives a Teacher no `leave_management`, so for
-- the entire staffroom that function RAISES. The web reads it as
-- `const { data } = await supabase.rpc(...)` — the error is discarded, `data`
-- is null, and the apply form renders its no-approvers fallback:
--
--     "Your policy asks for no approval, so requests are granted immediately."
--
-- Which is not merely missing information, it is the OPPOSITE of the truth.
-- Observed on DEMO on 2026-11-24: the form said that sentence, the application
-- it then created came back "Waiting on Reporting head · level 1 of 2". An
-- applicant told nobody needs to approve plans their absence accordingly.
--
-- ── Why a new function and not a loosened one ──────────────────────────────
-- `preview_leave_chain_for` takes `p_staff`. Dropping the key from it would let
-- any signed-in caller enumerate ANY colleague's approval chain — the
-- definer-with-an-argument hole that 0550 catalogued. It keeps its key and its
-- argument, because the office genuinely does preview other people's chains on
-- the setup screen.
--
-- This one takes NO argument. `iam.current_staff_id()` is the whole of the
-- authorisation, so it cannot be pointed at a colleague — the same shape as
-- `my_leave_kinds` (0584), `my_staff_id` (0583) and `leave_queue_staff` (0585).
--
-- The resolution itself is NOT re-implemented: both functions walk
-- `resolve_leave_approval_levels`, which is also what
-- `build_leave_approval_chain` uses when the request is actually created. One
-- resolver, so the preview and the chain cannot drift — which is exactly the
-- failure this migration exists to stop.
-- =============================================================================

create or replace function public.my_leave_chain()
returns table (
  level         integer,
  strategy      text,
  approver_id   uuid,
  approver_name text,
  detail        text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school    uuid := public.current_school_id();
  v_staff     uuid := (select iam.current_staff_id());
  v_staff_row public.staff;
  v_step      record;
  v_person    uuid;
  v_detail    text;
begin
  -- No school, or a login with no staff row: an empty chain, not an error.
  -- The caller is an apply form, and a form that throws renders nothing at all
  -- — which is how the fallback sentence came to be shown in the first place.
  if v_school is null or v_staff is null then
    return;
  end if;

  select * into v_staff_row from public.staff where id = v_staff and school_id = v_school;
  if v_staff_row.id is null then
    return;
  end if;

  for v_step in
    select r.* from public.resolve_leave_approval_levels(v_school, v_staff) r order by r.lvl
  loop
    v_person := null;
    v_detail := null;

    if v_step.strategy = 'hr' then
      v_detail := 'Anybody who may approve leave';
    elsif v_step.strategy = 'role' then
      select count(*)::text || ' person(s) holding that role'
        into v_detail
        from public.staff s
        left join public.profiles p on p.id = s.profile_id
       where s.school_id = v_school and s.status = 'active'
         and (s.role_id = v_step.role_id or p.role_id = v_step.role_id);
    elsif v_step.strategy = 'reporting_head' then
      v_person := v_staff_row.reporting_head_id;
      if v_person is null then v_detail := 'No reporting head on record'; end if;
    elsif v_step.strategy = 'department_head' then
      select d.head_staff_id into v_person from public.departments d
       where d.id = v_staff_row.department_id and d.school_id = v_school;
      if v_person is null then v_detail := 'No department head on record'; end if;
    elsif v_step.strategy = 'named_department_head' then
      select d.head_staff_id into v_person from public.departments d
       where d.id = v_step.department_id and d.school_id = v_school;
      if v_person is null then v_detail := 'That department has no head on record'; end if;
    elsif v_step.strategy = 'staff' then
      select s.id into v_person from public.staff s
       where s.id = v_step.staff_id and s.school_id = v_school and s.status = 'active';
      if v_person is null then v_detail := 'That approver has left the school'; end if;
    end if;

    return query
      select
        v_step.lvl,
        v_step.strategy,
        v_person,
        -- The approver's NAME, which is the point: `staff` selects behind the
        -- `staff` page key, so an applicant reading the table directly would
        -- get a chain of blanks. 0585 made the same call for the queue.
        (select nullif(btrim(st.first_name || ' ' || coalesce(st.last_name, '')), '')
           from public.staff st where st.id = v_person),
        v_detail;
  end loop;
end
$function$;

comment on function public.my_leave_chain() is
  'The approval chain the signed-in employee''s own leave would take, in order, '
  'with each approver named — 0594. Caller-scoped: no argument, so it cannot be '
  'pointed at a colleague. Walks the same `resolve_leave_approval_levels` that '
  '`build_leave_approval_chain` uses, so the preview and the real chain agree.';

revoke all on function public.my_leave_chain() from public, anon;
grant execute on function public.my_leave_chain() to authenticated;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid oid;
begin
  v_oid := to_regprocedure('public.my_leave_chain()');
  if v_oid is null then
    raise exception '0594: my_leave_chain() is missing';
  end if;
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0594: anon can execute my_leave_chain';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0594: authenticated cannot execute my_leave_chain';
  end if;

  -- It must take no argument. The entire safety of this function is that there
  -- is nothing to point at somebody else; an overload with a staff id would
  -- reopen the hole `preview_leave_chain_for` keeps its page key to cover.
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'my_leave_chain') <> 1 then
    raise exception '0594: my_leave_chain is overloaded — one argument-less form only';
  end if;
  if (select pronargs from pg_proc where oid = v_oid) <> 0 then
    raise exception '0594: my_leave_chain takes an argument';
  end if;

  -- With no session this runs as the migration role: no school, no staff row,
  -- so it must answer an empty set rather than raise. That IS the fix — the
  -- old function raised, and the raise is what the form silently read as
  -- "nobody needs to approve this".
  perform * from public.my_leave_chain();

  -- And the function the office uses keeps its guard. If this ever stops being
  -- true, every colleague's chain became readable by anybody.
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'preview_leave_chain_for'
       and pg_get_functiondef(p.oid) like '%can_do(''leave_management''%'
  ) then
    raise exception '0594: preview_leave_chain_for lost its leave_management check';
  end if;

  raise notice '0594: an applicant can see her own approval chain.';
end $$;
