-- =============================================================================
-- 0683: The fee module's low-severity loose ends. Follows 0681 and 0682.
--
--   1. `student_lineage` answered any signed-in user of the school, parents
--      included, for any student id; and for the server (no session school) it
--      answered nothing, so a parent's fee card read through the service role
--      lost receipts paid against another year's row.
--   2. A receipt could be inserted with a `receipt_no` of the caller's
--      choosing, taking a number the real series would later need.
--   3. A receipt could be dated in the future (the counter refuses it; the
--      table did not).
--   4. `assign_cancellation_no` swallowed every error, so a struck receipt
--      could end up with no cancellation number at all.
--   5. Money records that had no guard against deletion: tenders, the cheque
--      pool, gateway settlements and adjustments, and cancellation requests.
--   6. Nothing stopped two orders recording the same gateway payment id.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Lineage: for staff with fee access, for the child's own guardian, and for
--    the server.
-- -----------------------------------------------------------------------------
create or replace function public.student_lineage(p_student_id uuid)
returns table (id uuid, academic_session_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  with recursive scope as (
    select s.school_id
      from public.students s
     where s.id = p_student_id
       and (
         -- The server (a parent's elevated fee card, the webhook) has no
         -- session school; the child's own school is the scope.
         coalesce((select auth.role()), '') <> 'authenticated'
         or (
           s.school_id = public.current_school_id()
           and (
             public.can_access('fees', false)
             or public.can_access('admission_fees', false)
             or p_student_id = any ((select iam.guardian_student_ids())::uuid[])
           )
         )
       )
  ),
  back as (
    select s.id, s.promoted_from_id, s.academic_session_id, 0 as depth
      from public.students s
     where s.id = p_student_id
       and s.school_id = (select school_id from scope)
    union all
    select s.id, s.promoted_from_id, s.academic_session_id, b.depth + 1
      from public.students s
      join back b on s.id = b.promoted_from_id
     where s.school_id = (select school_id from scope)
       and b.depth < 20
  ),
  forward as (
    select s.id, s.promoted_from_id, s.academic_session_id, 0 as depth
      from public.students s
     where s.id = p_student_id
       and s.school_id = (select school_id from scope)
    union all
    select s.id, s.promoted_from_id, s.academic_session_id, f.depth + 1
      from public.students s
      join forward f on s.promoted_from_id = f.id
     where s.school_id = (select school_id from scope)
       and f.depth < 20
  )
  select distinct l.id, l.academic_session_id
    from (select id, academic_session_id from back
          union
          select id, academic_session_id from forward) l;
$$;

revoke all on function public.student_lineage(uuid) from public, anon;
grant execute on function public.student_lineage(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 2 & 3. A receipt's number comes from its series, and its date is not
--        tomorrow.
--
-- Named to fire before `trg_receipt_no` (triggers of one timing run in name
-- order), so the number the caller sent is cleared before the series assigns.
-- No client sends one today; this keeps it that way.
-- -----------------------------------------------------------------------------
create or replace function public.guard_fee_receipt_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.fee_caller_is_user() then
    return new;
  end if;

  new.receipt_no := null;

  if new.paid_on is not null
     and new.paid_on > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'A receipt cannot be dated in the future (%).', new.paid_on
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

revoke all on function public.guard_fee_receipt_insert() from public, anon, authenticated;

drop trigger if exists trg_receipt_clear_no on public.fee_receipts;
create trigger trg_receipt_clear_no before insert on public.fee_receipts
  for each row execute function public.guard_fee_receipt_insert();


-- -----------------------------------------------------------------------------
-- 4. A struck receipt always carries a cancellation number.
--
-- Still never blocks the cancellation (a bounced cheque must be recorded even
-- when the numbering is misconfigured). When the series cannot issue one, the
-- receipt's own number is used, prefixed, so the cancellation is still
-- uniquely and visibly identified rather than blank.
-- -----------------------------------------------------------------------------
create or replace function public.assign_cancellation_no()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_class text;
begin
  if new.deleted_at is not null
     and old.deleted_at is null
     and new.cancellation_no is null
  then
    begin
      select c.name into v_class from public.classes c where c.id = new.class_id;

      new.cancellation_no := public.next_series_no(
        new.school_id, 'cancellation', null, v_class,
        null::uuid, public.series_student_category(new.student_id),
        null::uuid, new.class_id);
    exception when others then
      raise warning 'cancellation number not issued by the series for receipt %: %',
        new.id, sqlerrm;
    end;

    if new.cancellation_no is null then
      new.cancellation_no := 'CXL-' || coalesce(new.receipt_no, new.id::text);
    end if;
  end if;
  return new;
end $$;


-- -----------------------------------------------------------------------------
-- 5. Money records are not deleted by users.
--
-- The two deletes the app makes are kept:
--   · `recordStudentFee` removes a cheque-pool entry it opened when the receipt
--     that would have drawn on it failed — so an entry no receipt names;
--   · `requestReceiptCancellation` withdraws a request whose signature chain
--     could not be written — so a pending request nobody has signed.
-- The server (settlement re-import) is not a user and is unaffected.
-- -----------------------------------------------------------------------------
create or replace function public.guard_fee_record_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.fee_caller_is_user() then
    return old;
  end if;

  if tg_table_name = 'fee_instruments' then
    if not exists (select 1 from public.fee_receipts r where r.instrument_id = old.id) then
      return old;
    end if;
  elsif tg_table_name = 'fee_cancellation_requests' then
    if old.status = 'pending'
       and not exists (
         select 1 from public.fee_approval_steps s
          where s.action_key = 'fee_receipt_cancel'
            and s.request_id = old.id
            and s.status <> 'pending'
       ) then
      return old;
    end if;
  end if;

  raise exception 'This is part of the school''s fee records and cannot be deleted.'
    using errcode = 'check_violation';
end $$;

revoke all on function public.guard_fee_record_delete() from public, anon, authenticated;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'fee_receipt_tenders', 'fee_instruments', 'gateway_settlements',
    'gateway_adjustments', 'fee_cancellation_requests'
  ] loop
    execute format('drop trigger if exists trg_%s_delete_guard on public.%I', v_table, v_table);
    execute format(
      'create trigger trg_%s_delete_guard before delete on public.%I
         for each row execute function public.guard_fee_record_delete()',
      v_table, v_table);
  end loop;
end $$;


-- -----------------------------------------------------------------------------
-- 6. One gateway payment, one order — within a school.
--
-- Per school, not global: settlement already finds an order by school, and
-- the live data has payment ids shared across schools (seeded demo rows), so
-- a global index could never be built. Within a school there are none.
--
-- Created only if the live data already satisfies it: an index build that
-- failed here would stop every migration after it. If duplicates exist they
-- are named in the warning and need looking at by hand.
-- -----------------------------------------------------------------------------
do $$
declare
  v_dupes text;
begin
  select string_agg(provider_payment_id, ', ') into v_dupes
    from (
      select provider_payment_id
        from public.fee_payment_orders
       where provider_payment_id is not null
         and status = 'paid'
       group by school_id, provider, provider_payment_id
      having count(*) > 1
       limit 20
    ) d;

  if v_dupes is null then
    create unique index if not exists fee_payment_orders_paid_payment_uq
      on public.fee_payment_orders (school_id, provider, provider_payment_id)
      where provider_payment_id is not null and status = 'paid';
  else
    raise warning '0683: payment ids receipted on more than one order — index not created: %', v_dupes;
  end if;
end $$;
