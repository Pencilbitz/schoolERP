-- =============================================================================
-- 0189 - INVENTORY REPORTS VIEWS
-- Creates views for Item Transfers and Stock Audits
--
-- Renumbered from 0182 on 2026-08-28. It shared that number with
-- 0182_transport_extensions.sql; Supabase records a version once, so the
-- transport file marked 0182 applied and this one was never run at all. G12
-- found it: both views were missing from the database. Thirty-one numbers in
-- this directory are duplicated, and every one is another chance for this.
--
-- Two changes were needed before it was safe to apply:
--
--   * `security_invoker = true`, as 0084/0120/0131 already use. Without it a
--     view runs with its owner's rights and RLS on the inventory tables is
--     bypassed entirely — every school would read every other school's
--     transfers and stock through these two views.
--
--   * names resolved from `public.profiles`, not `auth.users`. Under invoker
--     rights the caller has no privilege on the auth schema, so the original
--     join would have failed for everybody except the owner.
--
--   * three columns that do not exist. It selected `i.opening_rate` — the rate
--     lives on `inventory_item_stores`, per item AND store — and
--     `c.parent_id`, but a sub-category is not a self-reference on
--     `inventory_categories`: it is `inventory_items.sub_category_id`, with its
--     own `inventory_sub_categories` table — and `t.requested_by`, where the
--     table records `created_by`. So this migration could never have
--     been applied even had its number been free. The duplicate number hid a
--     file that was broken anyway.
--
-- The same two wrong assumptions are copied into
-- `inventory/reports/[reportId]/page.tsx`, whose Item Transfer query fails
-- against the live database today with
-- `column inventory_categories_3.parent_id does not exist`.
-- =============================================================================

-- View for Item Transfers
CREATE OR REPLACE VIEW public.vw_inventory_item_transfers
WITH (security_invoker = true) AS
SELECT
  t.id,
  t.school_id,
  t.transfer_number,
  t.transfer_date,
  t.from_store_id,
  fs.name AS from_store_name,
  t.to_store_id,
  ts.name AS to_store_name,
  t.status,
  t.created_by AS requested_by,
  p_req.full_name AS requested_by_name,
  t.approved_by,
  p_app.full_name AS approved_by_name,
  i.id AS item_id,
  i.code AS item_code,
  i.name AS item_name,
  c.id AS category_id,
  c.name AS category_name,
  i.sub_category_id,
  ti.quantity,
  i.uom AS unit,
  -- The rate lives on inventory_item_stores, per item AND store — NOT on
  -- inventory_items, which has no opening_rate at all. As originally written
  -- this view selected i.opening_rate and could never have been created; that
  -- is a second reason it was never noticed missing. Valued at the rate of the
  -- store the stock is leaving.
  (ti.quantity * COALESCE(ist.opening_rate, i.purchase_rate, 0)) AS transfer_value
FROM
  public.inventory_transfers t
  JOIN public.inventory_stores fs ON t.from_store_id = fs.id
  JOIN public.inventory_stores ts ON t.to_store_id = ts.id
  JOIN public.inventory_transfer_items ti ON t.id = ti.transfer_id
  JOIN public.inventory_items i ON ti.item_id = i.id
  JOIN public.inventory_categories c ON i.category_id = c.id
  LEFT JOIN public.inventory_item_stores ist
         ON ist.item_id = i.id AND ist.store_id = t.from_store_id
  LEFT JOIN public.profiles p_req ON t.created_by = p_req.id
  LEFT JOIN public.profiles p_app ON t.approved_by = p_app.id;


-- View for Stock Audits
CREATE OR REPLACE VIEW public.vw_inventory_stock_audit
WITH (security_invoker = true) AS
WITH item_adjustments AS (
  SELECT
    a.school_id,
    a.store_id,
    ai.item_id,
    SUM(CASE WHEN a.adjustment_type = 'Damage' THEN ABS(ai.adjustment_quantity) ELSE 0 END) AS damaged_qty,
    SUM(CASE WHEN a.adjustment_type = 'Lost' THEN ABS(ai.adjustment_quantity) ELSE 0 END) AS lost_qty,
    SUM(CASE WHEN a.adjustment_type = 'Donation' THEN ABS(ai.adjustment_quantity) ELSE 0 END) AS donated_qty,
    SUM(CASE WHEN a.adjustment_type = 'Scrapped' THEN ABS(ai.adjustment_quantity) ELSE 0 END) AS scrapped_qty,
    SUM(CASE WHEN a.adjustment_type = 'Counting Difference' THEN ai.adjustment_quantity ELSE 0 END) AS audit_variance,
    MAX(a.adjustment_date) AS last_audit_date
  FROM
    public.inventory_adjustments a
    JOIN public.inventory_adjustment_items ai ON a.id = ai.adjustment_id
  GROUP BY
    a.school_id, a.store_id, ai.item_id
)
SELECT
  s.school_id,
  s.item_id,
  i.code AS item_code,
  i.name AS item_name,
  i.category_id,
  c.name AS category_name,
  i.sub_category_id,
  s.store_id,
  st.name AS store_name,
  s.quantity AS available_stock,
  COALESCE(adj.damaged_qty, 0) AS damaged,
  COALESCE(adj.lost_qty, 0) AS lost,
  COALESCE(adj.donated_qty, 0) AS donated,
  COALESCE(adj.scrapped_qty, 0) AS scrapped,
  COALESCE(adj.audit_variance, 0) AS audit_variance,
  adj.last_audit_date
FROM
  public.inventory_current_stock s
  JOIN public.inventory_items i ON s.item_id = i.id
  JOIN public.inventory_categories c ON i.category_id = c.id
  JOIN public.inventory_stores st ON s.store_id = st.id
  LEFT JOIN item_adjustments adj ON s.school_id = adj.school_id AND s.item_id = adj.item_id AND s.store_id = adj.store_id;

-- ---------------------------------------------------------------------------
-- Verification. A do-block cannot prove RLS holds — it runs as the owner, for
-- whom it never applies — so it asserts the two things it CAN see: that both
-- views exist, and that each one carries security_invoker. The tenancy check
-- itself belongs in a signed-in probe.
-- ---------------------------------------------------------------------------
do $$
declare
  v text;
  missing text[] := '{}';
  leaky   text[] := '{}';
begin
  foreach v in array array['vw_inventory_item_transfers', 'vw_inventory_stock_audit'] loop
    if to_regclass('public.' || v) is null then
      missing := missing || v;
    elsif coalesce((
      select option_value
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace,
           pg_options_to_table(c.reloptions)
      where n.nspname = 'public' and c.relname = v and option_name = 'security_invoker'
    ), 'false') <> 'true' then
      leaky := leaky || v;
    end if;
  end loop;

  if array_length(missing, 1) is not null then
    raise exception '0189: view(s) not created: %', array_to_string(missing, ', ');
  end if;
  if array_length(leaky, 1) is not null then
    raise exception '0189: view(s) without security_invoker, every tenant would read every other: %',
      array_to_string(leaky, ', ');
  end if;
end $$;

-- Apply schema cache reload
notify pgrst, 'reload schema';
