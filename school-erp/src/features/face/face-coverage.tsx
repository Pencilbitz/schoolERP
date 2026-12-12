'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Fingerprint, Loader2, ScanFace, TriangleAlert } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { DataTable } from '@/components/shared/data-table';
import { setFaceStaffOption } from '@/features/face/actions';
import { ENROLMENT_STATUS_LABELS, WEB_PUNCH_LABELS } from '@/features/face/schema';
import type { FaceCoverageRow } from '@/features/face/queries';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Everybody on the roll, and every way the school can recognise them.
 *
 * ── Why this list did not exist before ─────────────────────────────────────
 * Because the two halves were built apart and stayed apart. The wall terminals
 * know about fingers, this module knows about faces, and neither screen could
 * answer the question an office actually has on a Monday morning: who can get
 * in. Somebody with a PIN and no finger, somebody with a face registration still
 * waiting for approval, somebody with nothing at all — all three are invisible
 * from either list on its own, and all three are the same problem at the gate.
 *
 * ── The rule this is laid out to show (0265) ───────────────────────────────
 * One fingerprint each, and a face as well if they want one. The two columns
 * are deliberately side by side and deliberately not exclusive: a person with
 * both is the best-covered person in the building, not a duplicate to clean up.
 *
 * ── The two per-person switches (0646) ─────────────────────────────────────
 * A punch from a browser is the school's setting unless somebody is given it
 * ("always", with the school's switch off — the handful who cannot use the
 * app) or has it taken away ("never"). And the door kiosk can be told not to
 * look for one face at all — a twin, or somebody it keeps confusing with a
 * colleague. Both are set here, one person at a time, because that is the
 * grain the decision is made at.
 */

type Lens = 'all' | 'uncovered' | 'both';

type WebPunch = FaceCoverageRow['web_punch'];

/** A method, present or absent, drawn the same way in both columns. */
function Held({
  icon: Icon,
  label,
  held,
  note,
}: {
  icon: typeof Fingerprint;
  label: string;
  held: boolean;
  note?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs',
        held ? 'text-success-strong' : 'text-muted-foreground',
      )}
      title={note ?? label}
    >
      <Icon className={cn('size-3.5', !held && 'opacity-40')} />
      {held ? (note ?? label) : '—'}
    </span>
  );
}

