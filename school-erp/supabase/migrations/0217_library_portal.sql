-- =============================================================================
-- 0217 — LIBRARY MANAGEMENT: Student / Parent portal view (increment L12a of
-- the Library delivery plan, docs/architecture/20-library-module.md).
--
-- The first library screen a student or a parent sees directly. Everything
-- through L11 is staff-facing and gated on the `library` page key via
-- `apply_tenant_rls`'s legacy shape — which hardcodes `can_access('library',
-- false)` with no self-read arm (0205's own note: "no iam.scope_map row is
-- needed"). A family login holds none of that, so a portal page cannot read
-- `library_loans` / `library_reservations` directly the way `/parent/fees`
-- reads `fee_challans` (whose policy 0133 §5 widened for exactly this).
--
-- Rather than widen four base-table policies AND flip the module's `vw_*`
-- views to `security_invoker` (they are not, today — a separate observation,
-- not this increment's job), the portal reads through ONE `security definer`
-- function that takes the child's id, proves it belongs to the caller
-- (`iam.guardian_student_ids()` — the same union of guardian links and 0093's
-- direct `students.profile_id` link every other portal clause is built on),
-- checks the portal grant, and returns the whole picture as one jsonb blob.
-- This mirrors `library_dashboard()` (0211, §3f) in shape and the circulation
-- RPCs (0209, §3d) in discipline: the module already answers reads that cross
-- a permission boundary through a function, not a widened policy.
--
-- The portal page key is `parent_library`, added to `ensure_parent_role()`'s
-- seed (0133) — one key serves both `/parent/library` and `/my/library`, the
-- student portal already sharing the parent vocabulary (0133).
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The portal page key — seeded into every school's Parent role
-- -----------------------------------------------------------------------------
-- Full re-declaration of 0133's function with one row added. `on conflict do
-- nothing` in the loop means a school that already has the other eleven keeps
-- them and simply gains `parent_library`; a school created after this runs
-- gets all twelve from the trigger 0133 already installed.
create or replace function public.ensure_parent_role(p_school_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_profile',    't', 'f', 'f'],
    array['parent_library',    't', 'f', 'f']
  ];
  i int;
begin
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, description, is_system, scope)
    values (p_school_id, 'Parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  update public.roles set scope = 'parent', is_system = true
   where id = v_role_id and scope <> 'parent';

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values (p_school_id, v_role_id, v_page,
            v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $$;

grant execute on function public.ensure_parent_role(uuid) to authenticated;

-- Every school that exists today gains the new key.
do $$
declare r record;
begin
  for r in select id from public.schools loop
    perform public.ensure_parent_role(r.id);
  end loop;
end $$;


-- -----------------------------------------------------------------------------
-- 2. The portal read — one function, the whole picture
-- -----------------------------------------------------------------------------
-- `security definer`: it deliberately does not run as the caller, because the
-- caller has no `library` grant and every base table would return nothing.
-- The scoping it does instead is narrower than RLS would be: exactly one
-- student's rows, and only if that student is one this login may see.
--
-- `p_student_id` is the child, passed by the page from the resolved portal
-- session. `iam.guardian_student_ids()` is empty for staff and for any login
-- not linked to this child, so a mismatched id returns the "no membership"
-- shape rather than another family's loans.
create or replace function public.library_portal_summary(p_student_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_member   public.library_members;
  v_mtype    public.library_membership_types;
  v_result   jsonb;
begin
  -- The portal grant, checked the same way `can_access()` gates every other
  -- portal RLS clause (0133 §5). An admin previewing the portal passes this
  -- via `is_school_admin()` inside `can_access`, exactly as elsewhere.
  if not (select public.can_access('parent_library', false)) then
    return jsonb_build_object('denied', true);
  end if;

  -- The child must be one this login may see. Fail closed — no row, not an error.
  if p_student_id is null
     or not (p_student_id = any((select iam.guardian_student_ids())::uuid[])) then
    return jsonb_build_object('member', null, 'current', '[]'::jsonb,
                              'history', '[]'::jsonb, 'reservations', '[]'::jsonb,
                              'pending_fine_total', 0);
  end if;

  select * into v_member
    from public.library_members
   where member_type = 'student'
     and member_id = p_student_id
     and school_id = (select public.current_school_id())
   limit 1;

  if v_member.id is null then
    return jsonb_build_object('member', null, 'current', '[]'::jsonb,
                              'history', '[]'::jsonb, 'reservations', '[]'::jsonb,
                              'pending_fine_total', 0);
  end if;

  select * into v_mtype
    from public.library_membership_types
   where id = v_member.membership_type_id;

  select jsonb_build_object(
    'member', jsonb_build_object(
      'id', v_member.id,
      'status', v_member.status,
      'issued_at', v_member.issued_at,
      'membership_type', v_mtype.name,
      'max_books', v_mtype.max_books,
      'loan_period_days', v_mtype.loan_period_days,
      'renewal_allowed', v_mtype.renewal_allowed
    ),
    'current', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.due_date)
      from (
        select l.id, l.book_title, l.book_code, l.accession_number,
               l.issued_at, l.due_date, l.renewal_count, l.status,
               l.is_overdue, l.overdue_days, l.fine_amount
        from public.vw_library_loans l
        where l.member_id = v_member.id and l.status = 'issued'
      ) c
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(to_jsonb(h) order by h.issued_at desc)
      from (
        select l.id, l.book_title, l.book_code,
               l.issued_at, l.returned_at, l.return_condition, l.status,
               l.fine_amount, l.fine_paid, l.fine_waived, l.fine_outstanding
        from public.vw_library_loans l
        where l.member_id = v_member.id and l.status in ('returned', 'lost')
        order by l.issued_at desc
        limit 100
      ) h
    ), '[]'::jsonb),
    'reservations', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.reservation_date desc)
      from (
        select rv.id, rv.book_title, rv.book_code, rv.reservation_date,
               rv.queue_number, rv.available_date, rv.expiry_date, rv.status
        from public.vw_library_reservations rv
        where rv.member_id = v_member.id
          and rv.status in ('active', 'available')
      ) r
    ), '[]'::jsonb),
    'pending_fine_total', coalesce((
      select sum(l.fine_outstanding) from public.vw_library_loans l
      where l.member_id = v_member.id
    ), 0)
  ) into v_result;

  return v_result;
end $$;

comment on function public.library_portal_summary(uuid) is
  'The child''s library picture for /parent/library and /my/library: current '
  'loans, borrowing history, reservations and pending fine. security definer '
  'because a family login holds no `library` grant; scoped to one student, and '
  'only one this login may see (iam.guardian_student_ids()).';

grant execute on function public.library_portal_summary(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing int;
  v_has_fn  int;
begin
  -- Every school's Parent role now carries parent_library.
  select count(*) into v_missing
    from public.roles r
   where r.scope = 'parent'
     and not exists (
       select 1 from public.role_permissions rp
        where rp.role_id = r.id and rp.page_key = 'parent_library');
  if v_missing > 0 then
    raise exception '0217: % Parent role(s) did not gain parent_library', v_missing;
  end if;

  select count(*) into v_has_fn from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'library_portal_summary';
  if v_has_fn = 0 then
    raise exception '0217: library_portal_summary was not created';
  end if;

  raise notice '0217: verified — parent_library seeded, portal summary function in place';
end $$;

notify pgrst, 'reload schema';
