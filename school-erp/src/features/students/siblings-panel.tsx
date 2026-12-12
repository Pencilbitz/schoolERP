'use client';

import { Loader2, Plus, X } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { removeExternalSibling, unlinkSibling } from '@/features/students/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

export interface SiblingCard {
  linkId: string;
  studentId: string;
  name: string;
  admissionNo: string | null;
  classSection: string | null;
  photoUrl: string | null;
}

export interface ExternalSibling {
  id: string;
  name: string;
  gender: string | null;
  dob: string | null;
  institution: string | null;
  course: string | null;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/**
 * Siblings, in the two forms they actually take.
 *
 * A sibling at this school is a link to another record — it follows them when
 * they change class, it can carry a sibling concession, and removing it from
 * either side removes it from both (0068 mirrors the row).
 *
 * A sibling elsewhere is four fields the school wrote down once. Showing them
 * together but not identically is the point: the first is something the school
 * can act on, the second is not.
 */
export function SiblingsPanel({
  studentId,
  siblings,
  external,
  canEdit,
}: {
  studentId: string;
  siblings: SiblingCard[];
  external: ExternalSibling[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [unlinking, setUnlinking] = useState<SiblingCard | null>(null);
  const [removing, setRemoving] = useState<ExternalSibling | null>(null);

  return (
    <div className="space-y-8">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Siblings from the same school</h2>
          {canEdit && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/students/${studentId}/siblings`}>
                <Plus className="size-4" aria-hidden />
                Add sibling
              </Link>
            </Button>
          )}
        </div>

        {siblings.length === 0 ? (
          <p className="rounded-lg border border-border px-4 py-8 text-center text-sm text-muted-foreground">
            No sibling of this student is on this school’s roll.
          </p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
            {siblings.map((sibling) => (
              <li
                key={sibling.linkId}
                className="relative overflow-hidden rounded-lg border border-border"
              >
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setUnlinking(sibling)}
                    className="absolute top-2 right-2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden />
                    <span className="sr-only">Unlink {sibling.name}</span>
                  </button>
                )}

                <Link
                  href={`/students/${sibling.studentId}`}
                  className="block p-5 text-center transition-colors hover:bg-accent/40"
                >
                  <Avatar className="mx-auto size-16">
                    {sibling.photoUrl && <AvatarImage src={sibling.photoUrl} alt="" />}
                    <AvatarFallback>{initials(sibling.name)}</AvatarFallback>
                  </Avatar>
                  <p className="mt-3 font-medium">{sibling.name}</p>
                  <p className="text-xs text-muted-foreground">{sibling.admissionNo ?? '—'}</p>
                </Link>

                <p className="border-t border-border bg-muted/30 px-4 py-2.5 text-center text-sm">
                  {sibling.classSection ?? '—'}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Siblings elsewhere</h2>
        {external.length === 0 ? (
          <p className="rounded-lg border border-border px-4 py-6 text-center text-sm text-muted-foreground">
            None recorded.
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {external.map((sibling) => (
              <li key={sibling.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{sibling.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {[sibling.gender, sibling.institution, sibling.course]
                      .filter(Boolean)
                      .join(' · ') || 'No further detail recorded'}
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setRemoving(sibling)}
                    className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden />
                    <span className="sr-only">Remove {sibling.name}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(unlinking)}
        onOpenChange={(next) => !next && setUnlinking(null)}
        title={`Unlink ${unlinking?.name ?? ''}?`}
        // Says what it does NOT do. The X on a card looks like deletion, and
        // the one thing a school must never fear from this screen is losing a
        // child's record by tidying up a family tree.
        description="Only the link between the two records goes. Neither student is deleted, and the link is removed from both sides."
        confirmLabel="Unlink"
        destructive
        onConfirm={() =>
          startTransition(async () => {
            if (!unlinking) return;
            if (toastResult(await unlinkSibling(unlinking.linkId), 'Sibling unlinked.')) {
              setUnlinking(null);
              router.refresh();
            }
          })
        }
      />

      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={`Remove ${removing?.name ?? ''}?`}
        description="This sibling is not a student here, so removing the entry removes the only record of them."
        confirmLabel="Remove"
        destructive
        onConfirm={() =>
          startTransition(async () => {
            if (!removing) return;
            if (toastResult(await removeExternalSibling(removing.id), 'Removed.')) {
              setRemoving(null);
              router.refresh();
            }
          })
        }
      />

      {pending && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Saving…
        </p>
      )}
    </div>
  );
}
