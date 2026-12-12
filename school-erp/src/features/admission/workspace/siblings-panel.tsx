'use client';

import { Loader2, RefreshCw, Users } from '@/components/icon-set';
import Link from 'next/link';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { describeSiblingMatch } from '@/features/admission/constants';
import { recheckSiblings } from '@/features/admission/actions';
import type { EnquirySiblingMatch } from '@/features/admission/queries';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * "This family is already here."
 *
 * Sits above the tabs rather than inside one, because it is not an aspect of
 * the record — it is a fact about the family that changes how the registrar
 * handles every tab: the sibling concession on Fees, the documents already on
 * file, the number to ring on Follow-ups.
 *
 * ── Why a strong match and a guess do not look alike ───────────────────────
 * A mobile number or an email identifies a household; one parent name does not,
 * in a country where a class list holds four boys with the same father's name.
 * The matcher tells the two apart (0228) and so does this: the strong ones are
 * stated, the rest are offered as something to check. A screen that says
 * "sibling found" with equal confidence in both is believed twice and then
 * never again.
 *
 * ── Why nothing here is automatic beyond the telling ───────────────────────
 * No concession is applied and no seat is held. The school is told, beside the
 * record, and decides — a fee concession granted on a name match is a
 * concession granted on a coincidence.
 */
export function SiblingsPanel({
  enquiryId,
  siblings,
  canEdit,
}: {
  enquiryId: string;
  siblings: EnquirySiblingMatch[];
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();

  const strong = siblings.filter((match) => match.confidence === 'strong');
  const possible = siblings.filter((match) => match.confidence !== 'strong');

  function recheck() {
    startTransition(async () => {
      const result = await recheckSiblings(enquiryId);
      if (!result.ok) {
        notifyActionFailure(result, { title: 'The family could not be checked just now.' });
        return;
      }
      toast.success(
        result.data.found === 0
          ? 'No child of this family is enrolled here.'
          : result.data.found === 1
            ? 'One child of this family is enrolled here.'
            : `${result.data.found} children of this family are enrolled here.`,
      );
    });
  }

  // Nothing found is worth saying only where somebody might be waiting for it —
  // and only to somebody who can ask again. A reader with no button gets no
  // empty box.
  if (siblings.length === 0) {
    if (!canEdit) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-3">
        <p className="text-xs text-muted-foreground">
          No sibling of this child was found among the students enrolled here. The
          search matched on the parents&rsquo; names, the mobile number and
          the email on this record.
        </p>
        <Button variant="outline" size="sm" onClick={recheck} disabled={pending}>
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="size-4" aria-hidden />
          )}
          Check again
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-info/40 bg-info-subtle/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <Users className="mt-0.5 size-4 shrink-0 text-info-strong" aria-hidden />
          <div>
            <p className="text-sm font-medium">
              {strong.length > 0
                ? 'This family already has a child in this school'
                : 'This family may already have a child in this school'}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Found automatically from the parents&rsquo; names, the mobile number and the email on
              this record. Nothing has been applied — no concession, no seat.
            </p>
          </div>
        </div>
        {canEdit && (
          <Button variant="outline" size="sm" onClick={recheck} disabled={pending}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="size-4" aria-hidden />
            )}
            Check again
          </Button>
        )}
      </div>

      <ul className="mt-3 space-y-2">
        {[...strong, ...possible].map((match) => (
          <li
            key={match.studentId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background p-2.5"
          >
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <Link href={`/students/${match.studentId}`} className="hover:underline">
                  {match.name}
                </Link>
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[0.65rem] font-medium',
                    match.confidence === 'strong'
                      ? 'bg-info-subtle text-info-strong'
                      : 'bg-muted text-muted-foreground',
                  )}
                >
                  {match.confidence === 'strong' ? 'Sibling' : 'Possible sibling'}
                </span>
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[
                  [match.className, match.section].filter(Boolean).join(' · ') || 'No class',
                  match.admissionNo,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">{describeSiblingMatch(match.matchedOn)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
