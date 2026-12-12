-- 0339 — the family can see the online payments they made
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- `/parent/fees` draws two registers, challans and receipts, and a Pay button.
-- Between the tap and the receipt there is a THIRD thing — the payment order —
-- and the portal had no window onto it at all. So a family that opened a
-- checkout and closed it, or whose card was declined, or whose bank has taken
-- the money but whose webhook has not landed yet, saw a page that looked
-- exactly as it did before they paid. The commonest support call a school gets
-- about online fees is "I paid and it is not showing", and the portal had no
-- answer to it because the row that holds the answer was unreadable.
--
-- ── Why a definer function and not a policy ────────────────────────────────
-- `fee_payment_orders` is staff furniture: it carries the gateway id, the bank
-- account, the linked account a transfer was split to, the raw last webhook
-- event and the failure reason the provider gave. A parent has business with
-- exactly six of those columns and none of the rest, and opening the table with
-- a policy would hand them the row. So this returns a projection, and applies
-- the same three gates every other `my_child_*` function applies:
--
--   1. the child is one this login may see (`iam.guardian_student_ids()`),
--   2. the login's school may show fees to families (`can_access('parent_fees')`),
--   3. the row belongs to the caller's school.
--
-- `failure_reason` IS returned, deliberately: "your bank declined the card" is
-- the single most useful sentence on the page, and withholding it only sends the
-- family to the office to be told the same thing.
--
-- The gateway's own order id comes back too. It is not a secret — the checkout
-- shows it to the payer — and it is what a bank statement is reconciled against
-- when a family says the money left their account.

create or replace function public.my_child_payment_orders(p_student_id uuid)
returns table (
  id                uuid,
  amount            numeric,
  convenience_fee   numeric,
  status            text,
  description       text,
  provider          text,
  provider_order_id text,
  failure_reason    text,
  created_at        timestamptz,
  settled_at        timestamptz,
  receipt_id        uuid,
  receipt_no        text
)
language sql stable security definer set search_path = '' as $$
  select o.id, o.amount, o.convenience_fee, o.status, o.description,
         o.provider, o.provider_order_id, o.failure_reason,
         o.created_at, o.settled_at, o.receipt_id, r.receipt_no
    from public.fee_payment_orders o
    -- The receipt the money became, where it became one. `deleted_at` is how a
    -- receipt is withdrawn, and naming a voided receipt number beside a paid
    -- order would be the portal vouching for a document the school has torn up.
    left join public.fee_receipts r
           on r.id = o.receipt_id and r.deleted_at is null
   where o.student_id = p_student_id
     and o.school_id = (select public.current_school_id())
     and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
     and (select public.can_access('parent_fees', false))
   order by o.created_at desc
$$;

comment on function public.my_child_payment_orders(uuid) is
  'One child''s online payment attempts, for the parent portal. Definer because '
  'fee_payment_orders is staff furniture — this returns the six columns a family '
  'has business with and leaves the gateway id, bank account, linked account and '
  'raw webhook event behind. Gated on guardianship AND the parent_fees grant.';

grant execute on function public.my_child_payment_orders(uuid) to authenticated;
