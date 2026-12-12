'use client';

import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  Hash,
  Indent,
  Replace,
  Search,
  Sparkles,
  WrapText,
  X,
} from '@/components/icon-set';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  caretPosition,
  duplicateLines,
  findMatches,
  formatTemplateHtml,
  indentSelection,
  lineStarts,
  moveLines,
  newlineWithIndent,
  offsetOfLine,
  outdentSelection,
  scanHtml,
  toggleComment,
  type Match,
  type Span,
  type SpanKind,
  type TextEdit,
} from '@/features/templates/html-source';
import { cn } from '@/lib/utils';

/**
 * The HTML source view — a code editor, not a textarea.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * The source view was `<Textarea rows={26} className="font-mono">`. Everything
 * a person does in a template's markup it could not do: there were no line
 * numbers, so "the table on line 214" was a thing nobody could say; there was
 * no colour, so a mistyped `<td` and the sentence beside it looked identical;
 * there was no find, so locating one of forty `<td style="…">` meant reading
 * them; and there was no caret hand-off, so switching from the designer to the
 * markup dropped you at character zero of a 400-line document, every time.
 *
 * ── How it is built, and the one invariant that holds it together ───────────
 * A real `<textarea>`, made transparent, sitting exactly on top of a painted
 * copy of the same text. The textarea keeps every behaviour a browser gives
 * text editing for free — selection, IME, undo, spell-check off, accessibility,
 * the caret itself — and the layer underneath supplies the colour. They stay
 * aligned because they share one font, one line height, one wrapping mode and
 * one width, and because `scanHtml` tiles the text exactly: every character
 * painted once, in order. Break that and the colours slide off the words.
 *
 * Deliberately NOT CodeMirror or Monaco. Monaco is ~2MB of client JS beside the
 * ~1.1MB CKEditor already on this screen, on a page a school opens to move a
 * logo; and both bring their own scroll, selection and focus models, which then
 * have to be taught about a caret arriving from CKEditor. What is actually
 * wanted here is about three hundred lines of painting.
 */

export interface SourceEditorHandle {
  /** Where the caret is, as a character offset into the value. */
  getCaret(): number;
  /** Put the caret there, and scroll the line into view. */
  setCaret(offset: number): void;
  focus(): void;
  /**
   * Whether the person has actually worked in here since this view opened.
   *
   * Not "is focused now": by the time a view switch is being handled, the tab
   * that caused it has already taken the keyboard, so every view reports itself
   * unfocused and the caret would never follow anybody anywhere.
   */
  isEngaged(): boolean;
  /** Insert text at the caret — how the Labels panel reaches this view. */
  insertAtCaret(text: string): void;
}

interface Props {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  /**
   * Where the caret should start, set when the view is entered.
   *
   * Changing it moves the caret, which is exactly what arriving from the
   * designer must do — the position is carried across, so the markup opens at
   * the paragraph that was being edited rather than at the top of the file.
   */
  caret?: number;
  onCaretChange?: (offset: number) => void;
  /**
   * Take the keyboard as well as the caret.
   *
   * Only when the person was already typing in the other view. Somebody who
   * merely clicked the HTML tab to look at the markup — or who arrowed onto it
   * with the keyboard — keeps their focus where it was, because a view that
   * grabs the caret off a tab strip is a view a keyboard user cannot walk past.
   */
  autoFocus?: boolean;
  /** Rendered under the toolbar, before the code — the designer's problem list. */
  banner?: ReactNode;
  className?: string;
  /** How tall the code area is before it scrolls. A CSS length. */
  height?: string;
  'aria-label'?: string;
  ref?: Ref<SourceEditorHandle>;
}

/** One painted run: a slice of a line, its colour, and whether Find hit it. */
interface Piece {
  start: number;
  end: number;
  kind: SpanKind;
  hit: 'none' | 'match' | 'current';
}

/** The class each kind of thing is painted in. Colours live in `globals.css`. */
const KIND_CLASS: Record<SpanKind, string> = {
  text: 'tpl-src-text',
  comment: 'tpl-src-comment',
  doctype: 'tpl-src-doctype',
  tag: 'tpl-src-tag',
  attr: 'tpl-src-attr',
  value: 'tpl-src-value',
  token: 'tpl-src-token',
  directive: 'tpl-src-directive',
};

interface Line {
  /** Offset of this line's first character. */
  start: number;
  text: string;
  spans: Span[];
}

/**
 * Cut the document into lines, each carrying the spans that fall inside it.
 *
 * Done once per change of the text rather than once per render: a four-hundred
 * line card is a few thousand spans, and re-scanning on every keystroke of a
 * find query — which changes nothing about the markup — is the difference
 * between a responsive editor and one that stutters.
 */
