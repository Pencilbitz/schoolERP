-- =============================================================================
-- 0239 — two loose ends from 0238.
--
-- ── 1. A new school would have split the group again ───────────────────────
-- 0066 added the signatory tokens through `seed_signatory_tokens()`, its own
-- function on its own insert trigger — deliberately, so the three seed
-- migrations stay independently replayable. It writes them into
-- `School-Details`, and 0238 renamed that group out of existence.
--
-- Every EXISTING school was fine: the rename moved their signatory rows across
-- with everything else. A school created from here on would not have been. Its
-- palette would have shown `School-Setup` with seven tokens and a second
-- `School-Details` holding two, which is the exact split 0238 set out to end —
-- reappearing only for new tenants, which is the slowest possible way to find
-- out.
--
-- ── 2. Two tokens were sharing a position ──────────────────────────────────
-- 0066 numbered the signatory pair 42 and 43. 0238 gave those numbers to the
-- school phone and email without knowing, so four rows sat on two positions and
-- the palette's order inside the group was down to whatever the planner
-- returned. Renumbered here as one deliberate sequence, with the signatory at
-- the end where a signature goes and the date last.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. New schools get the common group, not the old one                       */
/* -------------------------------------------------------------------------- */

create or replace function public.seed_signatory_tokens(p_school_id uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'School-Setup', 'Signatory Name',        'signatory_name',  'signatory_name',  46),
    (p_school_id, 'School-Setup', 'Signatory Designation', 'signatory_role',  'signatory_role',  47),
    (p_school_id, 'Parent-Contact-Details', 'Student Address', 'student_address', 'student_address', 28)
  on conflict (school_id, token) do nothing;
$$;

revoke all on function public.seed_signatory_tokens(uuid) from public, anon;
grant execute on function public.seed_signatory_tokens(uuid) to authenticated;

-- Any school that slipped through between 0238 and this.
update public.template_merge_fields
   set category = 'School-Setup'
 where category = 'School-Details';

/* -------------------------------------------------------------------------- */
/* 2. One deliberate order inside the group                                   */
/* -------------------------------------------------------------------------- */

update public.template_merge_fields f
   set sort_order = v.sort_order
  from (values
    ('school_name',     40),
    ('school_address',  41),
    ('school_phone',    42),
    ('school_email',    43),
    ('school_board',    44),
    ('academic_year',   45),
    ('signatory_name',  46),
    ('signatory_role',  47),
    ('date',            48)
  ) as v(token, sort_order)
 where f.token = v.token and f.category = 'School-Setup';

/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                 */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_clashes int;
  v_school  uuid;
begin
  if exists (select 1 from public.template_merge_fields where category = 'School-Details') then
    raise exception '0239: School-Details is back';
  end if;

  if not exists (
    select 1 from pg_proc where proname = 'seed_signatory_tokens'
       and prosrc like '%School-Setup%'
  ) then
    raise exception '0239: a new school would still be seeded into School-Details';
  end if;

  -- No two tokens of one school may share a position in the group.
  select count(*) into v_clashes
    from (
      select school_id, sort_order
        from public.template_merge_fields
       where category = 'School-Setup'
       group by school_id, sort_order
      having count(*) > 1
    ) as clashes;

  if v_clashes > 0 then
    raise exception '0239: % position(s) in the common group are shared', v_clashes;
  end if;

  select school_id into v_school from public.template_merge_fields limit 1;
  if v_school is not null then
    raise notice '0239: the common group is ordered and new schools join it';
  end if;
end $$;
