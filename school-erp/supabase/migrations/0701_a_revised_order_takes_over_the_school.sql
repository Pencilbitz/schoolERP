-- 0701 — A revised order takes over the school.
--
-- An approved order's price is frozen (0588's platform_po_terms_frozen), and
-- the only way to change it was close_purchase_order, which also switches the
-- school off and cancels its subscription — the record of a customer leaving.
-- A customer whose rate, billing cycle or minimum is renegotiated is not
-- leaving. The EduOrbiq CRM approves the revision; this moves the school onto
-- the new order without the lights going out.
--
--   supersede_purchase_order(old, new, reason, actor)
--     • both orders on the same application; the old one approved, the new one
--       approved and not yet tagged to a code
--     • the new order must start billing after the last period the old one
--       has already issued an invoice for — the same period is never billed
--       twice (0588's idx_billing_invoices_period would refuse it anyway, at
--       the nightly run, where nobody would read why)
--     • invoices still awaiting approval under the old order are withdrawn
--     • the old order is closed, says what replaced it, and lets go of the
--       school code (one code, one order: idx_platform_po_school_once)
--     • the new order is tagged to the code, and the subscription takes the
--       new order's plan
--
-- An old order not yet tagged to a code (the school's URL is not created yet)
-- is simply closed, and the new order waits for the code instead.

alter table public.platform_purchase_orders
  add column if not exists superseded_by uuid references public.platform_purchase_orders(id) on delete set null;

comment on column public.platform_purchase_orders.superseded_by is
  'The order that replaced this one when its terms were revised (0701). Closed, not cancelled: the school carried on.';

create or replace function public.supersede_purchase_order(
  p_old uuid, p_new uuid, p_reason text, p_actor uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_old      public.platform_purchase_orders;
  v_new      public.platform_purchase_orders;
  v_last_end date;
  v_school   uuid;
begin
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'EO_PO_REVISE_REASON_REQUIRED: say why the order is being revised';
  end if;

  select * into v_old from public.platform_purchase_orders where id = p_old for update;
  if not found then
    raise exception 'EO_PO_MISSING: the order being revised no longer exists';
  end if;
  select * into v_new from public.platform_purchase_orders where id = p_new for update;
  if not found then
    raise exception 'EO_PO_MISSING: the revised order no longer exists';
  end if;

  if v_old.status <> 'approved' then
    raise exception 'EO_PO_NOT_APPROVED: only an approved order can be revised (this one is %)', v_old.status;
  end if;
  if v_new.status <> 'approved' then
    raise exception 'EO_PO_NOT_APPROVED: the revised order must be approved first';
  end if;
  if v_new.school_id is not null then
    raise exception 'EO_PO_ALREADY_TAGGED: the revised order already has a school code';
  end if;
  if v_new.application_id is distinct from v_old.application_id then
    raise exception 'EO_PO_OTHER_SCHOOL: the revised order belongs to a different school';
  end if;

  -- Never bill a period twice: the new terms start after the last period the
  -- old order has issued. Pending ones are withdrawn below, so they do not count.
  select max(period_end) into v_last_end
    from public.billing_invoices
   where purchase_order_id = p_old
     and status not in ('void', 'rejected', 'pending_approval');
  if v_last_end is not null and v_new.first_invoice_on <= v_last_end then
    raise exception 'EO_PO_OVERLAP: the revised order must start billing after %, the end of the last period already invoiced', to_char(v_last_end, 'DD Mon YYYY');
  end if;

  update public.billing_invoices
     set status = 'rejected', rejected_at = now(),
         rejection_reason = 'Purchase order ' || coalesce(v_old.po_number, 'draft')
                            || ' was revised (now ' || coalesce(v_new.po_number, 'a new order') || '): ' || trim(p_reason)
   where purchase_order_id = p_old and status = 'pending_approval';

  v_school := v_old.school_id;

  update public.platform_purchase_orders
     set status = 'closed', closed_at = now(), superseded_by = p_new, school_id = null,
         closure_reason = 'Revised — replaced by ' || coalesce(v_new.po_number, 'a new order') || ': ' || trim(p_reason)
   where id = p_old;

  if v_school is not null then
    update public.platform_purchase_orders set school_id = v_school where id = p_new;
    update public.school_subscriptions
       set plan_id = coalesce(v_new.plan_id, plan_id)
     where school_id = v_school;
  end if;
end $$;

revoke all on function public.supersede_purchase_order(uuid, uuid, text, uuid) from public, authenticated;
grant execute on function public.supersede_purchase_order(uuid, uuid, text, uuid) to service_role;
