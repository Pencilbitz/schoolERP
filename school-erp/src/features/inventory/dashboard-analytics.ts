import { createClient } from '@/lib/supabase/server';
import type {
  InventoryPurchaseOrderStatus,
  InventoryStockTransactionType,
  InventoryTransferStatus,
} from '@/types/database';

/**
 * What the inventory dashboard knows beyond `inventory_dashboard()`.
 *
 * The RPC values the shelves: how many items, in how many stores, worth how
 * much, and which lines have fallen to their reorder level. That is a snapshot,
 * and a store keeper's actual question is a rate — *is this moving?* A shelf
 * worth two lakh is reassuring until you notice nothing has come off it since
 * April.
 *
 * So this reads the movement ledger the page used to say did not exist yet. It
 * does: `inventory_stock_transactions` carries a signed quantity per item, per
 * store, per event, written by the GRN, transfer and adjustment paths alike.
 * The panel that promised movements "once Procurement and Transactions land"
 * has been drawing an empty box past the point where both did.
 *
 * ── Quantities are not values, and are never added ──────────────────────────
 * The ledger records quantity, not money — five hundred sheets of paper and
 * five laptops are both "5" in their own units. So everything derived here is
 * counted in *events* and in per-item quantities, never summed into a single
 * cross-item total that would be arithmetic on incompatible units. Money stays
 * with the RPC, which values each line against its own rate.
 */

/** How far back every "recently" figure on the page looks. */
export const WINDOW_DAYS = 30;

/** PostgREST's `max_rows`. A busy term exceeds it, so the ledger is paged. */
const PAGE = 1000;

async function readPaged<Row>(
  read: (from: number, to: number) => PromiseLike<{ data: Row[] | null }>,
  maxPages: number,
): Promise<{ rows: Row[]; capped: boolean }> {
  const rows: Row[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const { data } = await read(page * PAGE, page * PAGE + PAGE - 1);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, capped: false };
  }

  return { rows, capped: true };
}

/** One queue somebody has to work, and where it is worked. */
export interface QueueStat {
  label: string;
  n: number;
  href: string;
  hint: string;
}

export interface InventoryDashboardAnalytics {
  /** Ledger events per day through the window, oldest first. */
  flow: { label: string; inward: number; outward: number }[];
  /** Every ledger event in the window, by what caused it. */
  byType: Partial<Record<InventoryStockTransactionType, number>>;
  /** Ledger events in the window, and how many of them added stock. */
  events: { total: number; inward: number; outward: number };
  /** The stores that moved the most, by event count. */
  activeStores: { name: string; value: number }[];
  /** Purchase orders that are not finished, by status. */
  orders: Partial<Record<InventoryPurchaseOrderStatus, { n: number; value: number }>>;
  /** Value the school has committed to and not yet received. */
  onOrder: number;
  /** Transfers still in flight, by status. */
  transfers: Partial<Record<InventoryTransferStatus, number>>;
  /** Everything waiting on somebody's decision. */
  queues: QueueStat[];
  /** True when the ledger read hit its page cap. */
  capped: boolean;
}

const EMPTY: InventoryDashboardAnalytics = {
  flow: [],
  byType: {},
  events: { total: 0, inward: 0, outward: 0 },
  activeStores: [],
  orders: {},
  onOrder: 0,
  transfers: {},
  queues: [],
  capped: false,
};

