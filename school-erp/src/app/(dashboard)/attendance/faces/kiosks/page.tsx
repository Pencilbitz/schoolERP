import type { Metadata } from 'next';
import Link from 'next/link';
import { ScanFace as ScanFaceGlyph, UserX } from '@/components/icon-set';

// Through the client re-export, not `@/components/icon-set`: these are handed to
// `EmptyState`, which is a client component, and a plain function has no wire
// representation. See `components/icons.ts`.
import { Monitor, ScanFace } from '@/components/icons';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { UrlPager } from '@/components/shared/url-pager';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { FaceTwinsNotice, LeftOutNotice } from '@/features/face/kiosk/components/face-twins-notice';
import { KioskRowActions, NewKioskButton } from '@/features/face/kiosk/components/kiosk-admin';
import { KioskLogFilters } from '@/features/face/kiosk/components/kiosk-log-filters';
import {
  PUNCH_LABEL,
  SCAN_LABEL,
  SCAN_RANGES,
  SCAN_TONE,
  scanReason,
  type ScanRange,
} from '@/features/face/kiosk/log';
import {
  getFaceTwins,
  getKioskPeople,
  getKioskScans,
  getKiosks,
  getLeftOutStaff,
  getStaffWithoutFace,
} from '@/features/face/kiosk/queries';
import { SCAN_RESULTS, type KioskRow, type KioskScanResult } from '@/features/face/kiosk/types';

