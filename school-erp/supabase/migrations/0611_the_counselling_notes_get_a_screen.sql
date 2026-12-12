/*
  0600 took the legacy page key off `discipline_counseling`. This puts it back,
  because the reason it was removed has gone.

  ── What 0600 decided, and why it was right then ───────────────────────────
  Its own words: "Adding the page key instead would put a tick in every school's
  role editor that grants access to no screen — a control that cannot change the
  answer, which is the thing this codebase keeps removing. Surfacing counseling
  is a product decision and a UI, not a mapping fix."

  Checked against the tree as it stood: there was no `requirePage(
  'discipline_counseling')` anywhere, no `discipline_counseling` in TypeScript's
  `PageKey`, and no row in `role_permissions` carrying it (still zero at the
  moment this migration is written). The resource was real — the four tables
  below are RLS'd on it — but the column claimed a legacy twin that nothing in
  the application had ever heard of, and G5 (check 2) reported exactly that
  asymmetry.

  ── What changed ───────────────────────────────────────────────────────────
  The screen exists now. `/discipline/counseling` lists the cases and
  `/discipline/counseling/[id]` shows one case's sessions and follow-ups, both
  gated on `requirePage('discipline_counseling')` — not on `'discipline'`, which
  is the whole point of 0176 §6: "`discipline` and `discipline_counseling` are
  flat siblings", so somebody who may read an incident does not thereby read the
  confidential notes. With a screen behind it, the tick is no longer a control
  that cannot change the answer: it is the only control that can.

  So 0600's conclusion inverts while its principle stands. A page key must gate
  a screen; there is now a screen to gate.

  ── What this grants, and to whom ──────────────────────────────────────────
  The Administrator, and nobody else.

  `starting_role_grants()` — the matrix every new school's roles are built from
  — says "The Administrator holds every staff page key, in full". With this key
  in `PageKey` that sentence is a promise about 34 keys, and it named 33.
  Teacher, Accountant and Front Desk are deliberately untouched: 0176 built this
  as a separate resource precisely so that reading a session note is a grant
  somebody has to decide to hand out, and widening a default would undo that in
  one line. A school that wants a counsellor role creates it at /settings/roles
  and ticks this row, which is what the row is for.

  For an administrator this changes nothing they could not already do —
  `can_access()` short-circuits on `profiles.role = 'admin'` and `is_school_admin()`
  guards the RLS policies, so the cases have been readable by them all along
  (had there been a screen). What it changes is that they still hold it after
  that short-circuit goes (§21.11), because `iam.can()` has no bypass and
  answers from `iam.role_grants` — which is the legacy sync's mirror of
  `role_permissions`. No tick, no mirror, no grant, which is what G5 check 4
  measures.

  Existing schools are backfilled, because `starting_role_grants()` only runs on
  insert. The mirror into `iam.role_grants` is the legacy sync's own trigger on
  `role_permissions` (`iam.on_role_permissions_change` →
  `iam.sync_role_from_legacy`), and that sync joins `iam.resources` on
  `legacy_page_key` — so restoring the column has to come FIRST or the tick
  mirrors into nothing. The order below is load-bearing for that reason.

  Idempotent — safe to run repeatedly.
*/

/* ── 1. The resource claims its legacy twin again ────────────────────────── */

update iam.resources
   set legacy_page_key = 'discipline_counseling',
       is_active       = true
 where path = 'discipline_counseling';

/*
  0600 left a comment on the table naming this resource as the one with a NULL
  `legacy_page_key`, and that sentence is now wrong twice over: the column is
  filled in here, and it was never the only NULL. Of 154 rows, 121 were NULL
  before step 1 above ran and 120 are after it — 61 and 60 of them respectively
  with `kind = 'page'` — because the IAM tree is far finer than the legacy
  vocabulary it has to be comparable with. (Both pairs counted on 2026-11-25;
  the off-by-one between them IS this migration, which is why the numbers are
  given as a before and an after rather than as one figure that would be wrong
  on whichever side of step 1 you checked it.) Replaced with what the column
  actually means, and with the rule that still holds.
*/
comment on table iam.resources is
  'The resource tree iam.can() resolves against. `legacy_page_key` is NULL for a '
  'resource with no counterpart in TypeScript''s PageKey, which is most of the '
  'tree: the IAM model is finer-grained than the legacy page list, and only the '
  'rows that name a page key take part in the G5 comparison (iam_legacy_map() '
  'filters on NOT NULL). Fill it in only when a `requirePage()` of that name '
  'gates a real screen — a page key that gates nothing is a tick that grants '
  'nothing, which is why 0600 cleared discipline_counseling and why 0602 '
  'restored it once /discipline/counseling existed.';

