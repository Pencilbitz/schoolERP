import type { Metadata } from 'next';

import { CircleCheck, FileText, TriangleAlert, Upload } from '@/components/icons';
import { Meter } from '@/components/shared/board-atoms';
import { PanelList, PortalPanel } from '@/features/parents/portal-panel';
import { DocumentRowActions } from '@/features/parents/document-actions-row';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';
import { PreviewNotice } from '@/features/parents/portal-states';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { DocumentStatus } from '@/types/database';

export const metadata: Metadata = { title: 'Documents' };

/**
 * What the school is still waiting for from this family — and the way to send
 * it without walking to the office.
 *
 * ── The line this screen used to hold, and where it went ────────────────────
 * It read: "No upload here: a document arriving without somebody at the office
 * having checked the original against it is not the same document, and this
 * screen deliberately does not pretend otherwise." That argument was right and
 * it is kept — in the OUTCOME rather than in the absence of a button. A copy a
 * family sends lands as `soft_copy`, "Copy received", and only a clerk can move
 * it to "Received". The office's judgement was never the thing to remove; the
 * walk to the office to begin the conversation was.
 *
 * Whether any of it is offered is the SCHOOL's decision, per role:
 * `parent_documents` carries `edit` ("Submit") and `print` ("Download") now. A
 * school that wants originals presented at the window leaves them unticked and
 * this page is exactly what it was.
 *
 * ── Why the outstanding list leads ─────────────────────────────────────────
 * This is the one list on the portal a family can act on. A tidy alphabetical
 * register buries the two rows that need doing among the eleven that do not, so
 * what is still needed comes first, with the controls on it, and the settled
 * ones sit below where they can be checked rather than worked through.
 */

const STATUS: Record<
  DocumentStatus,
  { label: string; chip: string; hint: string }
> = {
  pending: {
    label: 'Still needed',
    chip: 'bg-destructive-subtle text-destructive',
    hint: 'The school has not received this yet.',
  },
  soft_copy: {
    label: 'Copy received',
    chip: 'bg-warning-subtle text-warning-strong',
    hint: 'A copy is with the school. They will check it against the original.',
  },
  collected: {
    label: 'Received',
    chip: 'bg-success-subtle text-success-strong',
    hint: 'The school has seen the original. Nothing more to do.',
  },
};

/** Issue date, expiry and note, in that order — or nothing, when there is none. */
function detail(row: {
  issued_on: string | null;
  expires_on: string | null;
  note: string | null;
}): string {
  return [
    row.issued_on ? `Issued ${formatDate(row.issued_on)}` : null,
    row.expires_on ? `Expires ${formatDate(row.expires_on)}` : null,
    row.note,
  ]
    .filter(Boolean)
    .join(' · ');
}

