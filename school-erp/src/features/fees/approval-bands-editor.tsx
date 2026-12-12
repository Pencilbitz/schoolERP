"use client";

import { FeeHelp } from '@/features/fees/ui/fee-help';
import {
  ArrowDown,
  Loader2,
  Plus,
  ShieldCheck,
  TriangleAlert,
  X,
} from "@/components/icon-set";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/features/fees/settings-chrome";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { saveApprovalBands } from "@/features/fees/actions";
import type {
  ApprovalBand,
  BandCandidate,
} from "@/features/fees/approval-band-policy";
import { useTransition } from "@/hooks/use-transition";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { FeeApprovalAction } from "@/types/database";
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * How much may be given up before somebody signs, and who signs it.
 *
 * ── Why this is a table of bands and not more switches ─────────────────────
 * The switches above it can say two things: everything waits, or nothing does.
 * What a school says out loud is neither — "up to a hundred the clerk decides,
 * up to ten thousand the accountant signs, above that it comes to me" — and the
 * shape of that sentence is a ladder. So the control is a ladder.
 *
 * ── Why the bottom band's empty chain is not an error state ────────────────
 * A band with nobody in it is the feature, not an unfinished row: it is how a
 * school writes "no approval needed up to here". The editor therefore says so
 * in words on the row itself, in green rather than grey, because a row that
 * reads as incomplete is a row somebody fills in to make the warning go away.
 *
 * ── Why the last band has no ceiling box ───────────────────────────────────
 * Somebody has to be responsible for the largest amount, and a ceiling on the
 * top band would leave everything above it unbanded — which sends it back to
 * the on/off switch, silently, at exactly the amounts where that matters most.
 * The last row is drawn as "anything above", with no box to type a number into,
 * so the configuration that has a hole in it cannot be expressed.
 */

type DraftBand = { upper: string; approvers: string[] };

const NOBODY = "__nobody__";

