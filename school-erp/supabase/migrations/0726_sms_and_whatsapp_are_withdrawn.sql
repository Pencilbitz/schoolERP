-- 0726 — SMS and WhatsApp are withdrawn, so they are no longer sold.
--
-- The decision (2026-12-18): VisionBitz sends by app notification, the notice
-- board and email. SMS and WhatsApp are gone from every screen, and the send
-- path refuses them. What was still selling them is the rate card: 0620 seeded
-- the `sms` service with `bill_by_default`, so `platform_po_seed_services`
-- copied it onto every new purchase order without anybody choosing it.
--
-- This switches `bill_by_default` off for every service that meters SMS or
-- WhatsApp — matched on the meter, not the code, so a service an operator has
-- renamed is caught too. A new order no longer arrives carrying either.
--
-- ── What this deliberately leaves alone ────────────────────────────────────
--   * `is_active`. `platform_po_service_terms` returns only active services,
--     and the invoice generator reads an order's services through it. Turning
--     these off would stop existing approved orders from invoicing the SMS a
--     school really sent before today, which is billed in arrears. The app
--     refuses to add them to an order or switch them back on instead; turn
--     them off here once the last of those invoices has been raised.
--   * The rows themselves, existing orders' service lines and every invoice.
--     They are a record of what was agreed and charged.
--   * `platform_integrations` and `school_integrations`. The send path refuses
--     these channels whatever they hold; the stored credentials are a separate
--     clean-up.
--
-- No new functions, so no grants. Safe to run twice.

begin;

update public.platform_service_rates
   set bill_by_default = false
 where usage_metric in ('sms', 'whatsapp')
   and bill_by_default;

do $$
declare
  v_orders integer;
begin
  if exists (
    select 1 from public.platform_service_rates
     where usage_metric in ('sms', 'whatsapp')
       and bill_by_default
  ) then
    raise exception '0726: an SMS or WhatsApp service is still billed by default';
  end if;

  select count(distinct pos.purchase_order_id) into v_orders
    from public.platform_purchase_order_services pos
    join public.platform_service_rates sr on sr.code = pos.service_code
   where sr.usage_metric in ('sms', 'whatsapp');

  raise notice '0726: SMS and WhatsApp are no longer added to new orders. % existing order(s) keep their lines.',
    v_orders;
end $$;

commit;
