-- =============================================================================
-- 0617 — The partner's month prepares itself
-- =============================================================================
-- 0603 gave each partner an earning per invoice and a payout per month, and
-- left both to a button. That is the right default for APPROVING money and the
-- wrong one for working it out: a commission nobody clicked is a commission
-- nobody is owed, until the partner rings up with their own spreadsheet.
--
-- So the accrual and the draft payout become part of the nightly sweep. What
-- does NOT become automatic is approval and payment — a draft can be looked at,
-- argued with and cancelled; a payment cannot.
--
-- Depends on: 0603.
-- =============================================================================

-- Every partner who has earned something against `p_month` and has no closed
-- payout for it gets a draft, topped up to whatever is currently accrued.
--
-- Skips a month already approved or paid rather than raising: the sweep runs
-- nightly, and the first night after an approval must not fail the whole run
-- for a partner whose paperwork is simply finished.
create or replace function public.build_due_partner_payouts(
  p_month date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_start   date := date_trunc('month', p_month)::date;
  v_end     date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_partner uuid;
  v_status  text;
  v_built   int := 0;
begin
  for v_partner in
    select distinct c.partner_id
      from public.platform_partner_commissions c
      join public.platform_partners pa on pa.id = c.partner_id
     where c.status in ('accrued','payable')
       and c.period_start between v_start and v_end
       and pa.status <> 'ended'
  loop
    select status into v_status
      from public.platform_partner_payouts
     where partner_id = v_partner and period_start = v_start and status <> 'cancelled';

    -- Approved or paid means somebody has already signed this month off.
    if found and v_status <> 'draft' then
      continue;
    end if;

    perform public.build_partner_payout(v_partner, v_start);
    v_built := v_built + 1;
  end loop;

  return v_built;
end $$;

revoke all on function public.build_due_partner_payouts(date) from anon, authenticated;
grant execute on function public.build_due_partner_payouts(date) to service_role;

-- -----------------------------------------------------------------------------
-- On the database's own clock, behind the invoices
-- -----------------------------------------------------------------------------
-- pg_cron owns the schedules here (0477, 0479), and `billing-generate-po-invoices`
-- already runs at 02:20. These follow it rather than racing it: a commission is
-- a share of an invoice, so accruing before the invoices are raised would owe
-- a partner nothing on the one night of the month it matters.
--
-- Fifteen and twenty minutes behind, which is generous — the generator walks
-- every approved order and the accrual walks every issued invoice, and both
-- are idempotent, so a slow night costs a day and never a double payment.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule(
      'partner-accrue-commissions',
      '35 2 * * *',
      $job$select public.accrue_partner_commissions()$job$);

    perform cron.schedule(
      'partner-build-payouts',
      '40 2 * * *',
      $job$select public.build_due_partner_payouts()$job$);
  else
    raise notice '0617: pg_cron absent — partner commissions will only accrue when somebody clicks';
  end if;
end $$;
