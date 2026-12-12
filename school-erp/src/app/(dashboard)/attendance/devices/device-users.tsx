'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangle, CreditCard, Fingerprint, KeyRound, ScanFace } from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { EmptyState } from '@/components/shared/states';
import type { DeviceSummary, DeviceUserRow } from '@/features/attendance/biometric';
import { formatRelative } from '@/lib/format';

/**
 * What each terminal is actually holding, in its own words.
 *
 * ── Why this is not the enrolment list with extra columns ──────────────────
 * The enrolment list is keyed on people the school has mapped, so the rows that
 * matter most here cannot appear in it at all. A PIN the device reports which
 * this ERP cannot name is either somebody enrolled on the keypad during
 * installation and never written down, a test user the vendor left behind, or
 * an ex-employee deleted here and not there. Every one of those is a finger
 * that still opens the gate, and none of them are visible from a list that
 * starts with the ERP's own records.
 *
 * So this list starts at the hardware and works backwards, and unclaimed rows
 * are pulled to the top rather than sorted away.
 *
 * ── Why nothing here can be edited ─────────────────────────────────────────
 * This is a report of what a machine said, not a record the office owns. The
 * way to change it is to change the mapping — which is the other tab — and let
 * the push do its work. A form here would let somebody "fix" a row so it stops
 * disagreeing with the ERP while the device carries on exactly as before, which
 * is worse than the disagreement.
 */

function Credential({
  icon: Icon,
  count,
  label,
}: {
  icon: typeof Fingerprint;
  count: number;
  label: string;
}) {
  if (count === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-foreground" title={label}>
      <Icon className="size-3.5" />
      <span className="tabular-nums">{count}</span>
    </span>
  );
}

export function DeviceUsers({
  rows,
  devices,
}: {
  rows: DeviceUserRow[];
  devices: DeviceSummary[];
}) {
  const [deviceFilter, setDeviceFilter] = useState<string | null>(null);

  const visible = useMemo(() => {
    const filtered = deviceFilter ? rows.filter((row) => row.deviceId === deviceFilter) : rows;

    // Unclaimed first, then the ones holding nothing, then everybody else. The
    // top of this list should be the rows somebody has to do something about.
    return [...filtered].sort((a, b) => {
      const rank = (row: DeviceUserRow) =>
        !row.person ? 0 : row.fingerprints + row.faces + row.palms === 0 ? 1 : 2;
      return rank(a) - rank(b) || a.devicePin.localeCompare(b.devicePin, undefined, { numeric: true });
    });
  }, [rows, deviceFilter]);

  const columns = useMemo<ColumnDef<DeviceUserRow, unknown>[]>(
    () => [
      {
        accessorKey: 'devicePin',
        header: 'PIN',
        cell: ({ row }) => (
          <span className="font-mono font-medium tabular-nums">{row.original.devicePin}</span>
        ),
      },
      {
        accessorKey: 'deviceLabel',
        header: 'Platform',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.deviceLabel}</span>
        ),
      },
      {
        id: 'who',
        accessorFn: (row) => row.person?.name ?? row.nameOnDevice ?? '',
        header: 'Who',
        cell: ({ row }) => {
          const { person, nameOnDevice } = row.original;

          if (!person) {
            return (
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 truncate font-medium text-warning-foreground">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  {nameOnDevice || 'Unnamed'}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  Not mapped to anybody here
                </p>
              </div>
            );
          }

          return (
            <div className="min-w-0">
              <p className="truncate font-medium text-foreground">{person.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {/*
                  The device's own spelling is shown only when it disagrees.
                  Repeating an identical name on every row would be noise; a name
                  that came back truncated is exactly what somebody is looking
                  for when a terminal shows the wrong person.
                */}
                {nameOnDevice && nameOnDevice !== person.name
                  ? `Shown on the device as “${nameOnDevice}”`
                  : (person.reference ?? '')}
              </p>
            </div>
          );
        },
      },
      {
        id: 'credentials',
        header: 'Registered on the device',
        cell: ({ row }) => {
          const { fingerprints, faces, palms, cardNo, hasPassword } = row.original;
          const nothing = fingerprints + faces + palms === 0 && !cardNo && !hasPassword;

          if (nothing) {
            return (
              <span className="text-xs text-muted-foreground">
                Nothing yet — enrol at the platform
              </span>
            );
          }

          return (
            <div className="flex items-center gap-3">
              <Credential icon={Fingerprint} count={fingerprints} label="Fingerprints" />
              <Credential icon={ScanFace} count={faces} label="Faces" />
              <Credential icon={Fingerprint} count={palms} label="Palm, vein or iris" />
              {cardNo && (
                <span className="inline-flex items-center gap-1 text-xs" title={`Card ${cardNo}`}>
                  <CreditCard className="size-3.5" />
                </span>
              )}
              {hasPassword && (
                <span className="inline-flex items-center gap-1 text-xs" title="Password set">
                  <KeyRound className="size-3.5" />
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'state',
        header: 'Platform agrees',
        cell: ({ row }) => {
          const { pushedAt, confirmedAt } = row.original;

          /**
           * Three states, from two timestamps.
           *
           * Confirmed means the device answered for this person. Sent-but-silent
           * is the interesting one — it is what a queued command against an
           * unplugged terminal looks like from here, and collapsing it into
           * "not synced" would hide which half is at fault.
           */
          if (confirmedAt) {
            return (
              <span className="text-xs text-muted-foreground" title={confirmedAt}>
                Confirmed {formatRelative(confirmedAt)}
              </span>
            );
          }
          if (pushedAt) {
            return (
              <Badge variant="warning" className="font-normal">
                Sent, not acknowledged
              </Badge>
            );
          }
          return (
            <Badge variant="secondary" className="font-normal">
              Found on the device
            </Badge>
          );
        },
      },
    ],
    [],
  );

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No platform has said what it holds yet"
        description="Use Sync from this platform on a device to request its users and their fingerprints. Everything the device sends back is listed here, including PINs that no one has mapped yet."
      />
    );
  }

  return (
    <div className="space-y-3">
      {devices.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={deviceFilter === null ? 'secondary' : 'ghost'}
            onClick={() => setDeviceFilter(null)}
          >
            All platforms
          </Button>
          {devices.map((device) => (
            <Button
              key={device.id}
              size="sm"
              variant={deviceFilter === device.id ? 'secondary' : 'ghost'}
              onClick={() => setDeviceFilter(device.id)}
            >
              {device.label}
            </Button>
          ))}
        </div>
      )}

      <DataTable
        columns={columns}
        data={visible}
        searchPlaceholder="Search by name or PIN"
        emptyTitle="Nothing on this platform"
        emptyDescription="This device has not reported any users yet. Sync it from the Platforms tab."
        hideColumnToggle
      />
    </div>
  );
}
