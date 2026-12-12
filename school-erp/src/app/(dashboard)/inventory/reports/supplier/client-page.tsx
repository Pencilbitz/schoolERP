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
import { Card, CardContent } from '@/components/ui/card';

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
    if (status) return <Badge className="bg-emerald-100 text-emerald-800 font-normal">Active</Badge>;
    return <Badge className="bg-rose-100 text-rose-800 font-normal">Inactive</Badge>;
  };

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val || 0);
  };

  return (
    <div className="flex flex-col h-full w-full bg-slate-50/50">
      {/* 1. PAGE HEADER */}
      <div className="flex-none bg-white border-b px-6 py-4 flex items-center justify-between z-10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl font-semibold text-gray-900 tracking-tight">Supplier Report</h1>
          </div>
          <div className="text-sm text-muted-foreground ml-8 flex items-center gap-2">
            <Link href="/inventory/reports" className="hover:text-gray-900 transition-colors">Reports</Link>
            <span>/</span>
            <Link href="/inventory/reports" className="hover:text-gray-900 transition-colors">Purchase Reports</Link>
            <span>/</span>
            <span className="text-gray-900 font-medium">Supplier Report</span>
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
            title="Supplier Report"
            subtitle={`${data.length} row(s)`}
            columns={EXPORT_COLUMNS}
            rows={exportRows}
            filenameBase="supplier-report"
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

                <div className="space-y-4">
                  <h3 className="text-sm font-medium text-gray-900">Supplier Criteria</h3>
                  <div className="grid grid-cols-1 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-gray-500">Status</Label>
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
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input 
              placeholder="Search supplier name, code, contact..." 
              className="pl-10 h-10 bg-gray-50/50 border-gray-200 focus-visible:ring-1 focus-visible:ring-gray-300"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>

        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {activeStatus !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-blue-50/80 text-blue-700 hover:bg-blue-100 border border-blue-100 py-1 px-3">
                Status: <span className="capitalize">{activeStatus}</span>
                <X className="h-3 w-3 cursor-pointer ml-1 text-blue-400 hover:text-blue-700" onClick={() => removeFilter('status')} />
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* 3. REPORT SUMMARY & MAIN TABLE */}
      <div className="flex-1 overflow-auto p-6 space-y-6">
        
        {/* SUMMARY CARDS */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardContent className="p-5">
              <p className="text-sm text-gray-500 mb-1 font-medium tracking-tight">Total Suppliers</p>
              <div className="text-2xl font-bold text-gray-900">{loading ? <Skeleton className="h-8 w-16" /> : totalItems}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardContent className="p-5">
              <p className="text-sm text-gray-500 mb-1 font-medium tracking-tight">Active Suppliers</p>
              <div className="text-2xl font-bold text-emerald-600">{loading ? <Skeleton className="h-8 w-16" /> : countActive}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-emerald-200 bg-emerald-50/30">
            <CardContent className="p-5">
              <p className="text-sm text-emerald-700 mb-1 font-medium tracking-tight">Total Purchase Value</p>
              <div className="text-2xl font-bold text-emerald-900">{loading ? <Skeleton className="h-8 w-32" /> : formatCurrency(sumPurchases)}</div>
            </CardContent>
          </Card>
          <Card className="shadow-sm border-rose-200 bg-rose-50/30">
            <CardContent className="p-5">
              <p className="text-sm text-rose-700 mb-1 font-medium tracking-tight">Outstanding Amount</p>
              <div className="text-2xl font-bold text-rose-900">{loading ? <Skeleton className="h-8 w-32" /> : formatCurrency(0)}</div>
            </CardContent>
          </Card>
        </div>

        {/* MAIN DATA TABLE */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-gray-50/80 border-b">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Supplier Code</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 min-w-[200px]">Supplier Name</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Contact Person</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Phone</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Email</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Total Purchases</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Returns</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Outstanding</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Last Purchase</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-center">Status</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Actions</TableHead>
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
                        <div className="h-12 w-12 rounded-full bg-rose-50 flex items-center justify-center text-rose-500">
                          <FileText className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-gray-900 font-medium">Unable to Load Report</p>
                          <p className="text-sm text-gray-500 mt-1">We could not load the supplier data. Please try again.</p>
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
                        <div className="h-12 w-12 rounded-full bg-gray-50 flex items-center justify-center text-gray-400">
                          <Search className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-gray-900 font-medium">No Records Found</p>
                          <p className="text-sm text-gray-500 mt-1">No supplier records match these filters.</p>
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
                      <TableRow key={row.id} className="hover:bg-gray-50/60 transition-colors">
                        <TableCell className="font-medium text-blue-600">{row.supplier_reg_no || '-'}</TableCell>
                        <TableCell className="text-gray-900 font-medium truncate max-w-[200px]">{row.company_name}</TableCell>
                        <TableCell className="text-gray-600">{row.contact_person || '-'}</TableCell>
                        <TableCell className="text-gray-600">{row.phone_no || '-'}</TableCell>
                        <TableCell className="text-gray-600 truncate max-w-[150px]">{row.email_id || '-'}</TableCell>
                        <TableCell className="text-right text-gray-900 font-medium">{formatCurrency(rowTotalPurchases)}</TableCell>
                        <TableCell className="text-right text-gray-600">{returns.length}</TableCell>
                        <TableCell className="text-right font-semibold text-rose-600">{formatCurrency(0)}</TableCell>
                        <TableCell className="text-gray-600 whitespace-nowrap">{latestDate ? format(new Date(latestDate), 'dd MMM yyyy') : '-'}</TableCell>
                        <TableCell className="text-center">{getStatusBadge(row.status)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-500 hover:text-blue-600" title="View Details" asChild>
                              <Link href={`/inventory/supplier/${row.id}`}><Eye className="h-4 w-4" /></Link>
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-500"><MoreVertical className="h-4 w-4" /></Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-40">
                                <DropdownMenuItem><FileText className="h-4 w-4 mr-2 text-gray-500" />Purchase History</DropdownMenuItem>
                                <DropdownMenuItem><Download className="h-4 w-4 mr-2 text-gray-500" />Download PDF</DropdownMenuItem>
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
