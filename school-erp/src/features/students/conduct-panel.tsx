'use client';

import { CheckCircle2, Loader2, Plus, ShieldAlert, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { EmptyState } from '@/components/shared/states';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  markParentsInformed,
  removeIncident,
  resolveIncident,
  saveIncident,
} from '@/features/students/file-actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { IncidentCategory, IncidentSeverity, StudentIncidentRow } from '@/types/database';

// Labels live in `conduct-constants.ts` — a module with no 'use client' — so the
// server-rendered register can read them. Imported, never RE-exported: a
// re-export here would hand server modules a path to the same constants through
// this client module, which is exactly the bug that file documents. G2.2 does
// catch it, but the shorter fix is not to offer the path at all.
import { INCIDENT_CATEGORIES, SEVERITIES } from '@/features/students/conduct-constants';

/**
 * The conduct register.
 *
 * ── Why commendations are in the same register ─────────────────────────────
 * A conduct record that can only hold bad news is one teachers learn not to
 * open, and a child whose file contains three fights and nothing else is being
 * described dishonestly. The same register carries the prize for the science
 * fair.
 *
 * ── Why "parents informed" is a first-class fact ───────────────────────────
 * It is the thing a school is asked about six months later, usually by
 * somebody unhappy, and the answer has to be a date. Every schema that treats
 * this as part of the description ends up with a school that cannot prove it
 * made the call.
 */
export function StudentConductPanel({
  studentId,
  incidents,
  canEdit,
}: {
  studentId: string;
  incidents: StudentIncidentRow[];
  canEdit: boolean;
}) {
  const open = incidents.filter((row) => row.status === 'open').length;
  const commendations = incidents.filter((row) => row.category === 'commendation').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {incidents.length > 0 && (
          <>
            <Badge variant="secondary">{incidents.length} on record</Badge>
            {open > 0 && <Badge variant="destructive">{open} open</Badge>}
            {commendations > 0 && <Badge variant="outline">{commendations} commendation{commendations === 1 ? '' : 's'}</Badge>}
          </>
        )}
        <div className="ml-auto">{canEdit && <IncidentDialog studentId={studentId} />}</div>
      </div>

      {incidents.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title="Nothing on the conduct register"
          description="Record an incident or a commendation. The yes or no question on the admission form refers to a previous school's record. This page records your own school's."
        />
      ) : (
        <ul className="space-y-3">
          {incidents.map((incident) => (
            <IncidentCard key={incident.id} incident={incident} canEdit={canEdit} />
          ))}
        </ul>
      )}
    </div>
  );
}

function IncidentCard({
  incident,
  canEdit,
}: {
  incident: StudentIncidentRow;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolution, setResolution] = useState('');

  const today = new Date().toISOString().slice(0, 10);
  const good = incident.category === 'commendation';

  return (
    <li>
      <Card
        className={cn(
          good && 'border-success/40',
          !good && incident.severity === 'serious' && 'border-destructive/40',
        )}
      >
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{formatDate(incident.occurred_on)}</p>
            <Badge variant={good ? 'outline' : 'secondary'}>
              {INCIDENT_CATEGORIES[incident.category]}
            </Badge>
            {!good && (
              <Badge
                variant={incident.severity === 'serious' ? 'destructive' : 'outline'}
                className="text-[0.65rem]"
              >
                {SEVERITIES[incident.severity]}
              </Badge>
            )}
            {incident.status === 'open' ? (
              <Badge variant="destructive" className="text-[0.65rem]">
                Open
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[0.65rem]">
                Resolved{incident.resolved_on ? ` ${formatDate(incident.resolved_on)}` : ''}
              </Badge>
            )}

            {canEdit && (
              <div className="ml-auto flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirming(true)}
                  aria-label="Delete this entry"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
                <ConfirmDialog
                  open={confirming}
                  onOpenChange={setConfirming}
                  title="Delete this entry?"
                  description="It is removed from the conduct register completely. If the incident did happen, it is usually better to add a correcting entry than to delete this one."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={async () => {
                    const done = toastResult(await removeIncident(incident.id), 'Entry deleted.');
                    if (done) router.refresh();
                  }}
                />
              </div>
            )}
          </div>

          <p className="whitespace-pre-wrap text-sm">{incident.description}</p>

          {incident.action_taken && (
            <p className="text-sm">
              <span className="text-muted-foreground">Action taken: </span>
              {incident.action_taken}
            </p>
          )}
          {incident.resolution && (
            <p className="text-sm">
              <span className="text-muted-foreground">Resolution: </span>
              {incident.resolution}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
            {incident.reported_by && <span>Reported by {incident.reported_by}</span>}

            {incident.parents_informed ? (
              <span className="flex items-center gap-1 text-success-strong">
                <CheckCircle2 className="size-3.5" aria-hidden />
                Parents informed
                {incident.informed_on ? ` on ${formatDate(incident.informed_on)}` : ''}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <span className="text-warning-strong">Parents not yet informed</span>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-xs"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const done = toastResult(
                          await markParentsInformed({ id: incident.id, informed_on: today }),
                          'Recorded — the family was told today.',
                        );
                        if (done) router.refresh();
                      })
                    }
                  >
                    Informed today
                  </Button>
                )}
              </span>
            )}

            {canEdit && incident.status === 'open' && (
              <Button
                size="sm"
                variant="outline"
                className="ml-auto h-6 px-2 text-xs"
                onClick={() => setResolving(true)}
              >
                Close this
              </Button>
            )}
          </div>

          <Dialog open={resolving} onOpenChange={setResolving}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Close this entry</DialogTitle>
                <DialogDescription>
                  Say how it ended. The entry stays on the register — closing it records that the
                  school considers the matter finished, not that it never happened.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-1.5">
                <Label htmlFor={`resolution-${incident.id}`}>Resolution</Label>
                <Textarea
                  id={`resolution-${incident.id}`}
                  rows={3}
                  maxLength={1000}
                  value={resolution}
                  onChange={(event) => setResolution(event.target.value)}
                  placeholder="Apologised to the class. Parents met the coordinator on Friday."
                />
              </div>

              <DialogFooter>
                <Button variant="ghost" onClick={() => setResolving(false)} disabled={pending}>
                  Cancel
                </Button>
                <Button
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      const done = toastResult(
                        await resolveIncident({
                          id: incident.id,
                          resolution,
                          resolved_on: today,
                        }),
                        'Closed.',
                      );
                      if (done) {
                        setResolving(false);
                        setResolution('');
                        router.refresh();
                      }
                    })
                  }
                >
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Close it
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
    </li>
  );
}

