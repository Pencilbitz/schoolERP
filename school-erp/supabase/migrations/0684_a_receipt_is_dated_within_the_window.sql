-- =============================================================================
-- 0684: How far back a receipt may be dated — the school's own limit.
--
-- `fee_settings.options.general.backdate_days` (Settings -> Fee Collection ->
-- General, "Most days back a receipt may be dated"). 0 or absent means no
-- limit, which is how every school starts and how the product behaved before
-- this existed. Somebody holding the fees approve permission may go further
-- back, for a genuine correction.
--
-- `recordStudentFee` checks it first, with a sentence the clerk can act on;
-- this is the rule holding for a write that did not come through it. Follows
-- 0683, whose insert guard it extends (future dates are still refused).
-- =============================================================================

create or replace function public.guard_fee_receipt_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_days  int;
begin
  if not public.fee_caller_is_user() then
    return new;
  end if;

  new.receipt_no := null;

  if new.paid_on is null then
    return new;
  end if;

  if new.paid_on > v_today then
    raise exception 'A receipt cannot be dated in the future (%).', new.paid_on
      using errcode = 'check_violation';
  end if;

  select case when jsonb_typeof(fs.options #> '{general,backdate_days}') = 'number'
              then floor((fs.options #>> '{general,backdate_days}')::numeric)::int end
    into v_days
    from public.fee_settings fs
   where fs.school_id = new.school_id
     and fs.academic_session_id is not distinct from new.academic_session_id
   limit 1;

  if coalesce(v_days, 0) > 0
     and new.paid_on < v_today - v_days
     and not public.can_approve_page('fees') then
    raise exception 'This school allows a receipt to be dated at most % day(s) back.', v_days
      using errcode = 'check_violation',
            hint = 'Someone with the fees approve permission can enter an older one.';
  end if;

  return new;
end $$;
