import type { InventoryStockTransactionRow } from '@/types/database';
import type { LedgerRow } from './stock-ledger-table';

/** Joins raw ledger rows against the item/store/profile lookups callers already fetched. */
export function joinLedgerRows(
  transactions: InventoryStockTransactionRow[],
  items: { id: string; code: string; name: string }[],
  stores: { id: string; code: string; name: string }[],
  actors: { id: string; full_name: string | null }[],
): LedgerRow[] {
  const itemById = new Map(items.map((item) => [item.id, item]));
  const storeById = new Map(stores.map((store) => [store.id, store]));
  const actorById = new Map(actors.map((actor) => [actor.id, actor]));

  return transactions.map((transaction) => ({
    id: transaction.id,
    created_at: transaction.created_at,
    item_name: itemById.get(transaction.item_id)?.name ?? 'Unknown item',
    item_code: itemById.get(transaction.item_id)?.code ?? '—',
    store_name: storeById.get(transaction.store_id)?.name ?? 'Unknown store',
    transaction_type: transaction.transaction_type,
    quantity: Number(transaction.quantity),
    reason: transaction.reason,
    actor_name: transaction.created_by ? (actorById.get(transaction.created_by)?.full_name ?? null) : null,
  }));
}
