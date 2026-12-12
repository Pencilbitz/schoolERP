'use client';

import { CKEditor } from '@ckeditor/ckeditor5-react';
import {
  Alignment,
  Autoformat,
  AutoImage,
  AutoLink,
  Base64UploadAdapter,
  BlockQuote,
  Bold,
  ClassicEditor,
  Code,
  Essentials,
  FindAndReplace,
  FontBackgroundColor,
  FontColor,
  FontFamily,
  FontSize,
  Fullscreen,
  GeneralHtmlSupport,
  Heading,
  Highlight,
  HorizontalLine,
  HtmlComment,
  Image,
  ImageCaption,
  ImageInsert,
  ImageResize,
  ImageStyle,
  ImageToolbar,
  ImageUpload,
  Indent,
  IndentBlock,
  Italic,
  Link,
  LinkImage,
  List,
  ListProperties,
  PageBreak,
  Paragraph,
  PasteFromOffice,
  RemoveFormat,
  SelectAll,
  ShowBlocks,
  SpecialCharacters,
  SpecialCharactersEssentials,
  Strikethrough,
  Subscript,
  Superscript,
  Table,
  TableCaption,
  TableCellProperties,
  TableColumnResize,
  TableProperties,
  TableToolbar,
  TextTransformation,
  Underline,
  Undo,
  type ModelPosition,
} from 'ckeditor5';
import { Code2, PenLine } from '@/components/icon-set';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from 'react';

import { Button } from '@/components/ui/button';
import {
  CARET_MARK,
  joinTemplateChrome,
  markCaret,
  splitTemplateChrome,
  unmarkCaret,
} from '@/features/templates/html-source';
import {
  HtmlSourceEditor,
  type SourceEditorHandle,
} from '@/features/templates/html-source-editor';
import { makeUploadAdapter, type CkFileLoader } from '@/features/templates/ckeditor-upload';
import { cn } from '@/lib/utils';

import 'ckeditor5/ckeditor5.css';

/**
 * The designer's editing surface — a WYSIWYG page and its markup, as one thing.
 *
 * Replaces a `contentEditable` div driven by `document.execCommand`, which is
 * deprecated, behaves differently in every browser, and cannot paste a Word
 * document without destroying its tables — and pasting the school's existing
 * Word form is the first thing anyone does here.
 *
 * Ported from the Flutter reference's JS-interop bridge
 * (`widgets/ckeditor_bridge_web.dart`), which exposes seven operations. They map
 * one-to-one onto `EditorHandle` below, so the surface stays swappable: if a
 * tenant ever needs CKEditor 4's exact Source-view behaviour, only this file
 * changes.
 *
 * ── The three things this surface does that CKEditor does not ───────────────
 *
 * 1. THE CARET CROSSES BETWEEN THE VIEWS. CKEditor's own `SourceEditing` plugin
 *    swaps the page for a bare textarea scrolled to the top, so switching to the
 *    markup of a four-page report card meant hunting for the paragraph you were
 *    just standing in. Here the position is marked, carried across and restored
 *    — both ways — so the two views are one document seen twice rather than two
 *    documents that happen to agree.
 *
 * 2. THE STYLESHEET SURVIVES. `<style>` is not an element CKEditor has a model
 *    for. Every template carrying one — which is every report card built since
 *    stylesheets were allowed — lost the whole sheet the moment somebody typed a
 *    character in the Design view. It is lifted out before the editor sees the
 *    document and put back on every read; see `splitTemplateChrome`.
 *
 * 3. THE MARKUP VIEW IS AN EDITOR. Line numbers, colour, find and replace, go to
 *    line, indent, comment toggling — `html-source-editor.tsx`.
 *
 * VERSION NOTE. The reference pins CKEditor **4.7.1** from a CDN. That release
 * is from 2017 and reached end of life in June 2023; combined with its
 * `allowedContent: true`, a saved template is stored HTML that executes in the
 * browser of everyone who previews or prints it. This is CKEditor 5, which is
 * supported — but the thing that actually closes the hole is
 * `sanitizeTemplateHtml()` on the server, which runs on save AND on render
 * regardless of which editor produced the markup.
 *
 * LICENCE. CKEditor 5 is GPL-2.0-or-later or commercial. `licenseKey: 'GPL'` is
 * the correct declaration for the open-source terms, and it is what ships here.
 * Because the editor bundle is served to browsers, the GPL's copyleft is engaged
 * by distribution — a commercial CKEditor licence is required before this is
 * sold as closed-source software. Flagged rather than decided.
 */

