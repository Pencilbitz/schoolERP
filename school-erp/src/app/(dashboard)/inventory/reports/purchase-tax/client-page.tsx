'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { 
  RefreshCw, Filter, Search, FileText, Calendar, X, ChevronLeft, ChevronRight, Eye
} from '@/components/icon-set';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';

import type { ReportSheetColumn } from '@/features/reports/report-sheet';
import { createClient } from '@/lib/supabase/client';
import { format } from 'date-fns';

/**
 * What this report comes out as, declared once.
 *
 * The same list drives the printed sheet, the PDF and the workbook — so a
 * column cannot be labelled one thing on paper and another in Excel, and a
 * money column is typed as money in all three.
 */
const EXPORT_COLUMNS: ReportSheetColumn[] = [
    { key: 'purchaseNo', label: 'Purchase No.' },
    { key: 'date', label: 'Date', format: 'date' },
    { key: 'supplier', label: 'Supplier' },
    { key: 'invoiceNo', label: 'Invoice No.' },
    { key: 'store', label: 'Store' },
    { key: 'taxable', label: 'Taxable Amount', format: 'currency', total: true },
    { key: 'cgst', label: 'CGST', format: 'currency', total: true },
    { key: 'sgst', label: 'SGST', format: 'currency', total: true },
    { key: 'igst', label: 'IGST', format: 'currency', total: true },
    { key: 'totalTax', label: 'Total Tax', format: 'currency', total: true },
    { key: 'total', label: 'Total Amount', format: 'currency', total: true },
];

