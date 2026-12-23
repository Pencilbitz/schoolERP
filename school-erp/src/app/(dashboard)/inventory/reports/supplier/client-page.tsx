'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { 
  RefreshCw, Filter, Search, Download, FileText, MoreVertical, X, ChevronLeft, ChevronRight, Eye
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
    { key: 'code', label: 'Supplier Code' },
    { key: 'name', label: 'Supplier Name' },
    { key: 'contact', label: 'Contact Person' },
    { key: 'phone', label: 'Phone' },
    { key: 'email', label: 'Email' },
    { key: 'purchases', label: 'Total Purchases', format: 'currency', total: true },
    { key: 'returns', label: 'Returns', format: 'number', total: true },
    { key: 'outstanding', label: 'Outstanding', format: 'currency', total: true },
    { key: 'lastPurchase', label: 'Last Purchase', format: 'date' },
    { key: 'status', label: 'Status' },
];

export function SupplierClient({ schoolName }: { schoolName?: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [data, setData] = useState<any[]>([]);
  
  // Active Filters
  const [search, setSearch] = useState('');
  const [activeStatus, setActiveStatus] = useState<string>('all');

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const supabase = createClient();

  const fetchData = async () => {
    setLoading(true);
    setError(false);
    try {
      let query = supabase
        .from('inventory_suppliers')
        .select(`
          id, company_name, supplier_reg_no, contact_person, phone_no, email_id, head_office_address, status,
          bills:inventory_purchase_bills(id, total, bill_date),
          returns:inventory_purchase_returns(id)
        `)
        .order('company_name', { ascending: true });

      if (activeStatus !== 'all') {
        query = query.eq('status', activeStatus === 'active');
      }

      const { data: result, error: fetchError } = await query;
      if (fetchError) throw fetchError;

      let filtered = result || [];
      
      if (search) {
        const s = search.toLowerCase();
        filtered = filtered.filter(row => 
          row.company_name?.toLowerCase().includes(s) || 
          row.supplier_reg_no?.toLowerCase().includes(s) ||
          row.contact_person?.toLowerCase().includes(s)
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
    fetchData();
  }, [search, activeStatus]);

  const activeFilterCount = [
    activeStatus !== 'all'
  ].filter(Boolean).length;

  const resetFilters = () => {
    setActiveStatus('all');
    setSearch('');
  };

  const removeFilter = (key: string) => {
    if (key === 'status') setActiveStatus('all');
  };

  // Pagination Logic
  const totalItems = data.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const paginatedData = data.slice((page - 1) * pageSize, page * pageSize);

  /** Every filtered row, flattened to the columns above. */
  const exportRows = useMemo(
    () =>
      data.map((row) => {
      const bills = (row.bills || []) as { total?: number; bill_date?: string | null }[];
      let purchases = 0;
      let latest: string | null = null;
      bills.forEach((b) => {
        purchases += b.total || 0;
        if (b.bill_date && (!latest || new Date(b.bill_date) > new Date(latest))) {
          latest = b.bill_date;
        }
      });
      return {
        code: row.supplier_reg_no ?? null,
        name: row.company_name ?? null,
        contact: row.contact_person ?? null,
        phone: row.phone_no ?? null,
        email: row.email_id ?? null,
        purchases,
        returns: (row.returns || []).length,
        /* The screen shows ₹0 here too: there is no per-supplier open-balance
           figure in the schema yet, and inventing one in the file would be the
           only place in the product that claimed to have it. */
        outstanding: 0,
        lastPurchase: latest,
        status: row.status ? 'Active' : 'Inactive',
      };
      }),
    [data],
  );

  // Summary Calcs
  const countActive = data.filter(r => r.status === true).length;
  let sumPurchases = 0;
  
  data.forEach(row => {
    const bills = row.bills || [];
    bills.forEach((b: any) => sumPurchases += (b.total || 0));
  });

  const getStatusBadge = (status: boolean) => {
    if (status) return <Badge className="bg-success-subtle text-success-strong font-normal">Active</Badge>;
    return <Badge className="bg-destructive-subtle text-destructive font-normal">Inactive</Badge>;
  };

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val || 0);
  };

  return (
    <div className="flex flex-col h-full w-full">
      {/* 1. PAGE HEADER */}
      <div className="flex-none rounded-t-2xl border border-card-border bg-paper px-6 py-4 flex flex-wrap items-center justify-between gap-3 z-10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl font-semibold text-foreground tracking-tight">Supplier Report</h1>
          </div>
          <div className="text-sm text-muted-foreground ml-8 flex items-center gap-2">
            <Link href="/inventory/reports" className="hover:text-foreground transition-colors">Reports</Link>
            <span>/</span>
            <Link href="/inventory/reports" className="hover:text-foreground transition-colors">Purchase Reports</Link>
            <span>/</span>
            <span className="text-foreground font-medium">Supplier Report</span>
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
            title="Supplier Report"
            subtitle={`${data.length} row(s)`}
            columns={EXPORT_COLUMNS}
            rows={exportRows}
            filenameBase="supplier-report"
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
                  <h3 className="text-sm font-medium text-foreground">Supplier Criteria</h3>
                  <div className="grid grid-cols-1 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-muted-foreground">Status</Label>
                      <Select value={activeStatus} onValueChange={setActiveStatus}>
                        <SelectTrigger className="h-10"><SelectValue placeholder="All Statuses" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Statuses</SelectItem>
                          <SelectItem value="active">Active</SelectItem>
                          <SelectItem value="inactive">Inactive</SelectItem>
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
              placeholder="Search supplier name, code, contact..." 
              className="pl-10 h-10 border-transparent bg-surface shadow-none focus-visible:bg-card"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>

        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {activeStatus !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-primary-subtle text-primary-strong hover:bg-primary-subtle/80 border border-primary/15 py-1 px-3">
                Status: <span className="capitalize">{activeStatus}</span>
                <X className="h-3 w-3 cursor-pointer ml-1 text-primary/60 hover:text-primary-strong" onClick={() => removeFilter('status')} />
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* 3. REPORT SUMMARY & MAIN TABLE */}
      <div className="flex-1 overflow-auto p-6 space-y-6">
        
        {/* SUMMARY CARDS */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatFace label="Total Suppliers" value={loading ? <Skeleton className="h-8 w-16" /> : totalItems} />
          <StatFace label="Active Suppliers" value={loading ? <Skeleton className="h-8 w-16" /> : countActive} tab="bg-success" />
          <StatFace label="Total Purchase Value" value={loading ? <Skeleton className="h-8 w-32" /> : formatCurrency(sumPurchases)} tab="bg-success" />
          <StatFace label="Outstanding Amount" value={loading ? <Skeleton className="h-8 w-32" /> : formatCurrency(0)} tab="bg-destructive" />
        </div>

        {/* MAIN DATA TABLE */}
        <div className="flex flex-col overflow-hidden border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Supplier Code</TableHead>
                  <TableHead className="min-w-[200px]">Supplier Name</TableHead>
                  <TableHead>Contact Person</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead className="text-right">Total Purchases</TableHead>
                  <TableHead className="text-right">Returns</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead>Last Purchase</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 11 }).map((_, j) => (
                        <TableCell key={j} className="py-4"><Skeleton className="h-4 w-full" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : error ? (
                  <TableRow>
                    <TableCell colSpan={11} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <div className="h-12 w-12 rounded-full bg-destructive-subtle flex items-center justify-center text-destructive">
                          <FileText className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-foreground font-medium">Unable to Load Report</p>
                          <p className="text-sm text-muted-foreground mt-1">We could not load the supplier data. Please try again.</p>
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
                    <TableCell colSpan={11} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <div className="h-12 w-12 rounded-full bg-surface flex items-center justify-center text-muted-foreground">
                          <Search className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-foreground font-medium">No Records Found</p>
                          <p className="text-sm text-muted-foreground mt-1">No supplier records match these filters.</p>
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
                    const bills = row.bills || [];
                    const returns = row.returns || [];
                    
                    let rowTotalPurchases = 0;
                    let latestDate: string | null = null;
                    
                    bills.forEach((b: any) => {
                      rowTotalPurchases += (b.total || 0);
                      if (b.bill_date) {
                        if (!latestDate || new Date(b.bill_date) > new Date(latestDate)) {
                          latestDate = b.bill_date;
                        }
                      }
                    });
                    
                    return (
                      <TableRow key={row.id}>
                        <TableCell className="font-medium text-primary-strong">{row.supplier_reg_no || '-'}</TableCell>
                        <TableCell className="text-foreground font-medium truncate max-w-[200px]">{row.company_name}</TableCell>
                        <TableCell className="text-muted-foreground">{row.contact_person || '-'}</TableCell>
                        <TableCell className="text-muted-foreground">{row.phone_no || '-'}</TableCell>
                        <TableCell className="text-muted-foreground truncate max-w-[150px]">{row.email_id || '-'}</TableCell>
                        <TableCell className="text-right text-foreground font-medium">{formatCurrency(rowTotalPurchases)}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{returns.length}</TableCell>
                        <TableCell className="text-right font-semibold text-destructive">{formatCurrency(0)}</TableCell>
                        <TableCell className="text-muted-foreground whitespace-nowrap">{latestDate ? format(new Date(latestDate), 'dd MMM yyyy') : '-'}</TableCell>
                        <TableCell className="text-center">{getStatusBadge(row.status)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-primary-strong" title="View Details" asChild>
                              <Link href={`/inventory/supplier/${row.id}`}><Eye className="h-4 w-4" /></Link>
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground"><MoreVertical className="h-4 w-4" /></Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-40">
                                <DropdownMenuItem><FileText className="h-4 w-4 mr-2 text-muted-foreground" />Purchase History</DropdownMenuItem>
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