export default async function ParentDocumentsPage() {
  const session = await requireParentPage('parent_documents');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Documents" description="What the school still needs." />
        <PreviewNotice what="documents" />
      </>
    );
  }

  const supabase = await createClient();
  const { data: rows } = await supabase
    .from('student_documents')
    .select('id, name, status, issued_on, expires_on, note, file_url')
    .eq('student_id', child.id)
    .order('status')
    .order('name');

  const documents = rows ?? [];
  const outstanding = documents.filter((row) => row.status === 'pending');
  const settled = documents.filter((row) => row.status !== 'pending');
  const onFile = documents.length - outstanding.length;

  /*
   * The school's two decisions, and the year.
   *
   * `edit` is never held in a year the family is only reading — the portal's
   * banner promises nothing there can be acted on, and a document filed against
   * a session the child has been promoted out of is a row nobody will look at.
   * Download is not an action in that sense, so it survives the switch: a
   * family may take a copy of last year's transfer certificate.
   */
  const canUpload = sessionCan(session, 'parent_documents', 'edit') && !session.isReadOnlyYear;
  const canDownload = sessionCan(session, 'parent_documents', 'print');

  /** One row of the checklist, wherever it appears. */
  function Row({ row }: { row: (typeof documents)[number] }) {
    const state = STATUS[row.status];
    const note = detail(row);

    return (
      <li className="space-y-2.5 px-4 py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
          <div className="min-w-0 flex-1 basis-40">
            <p className="text-sm font-semibold">{row.name}</p>
            <p className="text-xs text-muted-foreground">{note || state.hint}</p>
          </div>
          <span
            className={cn(
              'inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold',
              state.chip,
            )}
          >
            {state.label}
          </span>
        </div>

        {/* Sending is offered on everything EXCEPT a document the office has
            already seen the original of. There is nothing a copy adds to
            "Received", and a Send button under it invites a family to do work
            that changes nothing — the commonest way a checklist stops being
            believed. A copy already sent can still be replaced, because a
            clearer scan of a blurred one is worth having. */}
        <DocumentRowActions
          studentId={child!.id}
          documentId={row.id}
          documentName={row.name}
          hasFile={Boolean(row.file_url)}
          canUpload={canUpload && row.status !== 'collected'}
          canDownload={canDownload}
        />
      </li>
    );
  }

  return (
    <>
      <PageHeader
        title="Documents"
        description={`What the school has on file for ${child.first_name}, and what it is still waiting for.`}
      />

      {documents.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No document checklist"
          description="There is no list of documents for this child yet."
        />
      ) : (
        <div className="space-y-4">
          {/* ── The answer ──────────────────────────────────────────────────
              One count, one bar, one sentence. This replaced two stat tiles
              whose captions a reader had to pair up before the figures meant
              anything — and a bar says "nine of eleven" faster than two
              numbers and a division. */}
          <section className="overflow-hidden rounded-card border border-card-border bg-card text-card-foreground shadow-[var(--card-shadow)]">
            <div
              className={cn(
                'h-[3px] w-full bg-gradient-to-r',
                outstanding.length > 0
                  ? 'from-warning via-warning/60 to-warning/5'
                  : 'from-success via-success/60 to-success/5',
              )}
              aria-hidden
            />
            <div
              className={cn(
                'space-y-3 bg-gradient-to-br to-transparent p-5',
                outstanding.length > 0 ? 'from-warning-subtle/70' : 'from-success-subtle/70',
              )}
            >
              <p className="flex items-center gap-2 text-sm font-semibold">
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-lg',
                    outstanding.length > 0
                      ? 'bg-warning-subtle text-warning-strong'
                      : 'bg-success-subtle text-success-strong',
                  )}
                  aria-hidden
                >
                  {outstanding.length > 0 ? (
                    <TriangleAlert className="size-4" />
                  ) : (
                    <CircleCheck className="size-4" />
                  )}
                </span>
                {outstanding.length > 0
                  ? `${outstanding.length} document${outstanding.length === 1 ? '' : 's'} still needed`
                  : 'The school has everything it asked for'}
              </p>

              <p className="text-[2rem] leading-none font-bold tracking-tight [font-variant-numeric:proportional-nums]">
                {`${onFile} of ${documents.length}`}
              </p>

              <Meter done={onFile} total={documents.length} className="max-w-sm" />

              <p className="max-w-md text-sm text-muted-foreground">
                {outstanding.length === 0
                  ? 'Nothing is outstanding on this checklist.'
                  : canUpload
                    ? 'Upload a photo or scan. Bring the original to the school office on your next visit.'
                    : 'Please bring the originals to the school office.'}
              </p>
            </div>
          </section>

          {outstanding.length > 0 && (
            <PortalPanel
              tone="amber"
              icon={Upload}
              title="Still needed"
              hint={
                canUpload
                  ? 'Send a copy now — a photo of the paper is enough to start.'
                  : 'Bring the original to the school office.'
              }
              footer="The office marks a document received once it has seen the original."
            >
              <PanelList>
                {outstanding.map((row) => (
                  <Row key={row.id} row={row} />
                ))}
              </PanelList>
            </PortalPanel>
          )}

          {settled.length > 0 && (
            <PortalPanel
              tone="emerald"
              icon={CircleCheck}
              title="Already with the school"
              hint="Nothing to do on these."
              footer={`${settled.length} of ${documents.length} on the checklist.`}
            >
              <PanelList>
                {settled.map((row) => (
                  <Row key={row.id} row={row} />
                ))}
              </PanelList>
            </PortalPanel>
          )}
        </div>
      )}
    </>
  );
}