function toLines(value: string): Line[] {
  const starts = lineStarts(value);
  const spans = scanHtml(value);

  const lines: Line[] = starts.map((start, index) => ({
    start,
    text: value.slice(start, index + 1 < starts.length ? starts[index + 1] - 1 : value.length),
    spans: [],
  }));

  let cursor = 0;
  for (const span of spans) {
    let from = span.start;
    while (from < span.end) {
      // The line this piece of the span begins on, found by walking forward
      // from where the last span ended — spans arrive in order, so this is
      // linear over the document rather than a binary search per span.
      while (cursor + 1 < starts.length && starts[cursor + 1] <= from) cursor += 1;
      const line = lines[cursor];
      const lineEnd = line.start + line.text.length;
      const to = Math.min(span.end, lineEnd);
      if (to > from) line.spans.push({ start: from, end: to, kind: span.kind });
      // `+ 1` steps over the newline itself, which belongs to no line.
      from = to >= lineEnd ? lineEnd + 1 : to;
    }
  }

  return lines;
}

/** The shared empty list, so an unmatched row's props hold still. */
const NO_MATCHES: Match[] = [];

/**
 * One rendered line of the document — memoised, because the grid is every
 * line of the document as painted spans, with no windowing. Each keystroke
 * rebuilds every `Line` object, so plain identity would never match: the
 * comparator checks the line's content (offset, text and spans), under which
 * `paint` is deterministic and the global `value` is only ever sliced inside
 * this line. Typing near the bottom of a long card re-renders the lines whose
 * offsets shifted — the ones after the edit — instead of all of them.
 */
const SourceRow = memo(
  function SourceRow({
    line,
    number,
    active,
    matches,
    current,
    value,
  }: {
    line: Line;
    number: number;
    active: boolean;
    matches: Match[];
    current: Match | null;
    value: string;
  }) {
    const pieces = paint(line, matches, current);
    return (
      <Fragment>
        <div className={cn('tpl-src__no', active && 'tpl-src__no--on')}>{number + 1}</div>
        <div className={cn('tpl-src__line', active && 'tpl-src__line--on')}>
          {pieces.length === 0 ? (
            ' '
          ) : (
            pieces.map((piece) => (
              <span
                key={piece.start}
                className={cn(
                  KIND_CLASS[piece.kind],
                  piece.hit === 'match' && 'tpl-src-hit',
                  piece.hit === 'current' && 'tpl-src-hit tpl-src-hit--on',
                )}
              >
                {value.slice(piece.start, piece.end)}
              </span>
            ))
          )}
        </div>
      </Fragment>
    );
  },
  (prev, next) => {
    if (prev.number !== next.number || prev.active !== next.active) return false;
    if (prev.matches !== next.matches) return false;
    // `current` only paints rows that carry matches; an unmatched row cannot
    // show it, so the cycling Find cursor must not re-render the whole grid.
    if (prev.matches !== NO_MATCHES && prev.current !== next.current) return false;
    const a = prev.line;
    const b = next.line;
    if (a.start !== b.start || a.text !== b.text || a.spans.length !== b.spans.length) return false;
    for (let index = 0; index < a.spans.length; index += 1) {
      const mine = a.spans[index];
      const theirs = b.spans[index];
      if (mine.start !== theirs.start || mine.end !== theirs.end || mine.kind !== theirs.kind) {
        return false;
      }
    }
    return true;
  },
);

/** Split a line's spans wherever a Find match starts or ends. */
function paint(line: Line, matches: Match[], current: Match | null): Piece[] {
  const pieces: Piece[] = [];
  const lineEnd = line.start + line.text.length;

  for (const span of line.spans) {
    let from = span.start;
    while (from < span.end) {
      const hit = matches.find((match) => match.start <= from && match.end > from);
      if (hit) {
        const to = Math.min(hit.end, span.end);
        pieces.push({
          start: from,
          end: to,
          kind: span.kind,
          hit: current && hit.start === current.start ? 'current' : 'match',
        });
        from = to;
        continue;
      }
      const nextHit = matches.find((match) => match.start > from && match.start < span.end);
      const to = nextHit ? nextHit.start : span.end;
      pieces.push({ start: from, end: to, kind: span.kind, hit: 'none' });
      from = to;
    }
  }

  if (pieces.length === 0 && lineEnd === line.start) return pieces;
  return pieces;
}

