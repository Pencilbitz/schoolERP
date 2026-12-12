import 'server-only';

import {
  BookOpen,
  BookOpenCheck,
  Clock,
  FileText,
  Link2,
  Search,
  TriangleAlert,
  Video,
  Wallet,
} from '@/components/icons';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { PortalPanel, type PanelTone } from '@/features/parents/portal-panel';
import { EmptyState } from '@/components/shared/states';
import { cachedSchoolLibrary } from '@/features/library/portal-cache';
import { createClient } from '@/lib/supabase/server';
import { formatCurrency, formatDate } from '@/lib/format';
import type { LibraryDigitalResourceRow, LibraryPortalSummary } from '@/types/database';
import { accruingFineEstimate, collectibleFineTotal } from './fines';
import { PortalBookSearch } from './portal-book-search';

/**
 * The child's library, as a family sees it — shared by `/parent/library` and
 * `/my/library` so the two portals cannot drift.
 *
 * Everything sensitive comes from `library_portal_summary()` (0217): a
 * `security definer` function that has already narrowed to one child this
 * login may see, because the `library_*` base tables are gated on a staff page
 * key a family does not hold. Digital resources are the one thing read
 * directly — `library_digital_resources` carries its own additive
 * `parent_library` SELECT policy (0218), keyed to the child's class.
 */

const RESOURCE_ICON = {
  ebook: BookOpen,
  pdf: FileText,
  study_material: FileText,
  reference: FileText,
  video: Video,
  external_link: Link2,
} as const;

const RESOURCE_LABEL: Record<LibraryDigitalResourceRow['resource_type'], string> = {
  ebook: 'E-book',
  pdf: 'PDF',
  study_material: 'Study material',
  reference: 'Reference',
  video: 'Video',
  external_link: 'Link',
};

const SIGNED_URL_TTL = 3600;