export async function loadInventoryDashboardAnalytics(): Promise<InventoryDashboardAnalytics> {
  const supabase = await createClient();
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();

  const [ledger, stores, orders, transfers, requests, issues, grns] = await Promise.all([
    readPaged<{
      transaction_type: InventoryStockTransactionType;
      quantity: number;
      store_id: string;
      created_at: string;
    }>(
      (from, to) =>
        supabase
          .from('inventory_stock_transactions')
          .select('transaction_type, quantity, store_id, created_at')
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .range(from, to),
      4,
    ),
    supabase.from('inventory_stores').select('id, name'),
    supabase.from('inventory_purchase_orders').select('status, total'),
    supabase.from('inventory_transfers').select('status'),
    supabase.from('inventory_purchase_requests').select('status'),
    supabase.from('inventory_issues').select('status'),
    supabase.from('inventory_purchase_grns').select('status'),
  ]);

  const rows = ledger.rows;

  /* ---- The flow ----------------------------------------------------------- */

  // Counted as events rather than summed as quantity: the ledger holds sheets of
  // paper beside laptops, and one number over both is not a number.
  const days = new Map<string, { inward: number; outward: number }>();
  const dayKey = (iso: string) => iso.slice(0, 10);

  for (let i = WINDOW_DAYS - 1; i >= 0; i -= 1) {
    days.set(dayKey(new Date(Date.now() - i * 86_400_000).toISOString()), {
      inward: 0,
      outward: 0,
    });
  }

  const byType: Partial<Record<InventoryStockTransactionType, number>> = {};
  const byStore = new Map<string, number>();
  let inward = 0;
  let outward = 0;

  for (const row of rows) {
    const bucket = days.get(dayKey(row.created_at));
    const adds = row.quantity >= 0;
    if (bucket) {
      if (adds) bucket.inward += 1;
      else bucket.outward += 1;
    }
    if (adds) inward += 1;
    else outward += 1;
    byType[row.transaction_type] = (byType[row.transaction_type] ?? 0) + 1;
    byStore.set(row.store_id, (byStore.get(row.store_id) ?? 0) + 1);
  }

  const flow = [...days.entries()].map(([day, counts]) => ({
    label: new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    }),
    ...counts,
  }));

  const storeName = new Map((stores.data ?? []).map((store) => [store.id, store.name]));
  const activeStores = [...byStore.entries()]
    .map(([id, value]) => ({ name: storeName.get(id) ?? 'Unknown store', value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);

  /* ---- Procurement -------------------------------------------------------- */

  const orderStats: Partial<Record<InventoryPurchaseOrderStatus, { n: number; value: number }>> = {};
  for (const order of orders.data ?? []) {
    const status = order.status as InventoryPurchaseOrderStatus;
    const bucket = orderStats[status] ?? { n: 0, value: 0 };
    bucket.n += 1;
    bucket.value += order.total ?? 0;
    orderStats[status] = bucket;
  }

  // Approved and in progress, but not yet completed or cancelled: money the
  // school has committed and has not received goods against.
  const onOrder =
    (orderStats.approved?.value ?? 0) + (orderStats.in_progress?.value ?? 0);

  const transferStats: Partial<Record<InventoryTransferStatus, number>> = {};
  for (const transfer of transfers.data ?? []) {
    const status = transfer.status as InventoryTransferStatus;
    transferStats[status] = (transferStats[status] ?? 0) + 1;
  }

  const count = <Row extends { status: string }>(
    data: Row[] | null,
    ...statuses: string[]
  ): number => (data ?? []).filter((row) => statuses.includes(row.status)).length;

  const queues: QueueStat[] = [
    {
      label: 'Purchase requests awaiting a decision',
      n: count(requests.data, 'pending'),
      href: '/inventory/purchase-request',
      hint: 'Nothing can be ordered until one is approved',
    },
    {
      label: 'Purchase orders awaiting approval',
      n: orderStats.pending_approval?.n ?? 0,
      href: '/inventory/purchase-orders',
      hint: 'Signed off before the supplier is told',
    },
    {
      label: 'Orders open with a supplier',
      n: (orderStats.approved?.n ?? 0) + (orderStats.in_progress?.n ?? 0),
      href: '/inventory/purchase-orders',
      hint: 'Placed, and not yet fully received',
    },
    {
      label: 'GRNs still in draft',
      n: count(grns.data, 'draft'),
      href: '/inventory/grn',
      hint: 'Goods are in the store but the ledger has not been told',
    },
    {
      label: 'Issues waiting to be processed',
      n: count(issues.data, 'draft', 'pending', 'approved'),
      href: '/inventory/transactions',
      hint: 'Requested by a department and not yet handed over',
    },
    {
      label: 'Transfers in flight',
      n:
        (transferStats.pending ?? 0) +
        (transferStats.approved ?? 0) +
        (transferStats.in_transit ?? 0),
      href: '/inventory/item-transfer',
      hint: 'Left one store and not yet booked into the other',
    },
  ];

  if (
    rows.length === 0 &&
    (orders.data ?? []).length === 0 &&
    queues.every((queue) => queue.n === 0)
  ) {
    return { ...EMPTY, flow, queues };
  }

  return {
    flow,
    byType,
    events: { total: rows.length, inward, outward },
    activeStores,
    orders: orderStats,
    onOrder,
    transfers: transferStats,
    queues,
    capped: ledger.capped,
  };
}
