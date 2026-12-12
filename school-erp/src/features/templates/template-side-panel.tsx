'use client';

import {
  Blocks,
  ChevronRight,
  Code2,
  Eye,
  EyeOff,
  ImageUp,
  Loader2,
  PencilLine,
  Plus,
  Search,
  Tag,
  X,
} from '@/components/icon-set';
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  TEMPLATE_ASSET_GROUPS,
  TEMPLATE_ASSETS,
  type TemplateAsset,
} from '@/features/templates/assets';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  FILL_RULE_HINTS,
  FILL_RULE_LABELS,
  ruleFor,
  type FillRule,
  type FillRules,
} from '@/features/templates/fill-rules';
import { allTokensIn } from '@/features/templates/merge';
import { toastResult } from '@/lib/forms';
import { createClient } from '@/lib/supabase/client';
import {
  COMMON_GROUP,
  categoryLabel,
  categoryNote,
  filterVariables,
  groupVariables,
  type VariableEntry,
} from '@/features/templates/variables';
import { cn } from '@/lib/utils';

/**
 * The panel beside every template editor — the merge fields and the blocks.
 *
 * ── Why it is shared now, having deliberately not been ──────────────────────
 * `variables.ts` argues, correctly, that one shared JSX component would have to
 * win an argument between two screens that are not the same screen, and would
 * restyle one of them. That argument is about the REPORT CARD designer, which
 * appends into whichever block was last focused and lists a flat column; it was
 * never about the two screens that host the CKEditor surface. Those two —
 * the school's template designer and the platform's template library — are the
 * same screen with a different heading, and they had drifted anyway: one had a
 * search box, the other had no panel at all, so a platform designer building the
 * starter every school copies had no way to see what tokens exist.
 *
 * What is shared is this component. The report card designer keeps its own, and
 * both keep reading the same vocabulary out of `variables.ts`.
 *
 * ── What a palette has to answer ────────────────────────────────────────────
 * Two hundred and forty fields in fifteen categories is not a list, it is a
 * reference book, and the panel has to answer four questions about it quickly:
 * what exists, what is it CALLED in the markup, which of them is this design
 * already using, and — for a block — what will it actually look like on the
 * page. All four were previously answered by hovering one chip at a time, or
 * not at all:
 *
 *   · the spelling was tooltip-only, so a design read in Card Codes could not
 *     be matched against the palette without hovering forty chips. There is a
 *     `$!code` toggle now that relabels every chip in the spelling the markup
 *     uses.
 *   · "used" was tested against the canonical spelling alone, so a design
 *     written `$!studentname` — which is most designs a school arrives with —
 *     marked nothing at all. Both spellings and the ERP's own word count now.
 *   · categories were flat and endless. They carry counts, they stick to the
 *     top of the list while their own fields scroll past, and they fold away.
 *   · a block was a name and a sentence. Every one can now be SEEN, rendered
 *     from its own HTML in a sandboxed frame, before it is put on the page.
 */