export async function LibraryPortalScreen({
  studentId,
  schoolId,
  academicYearId,
  childLabel,
}: {
  studentId: string;
  schoolId: string;
  /** The year this reader is looking at — part of the shelf's cache key (0320). */
  academicYearId?: string | null;
  /** Whose library this is — shown only on the parent side, where a login has several children. */
  childLabel?: string | null;
}) {
  const supabase = await createClient();

  /*
   * The child's half and the school's half, in parallel.
   *
   * The summary is about this child and is read per request under their own
   * session. The shelf — the catalogue and the digital resources — is identical
   * for every family in the school and is served from the shared cache. Two
   * thousand catalogue rows out of a joining view, once per school per ninety
   * seconds, instead of once per parent. See `features/library/portal-cache.ts`.
   */
  const [{ data: summary }, shelf] = await Promise.all([
    supabase.rpc('library_portal_summary', { p_student_id: studentId }),
    cachedSchoolLibrary(schoolId, academicYearId ?? null),
  ]);

  const data = (summary as LibraryPortalSummary | null) ?? null;
  const resources = shelf.resources;
  const catalogue = shelf.catalogue;

  // Mint a short-lived URL for every file-backed resource in one round trip.
  const filePaths = resources
    .map((r) => r.file_path)
    .filter((p): p is string => typeof p === 'string' && p.length > 0);
  const signed = new Map<string, string>();
  if (filePaths.length > 0) {
    const { data: urls } = await supabase.storage
      .from('library-digital')
      .createSignedUrls(filePaths, SIGNED_URL_TTL);
    for (const entry of urls ?? []) {
      if (entry.signedUrl && entry.path) signed.set(entry.path, entry.signedUrl);
    }
  }

  const member = data?.member ?? null;
  const current = data?.current ?? [];
  const history = data?.history ?? [];
  const reservations = data?.reservations ?? [];
  /* Two different numbers, two names — see `./fines.ts` for the rule and for
     the divergence it exists to stop. `pendingFine` is what the desk will take;
     `accruingFine` is what is building up on books that are still out and is
     not owed by anybody yet. They are never added together. */
  const pendingFine = collectibleFineTotal(data);
  const accruingFine = accruingFineEstimate(current);

  const nothingAtAll =
    !member && current.length === 0 && history.length === 0 && reservations.length === 0;

  return (
    <div className="space-y-4">
      {childLabel && (
        <p className="text-sm text-muted-foreground">
          Library record for <span className="font-medium text-foreground">{childLabel}</span>
        </p>
      )}

      {!member && nothingAtAll ? (
        <EmptyState
          icon={BookOpen}
          title="No library membership yet"
          description="Once the school enrols this child as a library member, borrowed books and due dates appear here. Digital resources shared with the class are shown below when available."
        />
      ) : (
        <>
          {/* The shared `MetricTile` row every other portal register opens
              with, in place of four hand-rolled captioned figures.

              Two up from the narrowest width: FOUR of these stacked one per row
              is ~480px of figures on a 390px phone, so "Currently borrowed" —
              which is the page — opened below the fold. */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <MetricTile
              label="Books out"
              value={current.length}
              hint={
                member?.max_books
                  ? `${member.max_books} may be borrowed at a time`
                  : 'Currently borrowed'
              }
              icon={BookOpen}
              tone="info"
              index={0}
            />
            <MetricTile
              label="Overdue"
              value={current.filter((l) => l.is_overdue).length}
              hint={
                current.some((l) => l.is_overdue)
                  ? 'A fine builds up for every day past the due date'
                  : 'Nothing is past its due date'
              }
              icon={Clock}
              tone={current.some((l) => l.is_overdue) ? 'destructive' : 'success'}
              index={1}
            />
            <MetricTile
              label="Reservations"
              value={reservations.length}
              hint={
                reservations.length === 0
                  ? 'Nothing on hold'
                  : 'You are told when a copy is ready'
              }
              icon={BookOpenCheck}
              tone={reservations.length > 0 ? 'primary' : 'neutral'}
              index={2}
            />
            {/* The hint reads "Nothing owed" only when nothing is building up
                either. It said that unconditionally whenever `pendingFine` was
                nought — including over a borrowed row two panels down reading
                "Fine so far ₹50" — which looks like one of the two figures
                being wrong rather than like the rule it actually is: an open
                loan's fine is visible but not collectible until the book is
                back. Said in words here, so the family is not left to guess
                which number to believe. */}
            <MetricTile
              label="Pending fine"
              value={formatCurrency(pendingFine)}
              hint={
                pendingFine > 0
                  ? 'Payable at the library desk'
                  : accruingFine > 0
                    ? `Nothing owed yet — ${formatCurrency(accruingFine)} building up on books still out`
                    : 'Nothing owed'
              }
              icon={Wallet}
              tone={pendingFine > 0 || accruingFine > 0 ? 'warning' : 'success'}
              index={3}
            />
          </div>

          {member?.status === 'blocked' && (
            /* Deliberately NOT a panel: this is an alert about the whole
               screen, not one more register on it. Same shape the documents
               and forms pages give their "something needs you" banner. */
            <Card className="border-destructive/40 bg-destructive/5">
              <CardContent className="flex items-start gap-2.5 pt-5">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                <div>
                  <p className="text-sm font-medium">This membership is blocked</p>
                  <p className="text-xs text-muted-foreground">
                    Nothing can be borrowed until the library desk lifts it. Please speak to them.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {current.length > 0 && (
            <Section title="Currently borrowed" hint="What is out, and when it is due back." icon={BookOpen} tone="emerald">
              <ul className="divide-y rounded-lg border">
                {current.map((loan) => (
                  <li key={loan.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{loan.book_title}</p>
                      <p className="text-xs text-muted-foreground">
                        Issued {formatDate(loan.issued_at)}
                        {loan.renewal_count > 0 &&
                          ` · renewed ${loan.renewal_count}×`}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge variant={loan.is_overdue ? 'destructive' : 'outline'}>
                        {loan.is_overdue
                          ? `${loan.overdue_days}d overdue`
                          : `Due ${formatDate(loan.due_date)}`}
                      </Badge>
                      {loan.fine_amount > 0 && (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          Fine so far {formatCurrency(loan.fine_amount)}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {reservations.length > 0 && (
            <Section title="Reservations" hint="Titles waiting for a copy to come free." icon={BookOpenCheck} tone="violet">
              <ul className="divide-y rounded-lg border">
                {reservations.map((res) => (
                  <li key={res.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{res.book_title}</p>
                      <p className="text-xs text-muted-foreground">
                        Reserved {formatDate(res.reservation_date)}
                      </p>
                    </div>
                    <Badge variant={res.status === 'available' ? 'default' : 'secondary'}>
                      {res.status === 'available'
                        ? res.expiry_date
                          ? `Ready — collect by ${formatDate(res.expiry_date)}`
                          : 'Ready to collect'
                        : `In queue · #${res.queue_number}`}
                    </Badge>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {history.length > 0 && (
            <Section title="Reading history" hint="Everything returned, and any fine it carried." icon={Clock} tone="slate">
              <ul className="divide-y rounded-lg border">
                {history.map((loan) => (
                  <li key={loan.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{loan.book_title}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(loan.issued_at)}
                        {loan.returned_at
                          ? ` — returned ${formatDate(loan.returned_at)}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {loan.status === 'lost' && <Badge variant="destructive">Lost</Badge>}
                      {loan.fine_outstanding > 0 && (
                        <span className="text-xs text-destructive tabular-nums">
                          {formatCurrency(loan.fine_outstanding)} due
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}

      <Section title="Search the catalogue" hint="Every title the library holds." icon={Search} tone="sky">
        <PortalBookSearch books={catalogue ?? []} />
      </Section>

      <Section title="Digital resources" hint="What the library has shared with this class." icon={Video} tone="amber">
        {resources.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            The library has not shared any digital resources with this class yet.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {resources.map((resource) => {
              const Icon = RESOURCE_ICON[resource.resource_type] ?? FileText;
              const href = resource.file_path
                ? signed.get(resource.file_path)
                : resource.external_url ?? undefined;
              return (
                <li key={resource.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{resource.title}</p>
                      {resource.description && (
                        <p className="text-xs text-muted-foreground">
                          {resource.description}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant="outline">{RESOURCE_LABEL[resource.resource_type]}</Badge>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm font-medium text-primary-strong underline underline-offset-2"
                      >
                        Open
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">Unavailable</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}

/**
 * A block of the library screen.
 *
 * `PortalPanel` rather than a bare `Card`, so both portals carry the same
 * crown-and-chip vocabulary as every other portal register and as the staff
 * work screens. The rows inside keep their own shapes — a loan row stacks a
 * badge over a running fine, which `PanelRow`'s single value slot cannot say.
 */
function Section({
  title,
  hint,
  icon,
  tone,
  children,
}: {
  title: string;
  hint: string;
  icon: typeof BookOpen;
  tone: PanelTone;
  children: React.ReactNode;
}) {
  return (
    <PortalPanel tone={tone} icon={icon} title={title} hint={hint}>
      {children}
    </PortalPanel>
  );
}