export function ApprovalBandsEditor({
  action,
  title,
  description,
  bands,
  candidates,
  fallbackOn,
  canEdit,
}: {
  action: FeeApprovalAction;
  title: string;
  description: string;
  bands: ApprovalBand[];
  candidates: BandCandidate[];
  /** What the on/off switch says, for the sentence shown when there are no bands. */
  fallbackOn: boolean;
  canEdit: boolean;
}) {
  const [draft, setDraft] = useState<DraftBand[]>(() => toDraft(bands));
  const [pending, startTransition] = useTransition();

  const saved = JSON.stringify(toDraft(bands));
  const dirty = JSON.stringify(draft) !== saved;

  const nameOf = (id: string) =>
    candidates.find((person) => person.id === id)?.name ?? null;

  /**
   * A person named who no longer holds the grant.
   *
   * 0087's rule — being named does not confer the right — cuts both ways: the
   * band survives the grant being taken away, and the request then waits for a
   * signature the server will refuse. The picker only offers people who hold it
   * today, so this can only arise from a change made elsewhere, which is
   * exactly why it has to be said here rather than assumed away.
   */
  const stranded = draft
    .flatMap((band) => band.approvers)
    .filter((id) => !candidates.some((person) => person.id === id));

  function patch(index: number, next: Partial<DraftBand>) {
    setDraft((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...next } : row)),
    );
  }

  function addBand() {
    setDraft((rows) => {
      // The new band is inserted ABOVE the open-ended one, never after it: the
      // last row is by definition the top of the scale, and a school adding a
      // band is adding a rung below it.
      const next = [...rows];
      const at = Math.max(0, next.length - 1);
      next.splice(at, 0, { upper: "", approvers: [] });
      return next;
    });
  }

  function save() {
    startTransition(async () => {
      const result = await saveApprovalBands({
        action_key: action,
        bands: draft.map((band, index) => ({
          /*
           * The last row is the open-ended one whatever was typed in it — its
           * box is not rendered, so this is belt and braces against a draft
           * that was reordered.
           *
           * Every other row sends its ceiling as a NUMBER even when the box is
           * empty. `Number('')` is 0, which the schema refuses on that row with
           * "a band ceiling has to be more than nothing" — the sentence about
           * the actual mistake. Sending null instead would make an unfilled
           * middle band look like a second open-ended one, and the person would
           * be told to fix a rule they had not broken.
           */
          upper: index === draft.length - 1 ? null : Number(band.upper),
          approvers: band.approvers,
        })),
      });

      if (result.ok) {
        toast.success(
          draft.length === 0
            ? "Bands removed. Approval now follows the switch above."
            : "Saved. The amount now decides who signs.",
        );
        return;
      }
      notifyActionFailure(result, { title: "Those bands could not be saved." });
    });
  }

  return (
    <SettingsCard
      accent="violet"
      icon={ShieldCheck}
      tone={draft.length > 0 ? "primary" : "neutral"}
      title={title}
      description={description}
      badge={
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
            draft.length > 0
              ? "bg-primary-subtle text-primary-subtle-foreground"
              : "bg-muted text-muted-foreground",
          )}
        >
          {draft.length === 0
            ? "No bands"
            : `${draft.length} band${draft.length === 1 ? "" : "s"}`}
        </span>
      }
    >
      <>
        {draft.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            <strong className="text-foreground">No bands.</strong> Every amount
            is treated the same:{" "}
            {fallbackOn
              ? "each one waits for anybody holding the Approve permission on Fees."
              : "each one takes effect the moment it is raised, however large."}{" "}
            Add a band to make the amount decide.
          </p>
        ) : (
          <ol className="space-y-2">
            {draft.map((band, index) => {
              const top = index === draft.length - 1;
              const floor =
                index === 0 ? 0 : Number(draft[index - 1].upper || 0);
              const free = band.approvers.length === 0;

              return (
                <li
                  key={index}
                  className={cn(
                    "rounded-lg border p-3",
                    free
                      ? "border-success/45 bg-success-subtle/25"
                      : "border-border bg-card",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      {top ? "Anything above" : "Up to"}
                    </span>

                    <FeeHelp iconOnly title={top ? "Highest approval band" : "Approval band limit"}>
                      {top
                        ? "This band covers amounts above the previous band."
                        : "Enter the largest amount that uses the approvers in this band."}
                    </FeeHelp>

                    {top ? (
                      <span className="text-sm font-medium tabular-nums">
                        {formatCurrency(floor)}
                      </span>
                    ) : (
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        value={band.upper}
                        disabled={!canEdit}
                        onChange={(event) =>
                          patch(index, { upper: event.target.value })
                        }
                        className="h-8 w-32 tabular-nums"
                        aria-label={`Ceiling of band ${index + 1}`}
                      />
                    )}

                    <span className="text-xs text-muted-foreground">
                      {top
                        ? "— the open-ended band. Somebody has to be responsible for it."
                        : `— covers ${formatCurrency(floor + (index === 0 ? 0 : 1))} to ${
                            band.upper
                              ? formatCurrency(Number(band.upper))
                              : "…"
                          }`}
                    </span>

                    {canEdit && !top && draft.length > 1 && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="ms-auto size-7"
                        onClick={() =>
                          setDraft((rows) => rows.filter((_, i) => i !== index))
                        }
                        aria-label={`Remove band ${index + 1}`}
                      >
                        <X className="size-3.5" aria-hidden />
                      </Button>
                    )}
                  </div>

                  <div className="mt-2 space-y-1.5 ps-1">
                    {free ? (
                      <p className="text-sm font-medium text-success-strong">
                        No approval needed — takes effect the moment it is
                        raised.
                      </p>
                    ) : (
                      band.approvers.map((id, step) => (
                        <div
                          key={`${id}-${step}`}
                          className="flex items-center gap-2"
                        >
                          <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">
                            {step + 1}.
                          </span>

                          <Select
                            value={id}
                            disabled={!canEdit}
                            onValueChange={(next) =>
                              patch(index, {
                                approvers: band.approvers.map((entry, i) =>
                                  i === step ? next : entry,
                                ),
                              })
                            }
                          >
                            <SelectTrigger className="h-8 w-64">
                              {/* The label is passed explicitly: a bare
                                  <SelectValue /> renders blank here until the
                                  menu is first opened. */}
                              <SelectValue>
                                {nameOf(id) ?? "No longer an approver"}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {candidates.map((person) => (
                                <SelectItem
                                  key={person.id}
                                  value={person.id}
                                  disabled={
                                    person.id !== id &&
                                    band.approvers.includes(person.id)
                                  }
                                >
                                  {person.name}
                                  {person.isAdmin ? " · Administrator" : ""}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>

                          {step < band.approvers.length - 1 && (
                            <ArrowDown
                              className="size-3.5 text-muted-foreground"
                              aria-hidden
                            />
                          )}

                          {canEdit && (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="size-7"
                              onClick={() =>
                                patch(index, {
                                  approvers: band.approvers.filter(
                                    (_, i) => i !== step,
                                  ),
                                })
                              }
                              aria-label={`Remove signature ${step + 1}`}
                            >
                              <X className="size-3.5" aria-hidden />
                            </Button>
                          )}
                        </div>
                      ))
                    )}

                    {canEdit && (
                      <Select
                        value={NOBODY}
                        onValueChange={(next) => {
                          if (next === NOBODY) return;
                          patch(index, {
                            approvers: [...band.approvers, next],
                          });
                        }}
                      >
                        <SelectTrigger className="h-8 w-64 text-muted-foreground">
                          <SelectValue>
                            {band.approvers.length === 0
                              ? "Require a signature…"
                              : "Then also…"}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {candidates
                            .filter(
                              (person) => !band.approvers.includes(person.id),
                            )
                            .map((person) => (
                              <SelectItem key={person.id} value={person.id}>
                                {person.name}
                                {person.isAdmin ? " · Administrator" : ""}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {candidates.length === 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-destructive/45 bg-destructive-subtle/40 p-3 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <strong>No one holds the Approve permission on Fees.</strong> There is
              no one to put in a band. Give a role that permission under Settings →
              Roles first.
            </span>
          </p>
        )}

        {stranded.length > 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle/45 p-3 text-sm text-warning-strong">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <strong>
                {stranded.length} person{stranded.length === 1 ? "" : "s"} named
                here no longer holds the Approve permission on Fees.
              </strong>{" "}
              Anything that reaches their step will wait for a signature the
              server will refuse. Replace them, or restore the grant.
            </span>
          </p>
        )}

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={addBand}>
              <Plus className="size-3.5" aria-hidden />
              {draft.length === 0 ? "Band this by amount" : "Add a band"}
            </Button>

            {draft.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDraft([])}
                className="text-muted-foreground"
              >
                Remove all bands
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              className="ms-auto"
              disabled={!dirty || pending}
              onClick={save}
            >
              {pending && (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              )}
              Save bands
            </Button>
          </div>
        )}
      </>
    </SettingsCard>
  );
}

/**
 * The saved bands as the editor holds them — ceilings as strings, because a
 * half-typed number in a controlled input is a string and coercing it on every
 * keystroke would fight the person typing.
 *
 * The empty ladder is a real state, not an unfinished one: it means "not banded
 * at all", and the switch above decides. That is why the first click on "Band
 * this by amount" produces the OPEN-ENDED band rather than a ceiling — a school
 * that has just started laddering is describing the top of the scale, and every
 * band after it is a rung inserted underneath.
 */
function toDraft(bands: ApprovalBand[]): DraftBand[] {
  return bands.map((band) => ({
    upper: band.upper === null ? "" : String(band.upper),
    approvers: band.approvers,
  }));
}
