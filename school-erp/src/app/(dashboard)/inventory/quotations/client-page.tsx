'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { 
  RefreshCw, Plus, Filter, Search, MoreVertical, X, ChevronLeft, ChevronRight, Eye, Edit, Trash2
} from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';

import { createClient } from '@/lib/supabase/client';
import { format } from 'date-fns';

export function QuotationsClient() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [data, setData] = useState<any[]>([]);
  
  const [suppliers, setSuppliers] = useState<any[]>([]);
  
  const [search, setSearch] = useState('');
  const [activeSupplier, setActiveSupplier] = useState<string>('all');
  const [activeStatus, setActiveStatus] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const supabase = createClient();

  const fetchOptions = async () => {
    const { data: sData } = await supabase.from('inventory_suppliers').select('id, name:company_name').order('company_name');
    if (sData) setSuppliers(sData);
  };

  const fetchData = async () => {
    setLoading(true);
    setError(false);
    try {
      let query = supabase
        .from('inventory_quotations')
        .select(`
          id, quotation_number, valid_until, subtotal, tax, discount, total, status, created_at,
          supplier:inventory_suppliers(id, company_name)
        `)
        .order('created_at', { ascending: false });

      if (activeSupplier !== 'all') query = query.eq('supplier_id', activeSupplier);
      if (activeStatus !== 'all') query = query.eq('status', activeStatus as any);
      if (dateFrom) query = query.gte('created_at', dateFrom);
      if (dateTo) query = query.lte('created_at', `${dateTo}T23:59:59Z`);

      const { data: result, error: fetchError } = await query;
      if (fetchError) throw fetchError;

      let filtered = result || [];
      if (search) {
        const s = search.toLowerCase();
        filtered = filtered.filter(row => 
          row.quotation_number?.toLowerCase().includes(s) || 
          (row.supplier as any)?.company_name?.toLowerCase().includes(s)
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
  }, [search, activeSupplier, activeStatus, dateFrom, dateTo]);

  const activeFilterCount = [
    activeSupplier !== 'all',
    activeStatus !== 'all',
    dateFrom !== '',
    dateTo !== ''
  ].filter(Boolean).length;

  const resetFilters = () => {
    setActiveSupplier('all');
    setActiveStatus('all');
    setDateFrom('');
    setDateTo('');
    setSearch('');
  };

  const removeFilter = (key: string) => {
    if (key === 'supplier') setActiveSupplier('all');
    if (key === 'status') setActiveStatus('all');
    if (key === 'date') { setDateFrom(''); setDateTo(''); }
  };

  const totalItems = data.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const paginatedData = data.slice((page - 1) * pageSize, page * pageSize);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved': return <Badge className="bg-emerald-100 text-emerald-800 font-normal">Approved</Badge>;
      case 'pending': return <Badge className="bg-amber-100 text-amber-800 font-normal">Pending</Badge>;
      case 'rejected': return <Badge className="bg-rose-100 text-rose-800 font-normal">Rejected</Badge>;
      case 'draft': return <Badge className="bg-gray-100 text-gray-800 font-normal">Draft</Badge>;
      default: return <Badge className="bg-gray-100 text-gray-800 font-normal capitalize">{status || 'Unknown'}</Badge>;
    }
  };

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val || 0);
  };

  return (
    <div className="flex flex-col h-full w-full bg-slate-50/50">
      <div className="flex-none bg-white border-b px-6 py-4 flex flex-wrap items-center justify-between gap-3 z-10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl font-semibold text-gray-900 tracking-tight">Quotations</h1>
          </div>
          <div className="text-sm text-muted-foreground flex items-center gap-2">
            <Link href="/inventory" className="hover:text-gray-900 transition-colors">Inventory</Link>
            <span>/</span>
            <span className="text-gray-900 font-medium">Quotations</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} className="h-9"><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
          <Button size="sm" className="h-9" asChild><Link href="/inventory/quotations/new"><Plus className="h-4 w-4 mr-2" />New Quotation</Link></Button>
        </div>
      </div>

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
                <div className="space-y-4">
                  <h3 className="text-sm font-medium text-gray-900">Quotation Criteria</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                    <div className="space-y-1.5">
                      <Label className="text-xs text-gray-500">Status</Label>
                      <Select value={activeStatus} onValueChange={setActiveStatus}>
                        <SelectTrigger className="h-10"><SelectValue placeholder="All Statuses" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Statuses</SelectItem>
                          <SelectItem value="draft">Draft</SelectItem>
                          <SelectItem value="pending">Pending</SelectItem>
                          <SelectItem value="approved">Approved</SelectItem>
                          <SelectItem value="rejected">Rejected</SelectItem>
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
                <DialogClose asChild><Button variant="outline" className="w-full sm:w-auto h-10">Cancel</Button></DialogClose>
                <DialogClose asChild><Button className="w-full sm:w-auto h-10 bg-primary hover:bg-primary/90 text-primary-foreground">Apply Filters</Button></DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <div className="relative flex-1 max-w-lg">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input 
              placeholder="Search quotation number, supplier..." 
              className="pl-10 h-10 bg-gray-50/50 border-gray-200 focus-visible:ring-1 focus-visible:ring-gray-300"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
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
            {activeStatus !== 'all' && (
              <Badge variant="secondary" className="flex items-center gap-1.5 font-medium bg-blue-50/80 text-blue-700 hover:bg-blue-100 border border-blue-100 py-1 px-3">
                Status: <span className="capitalize">{activeStatus}</span>
                <X className="h-3 w-3 cursor-pointer ml-1 text-blue-400 hover:text-blue-700" onClick={() => removeFilter('status')} />
              </Badge>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto p-6 space-y-6">
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-gray-50/80 border-b">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Quotation No.</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Date</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 min-w-[180px]">Supplier</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11">Valid Until</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Subtotal</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Tax</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Total Amount</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-center">Status</TableHead>
                  <TableHead className="whitespace-nowrap font-semibold text-gray-700 h-11 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 9 }).map((_, j) => (
                        <TableCell key={j} className="py-4"><Skeleton className="h-4 w-full" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : error ? (
                  <TableRow>
                    <TableCell colSpan={9} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <p className="text-gray-900 font-medium">Unable to Load Data</p>
                        <Button variant="outline" onClick={fetchData}>Retry</Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : paginatedData.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="h-64 text-center">
                      <div className="flex flex-col items-center justify-center space-y-3">
                        <p className="text-gray-900 font-medium">No Records Found</p>
                        <Button variant="outline" onClick={resetFilters}>Clear Filters</Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedData.map((row) => (
                    <TableRow key={row.id} className="hover:bg-gray-50/60 transition-colors">
                      <TableCell className="font-medium text-blue-600">{row.quotation_number}</TableCell>
                      <TableCell className="whitespace-nowrap text-gray-600">{row.created_at ? format(new Date(row.created_at), 'dd MMM yyyy') : '-'}</TableCell>
                      <TableCell className="text-gray-900 font-medium truncate max-w-[200px]">{(row.supplier as any)?.company_name || 'Unknown'}</TableCell>
                      <TableCell className="text-gray-600 whitespace-nowrap">{row.valid_until ? format(new Date(row.valid_until), 'dd MMM yyyy') : '-'}</TableCell>
                      <TableCell className="text-right text-gray-600">{formatCurrency(row.subtotal)}</TableCell>
                      <TableCell className="text-right text-gray-600">{formatCurrency(row.tax)}</TableCell>
                      <TableCell className="text-right font-semibold text-gray-900">{formatCurrency(row.total)}</TableCell>
                      <TableCell className="text-center">{getStatusBadge(row.status)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-500 hover:text-blue-600" asChild>
                            <Link href={`/inventory/quotations/${row.id}`}><Eye className="h-4 w-4" /></Link>
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-500"><MoreVertical className="h-4 w-4" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-40">
                              <DropdownMenuItem><Edit className="h-4 w-4 mr-2 text-gray-500" />Edit</DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-rose-600"><Trash2 className="h-4 w-4 mr-2" />Delete</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          
          {!loading && !error && totalItems > 0 && (
            <div className="flex items-center justify-between px-6 py-4 border-t bg-gray-50/50 text-sm">
              <div className="text-gray-500">
                Showing <span className="font-medium text-gray-900">{((page - 1) * pageSize) + 1}–{Math.min(page * pageSize, totalItems)}</span> of <span className="font-medium text-gray-900">{totalItems}</span> records
              </div>
              <div className="flex items-center gap-6">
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
