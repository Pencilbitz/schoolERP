-- =============================================================================
-- 0128 — ONE GUARD PER TABLE, AND A DOOR FOR REMOVING A SCHOOL.
--
-- 0126 put `trg_fee_receipts_no_delete` on `fee_receipts`. That table already
-- had `trg_receipt_delete_guard`, from 0006, and having both is worse than
-- having either:
--
--   * 0006's fires first on some plans and raises
--     'Receipts are cancelled (soft-deleted), not removed' — a sentence written
--     for a developer, not for the clerk who will actually see it.
--   * 0006's has no exception for anything. 0126's `app.purge_tenant` hatch is
--     therefore dead code on this one table: the flag is honoured by the new
--     trigger and then the old one refuses anyway.
--
-- The second point is not theoretical. `scripts/ci/receipt-numbering.mjs` says
-- so in a comment written long before 0126 — "a school that has taken one
-- payment can never be deleted… A probe school with a receipt in it is
-- permanent" — and works around it by never inserting a receipt. That is a
-- workaround for a bug, sitting in the test suite, documented as a fact of
-- life.
--
-- ── What this does ─────────────────────────────────────────────────────────
-- Drops 0006's trigger, leaving 0126's, which says the same thing better and
-- can be got past deliberately. Then gives the hatch a handle: `purge_school`,
-- which is the only supported way to remove a tenant and the only thing that
-- sets the flag.
--
-- ── Why a function rather than letting callers set the flag ────────────────
-- `set_config('app.purge_tenant', 'on', true)` is transaction-local, and a
-- client that speaks to the database over PostgREST gets one statement per
-- transaction — so a caller there CANNOT set the flag and then delete, and
-- would conclude the hatch does not work. Wrapping both in one function is what
-- makes it usable from the application and from CI, and it keeps the list of
-- things that may bypass a money guard down to one auditable object.
-- =============================================================================

drop trigger if exists trg_receipt_delete_guard on public.fee_receipts;

-- The function itself stays. Dropping it would break any migration replayed
-- from an old dump that recreates the trigger, and it costs nothing to leave.
comment on function public.guard_receipt_delete() is
  'Superseded by refuse_fee_delete (0126). Its trigger was dropped in 0128 '
  'because it had no exception for a tenant purge and shadowed the newer '
  'guard''s message. Kept only so old dumps still restore.';


-- -----------------------------------------------------------------------------
-- Removing a school, and the only thing allowed to.
--
-- `security definer` so it runs as the owner and the flag it sets is honoured
-- by every trigger in the cascade. Execute is granted to `service_role` alone:
-- an authenticated user must never reach this, and `anon` least of all.
-- -----------------------------------------------------------------------------
create or replace function public.purge_school(p_school uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_school is null then
    raise exception 'purge_school needs a school id';
  end if;

  -- Transaction-local. It cannot leak to the next user of this connection,
  -- which matters because the pooler hands the same one out again.
  perform set_config('app.purge_tenant', 'on', true);

  delete from public.schools where id = p_school;

  perform set_config('app.purge_tenant', 'off', true);
end $$;

comment on function public.purge_school(uuid) is
  'Deletes a school and everything cascading from it, including the fee ledger '
  'that refuse_fee_delete otherwise protects. The ONLY supported way to remove '
  'a tenant, and the only thing that sets app.purge_tenant.';

revoke all on function public.purge_school(uuid) from public, anon, authenticated;
grant execute on function public.purge_school(uuid) to service_role;


-- -----------------------------------------------------------------------------
-- Verification.
--
-- The point of this migration is that a school WITH A RECEIPT IN IT can now be
-- removed, so that is what is tested — the exact case the old trigger made
-- impossible and the CI guard had to write around.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_student uuid;
  v_class   uuid;
  v_session uuid;
  v_receipt uuid;
begin
  if exists (select 1 from pg_trigger
              where tgname = 'trg_receipt_delete_guard' and not tgisinternal) then
    raise exception '0128: the shadowing trigger is still attached';
  end if;

  insert into public.schools (name, code)
  values ('ZZ 0128 purge probe', 'ZZ0128')
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0128', '2020-04-01', '2021-03-31')
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0128 class')
  returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0128', 'active')
  returning id into v_student;

  insert into public.fee_receipts (school_id, student_id, amount, payment_mode)
  values (v_school, v_student, 100, 'cash')
  returning id into v_receipt;

  -- Still refused by the ordinary path…
  begin
    delete from public.fee_receipts where id = v_receipt;
    raise exception '0128: a receipt was deleted without the purge flag';
  exception
    when check_violation then
      null;
  end;

  -- …and possible through the one door that exists.
  perform public.purge_school(v_school);

  if exists (select 1 from public.schools where id = v_school) then
    raise exception '0128: purge_school did not remove the school';
  end if;
  if exists (select 1 from public.fee_receipts where id = v_receipt) then
    raise exception '0128: the receipt outlived the school it belonged to';
  end if;
end $$;

notify pgrst, 'reload schema';
