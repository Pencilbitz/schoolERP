-- =============================================================================
-- 0527 — THE DAYS ALREADY TAKEN, SOMEWHERE ELSE.
--
-- A school moving onto this system in October has teachers who have already
-- taken four casual leaves this year. There was no way to say so. `availed` is
-- the sum of requests approved HERE and 0169 gives it exactly one writer — the
-- approval landing — so the import had nowhere to put an opening figure, and a
-- migrated balance read four days higher than the truth for the rest of the
-- year.
--
-- ---------------------------------------------------------------------------
-- A second column, not a second writer
--
-- The obvious move is to let the importer write `availed`. It would break the
-- invariant 0169 exists to protect: `availed` is derived from the request
-- history, and a spreadsheet that could overwrite it would let the balance
-- contradict the requests behind it. The first person to notice would be
-- somebody told they had taken days they had not.
--
-- So `opening_availed` is its own column with its own single writer, and the
-- ledger keeps the property that makes it trustworthy — every column has
-- exactly one thing that changes it:
--
--     entitled, carried_forward  →  generate_leave_balances()
--     adjusted                   →  adjust_leave_balance()
--     availed                    →  the approval landing
--     opening_availed            →  set_leave_opening()        ← new
--     encashed                   →  the encashment path
--
-- ---------------------------------------------------------------------------
-- Why the VIEW adds them together
--
-- `vw_staff_leave_balances` publishes `availed` as the TOTAL taken — approved
-- here plus carried in. Every reader of that view asks "how much has this
-- person used", and all of them mean all of it; the staff dashboard's "9 of 12
-- days taken" is wrong the moment it means only the half we processed.
--
-- The split stays visible: the view carries `opening_availed` beside it, and
-- the table keeps the two apart for the writers. Readers get the truth by
-- default and the breakdown on request, which is the way round that survives
-- somebody adding a sixth screen.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The column
-- -----------------------------------------------------------------------------
alter table public.staff_leave_balances
  add column if not exists opening_availed numeric(6,1) not null default 0;

do $$ begin
  alter table public.staff_leave_balances add constraint staff_leave_balances_opening_check
    check (opening_availed >= 0 and opening_availed <= 400);
exception when duplicate_object then null; end $$;

comment on column public.staff_leave_balances.opening_availed is
  'Days of this type already taken before the school came onto this system. '
  'Written only by `set_leave_opening`; `availed` stays the sum of requests '
  'approved here. See 0527.';


-- -----------------------------------------------------------------------------
-- 2. The view tells the truth, and shows its working
-- -----------------------------------------------------------------------------
create or replace view public.vw_staff_leave_balances as
select
  b.id,
  b.school_id,
  b.staff_id,
  b.leave_type_id,
  t.code           as leave_type_code,
  t.name           as leave_type_name,
  t.color          as leave_type_color,
  t.is_paid,
  t.counts_toward_balance,
  b.leave_year,
  b.entitled,
  b.carried_forward,
  b.adjusted,
  /*
   * The TOTAL taken: approved here, plus carried in from wherever they were
   * before. Readers asking "how much have they used" mean all of it.
   *
   * Cast back to the column's own type. `create or replace view` refuses to
   * change a published column's type, and a sum of two `numeric(6,1)` columns
   * widens to bare `numeric` — which reads as a harmless detail right up to the
   * point it makes the replace fail.
   */
  (b.availed + b.opening_availed)::numeric(6,1) as availed,
  b.encashed,
  (b.entitled + b.carried_forward + b.adjusted
     - b.availed - b.opening_availed - b.encashed) as available,
  b.updated_at,
  /*
   * The halves, APPENDED.
   *
   * `create or replace view` may add columns only at the end — inserting them
   * beside `availed`, where they read better, would mean dropping the view, and
   * dropping it takes every policy and dependency with it.
   */
  b.availed as availed_here,
  b.opening_availed
from public.staff_leave_balances b
join public.leave_types t
  on t.id = b.leave_type_id and t.school_id = b.school_id;

