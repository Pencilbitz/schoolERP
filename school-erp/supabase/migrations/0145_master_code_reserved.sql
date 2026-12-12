-- =============================================================================
-- 0145 — `MASTER` IS THE PLATFORM'S DOOR, AND NO SCHOOL MAY TAKE IT.
--
-- The sign-in screen asks for a school code before it asks for anything else.
-- A platform operator has no school — `profiles.school_id` is null for every
-- one of them — so until now the only way in was to borrow a tenant's code and
-- lean on `signIn()` excusing super admins from the "does this account belong
-- to that school" check. In practice that meant the platform owner signed in
-- through `DEMO01`, a customer's code, and left a `login_history` row
-- indistinguishable from that customer's own admin signing in.
--
-- `MASTER` is now that door. It is resolved in application code
-- (`src/lib/auth/master-code.ts`) rather than by `school_by_code`, so it cannot
-- be archived, renamed or deleted by anything an operator does in the console.
--
-- ── Why the database says no as well ───────────────────────────────────────
-- Both places that mint a school code — the first-run wizard's
-- `schoolSetupSchema` and the console's `provisionTenantSchema` — now refuse
-- the reserved code. Neither of them is the guarantee. A code can also arrive
-- from a restored backup, an importer, or a hand-written `insert` at the SQL
-- prompt, and if one ever lands, `school_by_code('MASTER')` starts answering
-- with a real school. The operator branch in `signIn` is checked FIRST, so the
-- effect would not be that the tenant steals the door — it is that the tenant's
-- own admins can no longer sign in at all, silently, because their code now
-- resolves to a door that rejects everyone who is not an operator.
--
-- A check constraint is the only one of the three guards that holds for all of
-- those. It is written case-insensitively because `schools.code` is uppercased
-- by the application but nothing in the schema compels that.
--
-- ── Why this is safe to add ────────────────────────────────────────────────
-- `not valid` + `validate` would let an existing offender survive. There is no
-- offender — the check below raises if one appears between writing this and
-- running it — so the constraint is added validated, and a school that somehow
-- holds the code has to be renamed by hand rather than grandfathered into a
-- state that breaks its own logins.
-- =============================================================================

do $$
declare
  v_offender text;
begin
  select code into v_offender
  from public.schools
  where upper(trim(code)) = 'MASTER'
  limit 1;

  if v_offender is not null then
    raise exception
      'School code % is now reserved for the platform sign-in door. Rename that school before running 0145.',
      v_offender;
  end if;
end $$;

alter table public.schools
  drop constraint if exists schools_code_not_reserved;

alter table public.schools
  add constraint schools_code_not_reserved
  check (upper(trim(code)) <> 'MASTER');

comment on constraint schools_code_not_reserved on public.schools is
  'MASTER is the platform operators'' sign-in code, resolved in application code rather than in this table. See 0145 and src/lib/auth/master-code.ts.';

-- -----------------------------------------------------------------------------
-- Round trip, not a do-block that only reads its own intent.
--
-- A constraint that exists is not a constraint that fires: the interesting
-- failure is one written against the wrong column or with a predicate that is
-- true for everything. So insert an offender and require the insert to fail.
-- -----------------------------------------------------------------------------
do $$
declare
  v_blocked boolean := false;
begin
  begin
    insert into public.schools (name, code) values ('ZZ reserved-code probe', 'master');
  exception
    when check_violation then v_blocked := true;
  end;

  if not v_blocked then
    delete from public.schools where code = 'master' and name = 'ZZ reserved-code probe';
    raise exception '0145: schools_code_not_reserved did not reject the reserved code.';
  end if;

  raise notice '0145 verified: the reserved code is refused, in lower case as well as upper.';
end $$;
