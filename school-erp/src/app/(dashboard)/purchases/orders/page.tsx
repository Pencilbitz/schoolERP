import type { Metadata } from 'next';
import { Package, Download, FileText, MoreVertical, Plus, Search, Filter, Calendar as CalendarIcon, Hash } from '@/components/icon-set';
import { format } from 'date-fns';
import Link from 'next/link';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { InventoryPurchaseOrderStatus } from '@/types/database';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export const metadata: Metadata = { title: 'Purchase Orders - Purchases' };

/** The statuses 0085 allows on inventory_purchase_orders. */
const PO_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'in_progress',
  'completed',
  'cancelled',
] as const satisfies readonly InventoryPurchaseOrderStatus[];

function isPoStatus(value: string): value is InventoryPurchaseOrderStatus {
  return (PO_STATUSES as readonly string[]).includes(value);
}

function getStatusBadgeTone(status: string) {
  switch (status) {
    case 'draft': return 'bg-gray-100 text-gray-800';
    case 'pending_approval': return 'bg-amber-100 text-amber-800';
    case 'approved': return 'bg-emerald-100 text-emerald-800';
    case 'in_progress': return 'bg-blue-100 text-blue-800';
    case 'completed': return 'bg-emerald-100 text-emerald-800';
    case 'cancelled': return 'bg-red-100 text-red-800';
    default: return 'bg-gray-100 text-gray-800';
  }
}

