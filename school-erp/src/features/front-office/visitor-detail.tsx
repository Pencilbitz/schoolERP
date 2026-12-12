'use client';

import { Building2, Car, Clock, IdCard, Phone, Printer, type AppIcon } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { checkOutVisitor } from '@/features/front-office/actions';
import { VISITOR_ID_PROOF_LABELS } from '@/features/front-office/schema';
import { VisitorStatusBadge } from '@/features/front-office/status';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { FrontOfficeVisitorLogStatus, FrontOfficeVisitorRow } from '@/types/database';
import { VisitorBadge } from './visitor-badge';

interface HistoryRow {
  id: string;
  hostName: string;
  purpose: string;
  expected_duration_minutes: number | null;
  badge_no: string | null;
  check_in_at: string;
  check_out_at: string | null;
  status: FrontOfficeVisitorLogStatus;
}

/** Visitor master + the open visit (if any) + everything before it. */
export function VisitorDetail({
  visitor,
  history,
  overdueThresholdMinutes,
  canEdit,
}: {
  visitor: FrontOfficeVisitorRow;
  history: HistoryRow[];
  overdueThresholdMinutes: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const current = history.find((visit) => visit.status === 'on_campus') ?? null;

  const idProofLabel = visitor.id_proof_type
    ? (VISITOR_ID_PROOF_LABELS[visitor.id_proof_type as keyof typeof VISITOR_ID_PROOF_LABELS] ??
      visitor.id_proof_type)
    : null;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2 print:hidden">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Visitor Profile</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <InfoRow icon={Phone} label="Contact" value={visitor.contact} />
            <InfoRow
              icon={IdCard}
              label="ID Proof"
              value={
                idProofLabel
                  ? `${idProofLabel}${visitor.id_proof_no ? ` · ${visitor.id_proof_no}` : ''}`
                  : '—'
              }
            />
            <InfoRow icon={Car} label="Vehicle" value={visitor.vehicle_number ?? '—'} />
            {visitor.is_blacklisted && (
              <Badge variant="destructive">This person is on the blacklist</Badge>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">Current Visit</CardTitle>
              {!current && <CardDescription>Not currently on campus.</CardDescription>}
            </div>
            {current && (
              <VisitorStatusBadge
                status={current.status}
                checkInAt={current.check_in_at}
                expectedDurationMinutes={current.expected_duration_minutes}
                overdueThresholdMinutes={overdueThresholdMinutes}
              />
            )}
          </CardHeader>
          {current && (
            <CardContent className="space-y-3">
              <InfoRow icon={Building2} label="Host" value={current.hostName} />
              <InfoRow icon={Clock} label="Purpose" value={current.purpose} />
              <InfoRow icon={Clock} label="Check-in" value={formatDateTime(current.check_in_at)} />
              {current.badge_no && <InfoRow icon={IdCard} label="Badge" value={current.badge_no} />}
              <div className="flex gap-2 pt-2">
                {canEdit && (
                  <ConfirmDialog
                    trigger={<Button className="flex-1">Check Out</Button>}
                    title="Check this visitor out?"
                    description="Records the check-out time and returns the badge."
                    confirmLabel="Check Out"
                    onConfirm={async () => {
                      toastResult(
                        await checkOutVisitor({ logId: current.id }),
                        'Visitor checked out.',
                      );
                      router.refresh();
                    }}
                  />
                )}
                {current.badge_no && (
                  <Button variant="outline" className="flex-1 gap-2" onClick={() => window.print()}>
                    <Printer className="size-4" /> Print Badge
                  </Button>
                )}
              </div>
            </CardContent>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Visit History</CardTitle>
        </CardHeader>
        <CardContent>
          {history.length === 0 ? (
            <EmptyState title="No visits recorded" className="py-8" />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Host</TableHead>
                    <TableHead>Purpose</TableHead>
                    <TableHead>Check-in</TableHead>
                    <TableHead>Check-out</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.map((visit) => (
                    <TableRow key={visit.id}>
                      <TableCell>{visit.hostName}</TableCell>
                      <TableCell>{visit.purpose}</TableCell>
                      <TableCell className="tabular-nums">
                        {formatDateTime(visit.check_in_at)}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {visit.check_out_at ? formatDateTime(visit.check_out_at) : '—'}
                      </TableCell>
                      <TableCell>
                        <VisitorStatusBadge
                          status={visit.status}
                          checkInAt={visit.check_in_at}
                          expectedDurationMinutes={visit.expected_duration_minutes}
                          overdueThresholdMinutes={overdueThresholdMinutes}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Printable Badge Area */}
      {current && (
        <VisitorBadge
          visitorName={visitor.name}
          hostName={current.hostName}
          purpose={current.purpose}
          badgeNo={current.badge_no ?? 'N/A'}
          checkInAt={current.check_in_at}
          photoUrl={visitor.photo_url}
        />
      )}
    </div>
  );
}

function InfoRow({ icon: Icon, label, value }: { icon: AppIcon; label: string; value: string }) {
  return (
    <div className="flex items-start gap-2.5 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="truncate font-medium">{value}</p>
      </div>
    </div>
  );
}