export interface EditorHandle {
  /** `erpGetData` — the whole template, stylesheet included. */
  getData(): string;
  /** `erpSetData` — used by version restore and by Discard changes. */
  setData(html: string): void;
  /**
   * `erpInsertText` — inserts a merge token.
   *
   * Plain text, never HTML. Inserting `$!{student_name}` as HTML escapes the
   * braces to `&#123;&#123;`, which never matches the render regex. The symptom
   * is "merge fields don't work" and it costs a day to find.
   *
   * Goes to whichever view is open: at the caret in the page, or at the caret in
   * the markup. It used to append to the end of the file in the source view,
   * which is not where anybody wanted it.
   */
  insertToken(token: string): void;
  /** `erpInsertHtml` — inserts an Asset block at the caret, in either view. */
  insertHtml(html: string): void;
  focus(): void;
  /** Whether the markup view is the one on screen. */
  isSource(): boolean;
}

interface Props {
  initialData: string;
  disabled?: boolean;
  onChange?: (html: string) => void;
  /** Called once the editor is ready, so the parent can enable its toolbar. */
  onReady?: () => void;
  /**
   * Whose uploads these are. Without it the editor keeps its old behaviour —
   * an image can be given a URL and not a file. See `handleReady`.
   */
  schoolId?: string;
  /** Names the uploaded file, so a crest and a signature are tellable apart. */
  uploadFolder?: string;
  /**
   * Which view is on screen, when the parent owns that decision.
   *
   * The template designer has its own Design / HTML / Preview tabs, so it passes
   * this and the surface shows no switch of its own. Left undefined — the
   * library dialog — the surface carries the switch itself, and every editor in
   * the product gets the markup view without its host having to build one.
   */
  source?: boolean;
  /**
   * The paper this design is laid out on.
   *
   * Given, the EDITABLE becomes a sheet of that size — white, centred, with a
   * print margin — and the toolbar stays the full width of whatever is hosting
   * it. That split matters: the sheet used to wrap the whole editor, so an A4
   * design gave the toolbar 210mm to lay out in and CKEditor folded three
   * quarters of it into a `⋮` overflow menu. Alignment, colour, tables and the
   * image tools were all behind that menu, on the screen whose entire job is
   * laying out a page.
   */
  paper?: { width: string; minHeight: string };
  className?: string;
  /** How tall the editing area is before it scrolls. A CSS length. */
  height?: string;
  ref?: Ref<EditorHandle>;
}

/**
 * Toolbar, ported group-for-group from the reference's `window.erpToolbar` and
 * then extended with what a printed school document actually needs.
 *
 * Items with no CKEditor 5 equivalent are dropped rather than approximated:
 * `Scayt` (a paid spellchecker; the browser's own is always on), `Templates`
 * (superseded by the Assets panel), `NewPage` (destructive with no undo path),
 * `CreateDiv`, and `Anchor`.
 *
 * `sourceEditing` is absent on purpose — this surface's own switch opens a
 * markup view that CKEditor's button cannot, and two buttons that both say
 * "Source" and disagree about the caret is worse than one.
 *
 * `style` was here and did nothing: the item was listed but the `Style` plugin
 * was never loaded, so CKEditor dropped it with a console warning nobody reads.
 * `toggleImageCaption` had the same fault, and is fixed the other way — by
 * loading `ImageCaption`, because a captioned figure is a thing school
 * documents genuinely use.
 */
