'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { 
  RefreshCw, Filter, Search, Download, Printer, FileText, Calendar, MoreVertical, X, ChevronLeft, ChevronRight, Eye
} from '@/components/icon-set';
import { ReportExportBar } from '@/components/shared/report-export-bar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { StatFace } from '@/components/shared/stat-card';

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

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
    { key: 'reqNo', label: 'Req No.' },
    { key: 'requestDate', label: 'Request Date', format: 'date' },
    { key: 'requestedBy', label: 'Requested By' },
    { key: 'store', label: 'Store' },
    { key: 'categories', label: 'Categories' },
    { key: 'items', label: 'Items Requested', format: 'number', total: true },
    { key: 'qty', label: 'Total Qty', format: 'number', total: true },
    { key: 'status', label: 'Status' },
    { key: 'approvedBy', label: 'Approved By' },
];

export function RequisitionClient({ schoolName }: { schoolName?: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [data, setData] = useState<any[]>([]);
  
  // Filter Options
  const [stores, setStores] = useState<any[]>([]);
  
  // Active Filters
  const [search, setSearch] = useState('');
  const [activeStore, setActiveStore] = useState<string>('all');
  const [activeStatus, setActiveStatus] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const supabase = createClient();

  const fetchOptions = async () => {
    const { data: stData } = await supabase.from('inventory_stores').select('id, name').order('name');
    if (stData) setStores(stData);
  };

  const fetchData = async () => {
    setLoading(true);
    setError(false);
    try {
      let query = supabase
        .from('inventory_purchase_requests')
        .select(`
          id, code, requested_by, created_at, status, decided_by,
          store:inventory_stores(id, name),
          items:inventory_purchase_request_items(
            id, quantity, item:inventory_items(id, name, category:inventory_categories(id, name))
          )
        `)
        .order('created_at', { ascending: false });

      if (activeStore !== 'all') query = query.eq('store_id', activeStore);
      if (activeStatus !== 'all') query = query.eq('status', activeStatus as any);
      if (dateFrom) query = query.gte('created_at', dateFrom);
      if (dateTo) query = query.lte('created_at', `${dateTo}T23:59:59Z`);

      const { data: result, error: fetchError } = await query;
      if (fetchError) throw fetchError;

      let filtered = result || [];
      
      if (search) {
        const s = search.toLowerCase();
        filtered = filtered.filter(row => 
          row.code?.toLowerCase().includes(s) || 
          row.requested_by?.toLowerCase().includes(s)
        );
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
  }, [search, activeStore, activeStatus, dateFrom, dateTo]);

  const activeFilterCount = [
    activeStore !== 'all',
    activeStatus !== 'all',
    dateFrom !== '',
    dateTo !== ''
  ].filter(Boolean).length;

  const resetFilters = () => {
    setActiveStore('all');
    setActiveStatus('all');
    setDateFrom('');
    setDateTo('');
    setSearch('');
  };

  const removeFilter = (key: string) => {
    if (key === 'store') setActiveStore('all');
    if (key === 'status') setActiveStatus('all');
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
      let rowQty = 0;
      const categories = new Set<string>();
      itemsArr.forEach((i) => {
        rowQty += i.quantity || 0;
        if (i.item?.category?.name) categories.add(i.item.category.name);
      });
      return {
        reqNo: row.code ?? null,
        requestDate: row.created_at ?? null,
        requestedBy: row.requested_by ?? 'Unknown',
        store: row.store?.name ?? null,
        categories: Array.from(categories).join(', ') || null,
        items: itemsArr.length,
        qty: rowQty,
        status: row.status ?? null,
        approvedBy: row.decided_by ?? null,
      };
      }),
    [data],
  );

  // Summary Calcs
  const countPending = data.filter(r => r.status === 'pending' || r.status === 'draft').length;
  const countApproved = data.filter(r => r.status === 'approved').length;
  const countRejected = data.filter(r => r.status === 'rejected').length;
  const countFulfilled = data.filter(r => r.status === 'fulfilled' || r.status === 'completed').length;

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'completed':
      case 'fulfilled': return <Badge className="bg-success-subtle text-success-strong font-normal">Fulfilled</Badge>;
      case 'approved': return <Badge className="bg-info-subtle text-info-strong font-normal">Approved</Badge>;
      case 'pending': return <Badge className="bg-warning-subtle text-warning-foreground font-normal">Pending</Badge>;
      case 'rejected': return <Badge className="bg-destructive-subtle text-destructive font-normal">Rejected</Badge>;
      case 'draft': return <Badge className="bg-muted text-muted-foreground font-normal">Draft</Badge>;
      default: return <Badge className="bg-muted text-muted-foreground font-normal capitalize">{status || 'Unknown'}</Badge>;
    }
  };

  return (
    <div className="flex flex-col h-full w-full">
      {/* 1. PAGE HEADER */}
      <div className="flex-none rounded-t-2xl border border-card-border bg-paper px-6 py-4 flex flex-wrap items-center justify-between gap-3 z-10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl font-semibold text-foreground tracking-tight">Stock Request Report</h1>
          </div>
          <div className="text-sm text-muted-foreground ml-8 flex items-center gap-2">
            <Link href="/inventory/reports" className="hover:text-foreground transition-colors">Reports</Link>
            <span>/</span>
            <Link href="/inventory/reports" className="hover:text-foreground transition-colors">Purchase Reports</Link>
            <span>/</span>
            <span className="text-foreground font-medium">Stock Request Report</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} className="h-9"><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
          {/* PDF, Excel and Print — all three were rendered with no `onClick`
              at all from the day this page was written, so "Export Excel" had
              never produced a file. They carry every row the filters matched,
              not the page on screen: a purchase report exported at 25 rows a
              sheet is not a purchase report. */}
          <ReportExportBar
            pageKey="inventory"
            schoolName={schoolName}
            title="Stock Request Report"
            subtitle={`${data.length} row(s)`}
            columns={EXPORT_COLUMNS}
            rows={exportRows}
            filenameBase="requisition-report"
          />
        </div>
      </div>

      {/* 2. REPORT TOOLBAR & ACTIVE FILTERS */}
      <div className="flex-none rounded-b-2xl border-x border-b border-card-border bg-paper px-6 py-4 flex flex-col gap-4 z-10 shadow-[var(--card-shadow)]">
        <div className="flex items-center gap-4">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" className="relative h-10 px-4 shadow-sm">
                <Filter className="h-4 w-4 mr-2 text-muted-foreground" />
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
                
                <div className="space-y-4">
                  <h3 className="text-sm font-medium text-foreground">Date Range</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">From Date</Label>
                      <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="h-10" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">To Date</Label>
                      <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="h-10" />
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-sm font-medium text-foreground">Stock request filters</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Store / Location</Label>
                      <Select value={activeStore} onValueChange={setActiveStore}>
                        <SelectTrigger className="h-10"><SelectValue placeholder="All Stores" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Stores</SelectItem>
                          {stores.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Status</Label>
                      <Select value={activeStatus} onValueChange={setActiveStatus}>
                        <SelectTrigger className="h-10"><SelectValue placeholder="All Statuses" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Statuses</SelectItem>
                          <SelectItem value="draft">Draft</SelectItem>
                          <SelectItem value="pending">Pending</SelectItem>
                          <SelectItem value="approved">Approved</SelectItem>
                          <SelectItem value="rejected">Rejected</SelectItem>
                          <SelectItem value="fulfilled">Fulfilled</SelectItem>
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
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input 
              placeholder="Search by request number or person"
              className="pl-10 h-10 border-transparent bg-surface shadow-none focus-visible:bg-card"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          
          <div className="flex items-center gap-2 text-sm text-muted-foreground border border-border rounded-md px-4 h-10 bg-paper shadow-sm">
            <Calendar className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{dateFrom ? format(new Date(dateFrom), 'dd-MMM-yyyy') : 'Any'} &rarr; {dateTo ? format(new Date(dateTo), 'dd-MMM-yyyy') : 'Any'}</span>
          </div>
        </div>

        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {(dateFrom || dateTo) && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-primary-subtle text-primary-strong hover:bg-primary-subtle/80 border border-primary/15 py-1 px-3">
                Date: {dateFrom} to {dateTo}
                <X className="h-3 w-3 cursor-pointer ml-1 text-primary/60 hover:text-primary-strong" onClick={() => removeFilter('date')} />
              </Badge>
            )}
            {activeStore !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-primary-subtle text-primary-strong hover:bg-primary-subtle/80 border border-primary/15 py-1 px-3">
                Store: {stores.find(s => s.id === activeStore)?.name || 'Unknown'}
                <X className="h-3 w-3 cursor-pointer ml-1 text-primary/60 hover:text-primary-strong" onClick={() => removeFilter('store')} />
              </Badge>
            )}
            {activeStatus !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-primary-subtle text-primary-strong hover:bg-primary-subtle/80 border border-primary/15 py-1 px-3">
                Status: {activeStatus.replace('_', ' ')}
                <X className="h-3 w-3 cursor-pointer ml-1 text-primary/60 hover:text-primary-strong" onClick={() => removeFilter('status')} />
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* 3. REPORT SUMMARY & MAIN TABLE */}
      <div className="flex-1 overflow-auto p-6 space-y-6">
        
        {/* SUMMARY CARDS */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <StatFace label="Total Requisitions" value={loading ? <Skeleton className="h-8 w-16" /> : totalItems} />
          <StatFace label="Pending" value={loading ? <Skeleton className="h-8 w-16" /> : countPending} />
          <StatFace label="Approved" value={loading ? <Skeleton className="h-8 w-16" /> : countApproved} tab="bg-info" />
          <StatFace label="Rejected" value={loading ? <Skeleton className="h-8 w-16" /> : countRejected} tab="bg-destructive" />
          <StatFace label="Fulfilled" value={loading ? <Skeleton className="h-8 w-16" /> : countFulfilled} tab="bg-success" />
        </div>

        {/* MAIN DATA TABLE */}
        <div className="flex flex-col overflow-hidden border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Req No.</TableHead>
                  <TableHead>Request Date</TableHead>
                  <TableHead>Requested By</TableHead>
                  <TableHead>Store</TableHead>
                  <TableHead>Categories</TableHead>
                  <TableHead className="text-right">Items Requested</TableHead>
                  <TableHead className="text-right">Total Qty</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                  <TableHead>Approved By</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 10 }).map((_, j) => (
                        <TableCell key={j} className="py-4"><Skeleton className="h-4 w-full" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : error ? (
                  <TableRow>
                    <TableCell colSpan={10} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <div className="h-12 w-12 rounded-full bg-destructive-subtle flex items-center justify-center text-destructive">
                          <FileText className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-foreground font-medium">Unable to Load Report</p>
                          <p className="text-sm text-muted-foreground mt-1">We could not load the stock requests. Try again.</p>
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
                    <TableCell colSpan={10} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <div className="h-12 w-12 rounded-full bg-surface flex items-center justify-center text-muted-foreground">
                          <Search className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-foreground font-medium">No Records Found</p>
                          <p className="text-sm text-muted-foreground mt-1">No stock requests match your filters.</p>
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
                    const itemsArr = (row.items || []) as any[];
                    let rowQty = 0;
                    const catSet = new Set<string>();
                    
                    itemsArr.forEach(i => {
                      rowQty += (i.quantity || 0);
                      if (i.item?.category?.name) catSet.add(i.item.category.name);
                    });

                    const catText = Array.from(catSet).join(', ') || '-';
                    
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="font-medium text-primary-strong">{row.code}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{row.created_at ? format(new Date(row.created_at), 'dd MMM yyyy') : '-'}</TableCell>
                        <TableCell className="text-foreground font-medium">{row.requested_by || 'Unknown'}</TableCell>
                        <TableCell className="text-muted-foreground">{(row.store as any)?.name || '-'}</TableCell>
                        <TableCell className="text-muted-foreground max-w-[150px] truncate" title={catText}>{catText}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{itemsArr.length}</TableCell>
                        <TableCell className="text-right text-foreground font-medium">{rowQty}</TableCell>
                        <TableCell className="text-center">{getStatusBadge(row.status)}</TableCell>
                        <TableCell className="text-muted-foreground truncate max-w-[150px]">{row.decided_by || '-'}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-primary-strong" title="View Details" asChild>
                              <Link href={`/inventory/requisition/${row.id}`}><Eye className="h-4 w-4" /></Link>
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground"><MoreVertical className="h-4 w-4" /></Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-40">
                                <DropdownMenuItem><Printer className="h-4 w-4 mr-2 text-muted-foreground" />Print Req</DropdownMenuItem>
                                <DropdownMenuItem><Download className="h-4 w-4 mr-2 text-muted-foreground" />Download PDF</DropdownMenuItem>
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
            <div className="flex items-center justify-between px-6 py-4 border-t border-border/70 bg-surface/70 text-sm">
              <div className="text-muted-foreground">
                Showing <span className="font-medium text-foreground">{((page - 1) * pageSize) + 1}–{Math.min(page * pageSize, totalItems)}</span> of <span className="font-medium text-foreground">{totalItems}</span> records
              </div>
              <div className="flex items-center gap-6">
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">Rows per page:</span>
                  <Select value={pageSize.toString()} onValueChange={(v) => { setPageSize(Number(v)); setPage(1); }}>
                    <SelectTrigger className="h-8 w-16 text-xs bg-paper border-border"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="10">10</SelectItem>
                      <SelectItem value="25">25</SelectItem>
                      <SelectItem value="50">50</SelectItem>
                      <SelectItem value="100">100</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="outline" size="icon" className="h-8 w-8 bg-paper border-border" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="px-2 text-muted-foreground font-medium min-w-[3rem] text-center">{page} / {totalPages}</span>
                  <Button variant="outline" size="icon" className="h-8 w-8 bg-paper border-border" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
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
