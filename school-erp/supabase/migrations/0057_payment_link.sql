-- =============================================================================
-- 0057 — A payment link a parent can open
--
-- There is no parent portal in this product. Enrolled families have no login,
-- and building one to take a payment would be a module, not a feature. What a
-- school actually does today is send a link — by WhatsApp, by SMS, read out
-- over the phone — and that is what this supports.
--
-- ── What the link is ────────────────────────────────────────────────────────
-- The order's own uuid, and nothing else. Unguessable, single-purpose, and it
-- expires by becoming un-payable rather than by ticking down: once the order is
-- paid, failed or cancelled, this function stops returning it and the page says
-- so.
--
-- ── What it discloses, and what it deliberately does not ────────────────────
-- A stranger who guesses a uuid learns a first name, a class, an amount and the
-- school's name — which is what has to be on the screen for a parent to know
-- they are paying the right bill. It does NOT return the admission number, the
-- phone number, the address, the fee breakdown, or anything about any other
-- child. `select *` would have carried all of those, so every column here is
-- named.
--
-- `key_id` is returned because a browser cannot open a gateway without it: it
-- is the publishable half of the credential pair, designed to be in a web page.
-- `key_secret` and `webhook_secret` are in `secrets` and this function does not
-- read that column at all.
-- =============================================================================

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
    i.config->>'key_id',
    o.status
  from public.fee_payment_orders o
  join public.students s on s.id = o.student_id
  join public.schools sc on sc.id = o.school_id
  left join public.school_integrations i
    on i.school_id = o.school_id and i.kind = 'payment' and i.is_enabled
  where o.id = p_order
    -- Only an order that can still be paid. A paid one must not be payable
    -- twice, and a failed one must be raised again rather than retried into a
    -- row that already carries a reason.
    and o.status = 'created'
    and o.provider_order_id is not null;
end $$;

comment on function public.payment_link(uuid) is
  'What a payment page may show somebody holding the link: a first name, a '
  'class, an amount, and the publishable gateway key. Returns nothing once the '
  'order is no longer payable.';

grant execute on function public.payment_link(uuid) to anon, authenticated;

-- Same trap as 0049: Supabase's default privileges grant execute on new public
-- functions to anon DIRECTLY, so `revoke from public` would not be enough if
-- this were meant to be private. It is meant to be public — stated here so the
-- next reader does not "fix" it.
