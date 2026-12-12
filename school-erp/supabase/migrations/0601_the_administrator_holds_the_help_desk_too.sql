/*
  One page key missing from the Administrator's starting matrix.

  `npm run ci:contract` (G5, check 4), signed in as a real administrator:

      ✗ admin@demo.school (admin) · 165 tuples + 33 iam_can() calls
          helpdesk.view: legacy=true ts=false
          helpdesk.edit / approve / export / print: the same

  ── Why the two engines disagree ───────────────────────────────────────────
  `legacy=true` is not a grant. `can_access()` short-circuits on
  `profiles.role = 'admin'`, so the legacy engine answers yes for every page key
  whether or not a row exists — and for `helpdesk` no row exists. `iam.can()`
  has no such short-circuit by design (§21.11: the bypass is being replaced by
  explicit grants), so it answers from `iam.role_grants`, which is the legacy
  sync's mirror of `role_permissions`. No tick, no mirror, no grant.

  The tick is missing because `starting_role_grants()` — the matrix every new
  school's roles are built from — lists 32 page keys for the Administrator under
  the comment "The Administrator holds every staff page key, in full." There are
  33. `helpdesk` is the one it does not name, and the comment makes the intent
  unambiguous: this is an omission, not a decision.

  Checked before writing: `helpdesk` IS registered in `iam.resources` with
  `legacy_page_key = 'helpdesk'`, so unlike `library` in 0600 the resource was
  never the problem. And it is the ONLY difference between the two lists — the
  other 32 match exactly.

  ── What this changes ──────────────────────────────────────────────────────
  Administrators only. The help desk is already theirs today through the legacy
  short-circuit, so nobody gains access they did not have; what changes is that
  they will still have it after the short-circuit goes. Teacher, Accountant and
  Front Desk are untouched — giving them the help desk would be a new decision,
  and this migration is closing a gap, not making one.

  Existing schools are backfilled, because `starting_role_grants()` only runs on
  insert. Three tenants exist and each has an Administrator with 32 ticks; the
  mirror into `iam.role_grants` is the legacy sync's own trigger on
  `role_permissions`, so inserting the tick is all that is required here.
*/

/* ── The matrix, with the thirty-third key ───────────────────────────────── */

create or replace function public.starting_role_grants()
returns table(role_name text, page_key text, can_view boolean, can_edit boolean,
              can_approve boolean, can_export boolean, can_print boolean)
language sql
immutable
set search_path to ''
as $function$
  /* The Administrator holds every staff page key, in full. */
  select 'Administrator', key, true, true, true, true, true
    from unnest(array[
      'dashboard','admissions','admission_fees','admission_forms','students',
      'student_letters','student_leave','staff','leave_management','payroll',
      'academics','subjects','timetable','attendance','exams','health',
      'promotion','fees','communication','communication_chat','transport',
      'departments','roles','accounts','audit_logs','integrations',
      'subscription','inventory','library','front_office','discipline',
      -- 0601. Named last rather than beside `front_office` so the diff against
      -- the previous definition is one line, not a reflowed block.
      'helpdesk',
      'settings'
    ]) as key

  union all
  /* A class teacher: their register, their marks, and the lists behind them. */
  select 'Teacher', key, true, edit, false, false, print
    from (values
      ('dashboard',     false, false),
      ('students',      false, true ),
      ('student_leave', false, false),
      ('academics',     false, false),
      -- Without this, marks entry reports a permission failure as missing data.
      ('subjects',      false, false),
      ('timetable',     false, false),
      ('attendance',    true,  false),
      ('exams',         true,  true ),
      ('communication', false, false)
    ) as t(key, edit, print)

  union all
  /* The counter: money, the children it is collected from, and the year it
     belongs to. `admission_fees` is not optional — `fee_receipts_insert` is
     gated on it, so without it no fee can be taken at all. */
  select 'Accountant', key, true, edit, false, export, print
    from (values
      ('dashboard',      false, false, false),
      ('students',       false, false, false),
      ('academics',      false, false, false),
      ('fees',           true,  true,  true ),
      ('admission_fees', true,  true,  true )
    ) as t(key, edit, export, print)

  union all
  /* The front desk: the admission funnel and the enquiries feeding it. */
  select 'Front Desk', key, true, edit, false, false, print
    from (values
      ('dashboard',        false, false),
      ('admissions',       true,  true ),
      ('admission_fees',   true,  false),
      ('admission_forms',  false, false),
      ('students',         false, false),
      ('front_office',     true,  false),
      ('communication',    false, false)
    ) as t(key, edit, print)
$function$;

/* ── The schools that already exist ─────────────────────────────────────── */

insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select r.school_id, r.id, 'helpdesk', true, true, true, true, true
  from public.roles r
 where r.name = 'Administrator' and r.scope = 'staff'
on conflict (role_id, page_key) do nothing;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
*/
do $$
declare
  v_keys int;
  v_short text;
begin
  -- 1. The matrix names 33 keys for the Administrator, and helpdesk is one.
  select count(*) into v_keys
    from public.starting_role_grants() where role_name = 'Administrator';

  if v_keys <> 33 then
    raise exception 'the Administrator matrix names % page key(s), expected 33', v_keys;
  end if;

  if not exists (
    select 1 from public.starting_role_grants()
     where role_name = 'Administrator' and page_key = 'helpdesk'
       and can_view and can_edit and can_approve and can_export and can_print)
  then
    raise exception 'helpdesk did not reach the Administrator matrix in full';
  end if;

  -- 2. No other role was touched. Their counts are the ones the previous
  --    definition produced: 9 / 5 / 7.
  if (select count(*) from public.starting_role_grants() where role_name = 'Teacher') <> 9
     or (select count(*) from public.starting_role_grants() where role_name = 'Accountant') <> 5
     or (select count(*) from public.starting_role_grants() where role_name = 'Front Desk') <> 7
  then
    raise exception 'a role other than the Administrator changed shape';
  end if;

  -- 3. Every existing Administrator now holds the tick, and the legacy sync has
  --    mirrored it into a grant. If the mirror is missing the sync did not fire,
  --    which is the half that makes iam.can() answer.
  select string_agg(s.code, ', ' order by s.code) into v_short
    from public.roles r
    join public.schools s on s.id = r.school_id
   where r.name = 'Administrator' and r.scope = 'staff'
     and not exists (
       select 1 from iam.role_grants g
        where g.role_id = r.id and g.resource_path = 'helpdesk' and g.action = 'view');

  if v_short is not null then
    raise exception
      'Administrator holds no helpdesk grant in: % — the legacy sync did not mirror the tick',
      v_short;
  end if;
end $$;