export const metadata: Metadata = { title: 'Face kiosks' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZES = [15, 25, 50, 100];
const PATH = '/attendance/faces/kiosks';
const TIME_ZONE = 'Asia/Kolkata';

type Search = {
  range?: string;
  result?: string;
  person?: string;
  kiosk?: string;
  page?: string;
  size?: string;
};

/**
 * Face kiosks (0646 §6, §19): the links the office hands to a tablet at the
 * gate, and what those tablets have been answering.
 *
 * Reading the page is `attendance:view` — the kiosks and their log are under
 * the same RLS. Setting one up, changing it, its link, or switching it off is
 * `attendance:edit`, and the functions behind the buttons ask the same.
 *
 * There are no offices or fences here, unlike the CRM: a kiosk is just a named
 * screen at this school.
 */
export default async function FaceKiosksPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const session = await requirePage('attendance');
  const params = await searchParams;
  const schoolId = session.schoolId;

  // Anything unknown in the address is no filter, never an error.
  const range: ScanRange = SCAN_RANGES.some((r) => r.key === params.range)
    ? (params.range as ScanRange)
    : '30';
  const result = SCAN_RESULTS.includes(params.result as KioskScanResult)
    ? (params.result as KioskScanResult)
    : null;
  const person = params.person && UUID.test(params.person) ? params.person : null;
  const kioskId = params.kiosk && UUID.test(params.kiosk) ? params.kiosk : null;
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const pageSize = PAGE_SIZES.includes(Number(params.size)) ? Number(params.size) : 25;

  const [kiosks, scans, people, leftOut, withoutFace, canEdit] = await Promise.all([
    getKiosks(),
    getKioskScans(
      { since: sinceOf(range), result, kioskId, staffId: person, page, pageSize },
      schoolId,
    ),
    getKioskPeople(schoolId),
    getLeftOutStaff(schoolId),
    getStaffWithoutFace(schoolId),
    canEditNow(session, 'attendance'),
  ]);
  const twins = await getFaceTwins(schoolId, leftOut);

  const header = (
    <PageHeader
      title="Face kiosks"
      description="A shared screen at the school gate or the staffroom door. Each member of staff just looks at it: it finds their name and punches them in or out, beside the wall devices and the phone app. Nobody signs in on the kiosk."
      breadcrumbs={[
        { label: 'Attendance Register', href: '/attendance' },
        { label: 'Face attendance', href: '/attendance/faces' },
        { label: 'Face kiosks' },
      ]}
      actions={canEdit && kiosks !== null ? <NewKioskButton /> : undefined}
    />
  );

  // 0646 not run on this database yet: say so, rather than fail.
  if (kiosks === null) {
    return (
      <>
        {header}
        <div className="mt-5">
          <EmptyState
            icon={Monitor}
            title="Almost ready"
            description="The face kiosk is waiting for one database update (0646). Once it has been run, this page lets you set up a kiosk link."
          />
        </div>
      </>
    );
  }

  const when = new Intl.DateTimeFormat('en-IN', {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
  const toTheSecond = new Intl.DateTimeFormat('en-IN', {
    timeZone: TIME_ZONE,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });

  const hrefWith = (change: Partial<Search>) => {
    const query = new URLSearchParams();
    const next: Search = {
      range: params.range,
      result: params.result,
      person: params.person,
      kiosk: params.kiosk,
      size: params.size,
      ...change,
    };
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value);
    const text = query.toString();
    return `${PATH}${text ? `?${text}` : ''}`;
  };

  const all = SCAN_RESULTS.reduce((sum, key) => sum + scans.counts[key], 0);
  const tiles = SCAN_RESULTS.filter((key) => scans.counts[key] > 0 || key === result);

  return (
    <>
      {header}

      <div className="mt-5 space-y-6">
        <FaceTwinsNotice twins={twins} canChoose={canEdit} />
        <LeftOutNotice staff={leftOut} canChange={canEdit} />

        <section className="space-y-2">
          <h2 className="text-sm font-medium">Kiosks</h2>
          {kiosks.length === 0 ? (
            <EmptyState
              icon={Monitor}
              title="No kiosk yet"
              description="Set one up, open its link on a tablet at the gate, and staff can punch in by looking at it. Only faces the office has approved are recognised."
            />
          ) : (
            <Card className="gap-0 py-0">
              <CardContent className="px-0">
                <ul className="divide-y">
                  {kiosks.map((kiosk) => {
                    const active = kiosk.revokedAt === null;
                    return (
                      <li
                        key={kiosk.id}
                        className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
                      >
                        <span
                          className={cn(
                            'grid size-10 shrink-0 place-items-center rounded-lg',
                            active ? 'bg-primary-subtle text-primary' : 'bg-muted text-muted-foreground',
                          )}
                        >
                          <ScanFaceGlyph className="size-5" aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1 basis-64">
                          <p className="flex flex-wrap items-center gap-2 font-medium">
                            {kiosk.name}
                            <KioskState kiosk={kiosk} when={when} />
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Set up {when.format(new Date(kiosk.createdAt))}
                            {kiosk.lastSeenAt
                              ? ` · last scan ${when.format(new Date(kiosk.lastSeenAt))}`
                              : ' · not used yet'}
                            {active && !kiosk.askBeforeOut ? ' · early OUT not asked' : ''}
                          </p>
                        </div>
                        {canEdit && (
                          <KioskRowActions
                            kioskId={kiosk.id}
                            kioskName={kiosk.name}
                            askBeforeOut={kiosk.askBeforeOut}
                            active={active}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          )}
          {kiosks.length > 0 && withoutFace.length > 0 && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <UserX className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                {withoutFace.length === 1
                  ? '1 member of staff has no approved face yet, so the kiosk cannot recognise them: '
                  : `${withoutFace.length} members of staff have no approved face yet, so the kiosk cannot recognise them: `}
                {withoutFace.slice(0, 12).join(', ')}
                {withoutFace.length > 12 ? ` and ${withoutFace.length - 12} more` : ''}. Approvals
                are on{' '}
                <Link href="/attendance/faces" className="font-medium underline underline-offset-2">
                  Face attendance
                </Link>
                .
              </span>
            </p>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-medium">Scan log</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {SCAN_RANGES.map((r) => (
                <Link
                  key={r.key}
                  href={hrefWith({ range: r.key === '30' ? undefined : r.key })}
                  scroll={false}
                  aria-current={range === r.key ? 'true' : undefined}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs transition-colors',
                    range === r.key
                      ? 'border-primary/70 bg-primary-subtle font-medium text-primary'
                      : 'hover:bg-muted/60',
                  )}
                >
                  {r.label}
                </Link>
              ))}
            </div>
          </div>

          {tiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Tile href={hrefWith({ result: undefined })} active={result === null} label="All" count={all} />
              {tiles.map((key) => (
                <Tile
                  key={key}
                  href={hrefWith({ result: key })}
                  active={result === key}
                  label={SCAN_LABEL[key]}
                  count={scans.counts[key]}
                />
              ))}
            </div>
          )}

          <KioskLogFilters people={people} kiosks={kiosks.map((k) => ({ id: k.id, name: k.name }))} />

          {scans.rows.length === 0 ? (
            <EmptyState
              icon={ScanFace}
              title={all === 0 ? 'No scans in this period' : 'Nothing matches these filters'}
              description="Every face a kiosk sees is listed here — the ones it recognised and the ones it did not."
            />
          ) : (
            <Card className="gap-0 py-0">
              <CardContent className="px-0">
                <ul className="divide-y text-sm">
                  {scans.rows.map((scan) => {
                    const reason = scanReason(scan);
                    return (
                      <li
                        key={scan.id}
                        className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap"
                      >
                        {scan.photoUrl ? (
                          <a
                            href={scan.photoUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0"
                            title="Open the photo saved with this punch"
                          >
                            {/* A signed link that expires, so not next/image. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={scan.photoUrl}
                              alt={`${scan.personName ?? 'The person'} at the kiosk`}
                              className="size-10 rounded-lg object-cover"
                            />
                          </a>
                        ) : (
                          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                            <ScanFaceGlyph className="size-4" aria-hidden />
                          </span>
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="font-medium">
                              {scan.personName ?? (
                                <span className="font-normal text-muted-foreground">Unknown face</span>
                              )}
                              {scan.otherPersonName && (
                                <span className="font-normal text-muted-foreground">
                                  {' '}
                                  = {scan.otherPersonName}
                                </span>
                              )}
                              {scan.punchType && (
                                <span className="font-normal text-muted-foreground">
                                  {' '}
                                  · {PUNCH_LABEL[scan.punchType] ?? scan.punchType}
                                </span>
                              )}
                            </span>
                            <Badge variant={SCAN_TONE[scan.result]}>
                              {SCAN_LABEL[scan.result] ?? scan.result}
                            </Badge>
                          </p>
                          {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
                        </div>
                        <div className="flex basis-full flex-wrap gap-x-2 pl-13 text-xs text-muted-foreground sm:block sm:shrink-0 sm:basis-auto sm:pl-0 sm:text-right">
                          <p className="tabular-nums">{toTheSecond.format(new Date(scan.createdAt))}</p>
                          <p>
                            {scan.match !== null && (
                              <span title="How alike the face was to the closest registration. The kiosk needs at least 72% (or the school's own bar, if higher), and 8 more than the next person.">
                                {scan.match}% match
                                {scan.nextMatch !== null ? `, next ${scan.nextMatch}%` : ''}
                              </span>
                            )}
                            {kiosks.length > 1 ? ` · ${scan.kioskName}` : ''}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <UrlPager page={page} size={pageSize} total={scans.total} />
              </CardContent>
            </Card>
          )}
        </section>
      </div>
    </>
  );
}

/**
 * The first moment of the period, in the school's own days (IST, as every
 * screen here); null for everything.
 */
function sinceOf(range: ScanRange): string | null {
  const days = SCAN_RANGES.find((r) => r.key === range)?.days ?? null;
  if (days === null) return null;
  const first = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(first);
  return new Date(`${date}T00:00:00+05:30`).toISOString();
}

/**
 * On, off, and whether the screen is actually open: an open screen reports in
 * every two minutes. A kiosk that is "on" with nobody's browser on it punches
 * nobody, and this is where that shows.
 */
function KioskState({ kiosk, when }: { kiosk: KioskRow; when: Intl.DateTimeFormat }) {
  if (kiosk.revokedAt !== null) return <Badge variant="secondary">Switched off</Badge>;
  if (kiosk.online) return <Badge variant="success">Open now</Badge>;
  return (
    <Badge variant="warning">
      {kiosk.lastAliveAt
        ? `Screen not open since ${when.format(new Date(kiosk.lastAliveAt))}`
        : 'Screen not open'}
    </Badge>
  );
}

function Tile({
  href,
  active,
  label,
  count,
}: {
  href: string;
  active: boolean;
  label: string;
  count: number;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'flex items-baseline gap-2 rounded-lg border bg-card px-3 py-1.5 text-sm transition-colors',
        active ? 'border-primary/70 ring-2 ring-primary/40' : 'hover:bg-muted/60',
      )}
    >
      <span className="text-base font-semibold tabular-nums">{count}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </Link>
  );
}
