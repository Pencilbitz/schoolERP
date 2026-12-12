-- =============================================================================
-- 0076 — INVENTORY MODULE: ledger vocabulary for receiving and issuing.
--
-- Originally also created the Procurement core (Vendors, Purchase Order, GRN).
-- Superseded by the more complete purchasing schema in 0085/0086 (suppliers,
-- requirements, quotations, purchase orders, GRNs, bills, returns) — those
-- tables are retired here rather than left to collide by name with 0085's own
-- versions of inventory_purchase_orders/inventory_purchase_order_items. All
-- that remains of this migration is what is still needed: teaching the stock
-- ledger two more transaction types (receiving and issuing).
-- =============================================================================

alter table public.inventory_stock_transactions
  drop constraint if exists inventory_stock_transactions_transaction_type_check;
alter table public.inventory_stock_transactions
  add constraint inventory_stock_transactions_transaction_type_check
  check (transaction_type in ('transfer_in', 'transfer_out', 'adjustment', 'grn_in', 'issue'));

notify pgrst, 'reload schema';
