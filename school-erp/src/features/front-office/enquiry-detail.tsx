'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Loader2,
  PackageCheck,
  UserCheck,
} from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EnquiryStatusBadge } from '@/features/front-office/status';
import {
  assignEnquiry,
  collectCourier,
  escalateEnquiry,
  updateEnquiryStatus,
} from '@/features/front-office/actions';
import {
  ENQUIRY_STATUS_TRANSITIONS,
  ENQUIRY_TYPE_LABELS,
} from '@/features/front-office/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatDateTime } from '@/lib/format';
import type { FrontOfficeEnquiryStatus } from '@/types/database';

export interface EnquiryDetailProps {
  enquiry: {
    id: string;
    enquiry_no: string;
    type: string;
    enquirer_name: string;
    contact: string | null;
    details: string | null;
    assigned_to: string | null;
    status: FrontOfficeEnquiryStatus;
    sla_due_at: string | null;
    courier_item: string | null;
    courier_received_from: string | null;
    courier_addressed_to: string | null;
    courier_collected_by: string | null;
    courier_collected_at: string | null;
    created_at: string;
    updated_at: string;
  };
  assignedStaffName: string | null;
  staffOptions: { id: string; full_name: string | null }[];
  canEdit: boolean;
}

export function EnquiryDetail({
  enquiry,
  assignedStaffName,
  staffOptions,
  canEdit,
}: EnquiryDetailProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [courierDialogOpen, setCourierDialogOpen] = useState(false);
  const [collectorName, setCollectorName] = useState('');

  const nextStatuses = ENQUIRY_STATUS_TRANSITIONS[enquiry.status] ?? [];
  const isSlaBreached =
    enquiry.sla_due_at &&
    new Date(enquiry.sla_due_at) < new Date() &&
    (enquiry.status === 'new' || enquiry.status === 'in_progress');

  const handleStatusUpdate = (newStatus: FrontOfficeEnquiryStatus) => {
    startTransition(async () => {
      const result = await updateEnquiryStatus({ id: enquiry.id, status: newStatus });
      const res = toastResult(result, `Enquiry status updated to ${newStatus.replace('_', ' ')}.`);
      if (res !== undefined) router.refresh();
    });
  };

  const handleAssign = (staffId: string) => {
    startTransition(async () => {
      const result = await assignEnquiry({ id: enquiry.id, assigned_to: staffId });
      const res = toastResult(result, 'Enquiry assigned successfully.');
      if (res !== undefined) router.refresh();
    });
  };

  const handleEscalate = () => {
    startTransition(async () => {
      const result = await escalateEnquiry(enquiry.id);
      const res = toastResult(result, 'Enquiry escalated to admin & staff.');
      if (res !== undefined) router.refresh();
    });
  };

  const handleCollectCourier = () => {
    if (!collectorName.trim()) return;
    startTransition(async () => {
      const result = await collectCourier({
        id: enquiry.id,
        courier_collected_by: collectorName.trim(),
      });
      const res = toastResult(result, 'Courier parcel marked as collected.');
      if (res !== undefined) {
        setCourierDialogOpen(false);
        router.refresh();
      }
    });
  };

  return (
    <div className="grid gap-6 md:grid-cols-3">
      <div className="md:col-span-2 space-y-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-xl font-bold">{enquiry.enquiry_no}</CardTitle>
              <div className="text-sm text-muted-foreground mt-1">
                Category: {ENQUIRY_TYPE_LABELS[enquiry.type as keyof typeof ENQUIRY_TYPE_LABELS] ?? enquiry.type}
              </div>
            </div>
            <EnquiryStatusBadge status={enquiry.status} />
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="text-xs font-semibold text-muted-foreground uppercase">Enquirer Name</div>
                <div className="font-medium text-base">{enquiry.enquirer_name}</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-muted-foreground uppercase">Contact Number</div>
                <div className="font-medium text-base">{enquiry.contact || '—'}</div>
              </div>
            </div>

            {enquiry.details && (
              <div className="pt-4 border-t">
                <div className="text-xs font-semibold text-muted-foreground uppercase mb-1">Details</div>
                <div className="text-sm whitespace-pre-wrap rounded-lg bg-muted/40 p-3">
                  {enquiry.details}
                </div>
              </div>
            )}

            {enquiry.type === 'courier' && (
              <div className="pt-4 border-t space-y-3">
                <div className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1.5">
                  <PackageCheck className="size-4 text-primary-strong" />
                  Courier / Parcel Details
                </div>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-muted-foreground">Item:</span>{' '}
                    <span className="font-medium">{enquiry.courier_item || '—'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Received From:</span>{' '}
                    <span className="font-medium">{enquiry.courier_received_from || '—'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Addressed To:</span>{' '}
                    <span className="font-medium">{enquiry.courier_addressed_to || '—'}</span>
                  </div>
                  {enquiry.courier_collected_by && (
                    <div>
                      <span className="text-muted-foreground">Collected By:</span>{' '}
                      <span className="font-medium text-success">{enquiry.courier_collected_by}</span>
                    </div>
                  )}
                </div>
                {enquiry.courier_collected_at && (
                  <div className="text-xs text-muted-foreground">
                    Collected on {formatDateTime(enquiry.courier_collected_at)}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-4 pt-4 border-t text-sm">
              <div>
                <div className="text-xs font-semibold text-muted-foreground uppercase">Logged On</div>
                <div className="tabular-nums">{formatDateTime(enquiry.created_at)}</div>
              </div>
              <div>
                <div className="text-xs font-semibold text-muted-foreground uppercase">SLA Due Date</div>
                <div className="flex items-center gap-2 tabular-nums">
                  {enquiry.sla_due_at ? formatDateTime(enquiry.sla_due_at) : '—'}
                  {isSlaBreached && (
                    <Badge variant="destructive" className="text-[10px] py-0 px-1.5">
                      SLA Breached
                    </Badge>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
          <CardFooter className="flex flex-wrap gap-3 border-t pt-6">
            {canEdit && nextStatuses.map((st) => (
              <Button
                key={st}
                variant={st === 'resolved' ? 'default' : 'outline'}
                onClick={() => handleStatusUpdate(st)}
                disabled={pending}
              >
                {pending && <Loader2 className="mr-2 size-4 animate-spin" />}
                Mark as {st.replace('_', ' ')}
              </Button>
            ))}

            {canEdit && enquiry.type === 'courier' && !enquiry.courier_collected_by && (
              <Button variant="secondary" onClick={() => setCourierDialogOpen(true)} disabled={pending}>
                <PackageCheck className="mr-2 size-4" />
                Record Parcel Collection
              </Button>
            )}

            {canEdit && isSlaBreached && (
              <Button variant="destructive" onClick={handleEscalate} disabled={pending}>
                <AlertTriangle className="mr-2 size-4" />
                Escalate SLA Breach
              </Button>
            )}
          </CardFooter>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <UserCheck className="size-4 text-primary-strong" />
              Assignment
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="text-xs font-semibold text-muted-foreground uppercase">Currently Assigned To</div>
              <div className="font-medium text-base mt-0.5">{assignedStaffName || 'Unassigned'}</div>
            </div>

            {canEdit && (
              <div className="space-y-2 pt-2 border-t">
                <Label htmlFor="assignStaff" className="text-xs text-muted-foreground">
                  Reassign Staff
                </Label>
                <Select
                  value={enquiry.assigned_to || ''}
                  onValueChange={(val) => val && handleAssign(val)}
                  disabled={pending}
                >
                  <SelectTrigger id="assignStaff">
                    <SelectValue placeholder="Select staff..." />
                  </SelectTrigger>
                  <SelectContent>
                    {staffOptions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.full_name || 'Staff Member'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Courier Collection Dialog */}
      <Dialog open={courierDialogOpen} onOpenChange={setCourierDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Parcel Collection</DialogTitle>
            <DialogDescription>
              Enter the name of the person who picked up this parcel.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="collector">Collected By Name</Label>
              <Input
                id="collector"
                placeholder="e.g. Rahul Sharma"
                value={collectorName}
                onChange={(e) => setCollectorName(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCourierDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCollectCourier} disabled={pending || !collectorName.trim()}>
              {pending && <Loader2 className="mr-2 size-4 animate-spin" />}
              Confirm Collection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