comment on view public.vw_staff_leave_balances is
  'The leave ledger with `available` resolved. `availed` is the TOTAL taken — '
  'approved here plus the opening figure imported from a previous system; '
  '`availed_here` and `opening_availed` are the halves. See 0169, 0527.';

grant select on public.vw_staff_leave_balances to authenticated;


-- -----------------------------------------------------------------------------
-- 3. set_leave_opening — the one writer of that column
--
-- SETS rather than adds. An opening position is a statement about where
-- somebody stood, not a movement, so re-sending a corrected file must land on
-- the corrected figure rather than on the sum of both attempts. That is the
-- opposite of `adjust_leave_balance`, deliberately: an adjustment is an event
-- and two of them are two corrections.
-- -----------------------------------------------------------------------------
create or replace function public.set_leave_opening(
  p_staff uuid,
  p_type  uuid,
  p_year  integer,
  p_used  numeric
)
returns public.staff_leave_balances
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.staff_leave_balances;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('leave_management', 'edit') then
    raise exception 'You do not have permission to set an opening balance'
      using errcode = '42501';
  end if;
  if p_used is null or p_used < 0 then
    raise exception 'An opening figure cannot be negative' using errcode = 'P0001';
  end if;

  if not exists (select 1 from public.staff where id = p_staff and school_id = v_school) then
    raise exception 'No such employee' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.leave_types where id = p_type and school_id = v_school) then
    raise exception 'No such leave type' using errcode = 'P0002';
  end if;

  insert into public.staff_leave_balances
    (school_id, staff_id, leave_type_id, leave_year, opening_availed)
  values
    (v_school, p_staff, p_type, p_year, p_used)
  on conflict (school_id, staff_id, leave_type_id, leave_year)
  do update set opening_availed = p_used,
                updated_at      = now()
  returning * into v_row;

  return v_row;
end $$;

comment on function public.set_leave_opening(uuid, uuid, integer, numeric) is
  'State how many days of a type somebody had already taken before this system. '
  'Sets, not adds — an opening position is a statement, not a movement. See 0527.';

grant execute on function public.set_leave_opening(uuid, uuid, integer, numeric) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. Self-check
--
-- An opening figure must reduce what is available and show up as taken, without
-- touching `availed` — which is the whole reason it is a separate column.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid; v_staff uuid; v_user uuid; v_type uuid; v_year integer;
  v_avail_before numeric; v_avail_after numeric;
  v_here numeric; v_total numeric;
begin
  select b.school_id, b.staff_id, st.profile_id, b.leave_type_id, b.leave_year,
         v.available, v.availed_here
    into v_school, v_staff, v_user, v_type, v_year, v_avail_before, v_here
    from public.staff_leave_balances b
    join public.vw_staff_leave_balances v on v.id = b.id
    join public.staff st on st.id = b.staff_id
    join public.profiles pr on pr.id = st.profile_id
   where st.status = 'active'
   order by (pr.role = 'admin') desc, v.available desc
   limit 1;

  if v_user is null then
    raise notice '0527: no balance with a login — opening figures installed, self-check skipped';
    return;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.set_leave_opening(v_staff, v_type, v_year, 3);
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);

  select v.available, v.availed, v.availed_here
    into v_avail_after, v_total, v_here
    from public.vw_staff_leave_balances v
   where v.staff_id = v_staff and v.leave_type_id = v_type and v.leave_year = v_year;

  -- Put it back before asserting, so a failure does not leave the figure behind.
  update public.staff_leave_balances set opening_availed = 0
   where staff_id = v_staff and leave_type_id = v_type and leave_year = v_year;

  if v_avail_before - v_avail_after <> 3 then
    raise exception '0527 FAILED: 3 opening days moved available by %',
      v_avail_before - v_avail_after;
  end if;
  if v_total - v_here <> 3 then
    raise exception '0527 FAILED: the total taken did not include the opening figure';
  end if;

  raise notice '0527: 3 opening days cut available from % to %, and read as taken without touching availed',
    v_avail_before, v_avail_after;
end $$;

notify pgrst, 'reload schema';
