'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Search } from '@/components/icon-set';
import { approverSchema, ApproverInput } from '../schema';
import { saveApprover, fetchUsers } from '../actions';
import { Checkbox } from '@/components/ui/checkbox';
import { notifyActionFailure } from '@/components/feedback/notice';

interface AddApproverModalProps {
  isOpen: boolean;
  onClose: () => void;
  approvalType: 'issue' | 'purchase_order' | 'quotation' | 'requirement';
}

export function AddApproverModal({ isOpen, onClose, approvalType }: AddApproverModalProps) {
  const router = useRouter();
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { control, handleSubmit, watch, setValue, reset, formState: { errors } } = useForm<ApproverInput>({
    resolver: zodResolver(approverSchema),
    defaultValues: {
      approval_type: approvalType,
      user_id: '',
      department_id: null,
      min_amount: 0,
      max_amount: 0,
    }
  });

  const selectedUserId = watch('user_id');

  useEffect(() => {
    if (isOpen) {
      loadUsers();
      reset({
        approval_type: approvalType,
        user_id: '',
        department_id: null,
        min_amount: 0,
        max_amount: 0,
      });
    }
  }, [isOpen, approvalType, reset]);

  const loadUsers = async () => {
    setLoading(true);
    const result = await fetchUsers();
    if (result.ok) {
      setUsers(result.data);
    } else {
      notifyActionFailure(result);
    }
    setLoading(false);
  };

  const filteredUsers = users.filter(u =>
    u.name.toLowerCase().includes(search.toLowerCase()) ||
    u.email.toLowerCase().includes(search.toLowerCase())
  );

  const onSubmit = async (data: ApproverInput) => {
    if (!data.user_id) {
      toast.error('Please select an employee.');
      return;
    }
    
    setIsSubmitting(true);
    try {
      const result = await saveApprover(data);
      if (result.ok) {
        toast.success('Approver added.');
        onClose();
        router.refresh();
      } else {
        notifyActionFailure(result);
      }
    } catch (err) {
      toast.error('An unexpected error occurred');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add New Approver</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 pt-4">
          
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
            <Input
              placeholder="Search by name or email"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="border rounded-md max-h-60 overflow-y-auto">
            <Table>
              <TableHeader className="sticky top-0 bg-slate-50 z-10">
                <TableRow>
                  <TableHead className="w-12"></TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={4} className="text-center py-8 text-slate-500">Loading...</TableCell></TableRow>
                ) : filteredUsers.length === 0 ? (
                  <TableRow><TableCell colSpan={4} className="text-center py-8 text-slate-500">No users found.</TableCell></TableRow>
                ) : (
                  filteredUsers.map((user) => (
                    <TableRow
                      key={user.id}
                      className={`cursor-pointer ${selectedUserId === user.id ? 'bg-blue-50/50' : ''}`}
                      onClick={() => setValue('user_id', user.id, { shouldValidate: true })}
                    >
                      <TableCell>
                        <Checkbox
                          checked={selectedUserId === user.id}
                          onCheckedChange={() => setValue('user_id', user.id, { shouldValidate: true })}
                        />
                      </TableCell>
                      <TableCell className="font-medium">{user.name}</TableCell>
                      <TableCell>{user.email}</TableCell>
                      <TableCell className="capitalize">{user.role}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          {errors.user_id && <p className="text-sm text-red-500">{errors.user_id.message}</p>}

          {approvalType === 'purchase_order' && (
            <div className="space-y-4 pt-4 border-t">
              <h3 className="text-sm font-semibold text-slate-900">Approval Range</h3>
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label>Minimum Amount (₹)</Label>
                  <Controller
                    name="min_amount"
                    control={control}
                    render={({ field }) => <Input type="number" {...field} value={typeof field.value === 'number' ? field.value : ''} onChange={e => field.onChange(e.target.value ? Number(e.target.value) : null)} />}
                  />
                  {errors.min_amount && <p className="text-sm text-red-500">{errors.min_amount.message}</p>}
                </div>
                <div className="space-y-2">
                  <Label>Maximum Amount (₹)</Label>
                  <Controller
                    name="max_amount"
                    control={control}
                    render={({ field }) => <Input type="number" {...field} value={typeof field.value === 'number' ? field.value : ''} onChange={e => field.onChange(e.target.value ? Number(e.target.value) : null)} />}
                  />
                  {errors.max_amount && <p className="text-sm text-red-500">{errors.max_amount.message}</p>}
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-6">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white" disabled={!selectedUserId || isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Add Approver'}
            </Button>
          </div>

        </form>
      </DialogContent>
    </Dialog>
  );
}