/* ── 2. The matrix, with the thirty-fourth key ───────────────────────────── */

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
      -- 0602, and for the same reason. Beside `discipline` would read as the
      -- pair they are, but they are NOT a pair anywhere else: this is the one
      -- role that holds both, and every other role in this function holds
      -- neither. Only the Administrator; see the header.
      'discipline_counseling',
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

/* ── 3. The schools that already exist ──────────────────────────────────── */

insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select r.school_id, r.id, 'discipline_counseling', true, true, true, true, true
  from public.roles r
 where r.name = 'Administrator' and r.scope = 'staff'
on conflict (role_id, page_key) do nothing;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
*/
do $$
declare
  v_keys       int;
  v_short      text;
  v_other      text;
  v_unguarded  text;
begin
  -- 1. The resource names the page key again, and is still active.
  if not exists (
    select 1 from iam.resources
     where path = 'discipline_counseling'
       and legacy_page_key = 'discipline_counseling'
       and is_active)
  then
    raise exception '0602: discipline_counseling does not claim its legacy page key';
  end if;

  -- 2. The matrix names 34 keys for the Administrator, and this is one of them.
  select count(*) into v_keys
    from public.starting_role_grants() where role_name = 'Administrator';

  if v_keys <> 34 then
    raise exception '0602: the Administrator matrix names % page key(s), expected 34', v_keys;
  end if;

  if not exists (
    select 1 from public.starting_role_grants()
     where role_name = 'Administrator' and page_key = 'discipline_counseling'
       and can_view and can_edit and can_approve and can_export and can_print)
  then
    raise exception '0602: discipline_counseling did not reach the Administrator matrix in full';
  end if;

  -- 3. No other role was touched — neither in the matrix nor in the backfill.
  --    Their counts are the ones 0601 recorded: 9 / 5 / 7.
  if (select count(*) from public.starting_role_grants() where role_name = 'Teacher') <> 9
     or (select count(*) from public.starting_role_grants() where role_name = 'Accountant') <> 5
     or (select count(*) from public.starting_role_grants() where role_name = 'Front Desk') <> 7
  then
    raise exception '0602: a role other than the Administrator changed shape';
  end if;

  select string_agg(distinct r.name, ', ' order by r.name) into v_other
    from public.role_permissions rp
    join public.roles r on r.id = rp.role_id
   where rp.page_key = 'discipline_counseling'
     and not (r.name = 'Administrator' and r.scope = 'staff');

  if v_other is not null then
    raise exception
      '0602: % hold(s) a discipline_counseling tick this migration did not grant', v_other;
  end if;

  -- 4. Every existing Administrator holds the tick, and the legacy sync has
  --    mirrored it into a grant. If the mirror is missing the sync did not fire
  --    — which is the half that makes iam.can() answer, and the half that
  --    depends on step 1 having run before step 3.
  select string_agg(s.code, ', ' order by s.code) into v_short
    from public.roles r
    join public.schools s on s.id = r.school_id
   where r.name = 'Administrator' and r.scope = 'staff'
     and not exists (
       select 1 from iam.role_grants g
        where g.role_id = r.id
          and g.resource_path = 'discipline_counseling'
          and g.action = 'view');

  if v_short is not null then
    raise exception
      '0602: Administrator holds no discipline_counseling grant in: % — the legacy sync did not mirror the tick',
      v_short;
  end if;

  -- 5. And the thing the key is FOR is still true: all four counselling tables
  --    read through can_access('discipline_counseling'), not through
  --    can_access('discipline'). If one of them ever drifts onto the wider
  --    resource then granting this row stops meaning anything, because the
  --    notes would already be readable with an incident grant (0176 §6).
  select string_agg(c.relname, ', ' order by c.relname) into v_unguarded
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
   where c.relname in (
           'discipline_counseling_cases',
           'discipline_counseling_sessions',
           'discipline_counseling_followups',
           'discipline_counseling_access_logs')
     and not exists (
       select 1 from pg_policy p
        where p.polrelid = c.oid
          and p.polcmd = 'r'
          and pg_get_expr(p.polqual, p.polrelid) like '%discipline_counseling%');

  if v_unguarded is not null then
    raise exception
      '0602: % no longer read through can_access(''discipline_counseling'')', v_unguarded;
  end if;

  raise notice
    '0602: discipline_counseling gates /discipline/counseling, the Administrator matrix names 34 keys, and the notes are still on their own resource';
end $$;

notify pgrst, 'reload schema';