function IncidentDialog({ studentId }: { studentId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const today = new Date().toISOString().slice(0, 10);
  const [occurredOn, setOccurredOn] = useState(today);
  const [category, setCategory] = useState<IncidentCategory>('discipline');
  const [severity, setSeverity] = useState<IncidentSeverity>('minor');
  const [description, setDescription] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [reportedBy, setReportedBy] = useState('');
  const [informed, setInformed] = useState(false);
  const [informedOn, setInformedOn] = useState('');

  const good = category === 'commendation';

  function reset() {
    setOccurredOn(today);
    setCategory('discipline');
    setSeverity('minor');
    setDescription('');
    setActionTaken('');
    setReportedBy('');
    setInformed(false);
    setInformedOn('');
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus className="size-4" aria-hidden />
          Record an entry
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record a conduct entry</DialogTitle>
          <DialogDescription>
            An incident or a commendation. Both belong here — a register that only holds the bad
            days describes a child dishonestly.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="occurred-on">
                When<span className="text-destructive"> *</span>
              </Label>
              <Input
                id="occurred-on"
                type="date"
                value={occurredOn}
                onChange={(event) => setOccurredOn(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="incident-category">Kind</Label>
              <Select
                value={category}
                onValueChange={(value) => setCategory(value as IncidentCategory)}
              >
                <SelectTrigger id="incident-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(INCIDENT_CATEGORIES) as IncidentCategory[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {INCIDENT_CATEGORIES[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Severity is meaningless on a commendation, so it goes away rather
              than sitting there inviting somebody to grade a prize as "minor". */}
          {!good && (
            <div className="space-y-1.5">
              <Label htmlFor="incident-severity">How serious</Label>
              <Select
                value={severity}
                onValueChange={(value) => setSeverity(value as IncidentSeverity)}
              >
                <SelectTrigger id="incident-severity">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SEVERITIES) as IncidentSeverity[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {SEVERITIES[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="incident-description">
              What happened<span className="text-destructive"> *</span>
            </Label>
            <Textarea
              id="incident-description"
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Left the premises during the lunch break without permission."
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="incident-action">What the school did</Label>
            <Textarea
              id="incident-action"
              rows={2}
              maxLength={1000}
              value={actionTaken}
              onChange={(event) => setActionTaken(event.target.value)}
              placeholder="Warned by the coordinator, and asked to write an explanation."
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="incident-reporter">Reported by</Label>
            <Input
              id="incident-reporter"
              value={reportedBy}
              maxLength={120}
              onChange={(event) => setReportedBy(event.target.value)}
              placeholder="Mrs Fernandes, class teacher"
            />
            <p className="text-xs text-muted-foreground">
              Whoever saw it, which is often not the person typing this.
            </p>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id="parents-informed"
                checked={informed}
                onCheckedChange={(value) => {
                  const next = value === true;
                  setInformed(next);
                  // The database refuses a date without the fact it dates, and
                  // is right to. Clearing it here keeps the form honest rather
                  // than letting a constraint say so on save.
                  if (!next) setInformedOn('');
                  else if (!informedOn) setInformedOn(today);
                }}
              />
              <Label htmlFor="parents-informed" className="font-normal">
                The family has been told
              </Label>
            </div>

            {informed && (
              <div className="space-y-1.5">
                <Label htmlFor="informed-on">On</Label>
                <Input
                  id="informed-on"
                  type="date"
                  value={informedOn}
                  onChange={(event) => setInformedOn(event.target.value)}
                />
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || description.trim().length < 3 || !occurredOn}
            onClick={() =>
              startTransition(async () => {
                const done = toastResult(
                  await saveIncident({
                    student_id: studentId,
                    occurred_on: occurredOn,
                    category,
                    severity: good ? 'minor' : severity,
                    description: description.trim(),
                    action_taken: actionTaken.trim(),
                    reported_by: reportedBy.trim(),
                    parents_informed: informed,
                    informed_on: informed ? informedOn : '',
                  }),
                  'Recorded on the conduct register.',
                );
                if (done) {
                  setOpen(false);
                  reset();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Record it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
