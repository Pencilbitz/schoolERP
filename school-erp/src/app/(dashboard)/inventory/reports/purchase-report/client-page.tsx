'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { 
  RefreshCw, Printer, Filter, Search, 
  Calendar, MoreVertical, X, FileText, ChevronLeft, ChevronRight, Eye, Edit
} from '@/components/icon-set';
import { format } from 'date-fns';

import { ReportExportBar } from '@/components/shared/report-export-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { 
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow 
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { 
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger 
} from '@/components/ui/dropdown-menu';

import type { ReportSheetColumn } from '@/features/reports/report-sheet';
import { createClient } from '@/lib/supabase/client';
import type { InventoryPurchaseBillStatus } from '@/types/database';

/**
 * What this report comes out as, declared once.
 *
 * The same list drives the printed sheet, the PDF and the workbook — so a
 * column cannot be labelled one thing on paper and another in Excel, and a
 * money column is typed as money in all three.
 */
const EXPORT_COLUMNS: ReportSheetColumn[] = [
    { key: 'purchaseNo', label: 'Purchase No.' },
    { key: 'purchaseDate', label: 'Purchase Date', format: 'date' },
    { key: 'supplier', label: 'Supplier' },
    { key: 'invoiceNo', label: 'Invoice No.' },
    { key: 'store', label: 'Store' },
    { key: 'category', label: 'Category' },
    { key: 'items', label: 'Items', format: 'number', total: true },
    { key: 'qty', label: 'Quantity', format: 'number', total: true },
    { key: 'subtotal', label: 'Subtotal', format: 'currency', total: true },
    { key: 'discount', label: 'Discount', format: 'currency', total: true },
    { key: 'tax', label: 'Tax', format: 'currency', total: true },
    { key: 'total', label: 'Total Amount', format: 'currency', total: true },
    { key: 'payment', label: 'Payment Status' },
];