interface Props {
  /**
   * Insertable pieces particular to this document kind, shown above the shared
   * ones. A report card passes the block designer's blocks — see
   * `report-card-assets.ts` — so the two editors offer the same furniture.
   */
  extraAssets?: TemplateAsset[];
  /** The group headings those belong under, in the order they should read. */
  extraGroups?: string[];
  /** Everything this kind of document can print. */
  fields: VariableEntry[];
  /** Tokens the design already uses, in whatever spelling it wrote them. */
  used: string[];
  canEdit: boolean;
  onInsertToken: (token: string) => void;
  onInsertHtml: (html: string) => void;
  /**
   * Set when uploads belong here. The CKEditor toolbar can already upload —
   * its image button, a drag, a paste — but the Assets tab is where somebody
   * LOOKING for images goes, and a tab that only lists ready-made artwork
   * reads as "no uploads" to exactly that person. Same bucket, same
   * tenant-prefixed path as every other designer upload.
   */
  schoolId?: string;
  uploadFolder?: string;
  /**
   * Where an insertion is going to land, in the words of the view that is open.
   * "at the caret" is a promise the source view could not keep until it had one.
   */
  target?: string;
  /**
   * How many of the design's tokens nothing can answer.
   *
   * Supplied by the host rather than worked out here, and that is the whole
   * point: the panel knows the FIELD palette, and a report card is mostly
   * positional Card Codes — `$!gp1_es1_s1_om` — which are not fields and are
   * answered by the card engine. Counting "tokens used that are not in the
   * palette" made a perfectly good card report fifty-seven unknowns. The host
   * runs `checkTemplate`, which knows about both, and passes its answer.
   */
  unknown?: number;
  /**
   * Which of this design's lines may be typed on before it prints (0503).
   *
   * Offered only for fields the design ACTUALLY USES. A rule about a token
   * that is not on the page changes nothing at print time, and a menu on all
   * two hundred chips would bury the twenty-seven that matter.
   */
  fillRules?: FillRules;
  onSetFillRule?: (token: string, rule: FillRule) => void;
  /** Anything the host wants above the list — a note, a builder dialog. */
  children?: ReactNode;
  className?: string;
}

/**
 * Whether a design already prints this field, in ANY of its spellings.
 *
 * `student_name`, `studentname` and `branchname` are one field with three
 * names — the canonical one, the compact ERP one, and the word the other
 * product uses. A palette that only recognised the first told a school that
 * used all forty of its fields that it used none of them.
 */
function isUsed(field: VariableEntry, used: string[]): boolean {
  return (
    used.includes(field.token) ||
    (field.alias !== null && used.includes(field.alias)) ||
    (field.erp !== null && used.includes(field.erp))
  );
}

/**
 * The spelling to label a chip with, when the chips are showing code.
 *
 * The one THIS DESIGN uses, if it uses one. A card written in the other ERP's
 * vocabulary says `$!branchname`; labelling its chip `$!schoolname` would be
 * accurate about the field and useless for the job the toggle exists to do,
 * which is reading the markup and the palette side by side. Insertion is
 * unaffected — what goes in is always the canonical spelling, which always
 * resolves.
 */
function spellingOf(field: VariableEntry, used: string[]): string {
  if (used.includes(field.token)) return field.token;
  if (field.alias !== null && used.includes(field.alias)) return field.alias;
  if (field.erp !== null && used.includes(field.erp)) return field.erp;
  return field.alias ?? field.token;
}

/** The width a block is laid out at before it is scaled into the panel. */
const PAGE_WIDTH = 720;

/** The tallest a preview may be once scaled, in pixels. */
const SHOT_CAP = 190;

/**
 * A block, drawn at page scale.
 *
 * ── Why this is not the sandboxed iframe the gallery thumbnails use ─────────
 * `template-thumb.tsx` frames a design because the HTML is a SCHOOL's, carries
 * its own `<style>`, and must never reach the application around it. These
 * blocks are neither: they are a fixed array of inline-styled markup in this
 * repository's own source, with no classes, no stylesheet and nothing a user
 * can put into them. The frame bought nothing here and cost the one thing that
 * mattered — a block laid out for a full page was rendered at 240px and the
 * school header came out as `$!{school_na` with the rest over the edge.
 *
 * ── Why the scale is measured and not a CSS container query ─────────────────
 * It was `transform: scale(calc(100cqw / 720))`, which looks right and is not:
 * dividing a length by a plain number yields a LENGTH, `scale()` takes a
 * number, so the whole declaration was dropped and every preview rendered at
 * full size behind `overflow:hidden`. Measured in a ref callback instead —
 * no state, so no render cascade, and a `ResizeObserver` keeps it right when
 * the panel changes width.
 */