export function PurchaseTaxClient({ schoolName }: { schoolName?: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [data, setData] = useState<any[]>([]);
  
  // Filter Options
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  
  // Active Filters
  const [search, setSearch] = useState('');
  const [activeSupplier, setActiveSupplier] = useState<string>('all');
  const [activeStore, setActiveStore] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const supabase = createClient();

  const fetchOptions = async () => {
    const [
      { data: sData }, 
      { data: stData }
    ] = await Promise.all([
      supabase.from('inventory_suppliers').select('id, name:company_name').order('company_name'),
      supabase.from('inventory_stores').select('id, name').order('name')
    ]);
    if (sData) setSuppliers(sData);
    if (stData) setStores(stData);
  };

  const fetchData = async () => {
    setLoading(true);
    setError(false);
    try {
      let query = supabase
        .from('inventory_purchase_bills')
        .select(`
          id, bill_number, supplier_invoice_number, bill_date,
          subtotal, tax, discount, total, status,
          supplier:inventory_suppliers(id, company_name),
          po:inventory_purchase_orders(id, store_id, inventory_stores(id, name))
        `)
        .order('bill_date', { ascending: false });

      if (activeSupplier !== 'all') query = query.eq('supplier_id', activeSupplier);
      if (dateFrom) query = query.gte('bill_date', dateFrom);
      if (dateTo) query = query.lte('bill_date', `${dateTo}T23:59:59Z`);

      const { data: result, error: fetchError } = await query;
      if (fetchError) throw fetchError;

      let filtered = result || [];
      
      if (search) {
        const s = search.toLowerCase();
        filtered = filtered.filter(row => 
          row.bill_number?.toLowerCase().includes(s) || 
          row.supplier_invoice_number?.toLowerCase().includes(s) || 
          (row.supplier as any)?.company_name?.toLowerCase().includes(s)
        );
      }
      
      if (activeStore !== 'all') {
        filtered = filtered.filter(row => (row.po as any)?.inventory_stores?.id === activeStore);
      }

      setData(filtered);
    } catch (err) {
      console.error(err);
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOptions();
  }, []);

  useEffect(() => {
    fetchData();
  }, [search, activeSupplier, activeStore, dateFrom, dateTo]);

  const activeFilterCount = [
    activeSupplier !== 'all',
    activeStore !== 'all',
    dateFrom !== '',
    dateTo !== ''
  ].filter(Boolean).length;

  const resetFilters = () => {
    setActiveSupplier('all');
    setActiveStore('all');
    setDateFrom('');
    setDateTo('');
    setSearch('');
  };

  const removeFilter = (key: string) => {
    if (key === 'supplier') setActiveSupplier('all');
    if (key === 'store') setActiveStore('all');
    if (key === 'date') { setDateFrom(''); setDateTo(''); }
  };

  // Pagination Logic
  const totalItems = data.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const paginatedData = data.slice((page - 1) * pageSize, page * pageSize);

  /** Every filtered row, flattened to the columns above. */
  const exportRows = useMemo(
    () =>
      data.map((row) => {
      const rowTax = row.tax || 0;
      return {
        purchaseNo: row.bill_number ?? null,
        date: row.bill_date ?? null,
        supplier: row.supplier?.company_name ?? 'Unknown',
        invoiceNo: row.supplier_invoice_number ?? null,
        store: row.po?.inventory_stores?.name ?? null,
        taxable: (row.subtotal || 0) - (row.discount || 0),
        cgst: rowTax / 2,
        sgst: rowTax / 2,
        igst: 0,
        totalTax: rowTax,
        total: row.total || 0,
      };
      }),
    [data],
  );

  // Summary Calcs
  let sumTaxable = 0;
  let sumTax = 0;
  let sumTotal = 0;

  data.forEach(row => {
    sumTaxable += (row.subtotal || 0) - (row.discount || 0);
    sumTax += (row.tax || 0);
    sumTotal += (row.total || 0);
  });
  
  // Simulated CGST / SGST split for the UI since they aren't separated in DB schema
  const sumCGST = sumTax / 2;
  const sumSGST = sumTax / 2;
  const sumIGST = 0;

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val || 0);
  };

  return (
    <div className="flex flex-col h-full w-full bg-slate-50/50">
      {/* 1. PAGE HEADER */}
      <div className="flex-none bg-white border-b px-6 py-4 flex items-center justify-between z-10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl font-semibold text-gray-900 tracking-tight">Purchase Tax Report</h1>
          </div>
          <div className="text-sm text-muted-foreground ml-8 flex items-center gap-2">
            <Link href="/inventory/reports" className="hover:text-gray-900 transition-colors">Reports</Link>
            <span>/</span>
            <Link href="/inventory/reports" className="hover:text-gray-900 transition-colors">Purchase Reports</Link>
            <span>/</span>
            <span className="text-gray-900 font-medium">Purchase Tax Report</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} className="h-9"><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
          {/* PDF, Excel and Print — all three were rendered with no `onClick`
              at all from the day this page was written, so "Export Excel" had
              never produced a file. They carry every row the filters matched,
              not the page on screen: a purchase report exported at 25 rows a
              sheet is not a purchase report. */}
          <ReportExportBar
            pageKey="inventory"
            schoolName={schoolName}
            title="Purchase Tax Report"
            subtitle={`${data.length} row(s)`}
            columns={EXPORT_COLUMNS}
            rows={exportRows}
            filenameBase="purchase-tax-report"
          />
        </div>
      </div>

      {/* 2. REPORT TOOLBAR & ACTIVE FILTERS */}
      <div className="flex-none bg-white border-b px-6 py-4 flex flex-col gap-4 z-10">
        <div className="flex items-center gap-4">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" className="relative h-10 px-4 shadow-sm">
                <Filter className="h-4 w-4 mr-2 text-gray-500" />
                Filters
                {activeFilterCount > 0 && (
                  <span className="ml-2 inline-flex items-center justify-center h-5 w-5 rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                    {activeFilterCount}
                  </span>
                )}
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[540px]">
              <DialogHeader icon={Filter}>
                <DialogTitle>Filters</DialogTitle>
              </DialogHeader>
              <div className="py-4 space-y-6">
                
                {/* Date Group */}
                <div className="space-y-4">
                  <h3 className="text-sm font-medium text-gray-900">Date Range</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-gray-500">From Date</Label>
                      <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="h-10" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-gray-500">To Date</Label>
                      <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="h-10" />
                    </div>
                  </div>
                </div>

                {/* Location & Vendor Group */}
                <div className="space-y-4">
                  <h3 className="text-sm font-medium text-gray-900">Location & Vendor</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-gray-500">Store</Label>
                      <Select value={activeStore} onValueChange={setActiveStore}>
                        <SelectTrigger className="h-10"><SelectValue placeholder="All Stores" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Stores</SelectItem>
                          {stores.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-gray-500">Supplier</Label>
                      <Select value={activeSupplier} onValueChange={setActiveSupplier}>
                        <SelectTrigger className="h-10"><SelectValue placeholder="All Suppliers" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Suppliers</SelectItem>
                          {suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

              </div>
              <DialogFooter>
                <Button variant="ghost" size="sm" className="sm:mr-auto" onClick={resetFilters}>
                  Clear All
                </Button>
                <DialogClose asChild>
                  <Button variant="outline" className="w-full sm:w-auto h-10">Cancel</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button className="w-full sm:w-auto h-10 bg-primary hover:bg-primary/90 text-primary-foreground">
                    Apply Filters
                  </Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <div className="relative flex-1 max-w-lg">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input 
              placeholder="Search purchase, supplier, invoice..." 
              className="pl-10 h-10 bg-gray-50/50 border-gray-200 focus-visible:ring-1 focus-visible:ring-gray-300"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          
          <div className="flex items-center gap-2 text-sm text-gray-600 border border-gray-200 rounded-md px-4 h-10 bg-white shadow-sm">
            <Calendar className="h-4 w-4 text-gray-400" />
            <span className="font-medium">{dateFrom ? format(new Date(dateFrom), 'dd-MMM-yyyy') : 'Any'} &rarr; {dateTo ? format(new Date(dateTo), 'dd-MMM-yyyy') : 'Any'}</span>
          </div>
        </div>

        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {(dateFrom || dateTo) && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-blue-50/80 text-blue-700 hover:bg-blue-100 border border-blue-100 py-1 px-3">
                Date: {dateFrom} to {dateTo}
                <X className="h-3 w-3 cursor-pointer ml-1 text-blue-400 hover:text-blue-700" onClick={() => removeFilter('date')} />
              </Badge>
            )}
            {activeSupplier !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-blue-50/80 text-blue-700 hover:bg-blue-100 border border-blue-100 py-1 px-3">
                Supplier: {suppliers.find(s => s.id === activeSupplier)?.name || 'Unknown'}
                <X className="h-3 w-3 cursor-pointer ml-1 text-blue-400 hover:text-blue-700" onClick={() => removeFilter('supplier')} />
              </Badge>
            )}
            {activeStore !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-blue-50/80 text-blue-700 hover:bg-blue-100 border border-blue-100 py-1 px-3">
                Store: {stores.find(s => s.id === activeStore)?.name || 'Unknown'}
                <X className="h-3 w-3 cursor-pointer ml-1 text-blue-400 hover:text-blue-700" onClick={() => removeFilter('store')} />
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* 3. REPORT SUMMARY & MAIN TABLE */}
      <div className="flex-1 overflow-auto p-6 space-y-6">
        
        {/* SUMMARY CARDS */}
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardContent className="p-5">
              <p className="text-sm text-gray-500 mb-1 font-medium tracking-tight">Taxable Amount</p>
              <div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-24" /> : formatCurrency(sumTaxable)}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardContent className="p-5">
              <p className="text-sm text-gray-500 mb-1 font-medium tracking-tight">CGST</p>
              <div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-20" /> : formatCurrency(sumCGST)}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardContent className="p-5">
              <p className="text-sm text-gray-500 mb-1 font-medium tracking-tight">SGST</p>
              <div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-20" /> : formatCurrency(sumSGST)}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardContent className="p-5">
              <p className="text-sm text-gray-500 mb-1 font-medium tracking-tight">IGST</p>
              <div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-20" /> : formatCurrency(sumIGST)}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-blue-200 bg-blue-50/30">
            <CardContent className="p-5">
              <p className="text-sm text-blue-700 mb-1 font-medium tracking-tight">Total Tax</p>
              <div className="text-xl font-bold text-blue-900">{loading ? <Skeleton className="h-7 w-24" /> : formatCurrency(sumTax)}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-emerald-200 bg-emerald-50/30">
            <CardContent className="p-5">
              <p className="text-sm text-emerald-700 mb-1 font-medium tracking-tight">Purchase Value</p>
              <div className="text-xl font-bold text-emerald-900">{loading ? <Skeleton className="h-7 w-24" /> : formatCurrency(sumTotal)}</div>
            </CardContent>
          </Card>
        </div>

        {/* MAIN DATA TABLE */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-gray-50/80 border-b">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Purchase No.</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Date</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 min-w-[180px]">Supplier</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Invoice No.</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Store</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Taxable Amount</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">CGST</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">SGST</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">IGST</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Total Tax</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Total Amount</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 12 }).map((_, j) => (
                        <TableCell key={j} className="py-4"><Skeleton className="h-4 w-full" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : error ? (
                  <TableRow>
                    <TableCell colSpan={12} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <div className="h-12 w-12 rounded-full bg-rose-50 flex items-center justify-center text-rose-500">
                          <FileText className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-gray-900 font-medium">Unable to Load Report</p>
                          <p className="text-sm text-gray-500 mt-1">We could not load the tax data. Please try again.</p>
                        </div>
                        <div className="flex gap-2 mt-2">
                          <Button variant="outline" onClick={fetchData}>Retry</Button>
                          <Button variant="ghost" onClick={resetFilters}>Reset Filters</Button>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : paginatedData.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={12} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <div className="h-12 w-12 rounded-full bg-gray-50 flex items-center justify-center text-gray-400">
                          <Search className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-gray-900 font-medium">No Records Found</p>
                          <p className="text-sm text-gray-500 mt-1">No tax records match these filters.</p>
                        </div>
                        <div className="flex gap-2 mt-2">
                          <Button variant="outline" onClick={resetFilters}>Clear Filters</Button>
                          <Button variant="ghost" onClick={fetchData}>Refresh</Button>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedData.map((row) => {
                    const taxable = (row.subtotal || 0) - (row.discount || 0);
                    const rowTax = row.tax || 0;
                    const rowTotal = row.total || 0;
                    
                    return (
                      <TableRow key={row.id} className="hover:bg-gray-50/60 transition-colors">
                        <TableCell className="font-medium text-blue-600">{row.bill_number}</TableCell>
                        <TableCell className="whitespace-nowrap text-gray-600">{row.bill_date ? format(new Date(row.bill_date), 'dd MMM yyyy') : '-'}</TableCell>
                        <TableCell className="truncate max-w-[180px] text-gray-900 font-medium">{(row.supplier as any)?.company_name || 'Unknown'}</TableCell>
                        <TableCell className="text-gray-600">{row.supplier_invoice_number || '-'}</TableCell>
                        <TableCell className="text-gray-600">{((row.po as any)?.inventory_stores?.name) || '-'}</TableCell>
                        <TableCell className="text-right text-gray-600">{formatCurrency(taxable)}</TableCell>
                        <TableCell className="text-right text-gray-600">{formatCurrency(rowTax / 2)}</TableCell>
                        <TableCell className="text-right text-gray-600">{formatCurrency(rowTax / 2)}</TableCell>
                        <TableCell className="text-right text-gray-600">{formatCurrency(0)}</TableCell>
                        <TableCell className="text-right text-gray-900 font-medium">{formatCurrency(rowTax)}</TableCell>
                        <TableCell className="text-right font-semibold text-gray-900">{formatCurrency(rowTotal)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-500 hover:text-blue-600" title="View Details" asChild>
                              <Link href={`/inventory/purchase-report/details/${row.id}`}><Eye className="h-4 w-4" /></Link>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
          
          {/* PAGINATION */}
          {!loading && !error && totalItems > 0 && (
            <div className="flex items-center justify-between px-6 py-4 border-t bg-gray-50/50 text-sm">
              <div className="text-gray-500">
                Showing <span className="font-medium text-gray-900">{((page - 1) * pageSize) + 1}–{Math.min(page * pageSize, totalItems)}</span> of <span className="font-medium text-gray-900">{totalItems}</span> records
              </div>
              <div className="flex items-center gap-6">
                <div className="flex items-center gap-2">
                  <span className="text-gray-500">Rows per page:</span>
                  <Select value={pageSize.toString()} onValueChange={(v) => { setPageSize(Number(v)); setPage(1); }}>
                    <SelectTrigger className="h-8 w-16 text-xs bg-white border-gray-200"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="10">10</SelectItem>
                      <SelectItem value="25">25</SelectItem>
                      <SelectItem value="50">50</SelectItem>
                      <SelectItem value="100">100</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="icon" className="h-8 w-8 bg-white border-gray-200" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="px-2 text-gray-600 font-medium min-w-[3rem] text-center">{page} / {totalPages}</span>
                  <Button variant="outline" size="icon" className="h-8 w-8 bg-white border-gray-200" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
        
      </div>
    </div>
  );
}
