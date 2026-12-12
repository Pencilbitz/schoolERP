'use client';

import { Camera, CameraOff, Check, IdCard, Loader2, Search, X } from '@/components/icons';
import { useMemo, useState } from 'react';

import { CardSheetPreviewDialog, type CardSheet } from '@/components/shared/card-sheet-preview-dialog';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { notifyActionFailure } from '@/components/feedback/notice';
import { printIdCards } from '@/features/students/actions';
import { cardPhrase, sheetPhrase, sheetsFor } from '@/features/templates/card-capacity';
import { cn } from '@/lib/utils';

export interface CardCandidate {
  id: string;
  name: string;
  admissionNo: string | null;
  rollNo: number | null;
  classSection: string | null;
  hasPhoto: boolean;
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
 * ── Why the photo state is on every row ─────────────────────────────────────
 * A card without a photograph still prints — with an empty frame the office
 * sticks a photo onto — but nobody wants to discover that after cutting up
 * forty sheets. The count is shown before the print, so a school can chase the
 * missing photographs first or decide to go ahead knowingly.
 *
 * ── Why the photograph itself is on the row, not just its absence ───────────
 * The row used to carry initials in a circle, which answered "is there a photo"
 * and not "is it the right one". A face on file that belongs to the child who
 * left last year prints just as happily as a correct one, and a hundred wrong
 * cards are found by a class teacher rather than by this screen. Thumbnails are
 * the only place that mistake is catchable before the paper.
 *
 * ── Why the button says Preview and not Print ───────────────────────────────
 * It said Print, and the next thing anybody saw was a browser print dialog over
 * a page of cards in a window opened for it. Everything a card run gets wrong is
 * only visible on the LAID-OUT sheet — a design that fits nine to a page instead
 * of ten, a face on file that belongs to the child who left last year — and a
 * school found those with a guillotine. The sheet is drawn first now, and Print
 * and Download are both on the far side of looking at it. Staff cards work the
 * same way, off the same dialog.
 *
 * ── Why the action bar is at the bottom ─────────────────────────────────────
 * A class of forty is two screens of scrolling. A toolbar at the top means
 * unticking a child at the end of the roll and then scrolling back up to a
 * count you can no longer see. Sticky at the bottom, the tally and the button
 * stay under the thumb the whole way down the roll.
 */
export function IdCardPicker({
  students,
  pageSize,
}: {
  students: CardCandidate[];
  /**
   * The paper the design names, so every count on this screen is about the
   * sheet that will actually come out of the tray. A card-size design (0506)
   * holds one card a page.
   */
  pageSize?: string;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(students.map((s) => s.id)));
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [sheet, setSheet] = useState<CardSheet | null>(null);
  const [previewing, setPreviewing] = useState(false);

  /**
   * What the search is looking at.
   *
   * Name, admission number and class — the three things an office has in front
   * of it when somebody asks for a duplicate card. Roll number too, because a
   * class teacher asks by it.
   *
   * Filtering NARROWS THE VIEW AND NOTHING ELSE. A child scrolled past is
   * still ticked, and `chosen` below reads the whole roll rather than the
   * visible slice — otherwise typing a name would silently drop everybody
   * else from the sheet, which is the opposite of what a search is for.
   */
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return students;
    return students.filter((student) =>
      [student.name, student.admissionNo, student.classSection, student.rollNo]
        .filter((value) => value !== null && value !== undefined)
        .some((value) => String(value).toLowerCase().includes(needle)),
    );
  }, [students, query]);

  const chosen = useMemo(
    () => students.filter((student) => picked.has(student.id)),
    [students, picked],
  );
  const missing = chosen.filter((student) => !student.hasPhoto).length;
  const withPhoto = students.filter((student) => student.hasPhoto).length;

  function toggle(id: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** Lay the sheet out and show it. Nothing is printed until the preview says so. */
  async function preview() {
    if (chosen.length === 0) return;
    setPreviewing(true);
    setSheet(null);
    setPending(true);
    const result = await printIdCards(chosen.map((student) => student.id));
    setPending(false);
    if (!result.ok) {
      setPreviewing(false);
      notifyActionFailure(result);
      return;
    }
    setSheet(result.data);
  }

  /**
   * "Everyone" means everyone you can SEE.
   *
   * With a search in the box, a control that ticked the whole roll would be a
   * control that undoes the search without saying so — the office narrows to
   * one class, presses Everyone, and prints five hundred cards. So the three
   * picks operate on `visible`, and the label says which it is.
   */
  const allVisibleOn =
    visible.length > 0 && visible.every((student) => picked.has(student.id));
  const searching = query.trim() !== '';
  const visibleWithPhoto = visible.filter((student) => student.hasPhoto).length;
  const sheets = sheetsFor(chosen.length, pageSize);

  return (
    <div className="space-y-3">
      {/*
        Finding one child.
        ──────────────────
        The list is the whole class — forty names, or the whole school when the
        filter above is wide — and the commonest job at this screen is not
        "print the term's cards" but "the Sharma boy lost his". That was a scroll
        down an alphabetical grid, which is how the wrong Sharma gets printed.

        It filters and does not select: what is already ticked stays ticked, so
        searching is safe to do in the middle of a selection.
      */}
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a name, admission number, roll number or class"
          aria-label="Find a student"
          className="pl-9 pr-9"
        />
        {searching && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear the search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>

      {/* Selection controls. Three named picks rather than one "select all",
          because "everyone whose photograph has arrived" is the choice an office
          actually makes at the start of term — and ticking it by hand down a
          roll of forty is where a child gets missed. */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/60 p-2.5">
        {/*
          ── Why this is a <button role="checkbox"> and not a <label> ─────────
          It was `<label><Checkbox/>…</label>`, and Radix's Checkbox renders a
          BUTTON. A button is a labelable element, so the label forwarded each
          activation back into it and the two bounced until the main thread
          stopped answering — the first tick on this screen froze the tab.

          One control that draws its own box breaks the loop. The house fix is
          `Tickable` in components/shared/board-atoms.tsx; here the row is the
          same shape but keeps this screen's own spacing.
        */}
        <button
          type="button"
          role="checkbox"
          aria-checked={allVisibleOn}
          onClick={() =>
            setPicked((current) => {
              const next = new Set(current);
              for (const student of visible) {
                if (allVisibleOn) next.delete(student.id);
                else next.add(student.id);
              }
              return next;
            })
          }
          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent/40"
        >
          <span
            className={cn(
              'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
              allVisibleOn ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
            )}
            aria-hidden
          >
            {allVisibleOn && <Check className="size-3" />}
          </span>
          {searching ? `All ${visible.length} shown` : 'Everyone'}
        </button>

        <span className="h-5 w-px bg-border" aria-hidden />

        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() =>
            setPicked((current) => {
              const next = new Set(current);
              for (const student of visible) {
                if (student.hasPhoto) next.add(student.id);
                else next.delete(student.id);
              }
              return next;
            })
          }
          disabled={visibleWithPhoto === 0}
        >
          <Camera className="size-4" aria-hidden />
          With a photograph
          <span className="ml-1 tabular-nums opacity-70">{visibleWithPhoto}</span>
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() =>
            setPicked((current) => {
              const next = new Set(current);
              for (const student of visible) next.delete(student.id);
              return next;
            })
          }
          disabled={picked.size === 0}
        >
          {searching ? 'Clear these' : 'Clear'}
        </Button>

        {missing > 0 && (
          <Badge variant="warning" className="ml-auto">
            <CameraOff aria-hidden />
            {missing} chosen without a photograph — the frame prints empty
          </Badge>
        )}
      </div>

      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
        {visible.map((student) => {
          const on = picked.has(student.id);
          return (
            <li key={student.id}>
              {/* Same freeze as the toolbar above, on forty rows at once. The
                  card keeps its own look; only the element changed. */}
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={student.name}
                onClick={() => toggle(student.id, !on)}
                className={cn(
                  'group relative flex w-full cursor-pointer items-center gap-3 rounded-lg border p-2.5 text-left transition-colors',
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

                {/* Squared off, not a circle: this is the frame the card prints,
                    and a round crop hides exactly the head-and-shoulders margin
                    a passport photograph is judged on. */}
                <Avatar className="size-11 rounded-md">
                  {student.photoUrl && <AvatarImage src={student.photoUrl} alt="" />}
                  <AvatarFallback className="rounded-md text-xs">
                    {initials(student.name)}
                  </AvatarFallback>
                </Avatar>

                <div className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 truncate text-sm font-medium">
                    {student.rollNo !== null && (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground tabular-nums">
                        {student.rollNo}
                      </span>
                    )}
                    <span className="truncate">{student.name}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {student.admissionNo ?? '—'}
                    {student.classSection && ` · ${student.classSection}`}
                  </span>
                </div>

                {!student.hasPhoto && (
                  <Badge variant="warning" className="shrink-0">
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

      {/*
        Nothing matched — said plainly, because the alternative is an empty grid
        above a dock that still reads "40 cards", and the reader concludes the
        list is broken rather than that the spelling is.
      */}
      {searching && visible.length === 0 && (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          No student here matches “{query.trim()}”.
          {chosen.length > 0 && ` ${cardPhrase(chosen.length)} still chosen.`}
        </p>
      )}

      {/*
        Whose names are hidden, and how many. Without this the dock's count and
        the visible grid disagree, and the office cannot tell whether the other
        ticks survived — which is exactly the question the search raises.
      */}
      {searching && visible.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Showing {visible.length} of {students.length}. The rest keep whatever was
          already ticked.
        </p>
      )}

      {/* The house action dock: `bottom` comes from `--app-dock-inset` so the bar
          clears the navigation dock on the layouts that have one, rather than
          hiding the count behind it. Same bar as the bulk tab, so switching
          between the two halves does not move the button. */}
      <div className="sticky bottom-[var(--app-dock-inset,0px)] z-20 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-background px-4 py-3 shadow-[0_-8px_16px_-12px_rgb(0_0_0/0.25)] sm:-mx-6 sm:px-6">
        <IdCard className="size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm">
          <span className="font-semibold tabular-nums">{chosen.length}</span>
          <span className="text-muted-foreground"> of {students.length} chosen</span>
          {chosen.length > 0 && (
            <span className="text-muted-foreground"> · {sheetPhrase(chosen.length, pageSize)}</span>
          )}
        </p>

        <Button className="ml-auto" onClick={preview} disabled={pending || chosen.length === 0}>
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
