'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { TemplateNumbering } from '@/features/templates/queries';
import type { RivalClaim } from '@/features/templates/mapping-overlap';
import { axisWords } from '@/features/templates/primary-axis';
import { deriveMappingType, mappingTypeWords } from '@/features/templates/mapping-type';
import { ClassMappingDialog, MappedClasses } from '@/features/templates/templates-manager';
import type { DocumentTemplateRow, TemplateKind } from '@/types/database';

/**
 * When this design is used, on the page where it is being designed.
 *
 * ── The gap this fills ─────────────────────────────────────────────────────
 * The designer showed the document and nothing about WHO GETS IT. A school
 * opening "Edit Fee Receipt" could change every line on the paper and had no way
 * to see — let alone change — that this is the Transport book, or that it serves
 * every class because nobody ever mapped it. The answer lived in one place: back
 * on the gallery, behind a card's ⋮ → mapping. So the two halves of the same
 * object were on two screens, and the half that decides whether the design is
 * ever REACHED was the hidden one.
 *
 * ── Why it opens the gallery's dialog rather than drawing its own picker ────
 * The mapping is not a pair of lists — it is a claim judged against every other
 * live design of the same kind, and the dialog is where that judgement is shown:
 * a class another book already holds is struck through and named, an unmapped
 * design that would collide with an existing unmapped one is warned about, and
 * the numbering run is settled in the same breath. A second picker here would be
 * a second copy of `findClaimConflicts`, and the way it would drift is the one
 * this repo has already paid for — a screen that lets a school tick something
 * the save then refuses, with nothing saying which of the two is wrong.
 *
 * So this is a summary and a button. The rule has one implementation.
 */
export function TemplateMappingPanel({
  template,
  kind,
  classes,
  selected,
  heads,
  selectedHeads,
  headsAxis,
  numbering,
  rivals,
  issued = false,
  canEdit,
}: {
  template: DocumentTemplateRow;
  kind: TemplateKind;
  classes: { id: string; name: string }[];
  selected: string[];
  heads: { id: string; name: string; hint?: string }[];
  selectedHeads: string[];
  headsAxis: 'fee_type' | 'application_fee';
  numbering: TemplateNumbering | null;
  /** Every other live design of this kind, for the overlap rule. */
  rivals: RivalClaim[];
  /** Whether a receipt has already been issued from this design (0557). */
  issued?: boolean;
  canEdit: boolean;
}) {
  const [open, setOpen] = useState(false);
  const words = axisWords(kind);

  /*
    Names in the school's own order, not the order the mapping rows were
    inserted in. A design that gained UKG first read "UKG, Nursery, LKG", which
    says nothing as a group; by the school's sequence it reads as the
    pre-primary form at a glance. Same reasoning as the gallery card's.
  */
  const classNames = classes.filter((row) => selected.includes(row.id)).map((row) => row.name);
  const headNames = heads.filter((row) => selectedHeads.includes(row.id)).map((row) => row.name);

  const offersHeads = heads.length > 0;

  /** How this design is addressed, in the words the dialog uses for it. */
  const mappingType = deriveMappingType(selected, selectedHeads);
  const typeCopy =
    offersHeads && mappingType
      ? mappingTypeWords(mappingType, words, headsAxis === 'application_fee' ? 'application fee' : 'fee head')
      : null;

  return (
    <>
      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div className="min-w-0 space-y-1.5">
            <h2 className="text-sm font-semibold tracking-tight">
              {offersHeads ? 'When is this design used?' : `Which ${words.many} use this design`}
            </h2>

            <MappedClasses
              classNames={classNames}
              everyClass={classNames.length === 0}
              words={words}
              headNames={headNames}
            />

            {/*
              The precedence rule, because this is the screen where somebody
              decides to make a second book and needs to know the first one does
              not simply stop applying. Only worth saying where there are two
              axes to rank.
            */}
            {/*
              The TYPE, named — "By fee head" — rather than left to be inferred
              from which chips happen to be present. A reader who sees only
              "Every class for Transport Fee" has to work out for themselves
              that this is the head-wise book; the panel may as well say so.
            */}
            {typeCopy && (
              <p className="text-xs text-muted-foreground">
                Addressed <span className="font-medium text-foreground">{typeCopy.label.toLowerCase()}</span>.{' '}
                {issued
                  ? 'Receipts have been issued from it, so that can no longer change — switch it off and map a new design to address it differently.'
                  : typeCopy.hint}
              </p>
            )}

            {offersHeads && !mappingType && (
              <p className="text-xs text-muted-foreground">
                Not addressed yet, so it serves everything the other designs do not claim.
              </p>
            )}
          </div>

          {canEdit && (
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              Change
            </Button>
          )}
        </CardContent>
      </Card>

      {open && (
        <ClassMappingDialog
          template={template}
          kind={kind}
          classes={classes}
          selected={selected}
          heads={heads}
          selectedHeads={selectedHeads}
          headsAxis={headsAxis}
          numbering={numbering}
          rivals={rivals}
          issued={issued}
          /*
            No `onOpenReceiptNumber`: that link closes this dialog and opens the
            gallery's fee-sequence dialog, which does not exist on this page. The
            prop is optional precisely so a caller without one can leave it off
            rather than draw a link that opens nothing.
          */
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
