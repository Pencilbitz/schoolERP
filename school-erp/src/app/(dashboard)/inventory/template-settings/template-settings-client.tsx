'use client';

import { PageHeader } from '@/components/shared/page-header';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MoreVertical } from '@/components/icon-set';

export function TemplateSettingsClient() {
  return (
    <>
      <PageHeader
        title="Inventory Template Settings"
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Inventory', href: '/settings/inventory' },
          { label: 'Template Settings' },
        ]}
      />

      <div className="space-y-6">
        <Card className="p-6">
          <div className="mb-8 max-w-xs">
            <Label className="mb-2 block text-xs text-muted-foreground">Select Purchase Type</Label>
            <Select defaultValue="sale_receipt">
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sale_receipt">Sale Receipt</SelectItem>
                <SelectItem value="purchase_order">Purchase Order</SelectItem>
                <SelectItem value="grn">GRN / Issue Slip</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="mx-auto w-full max-w-4xl overflow-x-auto bg-gray-50/50 p-4 sm:p-8">
            {/* Template Canvas. A printed page keeps its proportions: on a phone it
                scrolls sideways inside this box instead of widening the page. */}
            <div className="relative mx-auto w-full max-w-3xl min-w-[36rem] bg-white aspect-[1/1.414] border-2 border-dashed border-amber-400 p-12 shadow-sm">
              <div className="flex flex-col items-center justify-center space-y-4">
                <div className="h-16 w-16 bg-amber-500 rounded-full flex items-center justify-center text-white mb-2">
                   {/* Placeholder for Logo */}
                   <span className="text-2xl font-bold">nl</span>
                </div>
                <div className="text-center">
                  <h1 className="font-bold text-lg">Next LearningPlatform</h1>
                  <p className="text-xs text-gray-500 max-w-sm mx-auto mt-1">
                    East Wing, Road No. 2, near Annapurna Studios, Park View Enclave, Banjara Hills, Hyderabad, Telangana 500034
                  </p>
                </div>
              </div>

              <div className="mt-8 mb-6 text-center border-b border-gray-200 pb-4">
                <h2 className="text-sm font-semibold tracking-wider uppercase">Invoice/Receipt</h2>
              </div>

              <div className="grid grid-cols-2 gap-8 text-xs mb-8">
                <div className="space-y-3">
                  <div className="grid grid-cols-[100px_10px_1fr]"><span className="text-gray-500">Sold to</span><span>:</span><span></span></div>
                  <div className="grid grid-cols-[100px_10px_1fr]"><span className="text-gray-500">Admission No</span><span>:</span><span></span></div>
                  <div className="grid grid-cols-[100px_10px_1fr]"><span className="text-gray-500">Class</span><span>:</span><span></span></div>
                </div>
                <div className="space-y-3">
                  <div className="grid grid-cols-[120px_10px_1fr]"><span className="text-gray-500">Invoice/Receipt ID</span><span>:</span><span></span></div>
                  <div className="grid grid-cols-[120px_10px_1fr]"><span className="text-gray-500">Receipt Date</span><span>:</span><span></span></div>
                  <div className="grid grid-cols-[120px_10px_1fr]"><span className="text-gray-500">SaleOrder ID</span><span>:</span><span></span></div>
                  <div className="grid grid-cols-[120px_10px_1fr]"><span className="text-gray-500">Mode of Payment</span><span>:</span><span></span></div>
                  <div className="grid grid-cols-[120px_10px_1fr]"><span className="text-gray-500">Paid Amount</span><span>:</span><span></span></div>
                </div>
              </div>

              <table className="w-full text-xs border border-gray-200 mb-6">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50 text-left text-gray-500 font-medium">
                    <th className="py-2 px-3">Item Code</th>
                    <th className="py-2 px-3">Item Name</th>
                    <th className="py-2 px-3">Qty</th>
                    <th className="py-2 px-3">Unit Price</th>
                    <th className="py-2 px-3">Discount</th>
                    <th className="py-2 px-3">Tax</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-gray-200"><td className="py-6" colSpan={7}></td></tr>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <td colSpan={6} className="py-2 px-3 font-medium">Total</td>
                    <td className="py-2 px-3"></td>
                  </tr>
                  <tr className="border-b border-gray-200">
                    <td colSpan={7} className="py-2 px-3">
                      <span className="font-medium mr-2">Amount in Words:</span>
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={7} className="py-2 px-3 h-16 align-top">
                      <span className="font-medium mr-2">Remarks:</span>
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="absolute bottom-12 left-12 right-12 flex justify-between text-xs text-gray-500">
                <div>
                  <div className="mb-6 flex gap-2"><span>Note:</span><div className="w-48 border-b border-gray-300 border-dashed"></div></div>
                  <div className="flex gap-2"><span></span><div className="w-48 border-b border-gray-300 border-dashed"></div></div>
                </div>
                <div className="space-y-6">
                  <div className="flex gap-2 justify-end"><span className="w-16">Signature</span><div className="w-32 border-b border-gray-300 border-dashed"></div></div>
                  <div className="flex gap-2 justify-end"><span className="w-16">Date</span><div className="w-32 border-b border-gray-300 border-dashed"></div></div>
                </div>
              </div>
            </div>

            {/* Template Footer Action Bar */}
            <div className="mx-auto w-full max-w-3xl min-w-[36rem] bg-[#333333] text-gray-200 flex items-center justify-between px-4 py-2 mt-2 rounded-sm shadow-sm">
              <span className="text-sm font-medium mx-auto relative left-3">Template 1</span>
              <button className="p-1 hover:bg-white/10 rounded-full transition-colors">
                <MoreVertical className="w-4 h-4" />
              </button>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