export function PurchaseReportClient({ schoolName }: { schoolName?: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [data, setData] = useState<any[]>([]);
  
  // Filter Options
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  
  // Active Filters
  const [search, setSearch] = useState('');
  const [activeSupplier, setActiveSupplier] = useState<string>('all');
  const [activeStore, setActiveStore] = useState<string>('all');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [activePurchaseStatus, setActivePurchaseStatus] = useState<string>('all');
  // Typed as the column's own union so `.eq('status', …)` narrows after the
  // `!== 'all'` guard. NOTE: nothing sets this to anything but 'all' — there is
  // no Select bound to it, so the payment-status filter and its badge are
  // unreachable today. Typing it correctly does not make it work; building the
  // control it is missing is a separate change.
  const [activePaymentStatus, setActivePaymentStatus] =
    useState<'all' | InventoryPurchaseBillStatus>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [reportFormat, setReportFormat] = useState('detailed');

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const supabase = createClient();

  const fetchOptions = async () => {
    const [
      { data: sData }, 
      { data: stData },
      { data: catData }
    ] = await Promise.all([
      supabase.from('inventory_suppliers').select('id, name:company_name').order('company_name'),
      supabase.from('inventory_stores').select('id, name').order('name'),
      supabase.from('inventory_categories').select('id, name').order('name')
    ]);
    if (sData) setSuppliers(sData);
    if (stData) setStores(stData);
    if (catData) setCategories(catData);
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
          po:inventory_purchase_orders(id, store_id, status, inventory_stores(id, name)),
          items:inventory_purchase_bill_items(
            id, quantity,
            item:inventory_items(id, name, category:inventory_categories(id, name))
          )
        `)
        .order('bill_date', { ascending: false });

      if (activeSupplier !== 'all') query = query.eq('supplier_id', activeSupplier);
      if (activePaymentStatus !== 'all') query = query.eq('status', activePaymentStatus);
      if (dateFrom) query = query.gte('bill_date', dateFrom);
      if (dateTo) query = query.lte('bill_date', dateTo);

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
      
      if (activePurchaseStatus !== 'all') {
        filtered = filtered.filter(row => (row.po as any)?.status === activePurchaseStatus);
      }
      
      if (activeCategory !== 'all') {
        filtered = filtered.filter(row => {
          // `as unknown as` because `row.items` is an embedded select and
          // database.ts declares `Relationships: []` for every table, so its
          // inferred type is `SelectQueryError<…>` — a branded string, which
          // does not overlap an array. PostgREST returns the rows regardless.
          const items = (row.items || []) as unknown as { item?: { category?: { id?: string } } }[];
          return items.some(i => i.item?.category?.id === activeCategory);
        });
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
  }, [search, activeSupplier, activeStore, activeCategory, activePurchaseStatus, activePaymentStatus, dateFrom, dateTo]);

  const activeFilterCount = [
    activeSupplier !== 'all',
    activeStore !== 'all',
    activeCategory !== 'all',
    activePurchaseStatus !== 'all',
    activePaymentStatus !== 'all',
    dateFrom !== '',
    dateTo !== ''
  ].filter(Boolean).length;

  const resetFilters = () => {
    setActiveSupplier('all');
    setActiveStore('all');
    setActiveCategory('all');
    setActivePurchaseStatus('all');
    setActivePaymentStatus('all');
    setDateFrom('');
    setDateTo('');
    setSearch('');
  };

  const removeFilter = (key: string) => {
    if (key === 'supplier') setActiveSupplier('all');
    if (key === 'store') setActiveStore('all');
    if (key === 'category') setActiveCategory('all');
    if (key === 'purchaseStatus') setActivePurchaseStatus('all');
    if (key === 'paymentStatus') setActivePaymentStatus('all');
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
      const itemsArr = (row.items || []) as {
        quantity?: number;
        returned_quantity?: number;
        unit_price?: number;
        item?: { category?: { name?: string } };
      }[];
      const categories = new Set<string>();
      let sumQty = 0;
      itemsArr.forEach((i) => {
        sumQty += i.quantity || 0;
        if (i.item?.category?.name) categories.add(i.item.category.name);
      });
      return {
        purchaseNo: row.bill_number ?? null,
        purchaseDate: row.bill_date ?? null,
        supplier: row.supplier?.company_name ?? 'Unknown',
        invoiceNo: row.supplier_invoice_number ?? null,
        store: row.po?.inventory_stores?.name ?? null,
        category: Array.from(categories).join(', ') || null,
        items: itemsArr.length,
        qty: sumQty,
        subtotal: row.subtotal ?? null,
        discount: row.discount ?? null,
        tax: row.tax ?? null,
        total: row.total ?? null,
        payment: row.status ?? null,
      };
      }),
    [data],
  );

  // Summary Calcs
  const sumTotal = data.reduce((acc, row) => acc + (row.total || 0), 0);
  const sumTax = data.reduce((acc, row) => acc + (row.tax || 0), 0);
  const sumDiscount = data.reduce((acc, row) => acc + (row.discount || 0), 0);
  const sumItems = data.reduce((acc, row) => acc + (row.items?.length || 0), 0);

  const getPaymentBadge = (status: string) => {
    switch (status) {
      case 'paid': return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 font-normal">Paid</Badge>;
      case 'partially_paid': return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 font-normal">Partial</Badge>;
      case 'pending_payment': return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 font-normal">Pending</Badge>;
      case 'cancelled': return <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100 font-normal">Cancelled</Badge>;
      default: return <Badge className="bg-gray-100 text-gray-800 hover:bg-gray-100 font-normal capitalize">{status || 'Unknown'}</Badge>;
    }
  };

  const getPurchaseBadge = (status: string) => {
    switch (status) {
      case 'completed': return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 font-normal">Completed</Badge>;
      case 'approved': return <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 font-normal">Approved</Badge>;
      case 'pending_approval': return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 font-normal">Pending</Badge>;
      case 'draft': return <Badge className="bg-gray-100 text-gray-800 hover:bg-gray-100 font-normal">Draft</Badge>;
      case 'cancelled': return <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100 font-normal">Cancelled</Badge>;
      default: return <Badge className="bg-gray-100 text-gray-800 hover:bg-gray-100 font-normal capitalize">{status || 'Completed'}</Badge>;
    }
  };

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val || 0);
  };

  return (
    <div className="flex flex-col h-full w-full">
      {/* 1. PAGE HEADER */}
      <div className="flex-none bg-white border-b px-6 py-3 flex items-center justify-between shadow-sm z-10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl font-semibold text-gray-900 tracking-tight">Purchase Report</h1>
          </div>
          <div className="text-xs text-muted-foreground">
            Reports / Purchase Reports / Purchase Report
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData}><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
          {/* PDF, Excel and Print — all three were rendered with no `onClick`
              at all from the day this page was written, so "Export Excel" had
              never produced a file. They carry every row the filters matched,
              not the page on screen: a purchase report exported at 25 rows a
              sheet is not a purchase report. */}
          <ReportExportBar
            pageKey="inventory"
            schoolName={schoolName}
            title="Purchase Report"
            subtitle={`${data.length} row(s)`}
            columns={EXPORT_COLUMNS}
            rows={exportRows}
            filenameBase="purchase-report"
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8"><MoreVertical className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem>Column settings</DropdownMenuItem>
              <DropdownMenuItem>Schedule report</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* 2. REPORT TOOLBAR & ACTIVE FILTERS */}
      <div className="flex-none bg-white border-b px-6 py-3 flex flex-col gap-3 shadow-sm z-10">
        <div className="flex items-center gap-4">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" className="relative h-9">
                <Filter className="h-4 w-4 mr-2 text-gray-500" />
                Filters
                {activeFilterCount > 0 && (
                  <span className="absolute -top-2 -right-2 h-5 w-5 rounded-full bg-primary text-[10px] font-bold text-primary-foreground flex items-center justify-center border-2 border-white">
                    {activeFilterCount}
                  </span>
                )}
              </Button>
            </DialogTrigger>
            <DialogContent className="w-[380px] p-0 shadow-lg border-gray-200">
              <DialogHeader icon={Filter} className="px-4 py-3">
                <DialogTitle>Custom Filters</DialogTitle>
              </DialogHeader>
              <div className="p-4 space-y-5">
                
                <div className="grid grid-cols-2 gap-4">
                  <div className="relative pt-1">
                    <Label className="absolute top-0 left-2 inline-block bg-white px-1 text-[10px] text-gray-500 z-10">From Date *</Label>
                    <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="h-9 text-xs" />
                  </div>
                  <div className="relative pt-1">
                    <Label className="absolute top-0 left-2 inline-block bg-white px-1 text-[10px] text-gray-500 z-10">To Date *</Label>
                    <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="h-9 text-xs" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="relative pt-1">
                    <Label className="absolute top-0 left-2 inline-block bg-white px-1 text-[10px] text-gray-500 z-10">Store *</Label>
                    <Select value={activeStore} onValueChange={setActiveStore}>
                      <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="All" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All</SelectItem>
                        {stores.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="relative pt-1">
                    <Label className="absolute top-0 left-2 inline-block bg-white px-1 text-[10px] text-gray-500 z-10">Supplier *</Label>
                    <Select value={activeSupplier} onValueChange={setActiveSupplier}>
                      <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="All" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All</SelectItem>
                        {suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="relative pt-1">
                  <Label className="absolute top-0 left-2 inline-block bg-white px-1 text-[10px] text-gray-500 z-10">Item Category *</Label>
                  <Select value={activeCategory} onValueChange={setActiveCategory}>
                    <SelectTrigger className="h-9 text-xs w-full"><SelectValue placeholder="All" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All</SelectItem>
                      {categories.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative pt-1 flex-1">
                    <Label className="absolute top-0 left-2 inline-block bg-white px-1 text-[10px] text-gray-500 z-10">Select Format *</Label>
                    <Select value={reportFormat} onValueChange={setReportFormat}>
                      <SelectTrigger className="h-9 text-xs w-2/3"><SelectValue placeholder="Format 1" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="detailed">Format 1</SelectItem>
                        <SelectItem value="summary">Format 2</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="text-gray-400 -ml-16 mt-1 flex-none" title="Select how you want the report structured">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <DialogClose asChild>
                    <Button>
                      Submit
                    </Button>
                  </DialogClose>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input 
              placeholder="Search purchase, supplier, invoice..." 
              className="pl-9 h-9"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          
          <div className="flex items-center gap-2 text-sm text-muted-foreground border rounded-md px-3 h-9 bg-gray-50">
            <Calendar className="h-4 w-4" />
            <span>{dateFrom ? format(new Date(dateFrom), 'dd-MMM-yyyy') : 'Any'} &rarr; {dateTo ? format(new Date(dateTo), 'dd-MMM-yyyy') : 'Any'}</span>
          </div>
        </div>

        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <span className="text-xs text-muted-foreground font-medium mr-1">Active Filters:</span>
            {(dateFrom || dateTo) && (
              <Badge variant="secondary" className="flex items-center gap-1 font-normal bg-blue-50 text-blue-700 hover:bg-blue-100">
                Date: {dateFrom} to {dateTo}
                <X className="h-3 w-3 cursor-pointer ml-1 hover:text-blue-900" onClick={() => removeFilter('date')} />
              </Badge>
            )}
            {activeSupplier !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1 font-normal bg-blue-50 text-blue-700 hover:bg-blue-100">
                Supplier: {suppliers.find(s => s.id === activeSupplier)?.name || 'Unknown'}
                <X className="h-3 w-3 cursor-pointer ml-1 hover:text-blue-900" onClick={() => removeFilter('supplier')} />
              </Badge>
            )}
            {activeStore !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1 font-normal bg-blue-50 text-blue-700 hover:bg-blue-100">
                Store: {stores.find(s => s.id === activeStore)?.name || 'Unknown'}
                <X className="h-3 w-3 cursor-pointer ml-1 hover:text-blue-900" onClick={() => removeFilter('store')} />
              </Badge>
            )}
            {activeCategory !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1 font-normal bg-blue-50 text-blue-700 hover:bg-blue-100">
                Category: {categories.find(c => c.id === activeCategory)?.name || 'Unknown'}
                <X className="h-3 w-3 cursor-pointer ml-1 hover:text-blue-900" onClick={() => removeFilter('category')} />
              </Badge>
            )}
            {activePurchaseStatus !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1 font-normal bg-blue-50 text-blue-700 hover:bg-blue-100">
                Purchase Status: {activePurchaseStatus}
                <X className="h-3 w-3 cursor-pointer ml-1 hover:text-blue-900" onClick={() => removeFilter('purchaseStatus')} />
              </Badge>
            )}
            {activePaymentStatus !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1 font-normal bg-blue-50 text-blue-700 hover:bg-blue-100">
                Payment Status: {activePaymentStatus}
                <X className="h-3 w-3 cursor-pointer ml-1 hover:text-blue-900" onClick={() => removeFilter('paymentStatus')} />
              </Badge>
            )}
            <Button variant="ghost" size="sm" className="h-6 text-xs text-gray-500 hover:text-gray-900 px-2" onClick={resetFilters}>
              Clear all
            </Button>
          </div>
        )}
      </div>

      {/* 3. REPORT SUMMARY & MAIN TABLE */}
      <div className="flex-1 overflow-auto p-6 space-y-6">
        
        {/* SUMMARY CARDS */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <Card className="shadow-sm border-gray-200"><CardContent className="p-4"><p className="text-xs text-muted-foreground mb-1 font-medium">Total Purchases</p><div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-20" /> : formatCurrency(sumTotal)}</div></CardContent></Card>
          <Card className="shadow-sm border-gray-200"><CardContent className="p-4"><p className="text-xs text-muted-foreground mb-1 font-medium">Purchase Count</p><div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-12" /> : totalItems}</div></CardContent></Card>
          <Card className="shadow-sm border-gray-200"><CardContent className="p-4"><p className="text-xs text-muted-foreground mb-1 font-medium">Total Items</p><div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-12" /> : sumItems}</div></CardContent></Card>
          <Card className="shadow-sm border-gray-200"><CardContent className="p-4"><p className="text-xs text-muted-foreground mb-1 font-medium">Total Tax</p><div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-20" /> : formatCurrency(sumTax)}</div></CardContent></Card>
          <Card className="shadow-sm border-gray-200"><CardContent className="p-4"><p className="text-xs text-muted-foreground mb-1 font-medium">Total Discount</p><div className="text-xl font-bold text-gray-900">{loading ? <Skeleton className="h-7 w-20" /> : formatCurrency(sumDiscount)}</div></CardContent></Card>
          <Card className="shadow-sm border-gray-200"><CardContent className="p-4"><p className="text-xs text-muted-foreground mb-1 font-medium">Net Purchase</p><div className="text-xl font-bold text-teal-700">{loading ? <Skeleton className="h-7 w-20" /> : formatCurrency(sumTotal - sumTax)}</div></CardContent></Card>
        </div>

        {/* MAIN DATA TABLE */}
        <div className="bg-white rounded-lg border border-gray-200 shadow-sm overflow-hidden flex flex-col">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-gray-50/80">
                <TableRow>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700">Purchase No.</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700">Purchase Date</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 min-w-[150px]">Supplier</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700">Invoice No.</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700">Store</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700">Category</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 text-right">Items</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 text-right">Quantity</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 text-right">Subtotal</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 text-right">Discount</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 text-right">Tax</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 text-right">Total Amount</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700">Payment Status</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700">Purchase Status</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 15 }).map((_, j) => (
                        <TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : error ? (
                  <TableRow>
                    <TableCell colSpan={15} className="h-48 text-center">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <p className="text-rose-600 font-medium">Unable to Load Purchase Report</p>
                        <p className="text-sm text-gray-500 mb-2">We could not load the purchase data. Please try again.</p>
                        <div className="flex gap-2">
                          <Button variant="outline" size="sm" onClick={fetchData}>Retry</Button>
                          <Button variant="outline" size="sm" onClick={resetFilters}>Reset Filters</Button>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : paginatedData.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={15} className="h-48 text-center">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <p className="text-gray-900 font-medium">No Purchase Records Found</p>
                        <p className="text-sm text-gray-500 mb-2">No purchase transactions match these filters.</p>
                        <div className="flex gap-2">
                          <Button variant="outline" size="sm" onClick={resetFilters}>Clear Filters</Button>
                          <Button variant="outline" size="sm" onClick={fetchData}>Refresh</Button>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedData.map((row) => {
                    const itemsArr = (row.items || []) as any[];
                    const categoriesSet = new Set<string>();
                    let sumQty = 0;
                    itemsArr.forEach(i => {
                      sumQty += (i.quantity || 0);
                      if (i.item?.category?.name) categoriesSet.add(i.item.category.name);
                    });
                    const categoryText = Array.from(categoriesSet).join(', ') || '-';
                    
                    return (
                      <TableRow key={row.id} className="hover:bg-gray-50/50">
                        <TableCell className="font-medium text-blue-600">{row.bill_number}</TableCell>
                        <TableCell className="whitespace-nowrap text-gray-600">{row.bill_date ? format(new Date(row.bill_date), 'dd MMM yyyy') : '-'}</TableCell>
                        <TableCell className="truncate max-w-[200px] text-gray-800">{(row.supplier as any)?.company_name || 'Unknown'}</TableCell>
                        <TableCell className="text-gray-600">{row.supplier_invoice_number || '-'}</TableCell>
                        <TableCell className="text-gray-600">{(row.po as any)?.inventory_stores?.name || '-'}</TableCell>
                        <TableCell className="text-gray-600 max-w-[150px] truncate" title={categoryText}>{categoryText}</TableCell>
                        <TableCell className="text-right text-gray-600">{itemsArr.length}</TableCell>
                        <TableCell className="text-right text-gray-600">{sumQty}</TableCell>
                        <TableCell className="text-right text-gray-600">{formatCurrency(row.subtotal)}</TableCell>
                        <TableCell className="text-right text-gray-600">{formatCurrency(row.discount)}</TableCell>
                        <TableCell className="text-right text-gray-600">{formatCurrency(row.tax)}</TableCell>
                        <TableCell className="text-right font-medium text-gray-900">{formatCurrency(row.total)}</TableCell>
                        <TableCell>{getPaymentBadge(row.status)}</TableCell>
                        <TableCell>{getPurchaseBadge((row.po as any)?.status)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-500 hover:text-blue-600" title="View Details" asChild>
                              <Link href={`/inventory/reports/purchase-report/details/${row.id}`}><Eye className="h-4 w-4" /></Link>
                            </Button>
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-500 hover:text-blue-600" title="Edit Purchase">
                              <Edit className="h-4 w-4" />
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8"><MoreVertical className="h-4 w-4" /></Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem><Printer className="h-4 w-4 mr-2" />Print</DropdownMenuItem>
                                <DropdownMenuItem><FileText className="h-4 w-4 mr-2" />Download PDF</DropdownMenuItem>
                                <DropdownMenuItem>View Supplier</DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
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
            <div className="flex items-center justify-between px-4 py-3 border-t bg-gray-50 text-sm">
              <div className="text-muted-foreground">
                Showing {((page - 1) * pageSize) + 1}–{Math.min(page * pageSize, totalItems)} of {totalItems} purchases
              </div>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">Rows per page:</span>
                  <Select value={pageSize.toString()} onValueChange={(v) => { setPageSize(Number(v)); setPage(1); }}>
                    <SelectTrigger className="h-8 w-16 text-xs bg-white"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="10">10</SelectItem>
                      <SelectItem value="25">25</SelectItem>
                      <SelectItem value="50">50</SelectItem>
                      <SelectItem value="100">100</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="icon" className="h-8 w-8 bg-white" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="px-3 text-gray-700 font-medium">Page {page} of {totalPages}</span>
                  <Button variant="outline" size="icon" className="h-8 w-8 bg-white" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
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
