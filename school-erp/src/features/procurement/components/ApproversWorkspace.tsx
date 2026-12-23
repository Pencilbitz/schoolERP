'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { notifyActionFailure } from '@/components/feedback/notice';
import { Plus, Trash2 } from '@/components/icon-set';
import { AddApproverModal } from './AddApproverModal';
import { deleteApprover } from '../actions';
import { toast } from 'sonner';

export function ApproversWorkspace({ initialData }: { initialData: any[] }) {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [activeApprovalType, setActiveApprovalType] = useState<'issue' | 'purchase_order'>('issue');
  const issueApprovers = initialData.filter(a => a.approval_type === 'issue');
  const poApprovers = initialData.filter(a => a.approval_type === 'purchase_order');

  const handleDelete = async (id: string) => {
    if (!confirm('Delete Approver? Are you sure you want to remove this approver configuration?')) return;
    const result = await deleteApprover(id);
    if (result.ok) {
      toast.success('Approver deleted');
      router.refresh();
    } else {
      notifyActionFailure(result);
    }
  };

  const handleOpenModal = (type: 'issue' | 'purchase_order') => {
    setActiveApprovalType(type);
    setModalOpen(true);
  };

  return (
    <div className="w-full">
      <Tabs defaultValue="issue" className="w-full">
        <div className="border-b px-6 pt-2">
          <TabsList className="no-scrollbar bg-transparent h-12 w-full justify-start gap-6 overflow-x-auto overflow-y-hidden rounded-none p-0 [&>button]:flex-none">
            <TabsTrigger 
              value="issue" 
              className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none data-[state=active]:bg-transparent pb-3 pt-4 px-1 shadow-none"
            >
              Issue Approval
            </TabsTrigger>
            <TabsTrigger 
              value="purchase_order" 
              className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none data-[state=active]:bg-transparent pb-3 pt-4 px-1 shadow-none"
            >
              Purchase Order Approval
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="issue" className="mt-0 p-6 outline-none space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h2 className="text-lg font-medium text-slate-900">Approvers</h2>
              <p className="text-sm text-slate-500">Add people who can approve Inventory request</p>
            </div>
            <Button onClick={() => handleOpenModal('issue')} className="bg-blue-600 hover:bg-blue-700 text-white">
              <Plus className="mr-2 h-4 w-4" /> Create
            </Button>
          </div>

          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader className="bg-slate-50">
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {issueApprovers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="h-32 text-center text-slate-500">
                      No approvers added yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  issueApprovers.map((approver) => (
                    <TableRow key={approver.id}>
                      <TableCell className="font-medium">{approver.user?.full_name ?? 'Unknown user'}</TableCell>
                      <TableCell className="text-slate-500">{approver.user?.email ?? '—'}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="ghost" size="icon" onClick={() => handleDelete(approver.id)}>
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="purchase_order" className="mt-0 p-6 outline-none space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h2 className="text-lg font-medium text-slate-900">Approvers</h2>
              <p className="text-sm text-slate-500">Add people who can approve Purchase Orders</p>
            </div>
            <Button onClick={() => handleOpenModal('purchase_order')} className="bg-blue-600 hover:bg-blue-700 text-white">
              <Plus className="mr-2 h-4 w-4" /> Create
            </Button>
          </div>

          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader className="bg-slate-50">
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Requirement Approval</TableHead>
                  <TableHead>Quotation Approval</TableHead>
                  <TableHead>Approval Range</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {poApprovers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-32 text-center text-slate-500">
                      No approvers added yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  poApprovers.map((approver) => (
                    <TableRow key={approver.id}>
                      <TableCell className="font-medium">{approver.user?.full_name ?? 'Unknown user'}</TableCell>
                      <TableCell>Yes</TableCell>
                      <TableCell>Yes</TableCell>
                      <TableCell>₹{approver.min_amount} - ₹{approver.max_amount}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="ghost" size="icon" onClick={() => handleDelete(approver.id)}>
                          <Trash2 className="h-4 w-4 text-red-500" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>
      <AddApproverModal 
        isOpen={modalOpen} 
        onClose={() => setModalOpen(false)} 
        approvalType={activeApprovalType} 
      />
    </div>
  );
}