export function HtmlSourceEditor({
  value,
  onChange,
  disabled,
  caret,
  onCaretChange,
  autoFocus,
  banner,
  className,
  height = '30rem',
  'aria-label': ariaLabel = 'Template HTML source',
  ref,
}: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  /** Set the first time the person puts the caret in here. See `isEngaged`. */
  const engaged = useRef(false);

  const [at, setAt] = useState(0);
  const [selected, setSelected] = useState(0);
  const [wrap, setWrap] = useState(true);

  const [finding, setFinding] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [hitIndex, setHitIndex] = useState(0);
  const findInput = useRef<HTMLInputElement>(null);

  const [jumping, setJumping] = useState(false);
  const [jumpTo, setJumpTo] = useState('');
  const jumpInput = useRef<HTMLInputElement>(null);

  const lines = useMemo(() => toLines(value), [value]);
  const matches = useMemo(() => findMatches(value, query, matchCase), [value, query, matchCase]);
  const current = matches.length > 0 ? (matches[hitIndex % matches.length] ?? null) : null;

  /** Matches grouped by the line they start on, so a row only looks at its own. */
  const matchesByLine = useMemo(() => {
    const map = new Map<number, Match[]>();
    if (matches.length === 0) return map;
    let index = 0;
    for (const [number, line] of lines.entries()) {
      const end = line.start + line.text.length;
      const here: Match[] = [];
      while (index < matches.length && matches[index].start < end) {
        here.push(matches[index]);
        // A match that runs past this line stays in play for the next one.
        if (matches[index].end > end) break;
        index += 1;
      }
      if (here.length > 0) map.set(number, here);
    }
    return map;
  }, [lines, matches]);

  const position = caretPosition(value, at);
  const activeLine = position.line - 1;

  /* ------------------------------------------------------------------ */
  /* Caret plumbing                                                      */
  /* ------------------------------------------------------------------ */

  const readCaret = useCallback(() => {
    const node = input.current;
    if (!node) return;
    setAt(node.selectionStart);
    setSelected(node.selectionEnd - node.selectionStart);
    onCaretChange?.(node.selectionStart);
  }, [onCaretChange]);

  /**
   * Scroll so a line is on screen.
   *
   * Measured from the row element rather than computed as `line × height`,
   * because with word wrap on, a row carrying a 400-character `style` attribute
   * is eight lines tall and arithmetic would land the view a page away from it.
   */
  const reveal = useCallback((line: number) => {
    const box = scroller.current;
    const row = grid.current?.children[line * 2] as HTMLElement | undefined;
    if (!box || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < box.scrollTop) box.scrollTop = Math.max(0, top - box.clientHeight / 3);
    else if (bottom > box.scrollTop + box.clientHeight) {
      box.scrollTop = bottom - box.clientHeight + box.clientHeight / 3;
    }
  }, []);

  const place = useCallback(
    (from: number, to = from, takeFocus = true) => {
      const node = input.current;
      if (!node) return;
      if (takeFocus) node.focus();
      node.setSelectionRange(from, to);
      setAt(from);
      setSelected(to - from);
      onCaretChange?.(from);
      reveal(caretPosition(node.value, from).line - 1);
    },
    [onCaretChange, reveal],
  );

  useImperativeHandle<SourceEditorHandle, SourceEditorHandle>(
    ref,
    () => ({
      getCaret: () => input.current?.selectionStart ?? at,
      setCaret: (offset: number) => place(offset),
      focus: () => input.current?.focus(),
      isEngaged: () => engaged.current,
      insertAtCaret: (text: string) => {
        const node = input.current;
        if (!node) return;
        const from = node.selectionStart;
        const to = node.selectionEnd;
        onChange(value.slice(0, from) + text + value.slice(to));
        // After the value prop comes back down, not before it: setting the
        // range against the old text would put the caret before the insertion.
        queueMicrotask(() => place(from + text.length));
      },
    }),
    [at, onChange, place, value],
  );

  /**
   * The caret carried in from the designer.
   *
   * Applied on the frame after the value arrives, because the row the caret is
   * on has to exist before it can be scrolled to. Only when the prop actually
   * changes — a re-render for any other reason must not drag the caret back.
   */
  useEffect(() => {
    if (caret === undefined) return;
    const frame = requestAnimationFrame(() => place(caret, caret, autoFocus === true));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caret]);

  /* ------------------------------------------------------------------ */
  /* Edits                                                               */
  /* ------------------------------------------------------------------ */

  const apply = useCallback(
    (edit: TextEdit) => {
      if (edit.value === value) return;
      onChange(edit.value);
      queueMicrotask(() => place(edit.selectionStart, edit.selectionEnd));
    },
    [onChange, place, value],
  );

  const format = useCallback(() => {
    const next = formatTemplateHtml(value);
    if (next === value) return;
    onChange(next);
    queueMicrotask(() => place(0));
  }, [onChange, place, value]);

  const step = useCallback(
    (direction: 1 | -1) => {
      if (matches.length === 0) return;
      const index = (hitIndex + direction + matches.length) % matches.length;
      setHitIndex(index);
      const hit = matches[index];
      place(hit.start, hit.end);
    },
    [hitIndex, matches, place],
  );

  /** Replace the match the view is currently sitting on, then move to the next. */
  const replaceOne = useCallback(() => {
    if (!current || disabled) return;
    const next = value.slice(0, current.start) + replacement + value.slice(current.end);
    onChange(next);
    queueMicrotask(() => place(current.start + replacement.length));
  }, [current, disabled, onChange, place, replacement, value]);

  const replaceAll = useCallback(() => {
    if (matches.length === 0 || disabled) return;
    let out = '';
    let cursor = 0;
    for (const match of matches) {
      out += value.slice(cursor, match.start) + replacement;
      cursor = match.end;
    }
    out += value.slice(cursor);
    onChange(out);
    setHitIndex(0);
  }, [disabled, matches, onChange, replacement, value]);

  const jump = useCallback(() => {
    const line = Number.parseInt(jumpTo, 10);
    if (!Number.isFinite(line) || line < 1) return;
    place(offsetOfLine(value, line));
  }, [jumpTo, place, value]);

  /**
   * The keyboard, which is most of what makes this an editor rather than a box.
   *
   * Every binding here is one a browser's textarea does not have and a person
   * who edits markup expects: Tab that indents rather than leaving the field,
   * Enter that keeps the indentation, a comment toggle, and line moves.
   */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const node = event.currentTarget;
    const from = node.selectionStart;
    const to = node.selectionEnd;
    const meta = event.ctrlKey || event.metaKey;

    if (meta && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      setFinding(true);
      queueMicrotask(() => findInput.current?.select());
      return;
    }
    if (meta && event.key.toLowerCase() === 'h') {
      event.preventDefault();
      setFinding(true);
      setReplacing(true);
      queueMicrotask(() => findInput.current?.select());
      return;
    }
    if (meta && event.key.toLowerCase() === 'g') {
      event.preventDefault();
      setJumping(true);
      queueMicrotask(() => jumpInput.current?.select());
      return;
    }
    if (disabled) return;

    if (meta && event.altKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      format();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      apply(
        event.shiftKey
          ? outdentSelection(node.value, from, to)
          : indentSelection(node.value, from, to),
      );
      return;
    }
    if (event.key === 'Enter' && !meta) {
      event.preventDefault();
      apply(newlineWithIndent(node.value, from, to));
      return;
    }
    if (meta && event.key === '/') {
      event.preventDefault();
      apply(toggleComment(node.value, from, to));
      return;
    }
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      apply(moveLines(node.value, from, to, event.key === 'ArrowUp' ? -1 : 1));
      return;
    }
    if (meta && event.shiftKey && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      apply(duplicateLines(node.value, from, to));
    }
  }

  const digits = String(lines.length).length;

  return (
    <div
      className={cn('tpl-src', wrap && 'tpl-src--wrap', className)}
      style={{ ['--tpl-src-gutter' as string]: `calc(${digits}ch + 1.5rem)` }}
    >
      <div className="tpl-src__bar no-print">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant={finding ? 'secondary' : 'ghost'}
              className="h-7 px-2"
              onClick={() => {
                setFinding((open) => !open);
                queueMicrotask(() => findInput.current?.select());
              }}
            >
              <Search className="size-3.5" aria-hidden />
              Find
            </Button>
          </TooltipTrigger>
          <TooltipContent>Find and replace · Ctrl+F, Ctrl+H</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant={jumping ? 'secondary' : 'ghost'}
              className="h-7 px-2"
              onClick={() => {
                setJumping((open) => !open);
                queueMicrotask(() => jumpInput.current?.select());
              }}
            >
              <Hash className="size-3.5" aria-hidden />
              Line
            </Button>
          </TooltipTrigger>
          <TooltipContent>Go to line · Ctrl+G</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              disabled={disabled}
              onClick={format}
            >
              <Sparkles className="size-3.5" aria-hidden />
              Format
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            Lay the markup out — indentation only, never a character of content.
            Ctrl+Alt+F
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant={wrap ? 'secondary' : 'ghost'}
              className="h-7 px-2"
              onClick={() => setWrap((on) => !on)}
              aria-pressed={wrap}
            >
              <WrapText className="size-3.5" aria-hidden />
              Wrap
            </Button>
          </TooltipTrigger>
          <TooltipContent>Wrap long lines instead of scrolling sideways</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Indent className="size-3.5" aria-hidden />
              Tab · Ctrl+/ · Alt+↑↓
            </span>
          </TooltipTrigger>
          <TooltipContent>
            Tab indents the selection, Shift+Tab takes a level off, Ctrl+/ comments
            it out, Alt+↑/↓ moves the lines, Ctrl+Shift+D duplicates them.
          </TooltipContent>
        </Tooltip>
      </div>

      {finding && (
        <div className="tpl-src__find no-print">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            ref={findInput}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHitIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setFinding(false);
                input.current?.focus();
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                step(event.shiftKey ? -1 : 1);
              }
            }}
            placeholder="Find in the markup…"
            aria-label="Find in the markup"
            className="tpl-src__field"
          />
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {matches.length === 0
              ? query
                ? 'no matches'
                : ''
              : `${(hitIndex % matches.length) + 1} of ${matches.length}`}
          </span>
          <Button
            type="button"
            size="sm"
            variant={matchCase ? 'secondary' : 'ghost'}
            className="size-7 p-0"
            onClick={() => setMatchCase((on) => !on)}
            aria-pressed={matchCase}
            aria-label="Match case"
            title="Match case"
          >
            <CaseSensitive className="size-3.5" aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="size-7 p-0"
            onClick={() => step(-1)}
            disabled={matches.length === 0}
            aria-label="Previous match"
          >
            <ArrowUp className="size-3.5" aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="size-7 p-0"
            onClick={() => step(1)}
            disabled={matches.length === 0}
            aria-label="Next match"
          >
            <ArrowDown className="size-3.5" aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant={replacing ? 'secondary' : 'ghost'}
            className="size-7 p-0"
            onClick={() => setReplacing((on) => !on)}
            aria-pressed={replacing}
            aria-label="Replace"
            title="Replace"
          >
            <Replace className="size-3.5" aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="size-7 p-0"
            onClick={() => {
              setFinding(false);
              setReplacing(false);
              input.current?.focus();
            }}
            aria-label="Close find"
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </div>
      )}

      {finding && replacing && (
        <div className="tpl-src__find no-print">
          <Replace className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
            placeholder="Replace with…"
            aria-label="Replace with"
            className="tpl-src__field"
            disabled={disabled}
          />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={replaceOne}
            disabled={disabled || !current}
          >
            Replace
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={replaceAll}
            disabled={disabled || matches.length === 0}
          >
            All ({matches.length})
          </Button>
        </div>
      )}

      {jumping && (
        <div className="tpl-src__find no-print">
          <Hash className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            ref={jumpInput}
            value={jumpTo}
            inputMode="numeric"
            onChange={(event) => setJumpTo(event.target.value.replace(/\D/g, ''))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                jump();
                setJumping(false);
              }
              if (event.key === 'Escape') {
                setJumping(false);
                input.current?.focus();
              }
            }}
            placeholder={`1 – ${lines.length}`}
            aria-label="Go to line"
            className="tpl-src__field max-w-[8rem]"
          />
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={jump}>
            Go
          </Button>
        </div>
      )}

      {banner}

      <div ref={scroller} className="tpl-src__scroll" style={{ height }}>
        <div className="tpl-src__stack">
          <div ref={grid} className="tpl-src__grid" aria-hidden>
            {lines.map((line, number) => (
              <SourceRow
                key={number}
                line={line}
                number={number}
                active={number === activeLine}
                matches={matchesByLine.get(number) ?? NO_MATCHES}
                current={current}
                value={value}
              />
            ))}
          </div>

          <textarea
            ref={input}
            className="tpl-src__input"
            value={value}
            disabled={disabled}
            readOnly={disabled}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            wrap={wrap ? 'soft' : 'off'}
            aria-label={ariaLabel}
            onChange={(event) => {
              onChange(event.target.value);
              readCaret();
            }}
            onKeyDown={onKeyDown}
            onKeyUp={readCaret}
            onClick={readCaret}
            onSelect={readCaret}
            onFocus={() => {
              engaged.current = true;
              readCaret();
            }}
          />
        </div>
      </div>

      <div className="tpl-src__status no-print">
        <span className="tabular-nums">
          Ln {position.line}, Col {position.column}
        </span>
        {selected > 0 && <span className="tabular-nums">{selected} selected</span>}
        <span className="tabular-nums">
          {lines.length} line{lines.length === 1 ? '' : 's'}
        </span>
        <span className="tabular-nums">{value.length} characters</span>
        <span className="ml-auto">HTML</span>
      </div>
    </div>
  );
}

export default HtmlSourceEditor;