const TOOLBAR = [
  'undo',
  'redo',
  'findAndReplace',
  'selectAll',
  '|',
  'heading',
  'fontFamily',
  'fontSize',
  'fontColor',
  'fontBackgroundColor',
  'highlight',
  '|',
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'subscript',
  'superscript',
  'code',
  'removeFormat',
  '|',
  'alignment',
  'bulletedList',
  'numberedList',
  'outdent',
  'indent',
  '|',
  'link',
  'insertImage',
  'insertTable',
  'horizontalLine',
  'pageBreak',
  'specialCharacters',
  'blockQuote',
  '|',
  'showBlocks',
  'fullscreen',
];

export function CkeditorSurface({
  initialData,
  disabled,
  onChange,
  onReady,
  source,
  paper,
  className,
  height = '30rem',
  schoolId,
  uploadFolder,
  ref,
}: Props) {
  const editorRef = useRef<ClassicEditor | null>(null);
  const sourceRef = useRef<SourceEditorHandle>(null);

  /**
   * The stylesheet and font links, held aside while CKEditor holds the markup.
   *
   * Seeded from the document the surface opened with and replaced whenever the
   * markup view hands a document back, so a school that edits its CSS in the
   * source view and switches to the page keeps the edit.
   */
  const [seed] = useState(() => splitTemplateChrome(initialData));
  const chromeRef = useRef(seed.chrome);
  // The visual editor normalizes markup on load. Keep the authored source
  // until a visual edit makes the editor's serialization authoritative.
  const exactHtml = useRef<string | null>(initialData);

  /**
   * True while the caret marker is inside the document.
   *
   * CKEditor fires `change:data` for the marker's insertion and again for its
   * removal, and an `onChange` that escaped during that window would hand the
   * parent a template with a stray private-use character in it — which is then
   * what gets saved.
   */
  const quiet = useRef(false);

  /*
    The host's onChange, fired on a PAUSE rather than per keystroke.

    `editor.getData()` serialises the whole document — CKEditor's own docs warn
    against calling it inside `change:data` — and the hosts' handlers put the
    result straight into React state, re-rendering a 186-chip side panel per
    character typed. Neither needs the document live: saving and view switches
    read `getData()` on the handle at the moment they run. The ref keeps the
    trailing call pointed at the CURRENT handler rather than the one from the
    render the timer started in.
  */
  const changeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(
    () => () => {
      if (changeTimer.current) clearTimeout(changeTimer.current);
    },
    [],
  );

  /**
   * Whether the person has worked in the PAGE since it was last opened.
   *
   * The keyboard follows the caret across a view switch only for somebody who
   * was editing. Recorded as it happens rather than read at switch time,
   * because the tab strip has the keyboard by then — see `isEngaged` on the
   * source view's handle for the same problem from the other side.
   */
  const engaged = useRef(false);

  const [internalSource, setInternalSource] = useState(false);
  const controlled = source !== undefined;
  const sourceOn = controlled ? source : internalSource;

  /** What the markup view is showing. Only meaningful while it is open. */
  const [sourceText, setSourceText] = useState(initialData);
  const [sourceCaret, setSourceCaret] = useState(0);
  const pendingWrite = useRef<{ html: string; caret: number; takeFocus: boolean } | null>(null);

  /* ------------------------------------------------------------------ */
  /* Reading and writing the whole document                             */
  /* ------------------------------------------------------------------ */

  const readAll = useCallback(
    () => {
      if (exactHtml.current !== null) return exactHtml.current;
      const editor = editorRef.current;
      return editor
        ? joinTemplateChrome(chromeRef.current, editor.getData())
        : (pendingWrite.current?.html ?? initialData);
    },
    [initialData],
  );

  /**
   * The document, plus where the caret is inside it.
   *
   * A private-use character is inserted at the selection, the data is read with
   * it in place, and it is taken out again — both edits outside the undo stack,
   * so pressing Ctrl+Z after switching views does not undo a view switch.
   *
   * Wrapped in a try/catch because a selection can be on a widget rather than in
   * text — an image, a page break — and `insertText` refuses those. Losing the
   * caret position is a small disappointment; throwing while somebody presses a
   * tab is a broken screen.
   */
  const readWithCaret = useCallback((): { html: string; caret: number } => {
    const editor = editorRef.current;
    if (!editor) return { html: readAll(), caret: 0 };

    const at: ModelPosition | null = editor.model.document.selection.getFirstPosition();
    const chrome = chromeRef.current;
    const offset = chrome ? chrome.length + 1 : 0;

    if (!at) return { html: readAll(), caret: offset };

    let marked = '';
    quiet.current = true;
    try {
      editor.model.enqueueChange({ isUndoable: false }, (writer) => {
        writer.insertText(CARET_MARK, at);
      });
      marked = editor.getData();
      editor.model.enqueueChange({ isUndoable: false }, (writer) => {
        writer.remove(writer.createRange(at, at.getShiftedBy(CARET_MARK.length)));
        writer.setSelection(at);
      });
    } catch {
      marked = '';
    } finally {
      quiet.current = false;
    }

    if (!marked.includes(CARET_MARK)) return { html: readAll(), caret: offset };

    const { html, caret } = unmarkCaret(marked);
    const serialized = joinTemplateChrome(chrome, html);
    const exact = exactHtml.current;
    return exact !== null && exact !== serialized
      ? { html: exact, caret: 0 }
      : { html: serialized, caret: offset + caret };
  }, [readAll]);

  /**
   * Replace the page's content, and put the caret where the markup view left it.
   *
   * The marker is planted in the HTML text before CKEditor parses it — at a
   * position `snapCaretToText` has already moved out of the middle of any tag —
   * then found in the model, removed, and made the selection.
   */
  const writeWithCaret = useCallback((html: string, caret: number, takeFocus: boolean) => {
    exactHtml.current = html;
    const editor = editorRef.current;
    if (!editor) {
      pendingWrite.current = { html, caret, takeFocus };
      return;
    }

    const { chrome, body } = splitTemplateChrome(html);
    chromeRef.current = chrome;

    // A caret parked inside the stylesheet has no counterpart on the page, so it
    // starts at the top of the document rather than somewhere arbitrary.
    const offset = chrome ? chrome.length + 1 : 0;
    const bodyCaret = Math.max(0, Math.min(caret - offset, body.length));

    quiet.current = true;
    try {
      editor.setData(markCaret(body, bodyCaret));

      editor.model.enqueueChange({ isUndoable: false }, (writer) => {
        const root = editor.model.document.getRoot();
        if (!root) return;
        for (const step of writer.createRangeIn(root).getWalker({ ignoreElementEnd: true })) {
          if (!step.item.is('$textProxy')) continue;
          const index = step.item.data.indexOf(CARET_MARK);
          if (index === -1) continue;

          const start = step.previousPosition.getShiftedBy(index);
          writer.remove(writer.createRange(start, start.getShiftedBy(CARET_MARK.length)));
          writer.setSelection(start);
          return;
        }
      });
    } catch {
      // The document is in; only the caret was lost. Nothing to say about it.
    } finally {
      quiet.current = false;
    }

    /*
      The keyboard follows the caret, but only for somebody who was typing.
      Deferred a frame because the tab strip that caused this switch focuses its
      own button after the click, and a focus call that runs first is simply
      undone — which is what left a designer back on the page with the caret
      restored and the keyboard somewhere else.
    */
    if (takeFocus) requestAnimationFrame(() => editor.editing.view.focus());
  }, []);

  /* ------------------------------------------------------------------ */
  /* Switching views                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * The hand-off, run whenever the view changes — including when the parent's
   * own tabs change it.
   *
   * `was` is what the surface was showing before this render. Comparing against
   * it rather than reacting to `sourceOn` alone is what keeps a re-render for
   * some unrelated reason from re-reading the document and moving the caret.
   */
  const was = useRef(sourceOn);
  /** Whether the view being left had the keyboard. See `writeWithCaret`. */
  const [carryFocus, setCarryFocus] = useState(false);

  useEffect(() => {
    if (was.current === sourceOn) return;
    was.current = sourceOn;

    if (sourceOn) {
      setCarryFocus(engaged.current);
      engaged.current = false;
      const { html, caret } = readWithCaret();
      /*
        Reading a document, and a caret position, OUT of CKEditor — an external
        system whose state React has no other view of. That is the case this
        rule exists to allow, and there is no render-time equivalent: the read
        plants a marker in the editor's model and takes it out again, which is
        not something a render pass may do.
      */
      setSourceText(html);
      setSourceCaret(caret);
      return;
    }
    writeWithCaret(sourceText, sourceRef.current?.getCaret() ?? 0, sourceRef.current?.isEngaged() === true);
    engaged.current = false;
  }, [readWithCaret, sourceOn, sourceText, writeWithCaret]);

  /* ------------------------------------------------------------------ */
  /* The handle the hosting screens drive this through                   */
  /* ------------------------------------------------------------------ */

  useImperativeHandle<EditorHandle, EditorHandle>(
    ref,
    () => ({
      getData: () => (sourceOn ? sourceText : readAll()),

      setData: (html: string) => {
        const { chrome, body } = splitTemplateChrome(html ?? '');
        chromeRef.current = chrome;
        exactHtml.current = html ?? '';
        if (sourceOn) {
          setSourceText(html ?? '');
          setSourceCaret(0);
          return;
        }
        if (!editorRef.current) {
          pendingWrite.current = { html: html ?? '', caret: 0, takeFocus: false };
          return;
        }
        quiet.current = true;
        try {
          editorRef.current?.setData(body);
        } finally {
          quiet.current = false;
        }
      },

      insertToken: (token: string) => {
        /*
          Card Codes, not braces. The two resolve from the same value map, so
          this changes nothing about what prints — but a school reads its
          designs in one spelling rather than two, and the one it reads is the
          one its own templates arrive written in.

          Braced — `$!{token}` and not `$!token` — because a keyword dropped in
          the middle of a sentence runs straight into the next word, and
          `$!student_nameand` is a token nobody has.
        */
        const text = `$!{${token}}`;
        if (sourceOn) {
          sourceRef.current?.insertAtCaret(text);
          return;
        }
        const editor = editorRef.current;
        if (!editor) return;
        editor.model.change((writer) => {
          // insertContent at the current selection, as plain text. The braces
          // survive because nothing here goes through the HTML processor.
          editor.model.insertContent(writer.createText(text), editor.model.document.selection);
        });
        editor.editing.view.focus();
      },

      insertHtml: (html: string) => {
        if (sourceOn) {
          sourceRef.current?.insertAtCaret(`\n${html}\n`);
          return;
        }
        const editor = editorRef.current;
        if (!editor) return;
        const fragment = editor.data.processor.toView(html);
        const model = editor.data.toModel(fragment);
        editor.model.insertContent(model, editor.model.document.selection);
        editor.editing.view.focus();
      },

      focus: () => {
        if (sourceOn) sourceRef.current?.focus();
        else editorRef.current?.editing.view.focus();
      },

      isSource: () => sourceOn,
    }),
    [readAll, sourceOn, sourceText],
  );

  const handleReady = useCallback(
    (editor: ClassicEditor) => {
      editorRef.current = editor;
      const queued = pendingWrite.current;
      if (queued) {
        pendingWrite.current = null;
        writeWithCaret(queued.html, queued.caret, queued.takeFocus);
      }
      editor.ui.focusTracker.on('change:isFocused', (_event, _name, isFocused) => {
        if (isFocused) engaged.current = true;
      });

      /*
        ── The adapter the `ImageUpload` plugin never had ────────────────────
        The plugin is loaded below, so CKEditor behaves as though uploads work:
        the toolbar offers Insert image, a dragged file is accepted, a pasted
        screenshot is accepted. Without an adapter on `FileRepository` every
        one of those fails — there is nothing to hand the file to — so the only
        way a crest ever reached a design was to upload it somewhere else and
        paste the URL.

        Registered here rather than in the plugin list because the factory has
        to close over the school: `logos` is a public bucket and one school's
        uploads stay out of another's by path. Absent `schoolId`, no adapter is
        installed at all, which leaves the surface exactly as it was.
      */
      if (schoolId) {
        editor.plugins.get('FileRepository').createUploadAdapter = (loader: CkFileLoader) =>
          makeUploadAdapter(schoolId, uploadFolder)(loader);
      }

      onReady?.();
    },
    [onReady, schoolId, uploadFolder, writeWithCaret],
  );

  return (
    <div
      className={cn('tpl-editor flex min-w-0 flex-col', paper && 'tpl-editor--paper', className)}
      style={
        paper
          ? ({
              ['--tpl-paper-w' as string]: paper.width,
              ['--tpl-paper-h' as string]: paper.minHeight,
            } as CSSProperties)
          : undefined
      }
    >
      {/*
        The surface's own switch, shown only when nothing above it owns the
        decision. The designer's tabs are that owner; the library dialog has no
        tabs, and before this it had no way to reach a template's markup at all.
      */}
      {!controlled && (
        <div className="no-print mb-2 flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={sourceOn ? 'ghost' : 'secondary'}
            className="h-7 px-2 text-xs"
            onClick={() => setInternalSource(false)}
            aria-pressed={!sourceOn}
          >
            <PenLine className="size-3.5" aria-hidden />
            Design
          </Button>
          <Button
            type="button"
            size="sm"
            variant={sourceOn ? 'secondary' : 'ghost'}
            className="h-7 px-2 text-xs"
            onClick={() => setInternalSource(true)}
            aria-pressed={sourceOn}
          >
            <Code2 className="size-3.5" aria-hidden />
            HTML
          </Button>
        </div>
      )}

      {/*
        Both views stay mounted. Unmounting CKEditor to show the markup would
        throw away its undo history and its scroll position, and rebuilding it
        costs the best part of a second on the school laptops this runs on.
      */}
      <div className={cn('min-w-0', sourceOn && 'hidden')}>
        <CKEditor
          editor={ClassicEditor}
          data={seed.body}
          disabled={disabled}
          onReady={handleReady}
          onChange={() => {
            if (quiet.current) return;
            exactHtml.current = null;
            if (changeTimer.current) clearTimeout(changeTimer.current);
            changeTimer.current = setTimeout(() => {
              changeTimer.current = null;
              if (quiet.current) return;
              const editor = editorRef.current;
              if (!editor) return;
              onChangeRef.current?.(joinTemplateChrome(chromeRef.current, editor.getData()));
            }, 300);
          }}
          onAfterDestroy={() => {
            editorRef.current = null;
          }}
          config={{
            licenseKey: 'GPL',
            plugins: [
              Essentials,
              Paragraph,
              Autoformat,
              TextTransformation,
              SelectAll,
              Undo,
              Heading,
              FontFamily,
              FontSize,
              FontColor,
              FontBackgroundColor,
              Highlight,
              Bold,
              Italic,
              Underline,
              Strikethrough,
              Subscript,
              Superscript,
              Code,
              RemoveFormat,
              Alignment,
              List,
              ListProperties,
              Indent,
              IndentBlock,
              BlockQuote,
              Link,
              AutoLink,
              LinkImage,
              HorizontalLine,
              PageBreak,
              SpecialCharacters,
              SpecialCharactersEssentials,
              Image,
              ImageToolbar,
              ImageStyle,
              ImageResize,
              ImageInsert,
              ImageCaption,
              ImageUpload,
              AutoImage,
              Base64UploadAdapter,
              Table,
              TableToolbar,
              TableProperties,
              TableCellProperties,
              TableColumnResize,
              TableCaption,
              FindAndReplace,
              ShowBlocks,
              Fullscreen,
              PasteFromOffice,
              HtmlComment,
              GeneralHtmlSupport,
            ],
            toolbar: { items: TOOLBAR, shouldNotGroupWhenFull: false },
            /* The toolbar follows the page down rather than scrolling off the
               top of a four-page card. The offset clears the app header. */
            ui: { viewportOffset: { top: 76 } },
            heading: {
              options: [
                {
                  model: 'paragraph',
                  title: 'Paragraph',
                  class: 'ck-heading_paragraph',
                },
                {
                  model: 'heading1',
                  view: 'h1',
                  title: 'Heading 1',
                  class: 'ck-heading_heading1',
                },
                {
                  model: 'heading2',
                  view: 'h2',
                  title: 'Heading 2',
                  class: 'ck-heading_heading2',
                },
                {
                  model: 'heading3',
                  view: 'h3',
                  title: 'Heading 3',
                  class: 'ck-heading_heading3',
                },
              ],
            },
            fontFamily: {
              options: [
                'default',
                'Arial, Helvetica, sans-serif',
                'Times New Roman, Times, serif',
                'Georgia, serif',
                'Courier New, Courier, monospace',
                'Verdana, Geneva, sans-serif',
              ],
              supportAllValues: true,
            },
            fontSize: {
              options: [9, 10, 11, 12, 14, 16, 18, 24, 30],
              supportAllValues: true,
            },
            /**
             * A numbered list that starts at 7, or counts down, or uses roman
             * numerals. Undertakings and TC clauses are numbered lists that
             * continue across a page break, and without these a school had to
             * type the numbers as text — at which point inserting a clause
             * renumbers nothing. The sanitiser already allows `ol@start`,
             * `ol@type`, `ol@reversed` and `li@value`, so all of it survives to
             * the printer.
             */
            list: {
              properties: { styles: true, startIndex: true, reversed: true },
            },
            /**
             * The school's form is a Word document. Without this, pasting it loses
             * every inline style and every table attribute, and what arrives is a
             * wall of unformatted text — at which point the school stops using the
             * designer. The sanitiser is what makes permitting this safe: it runs
             * server-side on save and again on render, and drops `<script>`,
             * `on*` handlers and `javascript:` URLs whatever the editor allowed.
             */
            htmlSupport: {
              allow: [
                {
                  name: /^(div|span|p|table|thead|tbody|tfoot|tr|td|th|col|colgroup|caption|h[1-6]|ul|ol|li|img|a|hr|br|strong|em|u|s|sub|sup|small|mark|blockquote|pre|code|figure|figcaption)$/,
                  attributes: true,
                  classes: true,
                  styles: true,
                },
              ],
              disallow: [
                {
                  name: /^(script|iframe|object|embed|form|input|button|select|textarea|link|meta|base|style|svg|math)$/,
                },
                { name: /.*/, attributes: /^on.*/ },
              ],
            },
            image: {
              toolbar: [
                'imageStyle:inline',
                'imageStyle:block',
                'imageStyle:side',
                '|',
                'toggleImageCaption',
                'imageTextAlternative',
                'linkImage',
                '|',
                'resizeImage',
              ],
            },
            table: {
              contentToolbar: [
                'tableColumn',
                'tableRow',
                'mergeTableCells',
                'toggleTableCaption',
                'tableProperties',
                'tableCellProperties',
              ],
            },
            link: { addTargetToExternalLinks: true, defaultProtocol: 'https://' },
          }}
        />
      </div>

      {/*
        Mounted alongside the page rather than in place of it — and this is not
        symmetry for its own sake. Rendered conditionally, React unmounts this
        component on the way OUT of the markup view, which happens before the
        effect that reads the caret back out of it: the ref was already null, so
        every switch back to the page reported caret 0 and dropped the designer
        at the top of the document. Exactly the bug the caret hand-off exists to
        fix, reintroduced by the rendering.
      */}
      <div className={cn('min-w-0', !sourceOn && 'hidden')}>
        <HtmlSourceEditor
          ref={sourceRef}
          value={sourceText}
          caret={sourceCaret}
          autoFocus={carryFocus}
          disabled={disabled}
          height={height}
          onChange={(next) => {
            setSourceText(next);
            // The markup view types against its own state; the host only needs
            // the document on a pause, same as the page view above.
            if (changeTimer.current) clearTimeout(changeTimer.current);
            changeTimer.current = setTimeout(() => {
              changeTimer.current = null;
              onChangeRef.current?.(next);
            }, 300);
          }}
        />
      </div>
    </div>
  );
}

export default CkeditorSurface;
