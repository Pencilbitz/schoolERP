'use client';

import { Code2, Eye, Loader2, Printer, Save, Send } from '@/components/icon-set';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  discardTemplateDraft,
  publishTemplateDesign,
  saveTemplateDesign,
  setTemplateFillRule,
} from '@/features/templates/actions';
import {
  parseFillRules,
  withRule,
  type FillRule,
} from '@/features/templates/fill-rules';
import type { CardPreviewTarget } from '@/features/templates/card-preview-targets';
import {
  loadLiveCardPreview,
  type LiveCardPreview,
} from '@/features/templates/report-card-preview-actions';
import { MarkTableDialog } from '@/features/exams/mark-table-dialog';
import type { EditorHandle } from '@/features/templates/ckeditor-surface';
import { allTokensIn, CARD_PAGE_SIZES, isAskToken, PAGE_SIZE_CSS, renderTemplate, pageSheet } from '@/features/templates/merge';
import { AskBoxDialog } from '@/features/templates/ask-box-dialog';
import { PaperStack } from '@/components/shared/paper-stack';
import styles from './template-designer.module.css';
import { sampleRowsFor } from '@/features/templates/sample';
import { TemplateSidePanel } from '@/features/templates/template-side-panel';
import {
  ADMISSION_LEGACY_TOKENS,
  admissionPalette,
} from '@/features/templates/admission-palette';
import type { ResolvedGroup } from '@/features/custom-fields/layout';
import {
  checkTemplate,
  paletteFor,
} from '@/features/templates/variables';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import {
  REPORT_CARD_ASSET_GROUPS,
  reportCardAssets,
} from '@/features/templates/report-card-assets';
import type { CardTheme } from '@/features/templates/report-card-blocks';
import { cn } from '@/lib/utils';
import type { DocumentTemplateRow, PageSize, TemplateMergeFieldRow } from '@/types/database';

/**
 * CKEditor reaches for `window` and `document` while its modules evaluate, so it
 * cannot be server-rendered. `ssr: false` keeps it out of the server bundle
 * entirely rather than merely deferring it.
 */
const CkeditorSurface = dynamic(
  () => import('@/features/templates/ckeditor-surface').then((m) => m.CkeditorSurface),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[26rem] items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" /> Loading the editor…
      </div>
    ),
  },
);

interface DesignerProps {
  template: DocumentTemplateRow;
  mergeFields: TemplateMergeFieldRow[];
  /** Sample values so the preview shows something realistic. */
  sampleValues: Record<string, string>;
  /**
   * Report cards only: the real class-sections this design would print for.
   *
   * Empty on every other kind, and on a card that no closed assessment resolves
   * to — the preview is then the sample one it has always been.
   */
  previewTargets?: CardPreviewTarget[];
  initialMode?: 'design' | 'source';
  /**
   * Admission designs only: the enquiry and application forms, resolved.
   *
   * Its presence is what switches the palette over — an admission form prints
   * what the admission form asks, and every other kind reads the school-wide
   * merge vocabulary. Null for the other twelve kinds, and null is not a
   * failure state: nothing else has a form to be built from.
   */
  admissionForms?: { enquiry: ResolvedGroup[]; application: ResolvedGroup[] } | null;
  canEdit: boolean;
}

/**
 * The template designer.
 *
 * Two synchronised views over the same HTML: a WYSIWYG surface for layout and a
 * source view for precise control. Merge fields insert `{{token}}` at the
 * caret, and the preview substitutes sample data so a school can see the real
 * document before printing.
 */
/** The select's own value for "not one of the named sizes". */
const CUSTOM = '__custom__';

