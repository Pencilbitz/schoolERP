'use client';

import { useState } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Plus, Search, Pencil, Trash2 } from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { notifyActionFailure } from '@/components/feedback/notice';
import { toggleSupplierStatus, deleteSupplier } from '../actions';
import { toast } from 'sonner';

export function SupplierWorkspace({ 
  initialSuppliers, 
  totalCount, 
  currentPage, 
  pageSize, 
  searchQuery 
}: { 
  initialSuppliers: any[], 
  totalCount: number, 
  currentPage: number, 
  pageSize: number, 
  searchQuery: string 
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  const [search, setSearch] = useState(searchQuery);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams(searchParams);
    params.set('q', search);
    params.set('page', '1');
    router.push(`${pathname}?${params.toString()}`);
  };

  const handleToggleStatus = async (id: string, currentStatus: boolean) => {
    const newStatus = !currentStatus;
    // Optimistic update
    setSuppliers(suppliers.map(s => s.id === id ? { ...s, status: newStatus } : s));
    
    const result = await toggleSupplierStatus(id, newStatus);
    if (!result.ok) {
      // Revert on failure
      setSuppliers(suppliers.map(s => s.id === id ? { ...s, status: currentStatus } : s));
      notifyActionFailure(result);
    } else {
      toast.success('Supplier status updated.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this supplier? This action cannot be undone.')) return;

    const result = await deleteSupplier(id);
    if (result.ok) {
      setSuppliers(suppliers.filter(s => s.id !== id));
      toast.success('Supplier deleted.');
      router.refresh(); // Refresh to update pagination counts
    } else {
      notifyActionFailure(result);
    }
  };

  const totalPages = Math.ceil(totalCount / pageSize);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex justify-between items-center bg-white p-4 rounded-lg border shadow-sm">
        <form onSubmit={handleSearch} className="relative w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
          <Input 
            placeholder="Search suppliers..." 
            className="pl-9" 
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </form>
        <Button asChild>
          <Link href="/inventory/suppliers/create">
            <Plus className="mr-2 h-4 w-4" /> Create
          </Link>
        </Button>
      </div>

      {/* Table */}
      <div className="bg-white rounded-lg border shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-slate-50">
            <TableRow>
              <TableHead>Company Name</TableHead>
              <TableHead>Mobile No.</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Address</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {suppliers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-slate-500">
                  {searchQuery ? "No suppliers found matching your search." : "No suppliers yet. Create your first supplier to get started."}
                </TableCell>
              </TableRow>
            ) : (
              suppliers.map((supplier) => (
                <TableRow key={supplier.id} className="hover:bg-slate-50">
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar className="h-8 w-8">
                        <AvatarFallback className="bg-blue-100 text-blue-700 text-xs">
                          {supplier.company_name.substring(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="font-medium text-slate-900">{supplier.company_name}</div>
                    </div>
                  </TableCell>
                  <TableCell>{supplier.mobile_no || '—'}</TableCell>
                  <TableCell>{supplier.email_id || '—'}</TableCell>
                  <TableCell className="max-w-[200px] truncate" title={supplier.head_office_address}>
                    {supplier.head_office_address}
                  </TableCell>
                  <TableCell>
                    <Switch 
                      checked={supplier.status} 
                      onCheckedChange={() => handleToggleStatus(supplier.id, supplier.status)} 
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-2">
                      <Button variant="ghost" size="icon" asChild>
                        <Link href={`/inventory/suppliers/${supplier.id}/edit`}>
                          <Pencil className="h-4 w-4 text-slate-500" />
                        </Link>
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handleDelete(supplier.id)}>
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        {/* Pagination Controls */}
        {totalCount > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t bg-slate-50/50">
            <div className="text-sm text-slate-500">
              Showing {(currentPage - 1) * pageSize + 1} to {Math.min(currentPage * pageSize, totalCount)} of {totalCount}
            </div>
            <div className="flex items-center space-x-2">
              <Button 
                variant="outline" 
                size="sm" 
                disabled={currentPage <= 1}
                onClick={() => {
                  const params = new URLSearchParams(searchParams);
                  params.set('page', (currentPage - 1).toString());
                  router.push(`${pathname}?${params.toString()}`);
                }}
              >
                Previous
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                disabled={currentPage >= totalPages}
                onClick={() => {
                  const params = new URLSearchParams(searchParams);
                  params.set('page', (currentPage + 1).toString());
                  router.push(`${pathname}?${params.toString()}`);
                }}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
