-- =============================================================================
-- 0135 — THE PAYMENT LINK FOLLOWS THE ORDER'S OWN GATEWAY.
--
-- ── The break 0130 left behind ─────────────────────────────────────────────
-- `payment_link` (0057) reads the publishable key from `school_integrations`:
--
--     left join public.school_integrations i
--       on i.school_id = o.school_id and i.kind = 'payment' and i.is_enabled
--     … i.config->>'key_id'
--
-- 0130 moved merchant accounts to `payment_gateways` and pointed the whole
-- payment path at the new table, including the settings screen that writes it.
-- Nothing writes `school_integrations` of kind 'payment' any more.
--
-- So for any school configured after 0130 this function returns `key_id = null`,
-- and the parent's page — which refuses to open a checkout without one — says
-- "This school's payment gateway is not ready. Please call the office."
--
-- The order was raised successfully. The gateway is holding it. The money is
-- collectable. The only thing wrong is that the page cannot find the key, and
-- the sentence it shows sends the family to an office that will find nothing
-- wrong when it looks.
--
-- ── Why it reads the ORDER's gateway, not the school's ─────────────────────
-- 0056 already wrote down the principle and this restores it: "a school that
-- switches from Razorpay to Cashfree on Tuesday still has Monday's orders to
-- settle, and asking today's configuration who raised them would answer
-- wrongly." With several accounts live at once that stops being a rare
-- migration case and becomes the ordinary one — the transport account and the
-- tuition account are both current, and only one of them raised this order.
--
-- `o.gateway_id` is null on orders predating 0130, so those fall back to the
-- school's first live account, which is what they were raised through.
--
-- ── Why the checkout payload is stored rather than rebuilt ─────────────────
-- A Razorpay checkout needs a key and an order id. A Cashfree one needs a
-- `payment_session_id` that the gateway mints when the order is raised and that
-- exists nowhere else — it cannot be recomputed later from anything this
-- database holds. `CreatedOrder.checkout` in the adapter contract is already
-- "deliberately opaque" for exactly this reason, so the opaque thing is stored
-- as it is and handed back whole.
--
-- ── What may go in `checkout`, and what must not ───────────────────────────
-- PUBLISHABLE MATERIAL ONLY. Everything in this column is returned by a
-- function granted to `anon` and rendered into a page reachable by anybody
-- holding the link. A key id belongs here; a key secret never does. The adapter
-- decides what goes in, so that rule lives with the adapters too — see the
-- comment on `CreatedOrder.checkout`.
-- =============================================================================

alter table public.fee_payment_orders
  add column if not exists checkout jsonb;

comment on column public.fee_payment_orders.checkout is
  'What the browser needs to open this gateway, exactly as the adapter returned '
  'it. PUBLISHABLE MATERIAL ONLY — this is served to anyone holding the payment '
  'link. A Cashfree payment_session_id cannot be recomputed later, which is why '
  'it is stored rather than rebuilt.';


-- The return type gains two columns, so this cannot be a `create or replace`.
drop function if exists public.payment_link(uuid);

create or replace function public.payment_link(p_order uuid)
returns table (
  order_id      uuid,
  amount        numeric,
  description   text,
  student_name  text,
  class_name    text,
  school_name   text,
  school_logo   text,
  provider      text,
  provider_order_id text,
  key_id        text,
  checkout      jsonb,
  status        text
)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  select
    o.id,
    o.amount,
    o.description,
    -- A first name only. The full name is more than a payment screen needs, and
    -- this page is reachable by anyone holding the link.
    split_part(btrim(s.first_name), ' ', 1),
    s.class_name,
    sc.name,
    sc.logo_url,
    o.provider,
    o.provider_order_id,
    -- The publishable half of the credential pair, from the account that raised
    -- this order. `g.config` never contains a secret; `g.secrets` is not read
    -- by this function at all.
    g.config->>'key_id',
    o.checkout,
    o.status
  from public.fee_payment_orders o
  join public.students s on s.id = o.student_id
  join public.schools sc on sc.id = o.school_id
  left join lateral (
    select gw.config
      from public.payment_gateways gw
     where gw.id = o.gateway_id
     union all
    -- Orders raised before 0130 carry no gateway_id. They were taken through
    -- whatever single account the school had, which is its first live one now.
    select gw.config
      from public.payment_gateways gw
     where o.gateway_id is null
       and gw.school_id = o.school_id
       and gw.is_active
       and gw.archived_at is null
     order by 1
     limit 1
  ) g on true
  where o.id = p_order
    -- Only an order that can still be paid. A paid one must not be payable
    -- twice, and a failed one must be raised again rather than retried into a
    -- row that already carries a reason.
    and o.status = 'created'
    and o.provider_order_id is not null;
end $$;

comment on function public.payment_link(uuid) is
  'What a payment page may show somebody holding the link: a first name, a '
  'class, an amount, the publishable gateway key and the adapter''s own checkout '
  'payload. Reads the gateway that RAISED the order, not the school''s current '
  'one. Returns nothing once the order is no longer payable.';

-- Same trap 0057 and 0049 recorded: Supabase's default privileges grant execute
-- on new public functions to `anon` DIRECTLY, so `revoke from public` would not
-- be enough if this were meant to be private. It is meant to be public — stated
-- again here so the next reader does not "fix" it.
grant execute on function public.payment_link(uuid) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- Verification.
--
-- The bug this migration exists for was a NULL key on a correctly configured
-- school, so that is what is exercised: a gateway in the new table, an order
-- pointing at it, and a link that can actually open a checkout.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_sess    uuid;
  v_class   uuid;
  v_student uuid;
  v_gw      uuid;
  v_order   uuid;
  v_got     record;
begin
  insert into public.schools (name, code) values ('ZZ 0135 probe', 'ZZ0135')
  returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0135', '2020-04-01', '2021-03-31') returning id into v_sess;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_sess, 'X') returning id into v_class;
  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_sess, v_class, 'Asha Kumari', 'active') returning id into v_student;

  insert into public.payment_gateways
    (school_id, name, provider, mode, is_active, config, secrets)
  values (v_school, 'Main', 'razorpay', 'test', true,
          '{"key_id": "rzp_test_0135"}'::jsonb,
          '{"key_secret": "MUST_NOT_LEAK"}'::jsonb)
  returning id into v_gw;

  insert into public.fee_payment_orders
    (school_id, student_id, provider, gateway_id, amount, provider_order_id, checkout)
  values (v_school, v_student, 'razorpay', v_gw, 1500, 'order_0135',
          '{"key": "rzp_test_0135", "order_id": "order_0135"}'::jsonb)
  returning id into v_order;

  select * into v_got from public.payment_link(v_order);

  if v_got.order_id is null then
    raise exception '0135: a payable order returned no link at all';
  end if;
  if v_got.key_id is distinct from 'rzp_test_0135' then
    raise exception '0135: the link carries no publishable key (got %) — the bug is back',
      coalesce(v_got.key_id, '<null>');
  end if;
  if v_got.checkout is null then
    raise exception '0135: the checkout payload was not returned';
  end if;
  if v_got.student_name <> 'Asha' then
    raise exception '0135: the link disclosed more than a first name: %', v_got.student_name;
  end if;

  -- The secret must not be reachable through this function under any column.
  if v_got::text like '%MUST_NOT_LEAK%' then
    raise exception '0135: the payment link leaked a gateway secret';
  end if;

  -- A settled order stops being payable.
  update public.fee_payment_orders set status = 'paid' where id = v_order;
  if exists (select 1 from public.payment_link(v_order)) then
    raise exception '0135: a paid order is still payable';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