function AssetPreview({ asset }: { asset: TemplateAsset }) {
  const fit = useCallback((frame: HTMLDivElement | null) => {
    const page = frame?.firstElementChild as HTMLElement | null;
    if (!frame || !page) return;

    const apply = () => {
      const scale = Math.min(1, frame.clientWidth / PAGE_WIDTH);
      page.style.transform = `scale(${scale})`;
      // The frame is exactly as tall as the scaled content, so a one-line block
      // does not sit in a box five times its height. `scrollHeight` is the
      // UNSCALED layout height, which is what has to be multiplied.
      frame.style.height = `${Math.min(page.scrollHeight * scale, SHOT_CAP)}px`;
    };

    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={fit} className="tpl-asset-shot">
      <div
        className="tpl-asset-shot__page template-body"
        // A module constant in this repository, never user input. See above.
        dangerouslySetInnerHTML={{ __html: asset.html }}
      />
    </div>
  );
}

/**
 * Memoised against the editors' keystrokes: with the hosts handing over stable
 * `fields`/`used`/`extraAssets` identities between document changes, typing in
 * CKEditor no longer reconciles the ~186 chips below.
 */
export const TemplateSidePanel = memo(function TemplateSidePanel({
  fields,
  used,
  canEdit,
  onInsertToken,
  onInsertHtml,
  schoolId,
  uploadFolder,
  target = 'at the cursor',
  unknown,
  fillRules,
  onSetFillRule,
  extraAssets = [],
  extraGroups = [],
  children,
  className,
}: Props) {
  const [panel, setPanel] = useState<'labels' | 'assets'>('labels');
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  /**
   * The same bucket and tenant-prefixed path as the block designer's picker —
   * one storage convention, wherever the picture enters. Inserted at the
   * cursor at a modest width; CKEditor's own handles resize it from there.
   */
  async function uploadImage(file: File) {
    if (!schoolId) return;
    setUploading(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'png';
      const path = `${schoolId}/${uploadFolder ?? 'design'}-${Date.now()}.${extension}`;

      const { error } = await supabase.storage
        .from('logos')
        .upload(path, file, { upsert: true, cacheControl: '3600' });
      if (error) {
        toastResult({ ok: false, error: error.message });
        return;
      }

      const {
        data: { publicUrl },
      } = supabase.storage.from('logos').getPublicUrl(path);
      onInsertHtml(`<img src="${publicUrl}" alt="" style="width:160px;" />`);
    } finally {
      setUploading(false);
      if (uploadRef.current) uploadRef.current.value = '';
    }
  }
  const [search, setSearch] = useState('');
  /** Chips carry the spelling the markup uses rather than the human label. */
  const [codes, setCodes] = useState(false);
  /** Only the fields this design already prints — the audit view. */
  const [usedOnly, setUsedOnly] = useState(false);
  const [folded, setFolded] = useState<string[]>([]);
  const [previewing, setPreviewing] = useState<string | null>(null);

  const matched = useMemo(() => {
    const found = filterVariables(fields, search);
    return usedOnly ? found.filter((field) => isUsed(field, used)) : found;
  }, [fields, search, used, usedOnly]);

  const groups = useMemo(() => groupVariables(matched), [matched]);
  const usedCount = useMemo(
    () => fields.filter((field) => isUsed(field, used)).length,
    [fields, used],
  );

  const assets = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const hit = (asset: TemplateAsset) =>
      !needle ||
      asset.label.toLowerCase().includes(needle) ||
      asset.description.toLowerCase().includes(needle) ||
      asset.group.toLowerCase().includes(needle);

    /*
      The kind's own pieces first. For a report card those are the block
      designer's blocks, compiled from the same function that screen uses — see
      `report-card-assets.ts`. They lead because somebody opening Assets on a
      report card wants a marks table, not a letterhead.
    */
    const all = [...extraAssets, ...TEMPLATE_ASSETS];
    const groups = [...extraGroups, ...TEMPLATE_ASSET_GROUPS];

    return groups
      .map(
        (group) =>
          [
            group,
            all
              .filter((asset) => asset.group === group && hit(asset))
              /* Each asset's token list is a full regex scan of its markup —
                 computed here, once per search, instead of per row per render. */
              .map((asset) => ({ ...asset, brings: allTokensIn(asset.html) })),
          ] as const,
      )
      .filter(([, list]) => list.length > 0);
  }, [search, extraAssets, extraGroups]);

  /** Enter in the search box inserts the first thing it found. */
  function insertFirstMatch() {
    if (panel === 'assets') {
      const first = assets[0]?.[1][0];
      if (first) onInsertHtml(first.html);
      return;
    }
    const first = groups[0]?.[1][0];
    if (first) onInsertToken(first.token);
  }

  const fold = (key: string) =>
    setFolded((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );

  return (
    <div className={cn('flex min-h-0 flex-col gap-2.5', className)}>
      <Tabs value={panel} onValueChange={(value) => setPanel(value as typeof panel)}>
        <TabsList className="w-full">
          <TabsTrigger value="labels" className="flex-1 gap-1.5">
            <Tag className="size-3.5" aria-hidden />
            Labels
            <span className="text-[10px] tabular-nums opacity-60">{fields.length}</span>
          </TabsTrigger>
          <TabsTrigger value="assets" className="flex-1 gap-1.5">
            <Blocks className="size-3.5" aria-hidden />
            Assets
            <span className="text-[10px] tabular-nums opacity-60">
              {TEMPLATE_ASSETS.length + extraAssets.length}
            </span>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {children}

      <p className="text-xs text-muted-foreground">
        {panel === 'assets'
          ? `Reusable blocks. Inserted as HTML ${target}, then edited like anything else.`
          : `Click to insert ${target}. Values are filled in at print time.`}
      </p>

      {panel === 'assets' && schoolId && (
        <>
          <input
            ref={uploadRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadImage(file);
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={uploading}
            onClick={() => uploadRef.current?.click()}
          >
            {uploading ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : (
              <ImageUp className="size-3.5" aria-hidden />
            )}
            Upload an image
          </Button>
        </>
      )}

      {/* One search box for both lists — it is the same question either way. */}
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && canEdit) {
              event.preventDefault();
              insertFirstMatch();
            }
            if (event.key === 'Escape') setSearch('');
          }}
          placeholder={panel === 'assets' ? 'Search blocks…' : 'Search all categories…'}
          aria-label={panel === 'assets' ? 'Search blocks' : 'Search merge fields'}
          className="h-8 pl-8 pr-7"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            aria-label="Clear search"
            className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted"
          >
            <X className="size-3" aria-hidden />
          </button>
        )}
      </div>

      {panel === 'labels' && (
        <div className="flex flex-wrap items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant={codes ? 'secondary' : 'ghost'}
                className="h-6 gap-1 px-1.5 text-[11px]"
                aria-pressed={codes}
                onClick={() => setCodes((on) => !on)}
              >
                <Code2 className="size-3" aria-hidden />
                $!codes
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Label the chips the way the markup spells them, so a design read in
              the HTML view can be matched against this list by eye.
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant={usedOnly ? 'secondary' : 'ghost'}
                className="h-6 gap-1 px-1.5 text-[11px]"
                aria-pressed={usedOnly}
                onClick={() => setUsedOnly((on) => !on)}
              >
                On this design
                <span className="tabular-nums opacity-60">{usedCount}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Only the fields this design already prints — in any of their
              spellings. The way to audit a card without reading its markup.
            </TooltipContent>
          </Tooltip>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border bg-surface/40 p-2">
        {panel === 'assets' ? (
          <div className="space-y-3">
            {assets.map(([group, list]) => (
              <section key={group} className="space-y-1.5">
                <p className="sticky top-0 z-10 -mx-2 bg-surface/95 px-2 py-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase backdrop-blur-sm">
                  {group}
                  <span className="ml-1.5 tabular-nums opacity-60">{list.length}</span>
                </p>

                {list.map((asset) => {
                  const { brings } = asset;
                  const open = previewing === asset.key;
                  return (
                    <div
                      key={asset.key}
                      className={cn(
                        'rounded-md border bg-card transition-colors',
                        open ? 'border-primary/50' : 'border-border',
                      )}
                    >
                      <div className="flex items-start gap-1 p-2">
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() => onInsertHtml(asset.html)}
                          className={cn(
                            'min-w-0 flex-1 text-left',
                            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                            !canEdit && 'cursor-not-allowed opacity-60',
                          )}
                        >
                          <span className="flex items-center gap-1 text-sm font-medium">
                            <Plus className="size-3 shrink-0 text-primary-strong" aria-hidden />
                            {asset.label}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {asset.description}
                          </span>
                        </button>

                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="sm"
                              variant={open ? 'secondary' : 'ghost'}
                              className="size-6 shrink-0 p-0"
                              aria-pressed={open}
                              aria-label={`Preview ${asset.label}`}
                              onClick={() => setPreviewing(open ? null : asset.key)}
                            >
                              <Eye className="size-3.5" aria-hidden />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>See it before you put it on the page</TooltipContent>
                        </Tooltip>
                      </div>

                      {/* What the block will FILL IN, said before it is inserted —
                          a header block that quietly brings six school fields with
                          it is the commonest source of "where did that come from". */}
                      {brings.length > 0 && (
                        <div className="flex flex-wrap gap-1 px-2 pb-2">
                          {brings.map((token) => (
                            <span
                              key={token}
                              className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              {`$!${token}`}
                            </span>
                          ))}
                        </div>
                      )}

                      {open && (
                        <div className="px-2 pb-2">
                          <AssetPreview asset={asset} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            ))}

            {assets.length === 0 && (
              <p className="p-2 text-sm text-muted-foreground">Nothing matches “{search}”.</p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {groups.map(([category, entries]) => {
              const shut = folded.includes(category);
              return (
                <section key={category} className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => fold(category)}
                    aria-expanded={!shut}
                    className={cn(
                      'sticky top-0 z-10 -mx-2 flex w-[calc(100%+1rem)] items-center gap-1 px-2 py-1',
                      'bg-surface/95 text-left backdrop-blur-sm',
                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      category === COMMON_GROUP ? 'text-primary-strong' : 'text-muted-foreground',
                    )}
                  >
                    <ChevronRight
                      className={cn('size-3 transition-transform', !shut && 'rotate-90')}
                      aria-hidden
                    />
                    {/* The group's name, not its slug — see `categoryLabel`. */}
                    <span className="text-[11px] font-medium tracking-wide uppercase">
                      {categoryLabel(category)}
                    </span>
                    <span className="text-[10px] tabular-nums opacity-60">{entries.length}</span>
                    {category === COMMON_GROUP && (
                      <span className="ml-auto text-[10px] normal-case opacity-70">
                        on every design
                      </span>
                    )}
                  </button>

                  {/*
                    What the group can do that it does not list — the half 0359
                    promised and never wrote. Shown under the heading and only
                    while the group is open, so it explains the chips rather
                    than crowding a folded list.
                  */}
                  {!shut && categoryNote(category) && (
                    <p className="px-2 text-[11px] leading-snug text-muted-foreground/80">
                      {categoryNote(category)}
                    </p>
                  )}

                  {!shut && (
                    <div className="flex flex-wrap gap-1">
                      {entries.map((field) => {
                        const on = isUsed(field, used);
                        /*
                          The rule menu is offered only where it would do
                          something: a field this design actually prints, and an
                          editor that may change it. A rule about a token the
                          page does not carry is a setting with no effect, and
                          hanging one off all two hundred chips would bury the
                          twenty-odd a design is built from.
                        */
                        const rule = ruleFor(fillRules, field.token);
                        const rulable = on && canEdit && onSetFillRule !== undefined;
                        return (
                          <span key={field.token} className="inline-flex items-stretch">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                disabled={!canEdit}
                                onClick={() => onInsertToken(field.token)}
                                className={cn(
                                  'rounded-md border px-2 py-1 text-xs transition-colors',
                                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                  codes && 'font-mono text-[11px]',
                                  canEdit
                                    ? 'hover:border-primary hover:bg-primary/5'
                                    : 'cursor-not-allowed opacity-60',
                                  on && 'border-primary/50 bg-primary/5',
                                  rulable && 'rounded-r-none border-r-0',
                                )}
                              >
                                {codes ? `$!${spellingOf(field, used)}` : field.label}
                                {/* A field whose rule is not the default says so
                                    on the chip. The menu is one click away and
                                    nobody opens twenty of them to find the one
                                    that was changed. */}
                                {rule === 'never' && (
                                  <EyeOff className="ml-1 inline size-3 align-[-1px] opacity-70" aria-label="never fillable" />
                                )}
                                {rule === 'always' && (
                                  <PencilLine className="ml-1 inline size-3 align-[-1px] opacity-70" aria-label="always fillable" />
                                )}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {/* The spelling the editor inserts, first. The
                                  compact one is offered beside it because a
                                  school arriving from the other ERP writes that
                                  and had no way to learn it was accepted. */}
                              <span className="block">
                                <span className="font-mono">{`$!${field.token}`}</span>
                                {field.alias && (
                                  <span className="font-mono text-muted-foreground">
                                    {` · $!${field.alias}`}
                                  </span>
                                )}
                              </span>
                              <span className="block text-muted-foreground">
                                {codes ? field.label : on ? 'Already on this design' : 'Not on this design yet'}
                              </span>
                              {/* When this field has a value, where it is not
                                  always. An admission design serving both steps
                                  offers fields the enquiry form never asks —
                                  they print on an application and come out
                                  blank on an enquiry, and nothing on the page
                                  tells the two apart. */}
                              {field.note && (
                                <span className="block text-amber-600 dark:text-amber-400">
                                  {field.note}
                                </span>
                              )}
                              <span className="mt-1 block text-muted-foreground">
                                Fill-in: {FILL_RULE_LABELS[rule].toLowerCase()}
                              </span>
                            </TooltipContent>
                          </Tooltip>

                          {rulable && (
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                className={cn(
                                  'rounded-r-md border px-1 text-xs transition-colors',
                                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                  'border-primary/50 bg-primary/5 hover:bg-primary/10',
                                )}
                                aria-label={`Fill-in rule for ${field.label}`}
                              >
                                <ChevronRight className="size-3 rotate-90 opacity-60" aria-hidden />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start" className="max-w-72">
                                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                                  When the form is printed, {field.label} is…
                                </DropdownMenuLabel>
                                <DropdownMenuSeparator />
                                {(['never', 'blank', 'always'] as FillRule[]).map((option) => (
                                  <DropdownMenuItem
                                    key={option}
                                    onSelect={() => onSetFillRule(field.token, option)}
                                    className="flex-col items-start gap-0.5"
                                  >
                                    <span className={cn('text-xs', option === rule && 'font-semibold text-primary-strong')}>
                                      {option === rule ? '✓ ' : ''}
                                      {FILL_RULE_LABELS[option]}
                                    </span>
                                    <span className="text-[11px] whitespace-normal text-muted-foreground">
                                      {FILL_RULE_HINTS[option]}
                                    </span>
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

            {fields.length === 0 && (
              <p className="p-2 text-sm text-muted-foreground">
                No merge fields defined. Add them under Settings → Template variables.
              </p>
            )}

            {fields.length > 0 && groups.length === 0 && (
              <p className="p-2 text-sm text-muted-foreground">
                {usedOnly
                  ? 'This design prints none of these fields yet.'
                  : `Nothing matches “${search}”.`}
              </p>
            )}
          </div>
        )}
      </div>

      <p className="flex items-center gap-2 text-[11px] whitespace-nowrap text-muted-foreground">
        <span>
          <span className="tabular-nums text-foreground">{usedCount}</span>
          <span className="tabular-nums">/{fields.length}</span> fields used
        </span>
        {unknown !== undefined && unknown > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="ml-auto cursor-help tabular-nums text-warning-strong">
                {unknown} blank
              </span>
            </TooltipTrigger>
            <TooltipContent>
              Tokens the design asks for that nothing in this document can answer.
              The banner under the editor names them.
            </TooltipContent>
          </Tooltip>
        )}
      </p>
    </div>
  );
});

export default TemplateSidePanel;
