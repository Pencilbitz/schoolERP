import { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Download, Printer, Edit, Package2, Building2, MapPin, ReceiptText } from '@/components/icon-set';
import { format } from 'date-fns';

import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Purchase Order Details' };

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

export default async function PurchaseOrderDetailPage({ params }: { params: { id: string } }) {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  // No FK metadata is registered for embedded/nested selects in this app's
  // hand-typed Supabase client (every TableDef declares `Relationships: []`)
  // — every other page in the app resolves related rows with separate
  // queries instead, so this follows the same pattern rather than an
  // embedded `.select('*, vendor:...(*)')` the type layer can't verify.
  const { data: po, error } = await supabase
    .from('inventory_purchase_orders')
    .select('*')
    .eq('id', params.id)
    .eq('school_id', session.schoolId)
    .maybeSingle();

  if (error || !po) {
    notFound();
  }

  // Supplier, store and lines are fetched separately rather than embedded: the
  // generated Database type carries no relationships, so a PostgREST embed has
  // no type to resolve against. The rest of Inventory joins in JS the same way.
  const [{ data: supplierRow }, { data: store }, { data: lines }] = await Promise.all([
    supabase.from('inventory_suppliers').select('*').eq('id', po.supplier_id).maybeSingle(),
    supabase.from('inventory_stores').select('name').eq('id', po.store_id).maybeSingle(),
    supabase
      .from('inventory_purchase_order_items')
      .select('*')
      .eq('purchase_order_id', po.id)
      .order('created_at'),
  ]);

  const supplier = supplierRow ? {
    ...supplierRow,
    name: supplierRow.company_name,
    email: supplierRow.email_id,
    phone: supplierRow.phone_no,
    address: supplierRow.head_office_address,
  } : null;

  const itemIds = [...new Set((lines ?? []).map(line => line.item_id))];
  const { data: catalogue } = itemIds.length
    ? await supabase.from('inventory_items').select('id, name, code, uom').in('id', itemIds)
    : { data: [] };
  const itemById = new Map((catalogue ?? []).map(item => [item.id, item]));

  return (
    <div className="flex h-full flex-col bg-[#f8fafc]">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-8 py-6 bg-white border-b border-slate-200 gap-4">
        <div className="flex items-center gap-4">
          <Link href="/purchases/orders" className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50">
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-3 mb-1">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">{po.order_number}</h1>
              <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${getStatusBadgeTone(po.status)}`}>
                {formatStatus(po.status)}
              </span>
            </div>
            <p className="text-sm text-slate-500">
              Created on {format(new Date(po.created_at), 'dd MMM yyyy, p')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {['draft', 'pending'].includes(po.status) && (
            <Button variant="outline" className="gap-2 bg-white text-slate-700">
              <Edit className="h-4 w-4" />
              Edit
            </Button>
          )}
          <Button variant="outline" className="gap-2 bg-white text-slate-700">
            <Download className="h-4 w-4" />
            PDF
          </Button>
          <Button className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white">
            <Printer className="h-4 w-4" />
            Print
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-8">
        <div className="mx-auto max-w-5xl space-y-6">
          
          {/* Top Info Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card className="shadow-sm border-slate-200">
              <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <Building2 className="h-5 w-5 text-indigo-500" />
                  <CardTitle className="text-base">Supplier Information</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="pt-6 text-sm">
                <div className="space-y-4">
                  <div>
                    <h3 className="font-semibold text-slate-900 text-lg mb-1">{supplier?.name}</h3>
                    {supplier?.contact_person && <p className="text-slate-600">Attn: {supplier.contact_person}</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-slate-500 mb-1">Email</p>
                      <p className="font-medium text-slate-800">{supplier?.email || '-'}</p>
                    </div>
                    <div>
                      <p className="text-slate-500 mb-1">Phone</p>
                      <p className="font-medium text-slate-800">{supplier?.phone || '-'}</p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-slate-500 mb-1">Billing Address</p>
                      <p className="font-medium text-slate-800">{supplier?.address || '-'}</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="shadow-sm border-slate-200">
              <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <ReceiptText className="h-5 w-5 text-indigo-500" />
                  <CardTitle className="text-base">Order Information</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="pt-6 text-sm">
                <div className="grid grid-cols-2 gap-y-6 gap-x-4">
                  <div>
                    <p className="text-slate-500 mb-1">Order Date</p>
                    <p className="font-medium text-slate-800">{format(new Date(po.created_at), 'dd MMM yyyy')}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 mb-1">Expected Delivery</p>
                    <p className="font-medium text-slate-800">{po.expected_delivery_date ? format(new Date(po.expected_delivery_date), 'dd MMM yyyy') : '-'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 mb-1">Reference Number</p>
                    <p className="font-medium text-slate-800">{po.reference_number || '-'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500 mb-1">Currency</p>
                    <p className="font-medium text-slate-800">{po.currency || 'INR'}</p>
                  </div>
                  <div className="col-span-2 flex gap-2 pt-2 mt-2 border-t border-slate-100">
                    <MapPin className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-slate-500 mb-1">Delivery Location</p>
                      <p className="font-medium text-slate-800">{store?.name || '-'}</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Items Table */}
          <Card className="shadow-sm border-slate-200">
            <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2">
                <Package2 className="h-5 w-5 text-indigo-500" />
                <CardTitle className="text-base">Line Items</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="font-medium py-3 px-6">Item</th>
                      <th className="font-medium py-3 px-6">SKU/Code</th>
                      <th className="font-medium py-3 px-6 text-right">Qty</th>
                      <th className="font-medium py-3 px-6 text-right">Unit Price</th>
                      <th className="font-medium py-3 px-6 text-right">Tax</th>
                      <th className="font-medium py-3 px-6 text-right">Discount</th>
                      <th className="font-medium py-3 px-6 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines?.map((line) => {
                      const item = itemById.get(line.item_id);
                      return (
                      <tr key={line.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-3 px-6 font-medium text-slate-900">{item?.name}</td>
                        <td className="py-3 px-6 text-slate-600">{item?.code || '-'}</td>
                        <td className="py-3 px-6 text-right tabular-nums">{line.ordered_quantity} {item?.uom}</td>
                        <td className="py-3 px-6 text-right tabular-nums">{(line.unit_price || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}</td>
                        <td className="py-3 px-6 text-right tabular-nums text-slate-600">{line.tax_rate || 0}%</td>
                        <td className="py-3 px-6 text-right tabular-nums text-slate-600">{(line.discount_amount || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}</td>
                        <td className="py-3 px-6 text-right tabular-nums font-medium text-slate-900">{(line.total_price || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* Bottom Section */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="shadow-sm border-slate-200 h-full">
              <CardHeader className="bg-slate-50/50 border-b border-slate-100 pb-4">
                <CardTitle className="text-base">Notes & Terms</CardTitle>
              </CardHeader>
              <CardContent className="pt-6 text-sm">
                <div className="space-y-6">
                  <div>
                    <h4 className="font-medium text-slate-900 mb-2">Notes</h4>
                    <p className="text-slate-600 whitespace-pre-wrap leading-relaxed">{po.notes || 'No additional notes provided.'}</p>
                  </div>
                  <div>
                    <h4 className="font-medium text-slate-900 mb-2">Payment Terms</h4>
                    <p className="text-slate-600 whitespace-pre-wrap leading-relaxed">{po.payment_terms || 'Standard terms apply.'}</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="shadow-sm border-slate-200">
              <CardContent className="p-6 lg:p-8">
                <div className="space-y-4 text-sm">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span className="tabular-nums font-medium">{(po.subtotal || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Discount</span>
                    <span className="tabular-nums font-medium text-red-600">- {(po.discount || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Tax Amount</span>
                    <span className="tabular-nums font-medium">{(po.tax || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Shipping</span>
                    <span className="tabular-nums font-medium">{(po.shipping || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}</span>
                  </div>
                  <div className="pt-4 border-t border-slate-200 flex justify-between items-end">
                    <span className="text-base font-semibold text-slate-900">Grand Total</span>
                    <span className="text-2xl font-bold text-indigo-600 tabular-nums">
                      {(po.total || 0).toLocaleString('en-IN', { style: 'currency', currency: po.currency || 'INR' })}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
          
        </div>
      </div>
    </div>
  );
}