function formatStatus(status: string) {
  return status.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export default async function PurchaseOrdersPage({
  searchParams,
}: {
  searchParams: { search?: string; status?: string; page?: string };
}) {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  let query = supabase
    .from('inventory_purchase_orders')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('created_at', { ascending: false });

  if (searchParams.search) {
    query = query.ilike('order_number', `%${searchParams.search}%`);
  }
  if (searchParams.status && searchParams.status !== 'all' && isPoStatus(searchParams.status)) {
    query = query.eq('status', searchParams.status);
  }

  const { data: poRows } = await query;

  // No FK metadata is registered for embedded/nested selects in this app's
  // hand-typed Supabase client — resolve supplier/creator names with
  // separate lookups instead, same pattern as the detail page.
  const supplierIds = [...new Set((poRows ?? []).map((po) => po.supplier_id))];
  const creatorIds = [...new Set((poRows ?? []).map((po) => po.created_by).filter((id): id is string => !!id))];
  const [{ data: suppliers }, { data: creators }] = await Promise.all([
    supplierIds.length > 0
      ? supabase.from('inventory_suppliers').select('id, name:company_name').in('id', supplierIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    creatorIds.length > 0
      ? supabase.from('profiles').select('id, name:full_name').in('id', creatorIds)
      : Promise.resolve({ data: [] as { id: string; name: string | null }[] }),
  ]);
  const suppliersById = new Map((suppliers ?? []).map((s) => [s.id, s]));
  const creatorsById = new Map((creators ?? []).map((c) => [c.id, c]));

  const purchaseOrders = (poRows ?? []).map((po) => ({
    ...po,
    po_number: po.order_number,
    vendor: suppliersById.get(po.supplier_id) ?? null,
    created_by_user: po.created_by ? (creatorsById.get(po.created_by) ?? null) : null,
  }));

  // Supplier names come in a second query rather than an embed: the generated
  // Database type carries no relationships, so PostgREST embeds are untypeable
  // here — the rest of this module resolves names the same way.
  const supplierNameById = new Map((suppliers ?? []).map(s => [s.id, s.name]));

  // Calculate stats
  const totalOrders = purchaseOrders.length || 0;
  const pendingOrders = purchaseOrders.filter(po => po.status === 'pending_approval').length || 0;
  const approvedOrders = purchaseOrders.filter(po => po.status === 'approved').length || 0;
  const totalValue = purchaseOrders.reduce((sum, po) => sum + (po.total || 0), 0) || 0;

  return (
    <div className="flex h-full flex-col bg-[#f8fafc] text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-6 sm:px-8 bg-white border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-slate-500 mb-1 text-xs">
            <Link href="/purchases" className="hover:text-slate-900">Purchases</Link>
            <span>/</span>
            <span className="font-medium text-slate-900">Purchase Orders</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Purchase Orders</h1>
          <p className="text-slate-500 mt-1">Create, manage and track purchase orders from suppliers.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" className="gap-2 bg-white">
            <Download className="h-4 w-4" />
            Export
          </Button>
          <Link href="/purchases/orders/new">
            <Button className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white">
              <Plus className="h-4 w-4" />
              Create Purchase Order
            </Button>
          </Link>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-8">
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 2xl:grid-fill-4 gap-4 mb-8">
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-slate-500">Total Orders</CardTitle>
              <Hash className="h-4 w-4 text-slate-400" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-slate-900">{totalOrders}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-slate-500">Pending</CardTitle>
              <CalendarIcon className="h-4 w-4 text-amber-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-amber-600">{pendingOrders}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-slate-500">Approved</CardTitle>
              <FileText className="h-4 w-4 text-emerald-500" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-emerald-600">{approvedOrders}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-slate-500">Total Purchase Value</CardTitle>
              <span className="text-lg font-bold text-indigo-500">₹</span>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-indigo-600">
                {totalValue.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-4 bg-white p-4 rounded-lg border border-slate-200 shadow-sm">
          <div className="relative w-full sm:w-[320px]">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input 
              type="text" 
              placeholder="Search PO number or supplier..." 
              className="pl-9 bg-slate-50 border-slate-200 h-9"
            />
          </div>
          <div className="flex items-center gap-3 w-full sm:w-auto">
            <Button variant="outline" size="sm" className="h-9 gap-2">
              <Filter className="h-4 w-4" />
              All Status
            </Button>
            <Button variant="outline" size="sm" className="h-9 gap-2">
              <CalendarIcon className="h-4 w-4" />
              All Dates
            </Button>
          </div>
        </div>

        {/* Table */}
        <div className="rounded-lg border border-slate-200 bg-white shadow-sm overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-6 py-4 font-medium">PO Number</th>
                <th className="px-6 py-4 font-medium">Supplier</th>
                <th className="px-6 py-4 font-medium">PO Date</th>
                <th className="px-6 py-4 font-medium">Expected Delivery</th>
                <th className="px-6 py-4 font-medium text-right">Amount</th>
                <th className="px-6 py-4 font-medium">Status</th>
                <th className="px-6 py-4 font-medium text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchaseOrders?.length ? purchaseOrders.map((po) => (
                <tr key={po.id} className="hover:bg-slate-50/80 transition-colors group">
                  <td className="px-6 py-4">
                    <Link href={`/purchases/orders/${po.id}`} className="font-medium text-indigo-600 hover:text-indigo-800 hover:underline">
                      {po.order_number}
                    </Link>
                  </td>
                  <td className="px-6 py-4 text-slate-700 font-medium">
                    {supplierNameById.get(po.supplier_id) || 'Unknown Supplier'}
                  </td>
                  <td className="px-6 py-4 text-slate-600">
                    {format(new Date(po.created_at), 'dd MMM yyyy')}
                  </td>
                  <td className="px-6 py-4 text-slate-600">
                    {po.expected_delivery_date ? format(new Date(po.expected_delivery_date), 'dd MMM yyyy') : '-'}
                  </td>
                  <td className="px-6 py-4 text-right font-medium text-slate-900 tabular-nums">
                    {(po.total || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}
                  </td>
                  <td className="px-6 py-4">
                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${getStatusBadgeTone(po.status)}`}>
                      {formatStatus(po.status)}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center justify-center">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" className="h-8 w-8 p-0 text-slate-400 hover:text-slate-900">
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-[180px]">
                          <DropdownMenuItem asChild>
                            <Link href={`/purchases/orders/${po.id}`}>View Details</Link>
                          </DropdownMenuItem>
                          {['draft', 'pending_approval'].includes(po.status) && (
                            <DropdownMenuItem>Edit Purchase Order</DropdownMenuItem>
                          )}
                          <DropdownMenuItem>Download PDF</DropdownMenuItem>

                          {po.status === 'draft' && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-emerald-600">Submit for Approval</DropdownMenuItem>
                            </>
                          )}
                          {po.status === 'pending_approval' && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-emerald-600">Mark as Approved</DropdownMenuItem>
                            </>
                          )}

                          {['draft', 'pending_approval'].includes(po.status) && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-red-600">Delete</DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </td>
                </tr>
              )) : (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center justify-center text-slate-500">
                      <div className="h-12 w-12 rounded-full bg-slate-100 flex items-center justify-center mb-4">
                        <Package className="h-6 w-6 text-slate-400" />
                      </div>
                      <h3 className="text-lg font-medium text-slate-900 mb-1">No Purchase Orders Yet</h3>
                      <p className="text-sm mb-4">Create your first purchase order to start tracking supplier purchases.</p>
                      <Link href="/purchases/orders/new">
                        <Button className="bg-indigo-600 hover:bg-indigo-700 text-white gap-2">
                          <Plus className="h-4 w-4" />
                          Create Purchase Order
                        </Button>
                      </Link>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