/** "Browser punch" for one person: the school's setting, always, or never. */
function WebPunchCell({
  row,
  canEdit,
  schoolAllows,
}: {
  row: FaceCoverageRow;
  canEdit: boolean;
  schoolAllows: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // What "the school's setting" means today, said beside it — "default" on its
  // own makes the reader go and look it up.
  const effective = row.web_punch === 'default' ? schoolAllows : row.web_punch === 'always';

  if (!canEdit) {
    return (
      <span className="text-xs text-muted-foreground">
        {WEB_PUNCH_LABELS[row.web_punch]} · {effective ? 'allowed' : 'not allowed'}
      </span>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Select
        value={row.web_punch}
        disabled={pending}
        onValueChange={(next) =>
          startTransition(async () => {
            const result = await setFaceStaffOption({
              staff_id: row.staff_id,
              web_punch: next as WebPunch,
            });
            if (toastResult(result, `Browser punch for ${row.staff_name}: ${WEB_PUNCH_LABELS[next as WebPunch].toLowerCase()}.`) !== undefined) {
              router.refresh();
            }
          })
        }
      >
        <SelectTrigger size="sm" className="w-36" aria-label={`Browser punch for ${row.staff_name}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="default">
            {WEB_PUNCH_LABELS.default} ({schoolAllows ? 'on' : 'off'})
          </SelectItem>
          <SelectItem value="always">{WEB_PUNCH_LABELS.always}</SelectItem>
          <SelectItem value="never">{WEB_PUNCH_LABELS.never}</SelectItem>
        </SelectContent>
      </Select>
      {pending && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />}
    </div>
  );
}

/** Whether the door kiosk looks for this face. */
function KioskCell({ row, canEdit }: { row: FaceCoverageRow; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (!canEdit) {
    return (
      <span className="text-xs text-muted-foreground">{row.use_kiosk ? 'Looked for' : 'Left out'}</span>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Switch
        size="sm"
        checked={row.use_kiosk}
        disabled={pending}
        aria-label={`Door kiosk looks for ${row.staff_name}`}
        onCheckedChange={(next) =>
          startTransition(async () => {
            const result = await setFaceStaffOption({ staff_id: row.staff_id, use_kiosk: next });
            if (
              toastResult(
                result,
                next
                  ? `The door kiosk will look for ${row.staff_name}.`
                  : `The door kiosk will leave ${row.staff_name} out.`,
              ) !== undefined
            ) {
              router.refresh();
            }
          })
        }
      />
      <span className="text-xs text-muted-foreground">{row.use_kiosk ? 'Yes' : 'Left out'}</span>
    </div>
  );
}

export function FaceCoverage({
  rows,
  canEdit,
  webPunchAllowed,
}: {
  rows: FaceCoverageRow[];
  /** `attendance:edit` — `set_face_staff_option` asks for it. */
  canEdit: boolean;
  /** The school's own browser-punch switch, which "School's setting" follows. */
  webPunchAllowed: boolean;
}) {
  const [lens, setLens] = useState<Lens>('all');

  const recognised = (row: FaceCoverageRow) =>
    row.fingerprints > 0 || row.device_faces > 0 || row.face_status === 'approved';

  const counts = useMemo(
    () => ({
      all: rows.length,
      uncovered: rows.filter((row) => !recognised(row)).length,
      both: rows.filter(
        (row) => row.fingerprints > 0 && (row.device_faces > 0 || row.face_status === 'approved'),
      ).length,
    }),
    [rows],
  );

  const visible = useMemo(() => {
    if (lens === 'uncovered') return rows.filter((row) => !recognised(row));
    if (lens === 'both')
      return rows.filter(
        (row) => row.fingerprints > 0 && (row.device_faces > 0 || row.face_status === 'approved'),
      );
    return rows;
  }, [rows, lens]);

  const columns = useMemo<ColumnDef<FaceCoverageRow, unknown>[]>(
    () => [
      {
        accessorKey: 'staff_name',
        header: 'Who',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">{row.original.staff_name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[row.original.employee_no, row.original.department].filter(Boolean).join(' · ') ||
                '—'}
            </p>
          </div>
        ),
      },
      {
        id: 'finger',
        header: 'Fingerprint',
        cell: ({ row }) => {
          const { on_terminals, fingerprints } = row.original;
          if (!on_terminals) {
            return <span className="text-xs text-muted-foreground">Not on a device</span>;
          }
          return (
            <Held
              icon={Fingerprint}
              label="Enrolled"
              held={fingerprints > 0}
              note={fingerprints > 1 ? `${fingerprints} fingers` : undefined}
            />
          );
        },
      },
      {
        id: 'face',
        header: 'Face',
        cell: ({ row }) => {
          const { face_status, device_faces } = row.original;

          // A face on a terminal and a face registered here are different
          // records and are said differently, because the fix for each is
          // different: a walk to the wall, or an approval on this screen.
          if (face_status === 'approved') {
            return <Held icon={ScanFace} label="Registered" held />;
          }
          if (device_faces > 0) {
            return <Held icon={ScanFace} label="On the device" held />;
          }
          if (face_status === 'pending') {
            return (
              <Badge variant="warning" className="font-normal">
                {ENROLMENT_STATUS_LABELS.pending}
              </Badge>
            );
          }
          return <Held icon={ScanFace} label="Face" held={false} />;
        },
      },
      {
        id: 'verdict',
        header: 'At the door',
        cell: ({ row }) =>
          recognised(row.original) ? (
            <Badge variant="success" className="font-normal">
              Recognised
            </Badge>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-warning-foreground">
              <TriangleAlert className="size-3.5" />
              Nothing registered
            </span>
          ),
      },
      {
        id: 'web_punch',
        header: 'Browser punch',
        cell: ({ row }) => (
          <WebPunchCell row={row.original} canEdit={canEdit} schoolAllows={webPunchAllowed} />
        ),
      },
      {
        id: 'use_kiosk',
        header: 'Door kiosk',
        cell: ({ row }) => <KioskCell row={row.original} canEdit={canEdit} />,
      },
    ],
    [canEdit, webPunchAllowed],
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            ['all', 'Everybody'],
            ['uncovered', 'Cannot be recognised'],
            ['both', 'Face and finger'],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={lens === key ? 'secondary' : 'ghost'}
            onClick={() => setLens(key)}
          >
            {label}
            <span className="ml-1 tabular-nums text-muted-foreground">{counts[key]}</span>
          </Button>
        ))}
      </div>

      <DataTable
        columns={columns}
        data={visible}
        searchPlaceholder="Search by name, number or department"
        emptyTitle="Nobody to show"
        emptyDescription="Every active member of staff appears here once there is a roll to read."
        hideColumnToggle
      />

      <p className="text-xs text-muted-foreground">
        One fingerprint each, and a face as well if they want one. Somebody registered with both is
        the best covered person in the building — the finger for the office device, the face for the
        gate in the rain. Neither one replaces the other.
      </p>
      <p className="text-xs text-muted-foreground">
        Browser punch: a laptop is usually shared and in one place, so a face check proves who, never
        whose laptop. Give it to the few who cannot use the app rather than to everybody.
      </p>
    </div>
  );
}