export function TemplateDesigner({
  template,
  mergeFields,
  sampleValues,
  previewTargets = [],
  initialMode = 'design',
  admissionForms = null,
  canEdit,
}: DesignerProps) {
  const router = useRouter();
  const editorRef = useRef<EditorHandle>(null);
  const [pending, startTransition] = useTransition();

  /*
    The design being WORKED ON, which is the draft when there is one and the
    published design when there is not (0366). `template.html` is what prints,
    and the editor must never open it directly — a school with unpublished work
    that reloaded the page would silently lose it.
  */
  const working = template.draft_html ?? template.html;
  const workingSize = template.draft_page_size ?? template.page_size;

  const [html, setHtml] = useState(working);
  /*
    Which lines may be typed on (0503), held locally as well as on the row.

    Kept in state rather than read straight from `template` on every render
    because the write is a server action followed by `router.refresh()`, and a
    refresh takes seconds against a dev server. Dropping the local copy the
    moment the action returned would snap the chip back to its old rule for
    that whole window — somebody would click it twice and end up where they
    started.
  */
  const [fillRules, setFillRules] = useState(() => parseFillRules(template.fill_rules));
  const [pageSize, setPageSize] = useState<string>(workingSize);
  const [mode, setMode] = useState<'design' | 'source' | 'preview'>(initialMode);

  /* ------------------------------------------------------------------ */
  /* The live preview — a real child's card, on the design being typed   */
  /* ------------------------------------------------------------------ */

  /**
   * Which class-section the preview is drawn from. Empty is the sample data
   * this screen has always shown, and stays the default: a school opening a
   * design to move a logo should not be handed a child's results to do it.
   */
  const [liveKey, setLiveKey] = useState('');
  const [live, setLive] = useState<LiveCardPreview | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);

  /**
   * Cards already built, by class-section and child.
   *
   * Switching between two students is the thing a designer does most here —
   * one child who sat everything, one who was absent — and each build is a
   * class-wide load with rank, terms and attendance behind it. Cached for the
   * life of the screen: the marks are frozen by the exam's lock, so there is
   * nothing to go stale.
   */
  const liveCache = useRef(new Map<string, LiveCardPreview>());

  const showLive = useCallback(
    (key: string, studentId: string) => {
      if (!key) {
        setLive(null);
        return;
      }

      const cached = liveCache.current.get(`${key}|${studentId}`);
      if (cached) {
        setLive(cached);
        return;
      }

      const [examId, classId, sectionId] = key.split('|');
      setLoadingLive(true);
      startTransition(async () => {
        const result = await loadLiveCardPreview({
          template_id: template.id,
          exam_id: examId,
          class_id: classId,
          section_id: sectionId || null,
          student_id: studentId,
        });
        setLoadingLive(false);

        if (!result.ok) {
          // Back to the sample rather than a blank sheet, and say why — a
          // class-section with nobody in it is an ordinary thing to have picked.
          setLive(null);
          setLiveKey('');
          toastResult(result);
          return;
        }

        /*
          Keyed by the child the server ACTUALLY returned as well as by the one
          asked for, so the default pick ('' → the first child with marks) does
          not re-fetch the moment that child is chosen by name.
        */
        liveCache.current.set(`${key}|${studentId}`, result.data);
        liveCache.current.set(`${key}|${result.data.studentId}`, result.data);
        setLive(result.data);
      });
    },
    [template.id],
  );

  const dirty = html !== working || pageSize !== workingSize;
  /**
   * Saved, but not yet the design that prints.
   *
   * Tested as a STRING rather than `!== null`. A tenant that has not yet run
   * 0366 returns no such column at all, and `undefined !== null` is true — so
   * the null test would have told every school on every template that it had
   * unpublished changes it could neither see nor clear.
   */
  const unpublished = typeof template.draft_html === 'string';

  /*
    One design, two editing methods. The block designer's Save has always
    written the printed card itself, so a report-card Save here does the same
    — the two screens can never show different designs, only edit the one card
    differently. Every other kind keeps the draft-then-publish step 0366 built.
  */
  const publishesOnSave = template.kind === 'report_card';

  // Warn before losing unsaved design work.
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  /*
    The two views are one editor now (`ckeditor-surface.tsx`), and it owns the
    hand-off between them — including carrying the caret across, which is why
    the Design and HTML tabs no longer reload each other's content behind the
    user's back. All this screen does is say which view is open.

    Both insertions go to the same place they always did: the caret. In the
    source view that used to be impossible, so a token clicked while reading the
    markup was appended to the END of the file — several hundred lines from
    wherever the designer was looking.
  */
  const insertToken = useCallback((token: string) => {
    // Plain text, so the braces survive. See EditorHandle.insertToken.
    editorRef.current?.insertToken(token);
  }, []);

  const insertAsset = useCallback((assetHtml: string) => {
    editorRef.current?.insertHtml(assetHtml);
  }, []);

  /**
   * Change one field's fill-in rule.
   *
   * Written immediately and not with Save design, because a rule has no draft
   * — see `setTemplateFillRule`. Shown immediately too: the chip carries the
   * new rule before the server answers, and is put back if the write is
   * refused, so a rule that did not save cannot be left looking as though it
   * had.
   */
  const changeFillRule = useCallback(
    (token: string, rule: FillRule) => {
      const before = fillRules;
      setFillRules(withRule(before, token, rule));

      startTransition(async () => {
        const done = toastResult(
          await setTemplateFillRule(template.id, token, rule),
          'Saved — this applies to the next print.',
        );
        if (!done) setFillRules(before);
      });
    },
    [fillRules, template.id],
  );

  function publish() {
    startTransition(async () => {
      const done = toastResult(await publishTemplateDesign(template.id));
      if (done) toast.success(`Published. The previous design is kept as version ${done.version}.`);
      router.refresh();
    });
  }

  function discard() {
    startTransition(async () => {
      if (toastResult(await discardTemplateDraft(template.id), 'Unpublished changes discarded.')) {
        setHtml(template.html);
        setPageSize(template.page_size);
        /*
          And into the editor itself. Setting React state alone left the
          published design in `html` and the discarded draft still on screen —
          so the next keystroke in the editor put the whole draft back.
        */
        editorRef.current?.setData(template.html);
      }
      router.refresh();
    });
  }

  function save() {
    /*
      The surface serialises on a pause now, not per keystroke, so `html` can
      be up to 300ms behind the document. The editor itself is the truth —
      read it at the moment of saving.
    */
    const current = editorRef.current?.getData() ?? html;
    setHtml(current);
    startTransition(async () => {
      const report = toastResult(
        await saveTemplateDesign({
          templateId: template.id,
          html: current,
          page_size: pageSize,
          publish: publishesOnSave,
        }),
        publishesOnSave
          ? 'Saved — this is the card that prints, and the block designer shows it.'
          : 'Design saved.',
      );

      /*
        A save can succeed and still be worth talking about. Both of these are
        things the author cannot see on the page: markup the sanitiser refused,
        and `$!` codes that will print as nothing at all. Said after the success
        toast rather than instead of it — the design IS saved.
      */
      if (report?.removed.length) {
        toast.warning(`Some markup was not allowed and was removed: ${report.removed.join(', ')}.`);
      }
      if (report?.directives.length) {
        toast.error(`Directives will not run: ${report.directives.join(' ')}`);
      }
      if (report?.blankCodes.length) {
        toast.warning(
          `${report.blankCodes.length} card code${report.blankCodes.length === 1 ? '' : 's'} ` +
            `will print blank: ${report.blankCodes.map((code) => `$!${code}`).join(', ')}.`,
        );
      }

      router.refresh();
    });
  }

  /**
   * Documents with a repeating row get its tokens on top of the school's own
   * fields.
   *
   * They are engine features, not rows in `template_merge_fields`, so without
   * this they would be missing from the LABELS panel — undiscoverable — and
   * then flagged as unresolved when somebody typed one by hand. Only the kinds
   * that HAVE rows see them: `{{line_amount}}` on a transfer certificate
   * resolves to nothing.
   */
  /*
    The picker's two halves, and the one row that is currently selected — the
    note under the picker has to be able to say whose occasion this is.
  */
  const printsFor = previewTargets.filter((target) => target.printsHere);
  const printsElsewhere = previewTargets.filter((target) => !target.printsHere);
  const chosenTarget = previewTargets.find((target) => target.key === liveKey) ?? null;
  const labelOf = (target: CardPreviewTarget) =>
    `${target.className}${target.sectionName ? ` ${target.sectionName}` : ''} — ${target.examName}`;

  /*
    An admission design's palette is built from the school's own admission form
    rather than from `template_merge_fields` — 169 of that table's 211 tokens
    are attendance, exam and fee fields an admission record cannot answer, and
    an unanswerable token becomes a typing box on the preview. See
    `admission-palette.ts`.
  */
  /*
    ── Why the analysis chain is memoised, on a DEFERRED document ────────────
    Every value below is a full-document regex pass or a 200-entry palette
    rebuild, and they used to run in the render body — per keystroke, each one
    handing the side panel fresh array identities that re-rendered its ~186
    chips. They recompute once per actual document change now, at deferred
    priority; between changes the identities hold still, which is what lets
    the memoised panel and surface skip re-rendering altogether.
  */
  const deferredHtml = useDeferredValue(html);
  const fields = useMemo(
    () =>
      admissionForms
        ? admissionPalette(template.stage, admissionForms.enquiry, admissionForms.application)
        : paletteFor(template.kind, mergeFields),
    [admissionForms, template.stage, template.kind, mergeFields],
  );
  const lines = useMemo(() => sampleRowsFor(template.kind), [template.kind]);

  const used = useMemo(() => allTokensIn(deferredHtml), [deferredHtml]);
  /* The fill-in boxes this design already carries, so the dialog can offer them
     back rather than have the same question typed twice with a typo between. */
  const askBoxes = useMemo(() => used.filter(isAskToken).sort(), [used]);
  /*
    One check for both spellings, shared with every other builder. The sample
    values count as answerable: they are what the preview fills in, so a token
    the preview resolves is not a token that will print as plumbing.
  */
  /*
    The legacy spellings count as known. Every admission design in the estate
    says `{{class}}`, whose chip now reads `class_applied` — the field's own key,
    which is what the form calls it. Both resolve at print time, so reporting
    the older one as unresolved would flag a design that prints perfectly.
  */
  const extraKnown = useMemo(
    () => [...Object.keys(sampleValues), ...(admissionForms ? ADMISSION_LEGACY_TOKENS : [])],
    [sampleValues, admissionForms],
  );
  const { unresolved, unknownCodes, directives } = useMemo(
    () => checkTemplate(deferredHtml, fields, extraKnown),
    [deferredHtml, fields, extraKnown],
  );

  const sheet = useMemo(() => pageSheet(pageSize), [pageSize]);
  /*
    The preview's merge is the full directive/row-expansion engine over the
    whole card — run once per document or student change, never per re-render
    of the screen around it.
  */
  const previewHtml = useMemo(
    () =>
      mode !== 'preview'
        ? ''
        : live
          ? renderTemplate(html, live.values, live.lines, live.groups)
          : renderTemplate(html, sampleValues, lines),
    [mode, html, live, sampleValues, lines],
  );
  /* A report card's own furniture — compiled once from the stored theme, not
     once per render; the stable identity is what the side panel's memo needs. */
  const extraAssets = useMemo(
    () =>
      template.kind === 'report_card'
        ? reportCardAssets(template.design_theme as Partial<CardTheme> | null)
        : [],
    [template.kind, template.design_theme],
  );
  /** Whether the chosen size is one of the named ones, or a typed measurement. */
  const named = Object.prototype.hasOwnProperty.call(PAGE_SIZE_CSS, pageSize);
  const cardPaper = CARD_PAGE_SIZES.has(pageSize);

  return (
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_16rem] print:block">
      <div className="no-print col-span-full flex min-w-0 flex-wrap items-center gap-2 rounded-none border border-card-border bg-card p-2 shadow-xs sm:px-3">
        <Tabs
          value={mode}
          onValueChange={(value) => {
            /* The editor hands `html` over on a pause — pull the freshest
               markup before another view renders from it. */
            const data = editorRef.current?.getData();
            if (typeof data === 'string' && data !== html) setHtml(data);
            setMode(value as typeof mode);
          }}
        >
          <TabsList aria-label="Editor view">
            <TabsTrigger value="design">Design</TabsTrigger>
            <TabsTrigger value="source">
              <Code2 className="size-3.5" aria-hidden />
              HTML
            </TabsTrigger>
            <TabsTrigger value="preview">
              <Eye className="size-3.5" aria-hidden />
              Preview
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <Select
          value={named ? pageSize : CUSTOM}
          onValueChange={(value) =>
            /* Choosing "Custom" does not change the paper — it opens the box.
               The size stays what it was until something is typed, so a
               mis-click costs nothing. */
            setPageSize(value === CUSTOM ? (named ? '210mm x 297mm' : pageSize) : value)
          }
          disabled={!canEdit}
        >
          <SelectTrigger size="sm" className="w-32 max-w-full" aria-label="Page size">
            <SelectValue>{named ? pageSize : 'Custom'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(PAGE_SIZE_CSS) as PageSize[]).map((size) => (
              <SelectItem key={size} value={size}>
                {size}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM}>Custom…</SelectItem>
          </SelectContent>
        </Select>

        {/*
          The paper a school's own press cuts — legal, foolscap, a long strip
          for a consolidated grid. Orientation is not a separate switch: a
          wide page is one whose first figure is the larger, which is what the
          named landscape entries already are.
        */}
        {!named && (
          <Input
            value={pageSize}
            onChange={(event) => setPageSize(event.target.value)}
            disabled={!canEdit}
            placeholder="215mm x 330mm"
            aria-label="Custom page size"
            className="h-8 w-36 text-xs"
          />
        )}

        <div className="flex w-full flex-wrap items-center gap-2 max-sm:border-t max-sm:border-border max-sm:pt-2 sm:ml-auto sm:w-auto">
          {dirty && (
            <span role="status" className="rounded-md bg-warning-subtle px-2 py-1 text-xs font-medium text-warning-strong">
              Unsaved changes
            </span>
          )}
          {/*
            Report cards only. The generator writes positional Card Codes —
            `$!gp2_es3_s7_om` — which mean nothing on a receipt or a bonafide,
            and a button that inserts a table of dead tokens is worse than no
            button.
          */}
          {canEdit && template.kind === 'report_card' && (
            <MarkTableDialog onInsert={insertAsset} />
          )}
          {/*
            Admission forms only, for now. Every kind could carry a fill-in
            box, but only this one has a screen behind it that collects the
            answers and keeps them against the record — put on a fee challan
            it would draw a box whose answer nothing stores, which is a pen
            with extra steps.
          */}
          {canEdit && template.kind === 'admission' && (
            <AskBoxDialog onInsert={insertToken} existing={askBoxes} />
          )}
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="size-3.5" aria-hidden />
            Print
          </Button>
          {canEdit && (
            <Button
              size="sm"
              variant={unpublished ? 'outline' : 'default'}
              onClick={save}
              disabled={!dirty || pending}
            >
              {pending ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Save className="size-3.5" aria-hidden />
              )}
              Save design
            </Button>
          )}
          {/*
            Publish is the act that changes what a school PRINTS, so it is
            offered only when there is something to publish, and it takes the
            primary styling off Save while it is there — a designer who has
            saved is not finished, and the button that says so should be the
            one that looks unfinished.
          */}
          {canEdit && unpublished && (
            <Button size="sm" onClick={publish} disabled={dirty || pending}>
              <Send className="size-3.5" aria-hidden />
              Publish
            </Button>
          )}
        </div>
      </div>

      {/*
        What is on the page is not what the office is printing. Said plainly
        and above everything else, because the failure it prevents is a school
        adjusting a certificate, seeing it change in the preview, and never
        learning that the counter is still handing out the old one.
      */}
      {unpublished && (
        <div className="no-print col-span-full flex flex-wrap items-center gap-2 rounded-lg border border-warning-strong/40 bg-warning-subtle/40 px-3 py-2 text-sm">
          <span className="text-warning-strong">
            Saved, but not published, so the office is still printing the previous design.
          </span>
          {canEdit && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto h-7"
              onClick={discard}
              disabled={pending}
            >
              Discard changes
            </Button>
          )}
        </div>
      )}

      <div className="min-w-0 space-y-3">
        <Card className={cn('min-w-0 overflow-hidden py-0 print:overflow-visible', styles.editor, cardPaper && styles.cardPaper)}>
          <CardContent className={cn('min-w-0 bg-surface p-0', mode === 'preview' && 'overflow-x-auto p-3 print:overflow-visible print:p-0')}>
            {/*
              Whose card this is.

              Offered on report cards only, and only once an assessment has
              closed and the mapping actually sends it here — a picker listing
              exams that print on somebody else's design would be answering a
              question nobody asked. The sample stays the default; real marks
              are something a designer asks for.
            */}
            {mode === 'preview' && template.kind === 'report_card' && (
              <div className="no-print mb-3 flex flex-wrap items-end gap-2 rounded-md border border-border bg-card p-2">
                <label className="min-w-[14rem] flex-1">
                  <span className="mb-1 block text-xs text-muted-foreground">Preview with</span>
                  <select
                    value={liveKey}
                    onChange={(event) => {
                      const key = event.target.value;
                      setLiveKey(key);
                      showLive(key, '');
                    }}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
                  >
                    <option value="">Sample data</option>
                    {/*
                      Two groups, not two lists and not one flat one.

                      A card that prints nowhere yet — a new design, one being
                      prepared for next term, one that loses a tie — still has
                      to be previewable against real marks, or the school judging
                      it is judging an empty grid. But a designer must never be
                      left thinking this card is what the office issues for a
                      class it does not. So everything closed is offered, and the
                      heading says which half of the answer each row is.
                    */}
                    {printsFor.length > 0 && (
                      <optgroup label="This card prints here">
                        {printsFor.map((target) => (
                          <option key={target.key} value={target.key}>
                            {labelOf(target)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {printsElsewhere.length > 0 && (
                      <optgroup label="Other classes — a different card prints there">
                        {printsElsewhere.map((target) => (
                          <option key={target.key} value={target.key}>
                            {labelOf(target)}
                            {target.printedBy ? ` · ${target.printedBy}` : ' · nothing prints'}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>

                {live && (
                  <label className="min-w-[14rem] flex-1">
                    <span className="mb-1 block text-xs text-muted-foreground">Student</span>
                    <select
                      value={live.studentId}
                      onChange={(event) => showLive(liveKey, event.target.value)}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
                    >
                      {live.roll.map((student) => (
                        <option key={student.id} value={student.id}>
                          {student.rollNo ? `${student.rollNo}. ` : ''}
                          {student.name}
                          {student.hasMarks ? '' : ' — no marks'}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <p className="min-w-[14rem] flex-1 pb-1.5 text-[11px] text-muted-foreground">
                  {loadingLive ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="size-3 animate-spin" aria-hidden />
                      Building the card…
                    </span>
                  ) : live && chosenTarget && !chosenTarget.printsHere ? (
                    /* Real marks, somebody else's occasion — said plainly, because
                       the alternative is a school believing this design is what
                       goes home to that class. */
                    <span className="text-warning-strong">
                      {chosenTarget.printedBy
                        ? `Real marks — but ${chosenTarget.printedBy} is the card that prints for this class. This is how yours would look if it were used here.`
                        : 'Real marks — but no card is mapped to print for this class at all.'}
                    </span>
                  ) : live ? (
                    'Real marks, totals, grades and rank — computed exactly as the printed card computes them.'
                  ) : previewTargets.length === 0 ? (
                    'No assessment has closed entry yet, so there are no real marks to draw on. Close entry on an exam to preview this card with them.'
                  ) : (
                    'Pick a class to see this design filled with one child’s real marks.'
                  )}
                </p>
              </div>
            )}

            {/*
              The editor, mounted ONCE and kept mounted.

              It used to be torn down and rebuilt every time somebody looked at
              the preview — a megabyte of editor re-instantiated, its undo
              history discarded, and the new instance seeded with
              `template.html`, which is the PUBLISHED design and not the draft
              being worked on. What put the draft back was a mode-change effect
              that called `setData` a frame later; anyone who typed in that frame
              typed into the published design.

              Now the mode only changes how this element is dressed: a paper
              sheet for the page, the full width of the card for the markup.
            */}
            <div className={cn('min-w-0', mode === 'preview' && 'hidden', mode === 'design' && 'template-body')}>
              {/*
                `schoolId` is what turns the image button into an upload.

                The surface loads CKEditor's `ImageUpload` plugin, which makes
                the toolbar offer Insert image and makes a dragged or pasted
                picture look accepted — and without an adapter every one of
                those failed, so a crest had to be uploaded somewhere else and
                pasted back as a URL. Read off the template row rather than
                taken as a new prop: this designer is the one surface for
                twelve document kinds and the school is already on every row.
              */}
              <CkeditorSurface
                ref={editorRef}
                initialData={working}
                disabled={!canEdit}
                source={mode === 'source'}
                paper={mode === 'design' ? sheet : undefined}
                height="clamp(16rem, 56dvh, 38rem)"
                onChange={setHtml}
                schoolId={template.school_id}
                uploadFolder={template.kind}
              />
            </div>

            {mode === 'preview' && (
              /*
                One sheet per page, each captioned, with a rule across the
                paper wherever a page runs past the bottom.

                It was ONE div with `min-height: 297mm` that simply grew. A
                design with a page break in it — every prospectus, every
                two-sided form, every card with a declaration on the back — was
                drawn as a single impossible sheet, and a design that had just
                grown one line too long looked identical to one that fits. So
                "is the signature block on page two" and "how many sheets is
                this" were questions this screen could not answer, and the
                school answered them at the printer.

                `PaperStack` is the same component the print preview uses, so
                the sheet a designer approves and the sheet a clerk is handed
                are counted by one piece of code.
              */
              <PaperStack
                pageSize={pageSize}
                contentClassName={cn('template-body', cardPaper && 'p-0')}
                className={cn('print-sheet', styles.preview)}
                /*
                  A real child's card is rendered from the REAL context alone —
                  no sample values underneath it. Merging the two would fill in
                  every token the printed card leaves empty, which is the one
                  thing a school comes to this screen to find out. What is on
                  the sheet is what the parent gets.
                */
                html={previewHtml}
              />
            )}
          </CardContent>
        </Card>

        {/*
          First, and in the strongest colour: a broken directive does not spoil
          one field, it stops the whole `#if`/`#foreach` pass — every directive
          in the document then prints as text. Named here because the page can
          show that something is wrong and cannot say WHICH marker is missing.
        */}
        {directives.length > 0 && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive">
            {directives.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </div>
        )}

        {unresolved.length > 0 && (
          <p className="text-sm text-warning-strong">
            {unresolved.length} token{unresolved.length === 1 ? '' : 's'} will not resolve:{' '}
            <span className="font-mono">{unresolved.join(', ')}</span>
          </p>
        )}

        {/*
          Said separately, and more loudly, because it fails differently. An
          unresolved `{{token}}` prints itself on the page, so a designer meets
          it the first time they preview. An unknown `$!code` is Velocity's
          quiet reference and prints NOTHING — a blank cell that looks like a
          blank record. This banner is the only place it is visible.
        */}
        {unknownCodes.length > 0 && (
          <p className="text-sm text-destructive">
            {unknownCodes.length} card code{unknownCodes.length === 1 ? '' : 's'} will print blank:{' '}
            <span className="font-mono">
              {unknownCodes.map((code) => `$!${code}`).join(', ')}
            </span>
          </p>
        )}
      </div>

      {/*
        The panel, aligned to the editor rather than to a guess.

        It was a card with an `h-[28rem]` list bolted inside it, which on a
        laptop ended half way down the editor and on a tall screen wasted the
        bottom third. It is now a column capped to the viewport that scrolls its
        own list — and the same component the platform's template library uses,
        so the two screens cannot drift apart again.
      */}
      <Card className="no-print h-72 min-w-0 gap-0 py-0 lg:sticky lg:top-20 lg:h-[min(38rem,calc(100dvh-7rem))]">
        <CardContent className="flex min-h-0 flex-1 flex-col p-2.5">
          <TemplateSidePanel
            schoolId={template.school_id}
            uploadFolder={template.kind}
            /*
              A report card's own furniture, compiled from the block designer's
              blocks so the two editors cannot offer different markup for the
              same thing. Empty for every other kind, which leaves those panels
              exactly as they were.
            */
            extraAssets={extraAssets}
            extraGroups={template.kind === 'report_card' ? REPORT_CARD_ASSET_GROUPS : []}
            fields={fields}
            used={used}
            canEdit={canEdit}
            onInsertToken={insertToken}
            onInsertHtml={insertAsset}
            fillRules={fillRules}
            onSetFillRule={changeFillRule}
            target={mode === 'source' ? 'at the caret in the markup' : 'at the cursor'}
            unknown={unresolved.length + unknownCodes.length}
            className="min-h-0 flex-1 gap-2"
          />
        </CardContent>
      </Card>
    </div>
  );
}
