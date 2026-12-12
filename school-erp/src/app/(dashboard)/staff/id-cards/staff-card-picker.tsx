'use client';

import { Camera, CameraOff, Check, IdCard, Loader2, Search, X } from '@/components/icons';
import { useMemo, useState } from 'react';

import { CardSheetPreviewDialog, type CardSheet } from '@/components/shared/card-sheet-preview-dialog';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { notifyActionFailure } from '@/components/feedback/notice';
import { printStaffIdCards } from '@/features/staff/letter-actions';
import { cardPhrase, paperPhrase, sheetsFor } from '@/features/templates/card-capacity';
import { cn } from '@/lib/utils';

export interface StaffCardCandidate {
  id: string;
  name: string;
  employeeNo: string | null;
  role: string | null;
  department: string | null;
  photoUrl: string | null;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/**
 * Choosing whose cards to print.
 *
 * Everyone is ticked to begin with, because a card run is normally the whole
 * department and the two exceptions are the ones the office knows about. That
 * is the opposite of the bulk EXIT dialog, where nobody is ticked — the cost of
 * a wrong tick there is a person removed from the timetable, and here it is a
 * wasted card.
 *
 * The photograph is on the row, at roughly the size the card prints it, for the
 * same reason it is on the children's: the clerk is proofreading faces, and
 * "no photograph" in grey text catches only the absent one, never the wrong one.
 *
 * ── Why the button says Preview and not Print ───────────────────────────────
 * It said Print, and it opened a window that raised a print dialog over a page
 * nobody had looked at. Everything a card run gets wrong is only visible on the
 * laid-out sheet — a design that fits nine to a page instead of ten, a face on
 * file that belongs to somebody who left — and finding it after the guillotine
 * costs a box of blanks. So the sheet is drawn first, and Print and Download
 * both live on the far side of it. See `CardSheetPreviewDialog`.
 */
export function StaffCardPicker({
  staff,
  pageSize,
}: {
  staff: StaffCardCandidate[];
  /**
   * The paper the design names, so every count here is about the sheet that
   * comes out of the tray. A card-size design (0506) holds one card a page.
   */
  pageSize?: string;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(staff.map((row) => row.id)));
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [sheet, setSheet] = useState<CardSheet | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return staff;
    return staff.filter(
      (person) =>
        person.name.toLowerCase().includes(needle) ||
        (person.employeeNo ?? '').toLowerCase().includes(needle) ||
        (person.role ?? '').toLowerCase().includes(needle) ||
        (person.department ?? '').toLowerCase().includes(needle),
    );
  }, [staff, query]);

  const chosen = staff.filter((person) => picked.has(person.id));
  const missing = chosen.filter((person) => !person.photoUrl).length;
  /**
   * Counted over `shown`, not the whole staffroom.
   *
   * "Everyone" was already scoped to the search; these two were not, so with
   * "science" in the box, "With a photograph" ticked all forty and Clear
   * untucked all forty — the search silently undone by the control next to it.
   * All three picks now act on exactly what is on screen, and say so.
   */
  const shownWithPhoto = shown.filter((person) => person.photoUrl).length;
  const sheets = sheetsFor(chosen.length, pageSize);
  const allShownPicked = shown.length > 0 && shown.every((person) => picked.has(person.id));

  /** Lay the sheet out and show it. Nothing is printed until the preview says so. */
  async function preview() {
    if (chosen.length === 0) return;
    setPreviewing(true);
    setSheet(null);
    setPending(true);
    const result = await printStaffIdCards(chosen.map((person) => person.id));
    setPending(false);
    if (!result.ok) {
      setPreviewing(false);
      notifyActionFailure(result);
      return;
    }
    setSheet(result.data);
  }

  return (
    <div className="space-y-4">
      {/* Selection controls. Named picks rather than one "select all", because
          "everyone whose photograph has arrived" is the choice an office
          actually makes — and ticking that by hand down a staffroom of forty is
          where somebody gets missed. */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/60 p-2.5">
        {/*
          ── Why this is a <button role="checkbox"> and not a <label> ─────────
          It was `<label><Checkbox/>…</label>`, and Radix's Checkbox renders a
          BUTTON. A button is a labelable element, so the label forwarded each
          activation back into it and the two bounced until the main thread
          stopped answering — the first tick on this screen froze the tab, and
          nobody had reported it because the list arrives fully ticked and the
          common path is to press Preview without touching a row.

          One control that draws its own box breaks the loop. Same fix as the
          student picker, and the house form is `Tickable` in board-atoms.
        */}
        <button
          type="button"
          role="checkbox"
          aria-checked={allShownPicked}
          onClick={() =>
            setPicked((current) => {
              const next = new Set(current);
              for (const person of shown) {
                if (allShownPicked) next.delete(person.id);
                else next.add(person.id);
              }
              return next;
            })
          }
          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent/40"
        >
          <span
            className={cn(
              'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
              allShownPicked ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
            )}
            aria-hidden
          >
            {allShownPicked && <Check className="size-3" />}
          </span>
          {query.trim() ? `All ${shown.length} shown` : 'Everyone'}
        </button>

        <span className="h-5 w-px bg-border" aria-hidden />

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={shownWithPhoto === 0}
          onClick={() =>
            setPicked((current) => {
              const next = new Set(current);
              for (const person of shown) {
                if (person.photoUrl) next.add(person.id);
                else next.delete(person.id);
              }
              return next;
            })
          }
        >
          <Camera className="size-4" aria-hidden />
          With a photograph
          <span className="ml-1 tabular-nums opacity-70">{shownWithPhoto}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={picked.size === 0}
          onClick={() =>
            setPicked((current) => {
              const next = new Set(current);
              for (const person of shown) next.delete(person.id);
              return next;
            })
          }
        >
          <X className="size-4" aria-hidden />
          {query.trim() ? 'Clear these' : 'Clear'}
        </Button>

        <div className="relative ml-auto w-full sm:w-56">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a name, number or role…"
            className="h-9 pl-8"
            aria-label="Search the staff list"
          />
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface/60 px-4 py-8 text-center text-sm text-muted-foreground">
          Nobody on the staff matches “{query}”.
          {chosen.length > 0 && ` ${cardPhrase(chosen.length)} still chosen.`}
        </p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
          {shown.map((person) => {
            const on = picked.has(person.id);
            return (
              <li key={person.id}>
                {/* Same freeze as the toolbar above, on every row. The card
                    keeps its own look; only the element changed. */}
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={person.name}
                  onClick={() =>
                    setPicked((current) => {
                      const next = new Set(current);
                      if (on) next.delete(person.id);
                      else next.add(person.id);
                      return next;
                    })
                  }
                  className={cn(
                    'group relative flex h-full w-full cursor-pointer items-center gap-3 rounded-lg border p-2.5 text-left transition-colors',
                    on
                      ? 'border-primary/45 bg-primary-subtle/40'
                      : 'border-border bg-card hover:border-border/70 hover:bg-accent/30',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
                      on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                    )}
                    aria-hidden
                  >
                    {on && <Check className="size-3" />}
                  </span>

                  {/* Squared off, not a circle: this is the frame the card
                      prints, and a round crop hides exactly the head-and-
                      shoulders margin a passport photograph is judged on. */}
                  <Avatar className="size-11 rounded-md">
                    {person.photoUrl && <AvatarImage src={person.photoUrl} alt="" />}
                    <AvatarFallback className="rounded-md text-xs">
                      {initials(person.name)}
                    </AvatarFallback>
                  </Avatar>

                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{person.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[person.employeeNo, person.role, person.department]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </span>
                  </div>

                  {!person.photoUrl && (
                    <Badge
                      variant="warning"
                      className="shrink-0"
                      title="The card prints with an empty frame"
                    >
                      <CameraOff aria-hidden />
                      No photo
                    </Badge>
                  )}

                  {on && (
                    <span
                      className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs"
                      aria-hidden
                    >
                      <Check className="size-3" />
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/*
        Whose names are hidden, and how many. Without it the dock reads "17 of
        17 chosen" above a list of three, and the office cannot tell whether the
        other fourteen survived the search — which is the question a search
        raises. Same line as the student picker.
      */}
      {query.trim() !== '' && shown.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Showing {shown.length} of {staff.length}. The rest keep whatever was already
          ticked.
        </p>
      )}

      {/* The house action dock: `bottom` comes from `--app-dock-inset` so the
          bar clears the navigation dock on the layouts that have one. Same bar
          as the bulk tab, so switching halves does not move the button. */}
      <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
        <IdCard className="size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm">
          <span className="font-semibold tabular-nums">{chosen.length}</span>
          <span className="text-muted-foreground"> of {staff.length} chosen</span>
          {chosen.length > 0 && (
            <span className="text-muted-foreground">
              {' '}
              · {paperPhrase(chosen.length, pageSize)}
            </span>
          )}
        </p>

        {missing > 0 && (
          <Badge variant="warning">
            <CameraOff aria-hidden />
            {missing} chosen without a photograph — the frame prints empty
          </Badge>
        )}

        <Button className="ml-auto" disabled={pending || chosen.length === 0} onClick={preview}>
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <IdCard className="size-4" aria-hidden />
          )}
          Preview {chosen.length > 0 ? cardPhrase(chosen.length) : 'cards'}
        </Button>
      </div>

      <CardSheetPreviewDialog
        sheet={sheet}
        open={previewing}
        onOpenChange={(next) => {
          setPreviewing(next);
          if (!next) setSheet(null);
        }}
        pages={sheets}
        note="Print opens the print sheet for this page of cards, and Download saves the same document as a file. Cut along the dashed guides."
      />
    </div>
  );
}
