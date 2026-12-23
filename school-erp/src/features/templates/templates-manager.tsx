'use client';

import { toast } from 'sonner';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  BookOpen,
  Ban,
  Check,
  Expand,
  Search,
  FileSignature,
  Hash,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, SwitchField, TextField, type Option } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { ReceiptNumberDialog, type ReceiptNumbering } from '@/features/fees/receipt-number-dialog';
import {
  createTemplate,
  deleteTemplate,
  setTemplateMapping,
  setTemplateSeries,
  updateTemplate,
} from '@/features/templates/actions';
import {
  claimsMustBeUnique,
  findClaimConflicts,
  type RivalClaim,
} from '@/features/templates/mapping-overlap';
import { axisWords, type AxisWords } from '@/features/templates/primary-axis';
import {
  MAPPING_TYPES,
  axesFor,
  deriveMappingType,
  hasSecondAxis,
  mappingTypeWords,
  type MappingType,
} from '@/features/templates/mapping-type';
import type { TemplateNumbering } from '@/features/templates/queries';
import { LibraryPicker } from '@/features/templates/library-picker';
import { TEMPLATE_GALLERY } from '@/features/templates/routes';
import { PAGE_SIZES, templateSchema, type TemplateInput } from '@/features/templates/schema';
import { TemplatePreviewDialog } from '@/features/templates/template-preview-dialog';
import { TemplateThumb } from '@/features/templates/template-thumb';
import { useTransition } from '@/hooks/use-transition';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { handleActionResult, toastResult } from '@/lib/forms';
import type {
  DocumentTemplateRow,
  FeeNumberSequenceRow,
  TemplateKind,
  TemplateLibraryRow,
} from '@/types/database';

/**
 * What each gallery says when it holds nothing.
 *
 * Not "no templates" for all five: an empty screen is the first thing somebody
 * sees, and it is the only chance to say what the thing is FOR before they
 * decide whether to build one.
 */
const EMPTY_COPY: Record<TemplateKind, { title: string; description: string }> = {
  staff_letter: {
    title: 'No staff letter designed',
    description:
      'Experience, salary and relieving certificates. These are kept separate from student letters so that neither list shows the other\'s designs. A staff certificate and a student bonafide certificate share almost no fields.',
  },
  staff_id_card: {
    title: 'No staff identity card designed',
    description:
      'One card for the gate and the staffroom. It is printed one department at a time onto an A4 sheet, in the same way as the student cards.',
  },
  report_card: {
    title: 'No report card designed',
    description:
      'One line for each subject, with the totals and the grade below. Until a design is created, marks can be entered but report cards cannot be issued.',
  },
  id_card: {
    title: 'No identity card designed',
    description:
      'Design one card. When you print, as many cards as will fit are placed on an A4 sheet with cut guides, which suits an office with a single printer.',
  },
  transfer_certificate: {
    title: 'No transfer certificate designed',
    description:
      'Create a transfer certificate design before issuing a certificate for a student moving to another school.',
  },
  letter: {
    title: 'No letter templates',
    description:
      'Design transfer certificates, bonafide letters and anything else you issue to students.',
  },
  admission_receipt: {
    title: 'No admission receipt designed',
    description:
      'The receipt given to an applicant who pays at the admission counter. Until you design one, the counter uses the general fee receipt instead. That receipt is designed for an enrolled student, so many fields print blank for an applicant.',
  },
  fee_cancellation_note: {
    title: 'No cancellation note designed',
    description:
      'The document given to a family whose receipt has been cancelled, or whose cheque was returned. Until you design one, a receipt can still be cancelled and the register records it, but the family leaves holding a receipt the school has cancelled and nothing that says so.',
  },
  fee_refund_voucher: {
    title: 'No refund voucher designed',
    description:
      'The voucher for money refunded. It shows what was refunded, which receipt it was refunded against, and who approved it. Refunds have always carried a number, and this is the document it is printed on.',
  },
  fee_wallet_receipt: {
    title: 'No wallet deposit receipt designed',
    description:
      'The document a family is given when they leave money with the school. Until you design one, the deposit still happens and is still numbered, but the only receipt available to print is the fee receipt, whose layout says it settles instalments, for a payment that deliberately settles none.',
  },
  receipt: {
    title: 'No fee receipt templates',
    description:
      'Design the receipt a parent is handed at the counter. Until one is designed, receipts print on the built-in layout.',
  },
  admission: {
    title: 'No admission forms',
    description: 'Design the printable application form your school hands to applicants.',
  },
  fee_paid_certificate: {
    title: 'No paid fee certificate',
    description:
      'A statement of what a family has paid this academic year, receipt by receipt. Parents ask for it every January, because it is what they file with an income tax return.',
  },
  fee_due_certificate: {
    title: 'No fee due certificate',
    description:
      'A statement of the amount still unpaid, listed fee head by fee head. It can be given at the counter, attached to a reminder, or asked for before a transfer certificate is issued.',
  },
  fee_challan: {
    title: 'No fee challan',
    description:
      'The slip a parent takes to the bank, showing the amount payable, the due date and the account it goes into. Every challan printed is numbered and saved, so the stamped copy returned by the bank can be matched to it.',
  },
};

/**
 * The "no named run" choice.
 *
 * Radix refuses an item with an empty value, and the thing being chosen here is
 * genuinely the absence of a claim — a design on no run is numbered by the
 * default one. A sentinel keeps that distinct from "nothing chosen yet".
 */
const DEFAULT_RUN = '__default__';

const STAGE_LABELS: Record<string, string> = {
  enquiry: 'Enquiry',
  application: 'Application',
  both: 'Both stages',
};

export function TemplatesManager({
  kind,
  templates,
  classes,
  mappedClasses,
  heads = [],
  issuedBy = {},
  mappedHeads = {},
  headsAxis = 'fee_type',
  library = [],
  schoolName = '',
  canEdit,
  createSlot,
  receiptNumbering = null,
  numbering = null,
  examScope = null,
}: {
  kind: TemplateKind;
  templates: DocumentTemplateRow[];
  classes: { id: string; name: string }[];
  /** template id → mapped class ids */
  mappedClasses: Record<string, string[]>;
  /**
   * The fee heads a receipt design may be issued for. Empty for every other
   * kind, which is what hides the section rather than a `kind === 'receipt'`
   * test inside the dialog — the gallery already knows, the dialog need not.
   */
  heads?: { id: string; name: string; hint?: string }[];
  /**
   * Designs that have already issued a receipt (0557), so the mapping dialog
   * knows whose addressing has hardened. Empty for kinds that never issue one.
   */
  issuedBy?: Record<string, boolean>;
  mappedHeads?: Record<string, string[]>;
  /**
   * What the second mapping axis actually is (0235).
   *
   * `fee_type` is the receipt gallery's fee heads; `application_fee` is the
   * admission gallery's named counter fees. The control is the same and the
   * table written is not, so the dialog is told rather than left to infer it
   * from the kind in three places.
   */
  headsAxis?: 'fee_type' | 'application_fee';
  /**
   * Ready-made designs for this gallery, from the platform library (0240).
   *
   * Empty where the console has published none for this kind, and the button is
   * then not drawn at all — an empty gallery behind a button reads as a broken
   * feature.
   */
  library?: TemplateLibraryRow[];
  /** Fills the sample values in the thumbnails with the reader's own school. */
  schoolName?: string;
  canEdit: boolean;
  /**
   * §5.1's other two axes, for the report card gallery only. A design can name
   * the term it is for, the assessment it is for, both, or neither — so a Unit
   * Test slip and a Final Term card are two designs over the same classes.
   */
  examScope?: { terms: Option[]; exams: Option[] } | null;
  /**
   * Replaces the "New template" button, for kinds where creating one is not a
   * name-and-page-size dialog — a receipt goes through a wizard, a certificate
   * starts from its one starter design.
   */
  createSlot?: ReactNode;
  /**
   * The school's receipt counter, for the ⋮ menu's "Modify Receipt No".
   * Only the receipt gallery passes it; letters and admission forms have no
   * counter of their own and get the plain action row.
   */
  receiptNumbering?: {
    numbering: ReceiptNumbering;
    issued: number;
    /** The named series a template can be pointed at. */
    sequences: FeeNumberSequenceRow[];
  } | null;
  /**
   * The school's series for this kind of document, and what each design on
   * screen will produce next. Null for a design nothing counts — an identity
   * card and a report card are printed, not issued.
   *
   * Distinct from `receiptNumbering`, which is about pointing one receipt
   * template at one of several NAMED series: that is a choice, and it has a
   * dialog. This is the school-wide series the document is numbered from
   * whether or not anybody chose anything, and it is a statement.
   */
  numbering?: TemplateNumbering | null;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{
    open: boolean;
    record: DocumentTemplateRow | null;
  }>({
    open: false,
    record: null,
  });
  /** Whether the ready-made design gallery is open. */
  const [picking, setPicking] = useState(false);
  const [mapping, setMapping] = useState<DocumentTemplateRow | null>(null);
  const [numberingFor, setNumberingFor] = useState<DocumentTemplateRow | null>(null);
  /**
   * The design being read at full size.
   *
   * A gallery is chosen from by eye, and the card's thumbnail only settles
   * WHICH design; whether the crest sits straight is a question for reading
   * size. Held here rather than per card so exactly one preview can be open.
   */
  const [previewing, setPreviewing] = useState<DocumentTemplateRow | null>(
    null,
  );

  /**
   * The gallery's filter.
   *
   * Matched against the design's name AND the classes mapped to it, because
   * "which form does Grade 5 use?" is the question this screen is opened with
   * and the answer was previously spread across every card's ⋮ → Modify
   * Mapping. Typing a class name now brings back the one design that serves it.
   */
  const [query, setQuery] = useState('');

  /**
   * The noun this gallery's mapping goes by.
   *
   * `classes` above holds whatever the kind's primary axis is: classes for
   * every gallery but the staff identity card, where it holds DEPARTMENTS
   * (0533). The prop keeps its historical name because eight callers pass it;
   * every sentence on screen comes from here instead. See `primary-axis`.
   */
  const words = axisWords(kind);

  const classNameById = useMemo(() => new Map(classes.map((row) => [row.id, row.name])), [classes]);

  /** The same, for the second axis. Empty on the galleries that have none. */
  const headNameById = useMemo(() => new Map(heads.map((row) => [row.id, row.name])), [heads]);

  /**
   * Where each class sits in the school's own order.
   *
   * The mapping rows come back in the order they were inserted, so a design
   * that gained UKG first read "UKG, Nursery, LKG" — three chips that say
   * nothing as a group. Sorted by the school's sequence they read "Nursery,
   * LKG, UKG", which is recognisably the pre-primary form at a glance.
   */
  const classRank = useMemo(() => new Map(classes.map((row, index) => [row.id, index])), [classes]);

  /**
   * What every live design in this gallery claims, for the overlap rule.
   *
   * Built here rather than in each dialog because both of them need it and the
   * gallery already holds every part: the designs, their classes and — where
   * the kind has a second axis — their fee heads. A design that is switched off
   * is left out: it resolves for nobody, which is what lets a school park a
   * replacement beside the design it will replace.
   */
  const claims: RivalClaim[] = useMemo(
    () =>
      templates
        .filter((row) => row.is_active)
        .map((row) => ({
          id: row.id,
          name: row.name,
          classIds: mappedClasses[row.id] ?? [],
          headIds: mappedHeads[row.id] ?? [],
          termId: row.term_id ?? null,
          examId: row.exam_id ?? null,
        })),
    [templates, mappedClasses, mappedHeads],
  );

  /** Everything that claims something, minus the design being edited. */
  const rivalsExcept = (templateId: string | null) =>
    claims.filter((claim) => claim.id !== templateId);

  /**
   * The designs that already answer the same question as another one.
   *
   * ── Why the gallery says it rather than only the dialogs ───────────────────
   * The mapping dialog can refuse a claim as it is made. It can do nothing
   * about the ones already in the database: a design is created before it is
   * mapped — "New certificate" hands over a school-wide design by definition —
   * and a school that has run two of them for a year has two designs and no
   * idea that which one prints is decided by their names.
   *
   * So the card says so, with the other design named. Nothing is changed for
   * them: which of the two to narrow is a decision only the school can make.
   */
  const clashingWith = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const claim of claims) {
      const names = findClaimConflicts(
        kind,
        claim,
        claims.filter((other) => other.id !== claim.id),
      ).map((conflict) => conflict.rival.name);
      if (names.length > 0) map.set(claim.id, names);
    }
    return map;
  }, [kind, claims]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return templates;

    const nameOf = new Map(classes.map((row) => [row.id, row.name.toLowerCase()]));
    return templates.filter((template) => {
      if (template.name.toLowerCase().includes(q)) return true;
      if ((numbering?.claimedBy[template.id]?.name ?? '').toLowerCase().includes(q)) return true;
      return (mappedClasses[template.id] ?? []).some((id) => nameOf.get(id)?.includes(q));
    });
  }, [query, templates, classes, mappedClasses, numbering]);

  /**
   * Which way the gallery is read.
   *
   * ── Why a report card gallery needs more than a list ──────────────────────
   * §5.1 gives a report card three axes — the classes it covers, the term it
   * belongs to and the assessment it is pinned to (0108) — and the gallery
   * showed one of them. So "which design does Grade 5 sit its Half Yearly on?"
   * was answered by opening designs one at a time, and the answer a school
   * actually needed, "is anything unmapped or double-mapped", could not be seen
   * at all.
   *
   * Reading by an axis lists each value of it with the designs that serve it —
   * so a class with no design, or a term with two, is a heading you can see.
   * A design serving several values appears under each: it is one design doing
   * several jobs, and hiding the repeats would hide the jobs.
   *
   * Only report cards have the term and assessment axes, so the control is only
   * offered where `examScope` is — every other gallery keeps the plain grid it
   * had.
   */
  const [axis, setAxis] = useState<'none' | 'class' | 'term' | 'exam'>('none');

  const termNameById = useMemo(
    () => new Map((examScope?.terms ?? []).map((row) => [row.value, row.label])),
    [examScope],
  );
  const examNameById = useMemo(
    () => new Map((examScope?.exams ?? []).map((row) => [row.value, row.label])),
    [examScope],
  );

  interface GallerySection {
    key: string;
    heading: string | null;
    note: string;
    templates: DocumentTemplateRow[];
  }

  const sections = useMemo<GallerySection[]>(() => {
    if (axis === 'none' || !examScope) {
      return [{ key: 'all', heading: null, note: '', templates: shown }];
    }

    /* The values of the chosen axis, and how to test a design against one.
       `null` is the "applies to everything" bucket every axis has: no class
       mapped means every class, and a null term or exam means every one. */
    const values: { id: string; label: string }[] =
      axis === 'class'
        ? classes.map((row) => ({ id: row.id, label: row.name }))
        : axis === 'term'
          ? (examScope.terms ?? []).map((row) => ({ id: row.value, label: row.label }))
          : (examScope.exams ?? []).map((row) => ({ id: row.value, label: row.label }));

    const servesEveryone = (template: DocumentTemplateRow) =>
      axis === 'class'
        ? (mappedClasses[template.id] ?? []).length === 0
        : axis === 'term'
          ? template.term_id === null
          : template.exam_id === null;

    const serves = (template: DocumentTemplateRow, id: string) =>
      axis === 'class'
        ? (mappedClasses[template.id] ?? []).includes(id)
        : axis === 'term'
          ? template.term_id === id
          : template.exam_id === id;

    const word = axis === 'class' ? 'class' : axis === 'term' ? 'term' : 'assessment';

    const out: GallerySection[] = values.map((value) => {
      const named = shown.filter((template) => serves(template, value.id));
      const general = shown.filter(servesEveryone);
      const templates = [...named, ...general.filter((row) => !named.includes(row))];

      return {
        key: value.id,
        heading: value.label,
        note:
          named.length === 0
            ? general.length === 0
              ? `Nothing prints for this ${word}.`
              : `No design of its own — falls back to ${general.length === 1 ? 'the shared one' : 'a shared design'}.`
            : named.length === 1
              ? `1 design for this ${word}${general.length > 0 ? ', plus what is shared' : ''}.`
              : `${named.length} designs claim this ${word} — whichever sorts first by name is the one that prints.`,
        templates,
      };
    });

    /* Designs that name a value this gallery does not list — a term from
       another year, an assessment since deleted — would otherwise vanish from
       the screen entirely. */
    const placed = new Set(out.flatMap((section) => section.templates.map((row) => row.id)));
    const stray = shown.filter((template) => !placed.has(template.id));
    if (stray.length > 0) {
      out.push({
        key: 'stray',
        heading: 'Not in this year',
        note: `Pinned to a ${word} this session does not run. It prints for nobody until it is re-pointed.`,
        templates: stray,
      });
    }

    return out.filter((section) => section.templates.length > 0 || axis === 'class');
  }, [axis, examScope, shown, classes, mappedClasses]);

  // Hoisted out of the ⋮ menu: a confirmation rendered inside a dropdown is
  // unmounted by the click that chose it. See ConfirmDialog's `trigger`.
  const [deleting, setDeleting] = useState<DocumentTemplateRow | null>(null);

  const isLetter = kind === 'letter';
  const isReceipt = kind === 'receipt';
  /**
   * Documents the fees module owns. They share the ⋮ menu and the wording;
   * only a receipt has a number to modify. Must agree with PAGE_FOR_KIND in
   * features/templates/actions.ts and `is_fee_document` in migration 0061.
   */
  const isFeeDoc =
    isReceipt ||
    kind === 'fee_paid_certificate' ||
    kind === 'fee_due_certificate' ||
    kind === 'fee_challan' ||
    kind === 'fee_cancellation_note' ||
    kind === 'fee_refund_voucher' ||
    kind === 'fee_wallet_receipt';

  /**
   * A home per kind. Written as a lookup rather than the nested ternaries this
   * used to be: a third kind turned "letter or the other one" into a guess, and
   * the guess is silent — a receipt template would have opened the admission
   * form designer and saved over it. Now shared with the save path and the
   * numbering screen, so an eleventh kind is added in one place. See routes.ts.
   */
  const basePath = TEMPLATE_GALLERY[kind];

  /*
    Offered only when the console has actually published something for this
    kind. A "Start from a design" button that opens an empty gallery reads as a
    broken feature, and eleven of the twelve kinds have nothing in the library
    on the day it ships.
  */
  const offersLibrary = library.length > 0;

  if (templates.length === 0) {
    return (
      <>
        <EmptyState
          icon={FileSignature}
          title={EMPTY_COPY[kind].title}
          description={EMPTY_COPY[kind].description}
          action={
            canEdit ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {/* First, and the prominent one. Somebody looking at an empty
                    gallery wants a document, not a blank CKEditor page — and
                    starting from a design that already prints correctly is the
                    shorter road to one. */}
                {offersLibrary && (
                  <Button onClick={() => setPicking(true)}>
                    <BookOpen className="size-4" aria-hidden />
                    Start from a design
                  </Button>
                )}
                {createSlot ??
                  (isReceipt ? (
                    <Button asChild variant={offersLibrary ? 'outline' : 'default'}>
                      <Link href="/settings/fee-receipt-templates/new">
                        <Plus className="size-4" aria-hidden />
                        Add template
                      </Link>
                    </Button>
                  ) : (
                    <Button
                      variant={offersLibrary ? 'outline' : 'default'}
                      onClick={() => setDialog({ open: true, record: null })}
                    >
                      <Plus className="size-4" aria-hidden />
                      {offersLibrary ? 'Start from blank' : 'New template'}
                    </Button>
                  ))}
              </div>
            ) : undefined
          }
        />
        {offersLibrary && (
          <LibraryPicker
            designs={library}
            schoolName={schoolName}
            basePath={basePath}
            open={picking}
            onOpenChange={setPicking}
          />
        )}
        <TemplateDialog
          open={dialog.open}
          record={dialog.record}
          kind={kind}
          siblings={templates}
          rivals={rivalsExcept(dialog.record?.id ?? null)}
          classes={classes}
          mappedClasses={mappedClasses}
          numbering={numbering}
          examScope={examScope}
          onClose={() => setDialog({ open: false, record: null })}
        />
      </>
    );
  }

  /**
   * One design, as a card.
   *
   * Lifted out of the gallery loop because the gallery is no longer one loop:
   * a report card can be read class by class, term by term or assessment by
   * assessment, and the same design appears under every heading it serves. A
   * card written inline could only ever be rendered once.
   */
  const renderCard = (template: DocumentTemplateRow) => {
          // Built once per render rather than per card — `classes` is the same
          // list for every one of them.

          const mapped = mappedClasses[template.id] ?? [];
          return (
            <Card
              key={template.id}
              className="flex h-full flex-col gap-0 overflow-hidden py-0"
            >
              {/*
                The design itself, at the top of its own card.

                A gallery of names — "Bonafide", "Bonafide 2", "Bonafide final"
                — is chosen from by opening each one in turn, and the school
                that prints the wrong one finds out on paper. The picture is a
                live render of the design (see TemplateThumb), so the card
                cannot show something the printer will not.
              */}
              <button
                type="button"
                onClick={() => setPreviewing(template)}
                aria-label={`Preview ${template.name}`}
                className="group relative block w-full cursor-pointer rounded-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <TemplateThumb
                  html={template.html}
                  pageSize={template.page_size}
                  schoolName={schoolName}
                  className="h-40 w-full rounded-none border-0 border-b"
                />
                {/* Only on hover: a label printed permanently over every
                    thumbnail would obscure the one thing the card is for. */}
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-foreground/0 opacity-0 transition-opacity group-hover:bg-foreground/40 group-hover:opacity-100 group-focus-visible:bg-foreground/40 group-focus-visible:opacity-100">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-background px-2.5 py-1 text-xs font-medium shadow-sm">
                    <Expand className="size-3.5" aria-hidden />
                    Preview
                  </span>
                </span>
              </button>

              <CardContent className="flex flex-1 flex-col gap-3 pt-4 pb-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <p className="truncate font-medium">{template.name}</p>
                    <div className="flex flex-wrap gap-1">
                      <Badge variant="outline">{template.page_size}</Badge>
                      {/* What this design will produce next, per design rather
                          than once at the top: a series counted per design and
                          class gives every card a different answer, and one
                          number over the whole gallery would be right for at
                          most one of them. */}
                      {numbering?.previews[template.id] && (
                        <Badge variant="secondary" className="font-mono">
                          {numbering.sampled ? 'e.g. ' : ''}
                          {numbering.previews[template.id]}
                        </Badge>
                      )}
                      {/* Which register that number comes out of, where it is
                          not the school's usual one. Said on the card because
                          the number above is otherwise the only clue, and two
                          runs can be a digit apart. */}
                      {numbering?.claimedBy[template.id] && (
                        <Badge variant="outline">{numbering.claimedBy[template.id].name}</Badge>
                      )}
                      {/* Stage is an admission-pipeline idea: it says whether a
                          form is used at the enquiry or at the application. No
                          fee document has one — a paid fee certificate is about
                          a child who was admitted years ago — and the column's
                          default put a stray "Application" badge on every
                          receipt, challan and certificate in the gallery. */}
                      {!isLetter && !isFeeDoc && (
                        <Badge variant="secondary">{STAGE_LABELS[template.stage]}</Badge>
                      )}
                      {!template.is_active && <Badge variant="outline">Inactive</Badge>}
                    </div>
                    {/* Only the date. "Not designed yet" is said by the
                        thumbnail above, which is where the reader is already
                        looking, and one card saying it twice reads as two
                        different facts. */}
                    {template.html.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        Updated {formatRelative(template.updated_at)}
                      </p>
                    )}

                    {/* WHICH classes, not how many.
                        The count answered "is this mapped?" and left "mapped to
                        what?" behind the ⋮ menu, one card at a time — so the
                        only way to learn which design served Grade 5 was to
                        open every design in the gallery. The names are the
                        answer, and they are short enough to print. */}
                    {/* The other two axes §5.1 gives a report card.
                        They were on the card's ⋮ → Modify Mapping and nowhere
                        else, so a gallery of twelve report cards could not
                        answer "which one is the Half Yearly's?" without
                        opening twelve dialogs — and a design pinned to an
                        assessment prints for that assessment ALONE, which is
                        the fact most worth reading off a card. */}
                    {examScope && (
                      <p className="flex flex-wrap items-center gap-1 text-xs">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5',
                            template.term_id
                              ? 'bg-primary/10 font-medium text-primary-strong'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {template.term_id
                            ? (termNameById.get(template.term_id) ?? 'A term not in this year')
                            : 'Every term'}
                        </span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5',
                            template.exam_id
                              ? 'bg-primary/10 font-medium text-primary-strong'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {template.exam_id
                            ? (examNameById.get(template.exam_id) ??
                              'An assessment not in this year')
                            : 'Every assessment'}
                        </span>
                      </p>
                    )}

                    <MappedClasses
                      classNames={[...mapped]
                        .sort(
                          (a, b) => (classRank.get(a) ?? Infinity) - (classRank.get(b) ?? Infinity),
                        )
                        .map((id) => classNameById.get(id))
                        .filter((name): name is string => Boolean(name))}
                      everyClass={mapped.length === 0}
                      words={words}
                      headNames={(mappedHeads[template.id] ?? [])
                        .map((id) => headNameById.get(id))
                        .filter((name): name is string => Boolean(name))}
                    />

                    {/* Two designs answering the same question. Said here
                        because the printer will not say it — it picks by name
                        and prints. */}
                    {clashingWith.has(template.id) && (
                      <p className="flex items-start gap-1.5 text-xs text-warning-strong">
                        <Ban className="mt-0.5 size-3 shrink-0" aria-hidden />
                        <span>
                          Also served by{' '}
                          {clashingWith
                            .get(template.id)!
                            .map((name) => `“${name}”`)
                            .join(', ')}
                          . Whichever sorts first by name is the one that prints — narrow one of
                          them under {isFeeDoc ? 'Mapping & Numbering' : words.Many}.
                        </span>
                      </p>
                    )}
                  </div>

                  {/* A receipt's four actions live behind ⋮, where the reference
                      product keeps them. The others keep their button row —
                      moving them would be a change nobody asked for. */}
                  {isFeeDoc && canEdit && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon" variant="ghost" className="-mr-2 -mt-1 shrink-0">
                          <MoreVertical className="size-4" aria-hidden />
                          <span className="sr-only">Actions for {template.name}</span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuItem onSelect={() => setMapping(template)}>
                          {numbering ? 'Mapping & Numbering' : 'Modify Mapping'}
                        </DropdownMenuItem>
                        {isReceipt && (
                          <DropdownMenuItem
                            onSelect={() => setNumberingFor(template)}
                            disabled={!receiptNumbering}
                          >
                            Modify Receipt No
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem asChild>
                          <Link href={`${basePath}/${template.id}`}>
                            {isReceipt ? 'Edit Fee Receipt' : 'Edit design'}
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => setDialog({ open: true, record: template })}
                        >
                          Edit details
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => setDeleting(template)}
                        >
                          <Trash2 className="size-3.5" aria-hidden />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>

                <div className="mt-auto flex flex-wrap gap-2">
                  {/* Read-only staff still need a way in, and they have no ⋮. */}
                  {(!isFeeDoc || !canEdit) && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`${basePath}/${template.id}`}>
                        <Pencil className="size-3.5" aria-hidden />
                        {canEdit ? 'Design' : 'View'}
                      </Link>
                    </Button>
                  )}

                  {canEdit && !isFeeDoc && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setMapping(template)}>
                        {/* The button is named after what the dialog asks for.
                            It read "Classes" on every gallery, including the
                            staff card's, where the dialog behind it is about
                            departments — the label being the first thing a
                            reader takes the screen to be about. */}
                        {numbering ? `${words.Many} & numbering` : words.Many}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDialog({ open: true, record: template })}
                      >
                        Edit details
                      </Button>
                      <ConfirmDialog
                        trigger={
                          <Button size="sm" variant="ghost" className="text-destructive">
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        }
                        title={`Delete “${template.name}”?`}
                        description="The design and its version history are removed permanently."
                        confirmLabel="Delete template"
                        destructive
                        onConfirm={async () => {
                          toastResult(await deleteTemplate(template.id), 'Template deleted.');
                          router.refresh();
                        }}
                      />
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          );
  };
  return (
    <div className="space-y-4">
      {numbering && <NumberingNotice numbering={numbering} />}

      {/* ----------------------------------------------------------------- */}
      {/* One toolbar, not two rows.                                         */}
      {/*                                                                    */}
      {/* The search box used to be a full-width row of its own with the      */}
      {/* buttons floating right underneath it — two bands of chrome above    */}
      {/* the gallery, and on a school with one design the search hid and     */}
      {/* left the buttons stranded on an otherwise empty row. Count on the   */}
      {/* left, search and actions on the right, each half wrapping without   */}
      {/* disturbing the other.                                              */}
      {/* ----------------------------------------------------------------- */}
      {(templates.length > 1 || canEdit) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-2.5">
          <p className="pl-1 text-sm">
            <span className="font-medium">
              {templates.length} {templates.length === 1 ? 'design' : 'designs'}
            </span>
            {query.trim() && shown.length !== templates.length && (
              <span className="text-muted-foreground"> · {shown.length} shown</span>
            )}
          </p>

          {/* One height for the row: pages pass in their own create button as
              createSlot, some at the default size and some at sm, and it sat
              4px off "Start from a design" beside it. */}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2 [&>a]:h-8 [&>button]:h-8">
            {templates.length > 1 && (
              <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={`Find a design by name, ${words.one} or register…`}
                  aria-label="Find a template"
                  // h-8: the buttons on this row, and the ones pages pass in
                  // as createSlot, are all size="sm".
                  className="h-8 pl-8"
                />
              </div>
            )}

            {canEdit && (
              <>
                {offersLibrary && (
                  <Button variant="outline" size="sm" onClick={() => setPicking(true)}>
                    <BookOpen className="size-4" aria-hidden />
                    Start from a design
                  </Button>
                )}
                {/* A receipt is a design, a mapping and a numbering — the wizard asks
                    for all three. The dialog asks for a name, which would leave a
                    template that prints nothing for nobody. */}
                {createSlot ??
                  (isReceipt ? (
                    <Button asChild size="sm">
                      <Link href="/settings/fee-receipt-templates/new">
                        <Plus className="size-4" aria-hidden />
                        Add template
                      </Link>
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setDialog({ open: true, record: null })}>
                      <Plus className="size-4" aria-hidden />
                      New template
                    </Button>
                  ))}
              </>
            )}
          </div>
        </div>
      )}

      {/* A search that matches nothing used to render an empty grid: the
          toolbar stayed, the gallery vanished, and nothing said why. */}
      {shown.length === 0 && (
        <EmptyState
          icon={Search}
          title="No design matches that"
          description={`Nothing here is named, mapped or numbered “${query.trim()}”. Try a different word, or clear the search.`}
          action={
            <Button size="sm" variant="outline" onClick={() => setQuery('')}>
              Clear the search
            </Button>
          }
        />
      )}

      {/* -------------------------------------------- How to read the gallery */}
      {examScope && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-surface/40 px-3 py-2">
          <span className="text-xs font-medium text-muted-foreground">Read them</span>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['none', 'As a gallery'],
                ['class', 'Class by class'],
                ['term', 'Term by term'],
                ['exam', 'Assessment by assessment'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={axis === key}
                onClick={() => setAxis(key)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs transition-colors',
                  axis === key
                    ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                    : 'border-border bg-background text-muted-foreground hover:bg-surface/60',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {axis !== 'none' && (
            <p className="text-xs text-muted-foreground">
              A design serving several appears under each one, because it is one design doing several jobs.
            </p>
          )}
        </div>
      )}

      {sections.map((section) => (
        <section key={section.key} className="space-y-3">
          {section.heading && (
            <div className="flex flex-wrap items-baseline gap-x-2 border-b border-border pb-1.5">
              <h3 className="text-sm font-semibold">{section.heading}</h3>
              <p className="text-xs text-muted-foreground">{section.note}</p>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {section.templates.map(renderCard)}
          </div>
        </section>
      ))}

      {/* Mounted here as well as in the empty-state branch above: the button
          that opens it sits in the toolbar of a gallery that already holds
          designs, and a button whose dialog is only rendered on the other
          branch is a button that does nothing. */}
      {offersLibrary && (
        <LibraryPicker
          designs={library}
          schoolName={schoolName}
          basePath={basePath}
          open={picking}
          onOpenChange={setPicking}
        />
      )}

      <TemplateDialog
        open={dialog.open}
        record={dialog.record}
        kind={kind}
        siblings={templates}
        rivals={rivalsExcept(dialog.record?.id ?? null)}
        classes={classes}
        mappedClasses={mappedClasses}
        numbering={numbering}
        examScope={examScope}
        onClose={() => setDialog({ open: false, record: null })}
      />

      {previewing && (
        <TemplatePreviewDialog
          open
          onOpenChange={(next) => !next && setPreviewing(null)}
          name={previewing.name}
          html={previewing.html}
          pageSize={previewing.page_size}
          schoolName={schoolName}
          editHref={`${basePath}/${previewing.id}`}
          editLabel={canEdit ? 'Edit design' : 'Open design'}
        />
      )}

      {mapping && (
        <ClassMappingDialog
          template={mapping}
          kind={kind}
          rivals={rivalsExcept(mapping.id)}
          classes={classes}
          selected={mappedClasses[mapping.id] ?? []}
          heads={heads}
          selectedHeads={mappedHeads[mapping.id] ?? []}
          headsAxis={headsAxis}
          numbering={numbering}
          issued={issuedBy[mapping.id] ?? false}
          /*
            Offered only where there is a sequence dialog to open. `isReceipt`
            alone would draw the link on a challan, whose numbering is equally
            sequence-owned but which has no dialog behind it — a link that
            closes this dialog and opens nothing.
          */
          onOpenReceiptNumber={
            isReceipt && receiptNumbering ? () => setNumberingFor(mapping) : undefined
          }
          onClose={() => setMapping(null)}
        />
      )}

      {numberingFor && receiptNumbering && (
        <ReceiptNumberDialog
          templateName={numberingFor.name}
          templateId={numberingFor.id}
          sequences={receiptNumbering.sequences}
          currentSequenceId={numberingFor.sequence_id}
          numbering={receiptNumbering.numbering}
          issued={receiptNumbering.issued}
          canEdit={canEdit}
          onClose={() => setNumberingFor(null)}
        />
      )}

      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && setDeleting(null)}
          title={`Delete “${deleting.name}”?`}
          description={
            (mappedClasses[deleting.id] ?? []).length > 0
              ? `The design and its version history are removed permanently, and the ${
                  (mappedClasses[deleting.id] ?? []).length
                } ${words.many} mapped to it fall back to the built-in receipt layout.`
              : 'The design and its version history are removed permanently.'
          }
          confirmLabel="Delete template"
          destructive
          onConfirm={async () => {
            toastResult(await deleteTemplate(deleting.id), 'Template deleted.');
            setDeleting(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

/**
 * The sentence that ties this gallery to the numbering screen.
 *
 * ── Why it is a panel and not a footnote ────────────────────────────────────
 * Two things a school cannot otherwise find out. The first is that these
 * documents ARE numbered, and by which series — a fee certificate that has
 * silently taken a number since 0093 looks exactly like one that has not. The
 * second is the token: a number is allocated whether or not the design prints
 * it, so a design missing `{{certificate_no}}` consumes the series and shows
 * nothing for it, and there is no error anywhere to lead somebody back here.
 *
 * Both are said once, above the designs they are about, with the way to change
 * either of them one click away.
 */
function NumberingNotice({ numbering }: { numbering: TemplateNumbering }) {
  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Hash className="size-4 text-muted-foreground" aria-hidden />
            Numbered from “{numbering.label}”
          </p>
          <p className="text-sm text-muted-foreground">
            {numbering.token ? (
              <>
                Put{' '}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                  {`{{${numbering.token}}}`}
                </code>{' '}
                in the design to print it. A document takes its number whether or not the design
                shows it.
              </>
            ) : (
              'The number is taken as the document is issued.'
            )}
            {numbering.sampled && numbering.sampleScope && (
              <>
                {' '}
                {/* The scope is named with its noun where the catalogue gives
                    one. It read "the examples are for V." — a bare Roman
                    numeral at the end of a sentence, on a screen belonging to
                    a school whose classes are LKG and UKG. */}
                {`Each design and ${numbering.sampleNoun ?? 'class'} is counted separately; the examples are for `}
                {numbering.sampleNoun ? `${numbering.sampleNoun} ` : ''}
                {numbering.sampleScope}.
              </>
            )}
            {/* Only where the school has actually split the series. A picker
                offering one choice is a question with no answer in it. */}
            {numbering.mappable && numbering.runs.length > 0 && (
              <>
                {' '}
                Your school keeps {numbering.runs.length}{' '}
                {numbering.runs.length === 1 ? 'other run' : 'other runs'} of these numbers — each
                design says which one it is filed in.
              </>
            )}
          </p>
        </div>
        <Button asChild size="sm" variant="outline" className="shrink-0">
          <Link href="/settings/numbering">Document numbering</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * Creating a design, mapping it and filing it — one dialog, because it is one
 * decision.
 *
 * ── What this fixes ─────────────────────────────────────────────────────────
 * A design used to arrive with neither of the two facts that decide what it
 * does. Its classes were a second dialog somebody had to know to open, and the
 * register its numbers come out of was on a screen behind the `settings` grant
 * — which the clerk who designs certificates does not hold. So a new bonafide
 * design printed for nobody and drew from the default run, and both were
 * discovered later by an office reading a register that had jumped.
 *
 * Asked here, where the school is already thinking about what the paper is for.
 */
function TemplateDialog({
  open,
  record,
  kind,
  siblings,
  rivals,
  classes,
  mappedClasses,
  numbering,
  examScope,
  onClose,
}: {
  open: boolean;
  record: DocumentTemplateRow | null;
  kind: TemplateKind;
  /** Every design of this kind — how the stage clash below is worked out. */
  siblings: DocumentTemplateRow[];
  /** What the other live designs in this gallery already claim. */
  rivals: RivalClaim[];
  classes: { id: string; name: string }[];
  mappedClasses: Record<string, string[]>;
  numbering: TemplateNumbering | null;
  examScope: { terms: Option[]; exams: Option[] } | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /**
   * What this kind's designs are mapped BY.
   *
   * Classes for every gallery but the staff identity card, which is mapped by
   * department — there is no such thing as a staff class, and this dialog used
   * to ask a school which classes its staff card was for. Derived from the kind
   * rather than passed in, so the words and the table the save writes cannot
   * come apart. See `primary-axis`.
   */
  const words = axisWords(kind);

  const mappedHere = record ? (mappedClasses[record.id] ?? []) : [];
  const claimedHere = record ? numbering?.claimedBy[record.id] : undefined;

  /**
   * Held outside the form rather than registered in it.
   *
   * `classIds` is a list and `seriesId` is a nullable id, and both mean
   * something specific by their absence — see `templateWithMappingSchema`. A
   * checkbox list and a select that says "the default run" with an empty value
   * are clearer in local state than they are threaded through a resolver that
   * would have to be taught that '' is null.
   */
  const [checked, setChecked] = useState<Set<string>>(new Set(mappedHere));
  const [runId, setRunId] = useState<string>(claimedHere?.id ?? '');

  // A dialog kept mounted between cards would otherwise open on the previous
  // design's mapping. `values` on the form below does the same for its fields.
  const [shownFor, setShownFor] = useState<string | null>(record?.id ?? null);
  if (shownFor !== (record?.id ?? null)) {
    setShownFor(record?.id ?? null);
    setChecked(new Set(mappedHere));
    setRunId(claimedHere?.id ?? '');
  }

  const form = useForm<TemplateInput>({
    resolver: zodResolver(templateSchema),
    values: {
      kind,
      name: record?.name ?? '',
      page_size: record?.page_size ?? 'A4',
      stage: record?.stage ?? 'application',
      is_active: record?.is_active ?? true,
      term_id: record?.term_id ?? '',
      exam_id: record?.exam_id ?? '',
      show_marks: record?.show_marks ?? true,
      show_grade: record?.show_grade ?? true,
      show_rank: record?.show_rank ?? true,
      show_result: record?.show_result ?? true,
    },
  });

  const runs = numbering?.mappable ? (numbering.runs ?? []) : [];

  const stage = useWatch({ control: form.control, name: 'stage' });
  /**
   * Watched, not read from the record.
   *
   * A report card's occasion is edited on this very form, and the classes
   * another card holds depend on it. Judging against the SAVED term would strike
   * a class out for a clash the reader has just moved away from — and a struck
   * class is dropped from the payload on save, so the mapping would quietly
   * lose a class nobody unticked.
   */
  const termId = useWatch({ control: form.control, name: 'term_id' });
  const examId = useWatch({ control: form.control, name: 'exam_id' });

  /**
   * Classes already spoken for by another admission form at this stage.
   *
   * A class may hold one enquiry form and one application form, and `both` is a
   * design serving as either — so it collides with each and with another
   * `both`. Computed from props the gallery already has rather than fetched:
   * `templates` is every design of this kind and each carries its stage.
   *
   * Shown in the picker as a disabled row naming the design that holds it. The
   * server refuses the same thing (`findAdmissionFormClash`) and the database
   * refuses it again (0227) — this is so nobody gets that far by mistake.
   */
  const takenBy = useMemo(() => {
    const map = new Map<string, string>();

    if (kind === 'admission') {
      for (const other of siblings) {
        if (record && other.id === record.id) continue;
        const overlaps = other.stage === stage || other.stage === 'both' || stage === 'both';
        if (!overlaps) continue;
        for (const classId of mappedClasses[other.id] ?? []) {
          if (!map.has(classId)) map.set(classId, other.name);
        }
      }
      return map;
    }

    /*
      Every other resolved kind, by the shared rule.

      This screen knows the classes and not the second axis — a receipt's fee
      heads are ticked in the mapping dialog, not here — so the claim is made
      with an empty head list, which reads as "every head". That under-reports
      rather than over-reports: a rival pinned to Transport is not shown as
      holding the class, and the mapping dialog and the server both catch it
      the moment a head is actually chosen.
    */
    for (const classRecord of classes) {
      const [clash] = findClaimConflicts(
        kind,
        {
          classIds: [classRecord.id],
          headIds: [],
          termId: termId || null,
          examId: examId || null,
        },
        rivals,
      );
      if (clash) map.set(classRecord.id, clash.rival.name);
    }
    return map;
  }, [kind, siblings, record, stage, mappedClasses, classes, rivals, termId, examId]);

  // A class ticked before the stage changed can become unavailable. Dropping it
  // silently would save a mapping the school did not choose; the picker shows
  // it struck through and the save filters it out.
  const blocked = [...checked].filter((id) => takenBy.has(id));

  /**
   * Whether this form owns the mapping, or merely the document.
   *
   * ── Why the class picker left this dialog ──────────────────────────────────
   * A kind with a second axis is addressed by a TYPE — by class, by fee head,
   * or by both — and that question is asked in the mapping dialog. This form
   * could only ever ask half of it, so ticking classes here answered "by class"
   * by the back door: it wrote class rows without the school choosing a type,
   * and it did so on a payload carrying no heads, which is the one shape the
   * issued-receipts lock does not inspect. A design whose addressing is frozen
   * could still be re-addressed from here.
   *
   * Two places to set one thing, where the second place could not see the rule
   * the first one enforces. So the mapping belongs to the mapping dialog, and
   * this form is what its own header says it is: the document — what it is
   * called and what it prints on.
   *
   * Kinds with ONE axis keep the picker. There is no type to choose, nothing to
   * half-answer, and for those this is the only screen that maps them.
   */
  const ownsMapping = !hasSecondAxis(kind);

  function onSubmit(values: TemplateInput) {
    startTransition(async () => {
      const payload = {
        ...values,
        /*
          OMITTED, not emptied, where the mapping is not this form's to set.

          `classIds` absent means "leave the mapping alone"; an empty array
          means "this design is for every class". Sending the empty array from
          a form that no longer shows the picker would have renaming a design
          silently unmap it.
        */
        ...(ownsMapping
          ? { classIds: [...checked].filter((id) => !takenBy.has(id)) }
          : {}),
        // Only for a kind that has runs to be put on. Sending null for the rest
        // would be asking the server to clear a claim that cannot exist.
        ...(numbering?.mappable ? { seriesId: runId || null } : {}),
      };
      const result = record
        ? await updateTemplate(record.id, payload)
        : await createTemplate(payload);
      if (handleActionResult(form, result, { successMessage: 'Template saved.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      {/*
        A column that owns the viewport rather than a box that grows past it.
        With the class list and the numbering block on one form this runs long,
        and on a laptop the Save button used to sit below the fold with no way
        to reach it. `dvh` rather than `vh` because mobile browser chrome eats
        the difference.
      */}
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="shrink-0 px-5 py-4 pr-12 text-left sm:px-6">
          <DialogTitle>{record ? `Edit ${record.name}` : 'New template'}</DialogTitle>
          <DialogDescription>
            {ownsMapping
              ? 'Name it and say who it is for. You design the layout on the next screen.'
              : 'Name it and pick its paper. Who it is for is set from the design’s ⋮ menu, and you design the layout on the next screen.'}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex min-h-0 flex-1 flex-col"
            noValidate
          >
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4 sm:px-6">
              <Section title="The document" description="What it is called, and what it prints on.">
                <TextField
                  control={form.control}
                  name="name"
                  label="Template name"
                  placeholder={kind === 'letter' ? 'Transfer Certificate' : 'Application Form'}
                  required
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <SelectField
                    control={form.control}
                    name="page_size"
                    label="Page size"
                    description={
                      kind === 'report_card'
                        ? 'A term card carrying a combined column per assessment group runs to ten columns. Landscape is the paper that fits it.'
                        : undefined
                    }
                    options={PAGE_SIZES.map((v) => ({ label: v, value: v }))}
                  />
                  {kind === 'admission' && (
                    <SelectField
                      control={form.control}
                      name="stage"
                      label="Used at"
                      description="Enquiry and application are separate forms. “Both stages” is one design serving as each."
                      options={Object.entries(STAGE_LABELS).map(([value, label]) => ({
                        label,
                        value,
                      }))}
                    />
                  )}
                </div>

                {/* §5.1's other two axes. Both optional: a school that prints one
                    card design for everything leaves them alone, and one that runs
                    a different slip for unit tests names the assessment here. */}
                {kind === 'report_card' && examScope && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <SelectField
                      control={form.control}
                      name="term_id"
                      label="Term"
                      options={examScope.terms}
                      allowClear
                      clearLabel="Any term"
                    />
                    <SelectField
                      control={form.control}
                      name="exam_id"
                      label="Assessment"
                      options={examScope.exams}
                      allowClear
                      clearLabel="Any assessment"
                    />
                  </div>
                )}
              </Section>

              {/* §3.2 and §5.3. Turning marks off gives the grade-only card the
                  document asks for, without touching the layout — the tokens
                  resolve to nothing and can be switched back on. */}
              {kind === 'report_card' && (
                <Section
                  title="What this card shows"
                  description="Absent always prints as AB, whatever these settings say, because it explains why there is no mark rather than being a mark itself."
                >
                  <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2">
                    <SwitchField control={form.control} name="show_marks" label="Marks" />
                    <SwitchField control={form.control} name="show_grade" label="Grade" />
                    <SwitchField control={form.control} name="show_rank" label="Rank" />
                    <SwitchField control={form.control} name="show_result" label="Pass / fail" />
                  </div>
                </Section>
              )}

              {ownsMapping && (
              <Section
                title="Who it is for"
                description={
                  kind === 'admission'
                    ? 'A class can hold one enquiry form and one application form. A class already on another design at this stage is shown but cannot be ticked.'
                    : `Leave ${words.every} unticked to make this the design for all of them.`
                }
              >
                <ClassPicker
                  classes={classes}
                  checked={checked}
                  setChecked={setChecked}
                  takenBy={takenBy}
                  words={words}
                />

                {/* Changing the stage can take a ticked class away — an
                    application form's Class 1 is unavailable the moment the
                    design becomes "both stages" and another design already
                    holds Class 1 at enquiry. Saying so beats a tick quietly
                    not being there after the save. */}
                {blocked.length > 0 && (
                  <p className="flex items-start gap-2 rounded-lg bg-warning-subtle px-3 py-2 text-xs text-warning-strong ring-1 ring-inset ring-warning/30">
                    <Ban className="mt-px size-3.5 shrink-0" aria-hidden />
                    <span>
                      {blocked.length === 1
                        ? `One ${words.one} you ticked is`
                        : `${blocked.length} ${words.many} you ticked are`}{' '}
                      already on another form at this stage, so{' '}
                      {blocked.length === 1 ? 'it' : 'they'} will not be saved against this one.
                    </span>
                  </p>
                )}
              </Section>
              )}

              {numbering?.mappable && (
                <Section
                  title="Numbering"
                  description={`Which register the ${numbering.label.toLowerCase()} on this design comes out of.`}
                >
                  <NumberingChoice
                    numbering={numbering}
                    runs={runs}
                    runId={runId}
                    setRunId={setRunId}
                  />
                </Section>
              )}
            </div>

            <DialogFooter className="shrink-0 border-t px-5 py-4 sm:px-6">
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {record ? 'Save changes' : 'Create template'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Which register one design's numbers come out of, changed on its own.
 *
 * The same choice the create dialog asks for, reachable afterwards — a school
 * that adds a transport run in March has six existing designs to move onto it,
 * and doing that through a form about page sizes would be six wrong trips.
 */
/**
 * When a design is used, and what the documents printed from it are numbered
 * from — the whole answer, in one dialog.
 *
 * ── Why both mappings live in one dialog ───────────────────────────────────
 * They answer the same question ("when is this design used?") and they combine:
 * a design mapped to Class X AND to Transport is the Class X transport receipt
 * book, and it beats one mapped to Transport alone. Splitting them across two
 * menu items would hide that they interact, and the reader would have to open
 * both to know what a design actually does.
 *
 * ── Why either axis on its own is a complete answer ────────────────────────
 * A school maps class-wise OR head-wise far more often than both: one design
 * per class, or one design for Transport whoever pays it. Leaving a list
 * untouched means "any", so ticking nothing but the classes is a class-wise
 * mapping and ticking nothing but the heads is a head-wise one. That is worth
 * saying out loud in the dialog, because an empty list reads as unfinished
 * work rather than as a deliberate "all of them".
 *
 * ── Why the numbering is here too ──────────────────────────────────────────
 * It was a second menu item and a second dialog, which made "which run does
 * this design number from" a question a school had to know to go and ask. It
 * is the same question as the other two — this design, used when, numbered how
 * — and a school setting up a Transport receipt book wants its own series on
 * it in the same breath. One dialog, one Save.
 *
 * ── Why it posts one claim rather than two writes ──────────────────────────
 * It used to write the classes and then the heads. A design's claim cannot be
 * judged half-written — the state between the two calls holds the new classes
 * and the old fees, which is a combination nobody is saving — and a refusal on
 * the second write left the first one standing. `setTemplateMapping` takes
 * both, judges once and writes once.
 *
 * ── Why the clash is shown here as well as refused there ───────────────────
 * The server is the authority, but a refusal arrives after the reader has
 * ticked eight classes and pressed Save, and it can only name the first
 * collision it finds. The same rule (`mapping-overlap`) runs as the boxes are
 * ticked, so the design already holding a class is named beside it — which is
 * also the answer to the question that follows, "then where IS it?".
 */
export function ClassMappingDialog({
  template,
  kind,
  classes,
  selected,
  heads,
  selectedHeads,
  headsAxis,
  numbering,
  onOpenReceiptNumber,
  rivals,
  issued = false,
  onClose,
}: {
  template: DocumentTemplateRow;
  kind: TemplateKind;
  classes: { id: string; name: string }[];
  selected: string[];
  heads: { id: string; name: string; hint?: string }[];
  selectedHeads: string[];
  headsAxis: 'fee_type' | 'application_fee';
  /** This kind's series, so the run can be chosen without a second dialog. */
  numbering: TemplateNumbering | null;
  /**
   * Opens the fee-sequence dialog, for the two kinds whose number is settled by
   * their own row rather than by a run. Absent for every other gallery.
   */
  onOpenReceiptNumber?: () => void;
  /** The other live designs in this gallery, and what each of them claims. */
  rivals: RivalClaim[];
  /**
   * Whether a receipt has already been issued from this design (0557).
   *
   * When it has, the mapping TYPE is settled: the receipts in the register
   * were issued under it, and re-addressing the book would re-describe money
   * that has already been taken. The classes and heads inside that type stay
   * editable — a school that opens a new section still has to be able to add
   * it — so this freezes the question, not the answer.
   */
  issued?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [checked, setChecked] = useState<Set<string>>(new Set(selected));
  const [headChecked, setHeadChecked] = useState<Set<string>>(new Set(selectedHeads));

  /**
   * How this design is addressed. Null until the school says.
   *
   * Seeded from the rows it already has, so an existing design opens on its own
   * answer rather than asking a question it has plainly already answered.
   */
  const [mappingType, setMappingType] = useState<MappingType | null>(() =>
    deriveMappingType(selected, selectedHeads),
  );

  /** The named run this design is on. Empty means the default run. */
  const claimedRun = numbering?.claimedBy[template.id]?.id ?? '';
  const [runId, setRunId] = useState<string>(claimedRun);

  /** Classes, or — for a staff identity card — departments (0533). */
  const words = axisWords(kind);

  const offersHeads = heads.length > 0;
  const forApplicationFees = headsAxis === 'application_fee';
  const headsTitle = forApplicationFees ? 'Application fees' : 'Fee heads';
  const headNoun = forApplicationFees ? 'application fee' : 'fee head';

  /**
   * Which pickers this answer puts on screen.
   *
   * A kind with no second axis has no type to choose — there is one axis and
   * the question would have one answer — so it behaves exactly as it did
   * before: the class picker, always.
   */
  const axes = offersHeads
    ? mappingType
      ? axesFor(mappingType)
      : { classes: false, heads: false }
    : { classes: true, heads: false };

  /** The type is settled once money has been taken on the book (0557). */
  const typeLocked = issued && offersHeads && mappingType !== null;

  /**
   * What will be SAVED, as against what is merely still in state.
   *
   * Switching type has to drop the axis it no longer offers, or a design moved
   * from "both" to head-wise keeps class rows the school can no longer see and
   * goes on resolving for that one class. Everything downstream — the overlap
   * check, the warnings, the payload — reads these rather than the raw sets, so
   * there is one answer to "what does this design claim" on the screen and in
   * the write.
   */
  const claimedClasses = useMemo(
    () => (axes.classes ? [...checked] : []),
    [axes.classes, checked],
  );
  const claimedHeads = useMemo(
    () => (axes.heads ? [...headChecked] : []),
    [axes.heads, headChecked],
  );

  /** Whether the run is this design's own choice, and there is a choice to make. */
  const offersRuns = Boolean(numbering?.mappable) && (numbering?.runs.length ?? 0) > 0;
  const chosenRun = numbering?.runs.find((run) => run.id === runId) ?? null;
  const nextNumber = numbering?.previews[template.id] ?? '';

  /**
   * What this design would collide with if it were saved as it stands.
   *
   * Recomputed on every tick rather than on Save, because the point is to stop
   * the reader from building a mapping that cannot be saved — not to tell them
   * afterwards.
   */
  const conflicts = useMemo(
    () =>
      findClaimConflicts(
        kind,
        {
          classIds: claimedClasses,
          headIds: claimedHeads,
          termId: template.term_id ?? null,
          examId: template.exam_id ?? null,
        },
        rivals,
      ),
    [kind, claimedClasses, claimedHeads, rivals, template.term_id, template.exam_id],
  );

  /** class id → the design already serving it under the current fee selection. */
  const takenClasses = useMemo(() => {
    const taken = new Map<string, string>();
    if (!claimsMustBeUnique(kind)) return taken;

    for (const classRecord of classes) {
      const [clash] = findClaimConflicts(
        kind,
        {
          // Asked one class at a time: "would ticking THIS collide?" is the
          // question beside the box, and the whole-selection answer above
          // cannot say which of eight ticks caused it.
          classIds: [classRecord.id],
          headIds: claimedHeads,
          termId: template.term_id ?? null,
          examId: template.exam_id ?? null,
        },
        rivals,
      );
      if (clash) taken.set(classRecord.id, clash.rival.name);
    }
    return taken;
  }, [kind, classes, claimedHeads, rivals, template.term_id, template.exam_id]);

  /**
   * The one case a per-class note cannot carry: this design serving EVERY class
   * while another already does. There is no box to write it beside.
   */
  const everyClassTaken =
    claimedClasses.length === 0 ? (conflicts[0]?.rival.name ?? null) : null;

  /**
   * A receipt design that claims nothing, beside a design that already exists.
   *
   * The first design in a school IS the school-wide book and is right to claim
   * nothing. Once there is another, the same silence stops being an answer:
   * which book a receipt comes out of would be settled by a ranking nobody
   * chose. `rivals` is exactly "the other live designs", so its emptiness is
   * the "only design" test.
   *
   * Shown here as well as refused on the server, for the usual reason — a
   * refusal arrives after the reader has finished and pressed Save.
   */
  const unaddressed =
    kind === 'receipt' &&
    rivals.length > 0 &&
    claimedClasses.length === 0 &&
    claimedHeads.length === 0;

  /**
   * Whether the type has to be answered before this can be saved.
   *
   * Only when there is another design. The FIRST design in a school is the
   * school-wide book, and "no answer" is the right state for it — forcing it to
   * choose an axis before it can be saved would make a school invent a mapping
   * for a book that serves everything, which is the opposite of what the
   * resolver wants from it.
   */
  const answerRequired = offersHeads && rivals.length > 0;

  /**
   * What there is to tick, in words — the axis ON SCREEN, not the class list.
   *
   * The overlap warning below told every reader to "tick the classes this one
   * is for". Under a head-wise answer there is no class list rendered, so it
   * named a control that is not there and the only way forward looked missing.
   */
  const tickableNoun = axes.classes
    ? axes.heads
      ? `${words.many} or ${headsTitle.toLowerCase()}`
      : words.many
    : headsTitle.toLowerCase();

  function save() {
    startTransition(async () => {
      const result = await setTemplateMapping({
        templateId: template.id,
        // A class another design already holds is struck through in the picker
        // and left out of the payload, exactly as the template dialog does it:
        // the reader can see what was dropped and why, and the save is not
        // refused wholesale over a mapping that predates this dialog.
        classIds: claimedClasses.filter((id) => !takenClasses.has(id)),
        // Omitted where the gallery offered no second axis at all: absent means
        // "leave it alone", and an empty array would unmap a receipt's fee
        // heads for a school that has since archived every head.
        //
        // Where there IS one, the empty array is now MEANT on a class-wise
        // mapping — that is the type saying "not addressed by head" — so it is
        // sent rather than withheld.
        ...(offersHeads ? { headIds: claimedHeads } : {}),
      });

      if (!result.ok) {
        toastResult(result);
        return;
      }

      /*
        The run second, and only when it moved.

        Two writes rather than one because they are two different things: the
        mapping is judged against every rival design's claim, and the run is a
        pointer at a counter. Folding the run into `setTemplateMapping` would
        mean a mapping refused for an overlap also silently discarding a
        numbering change the reader made in the same breath.

        Skipped entirely when unchanged, so a school fixing a class tick does
        not rewrite its numbering target — and so a gallery with no runs to
        choose from never calls this at all.
      */
      if (offersRuns && runId !== claimedRun) {
        const numbered = await setTemplateSeries({
          templateId: template.id,
          seriesId: runId || null,
        });

        if (!numbered.ok) {
          // Named apart from the mapping, because the mapping DID save: a
          // single "could not save" would have the reader redo work that is
          // already stored.
          toast.error(
            `The mapping was saved, but the numbering was not: ${numbered.error ?? 'it was refused.'}`,
          );
          onClose();
          router.refresh();
          return;
        }
      }

      toast.success(offersRuns ? 'Mapping and numbering saved.' : 'Mapping saved.');
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      {/* Classes, heads and numbering is more than fits a laptop window at
          125% — without the cap the Save button lands below the fold and the
          dialog looks like it has none. */}
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {offersHeads
              ? `When is “${template.name}” used?`
              : `Map “${template.name}” to ${words.many}`}
          </DialogTitle>
          <DialogDescription>
            {offersHeads
              ? `First, how is it addressed? A list left untouched under that answer means “any”.`
              : `Leave ${words.every} unticked to make this template available everywhere.`}
          </DialogDescription>
        </DialogHeader>

        {/*
          The type, before either list.

          Rendered as three buttons rather than a Select because all three
          answers carry a sentence explaining what they do, and a Select shows
          one line at a time — the reader would have to open it three times to
          compare the things they are choosing between.
        */}
        {offersHeads && (
          <div className="space-y-2">
            <p className="text-sm font-medium">How is this design used?</p>

            <div className="grid gap-1.5">
              {MAPPING_TYPES.map((type) => {
                const copy = mappingTypeWords(type, words, headNoun);
                const on = mappingType === type;
                const blocked = typeLocked && !on;

                return (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={blocked}
                    onClick={() => setMappingType(type)}
                    className={cn(
                      'flex w-full items-start gap-2 rounded-md border px-3 py-2 text-left transition-colors',
                      on ? 'border-primary bg-primary-subtle' : 'border-border hover:bg-muted',
                      blocked && 'cursor-not-allowed opacity-50 hover:bg-transparent',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                        on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                      )}
                    >
                      {on && <Check className="size-2.5" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{copy.label}</span>
                      <span className="block text-xs text-muted-foreground">{copy.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/*
              Why the other two are greyed out. Named as a consequence of the
              register rather than as a rule the software is imposing: the
              receipts already issued were issued under this answer, and the
              school is entitled to know that is the reason.
            */}
            {typeLocked && (
              <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-strong">
                Receipts have already been issued from this design, so how it is addressed can no
                longer change — the register would stop describing what was actually handed over.
                The {words.many} and {headsTitle.toLowerCase()} below can still be adjusted. To
                address it differently, switch this design off and map a new one.
              </p>
            )}

            {!mappingType && (
              <p className="text-xs text-muted-foreground">
                {answerRequired
                  ? 'Choose one to see what there is to tick.'
                  : 'Choose one to see what there is to tick — or leave it unanswered, and this design serves everything the others do not claim.'}
              </p>
            )}
          </div>
        )}

        {offersHeads && axes.classes && <p className="text-sm font-medium">{words.Many}</p>}

        {/*
          The classes another design already holds are struck through and named,
          not hidden. The fix is to go and take the class off THAT design, and a
          class that had simply vanished from the list would read as a class the
          school does not have.
        */}
        {axes.classes && (
          <ClassPicker
            classes={classes}
            checked={checked}
            setChecked={setChecked}
            takenBy={takenClasses}
            words={words}
          />
        )}

        {unaddressed && !everyClassTaken && (
          <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-strong">
            This school already has a receipt design that serves everything, so this one has to say
            what it is for — tick the {tickableNoun} it is for.
          </p>
        )}

        {everyClassTaken && (
          <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-strong">
            {`With nothing ticked this design serves ${words.every}, which is what `}
            “{everyClassTaken}” already does{offersHeads ? ' for the same fees' : ''}.
            {` Tick the ${tickableNoun} this one is for, or switch one of the two off.`}
          </p>
        )}

        {axes.heads && (
          <>
            <p className="text-sm font-medium">{headsTitle}</p>
            <ScrollArea className="h-40 rounded-lg border p-2">
              <div className="space-y-1">
                {heads.map((head) => (
                  <div
                    key={head.id}
                    className="flex items-start gap-2 rounded px-2 py-1.5 hover:bg-muted"
                  >
                    <Checkbox
                      id={`map-head-${head.id}`}
                      className="mt-0.5"
                      checked={headChecked.has(head.id)}
                      onCheckedChange={(value) => {
                        const next = new Set(headChecked);
                        if (value) next.add(head.id);
                        else next.delete(head.id);
                        setHeadChecked(next);
                      }}
                    />
                    <Label
                      htmlFor={`map-head-${head.id}`}
                      className="min-w-0 flex-1 cursor-pointer text-sm font-normal"
                    >
                      {head.name}
                      {/* What the fee costs and who pays it, beside the tick.
                          Ticking "Prospectus" is only a decision if you can see
                          which Prospectus and for which classes. */}
                      {head.hint && (
                        <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                          {head.hint}
                        </span>
                      )}
                    </Label>
                  </div>
                ))}
              </div>
            </ScrollArea>
            {/*
              The one rule a reader cannot guess: a document about two heads has
              no single head, so it never reaches a head-mapped design however it
              is ticked above.

              Named per document rather than written once, because the sentence
              was "a receipt that settles more than one head" on every gallery
              that showed it — and on a certificate gallery that is a sentence
              about the wrong piece of paper. A paid certificate usually covers
              a whole session across every head, so this is the ordinary case
              there rather than the edge case it is for a receipt.
            */}
            <p className="text-xs text-muted-foreground">
              {forApplicationFees
                ? 'A payment covering more than one fee is printed from the class or school-wide design instead.'
                : kind === 'receipt'
                  ? 'A receipt that settles more than one head is issued from the class or school-wide design instead.'
                  : 'A certificate covering more than one head — which most do, since they span the whole session — is issued from the class or school-wide design instead.'}
            </p>
          </>
        )}

        {numbering && (
          <>
            <p className="text-sm font-medium">Numbering</p>

            {offersRuns ? (
              <div className="space-y-2">
                <Select
                  value={runId || DEFAULT_RUN}
                  onValueChange={(value) => setRunId(value === DEFAULT_RUN ? '' : value)}
                >
                  <SelectTrigger className="w-full">
                    {/*
                      The label as children, not as a bare `<SelectValue />`.
                      Radix renders the trigger empty otherwise on this app's
                      Select, which is how a school ends up looking at a blank
                      numbering box and assuming nothing is set.
                    */}
                    <SelectValue>
                      {chosenRun
                        ? `${chosenRun.name}${chosenRun.preview ? ` — e.g. ${chosenRun.preview}` : ''}`
                        : `${numbering.label} — the usual run`}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_RUN}>{numbering.label} — the usual run</SelectItem>
                    {numbering.runs.map((run) => (
                      <SelectItem key={run.id} value={run.id}>
                        {run.name}
                        {run.preview ? ` — e.g. ${run.preview}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {chosenRun
                    ? chosenRun.claims > 0
                      ? `Numbered from “${chosenRun.name}”, which also claims ${chosenRun.claims} other ${chosenRun.claims === 1 ? 'thing' : 'things'}.`
                      : `Numbered from “${chosenRun.name}”.`
                    : 'Numbered from the run every unclaimed design falls back to.'}{' '}
                  Documents already issued keep the numbers they went out with.
                </p>
              </div>
            ) : (
              /*
                No choice to offer, so a statement instead of a control.

                Two different reasons land here and they need different
                sentences. A receipt or a challan takes its number from the fee
                sequence its own row names (0059, 0062), which beats any run —
                so the honest thing is to say so and hand over the dialog that
                DOES change it. Everything else simply has one run until the
                school splits it on the numbering screen, and a picker offering
                a choice of one is a control that cannot be used.
              */
              <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                {onOpenReceiptNumber ? (
                  <>
                    Numbered from the fee sequence this design names, which wins over any run.
                    {nextNumber ? ` The next one is ${nextNumber}.` : ''}{' '}
                    <button
                      type="button"
                      className="underline underline-offset-4"
                      onClick={() => {
                        onClose();
                        onOpenReceiptNumber();
                      }}
                    >
                      Change the sequence
                    </button>
                    .
                  </>
                ) : (
                  <>
                    Numbered from “{numbering.label}”.
                    {nextNumber
                      ? ` The next one ${numbering.sampled ? 'looks like' : 'is'} ${nextNumber}.`
                      : ''}{' '}
                    Split it into named runs on Settings → Numbering to give this design its own.
                  </>
                )}
              </p>
            )}
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          {/* The one conflict the picker cannot strike out: a design claiming
              every class has no row to mark. */}
          {/*
            An unanswered type is not a saveable state: with neither picker on
            screen there is nothing to save but a claim nobody has made.
          */}
          <Button
            onClick={save}
            disabled={
              pending || Boolean(everyClassTaken) || unaddressed || (answerRequired && !mappingType)
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {offersRuns ? 'Save' : 'Save mapping'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Dialog building blocks                                                      */
/* -------------------------------------------------------------------------- */

/**
 * One titled block of the template dialog.
 *
 * The form was a flat run of fields — name, page size, a switch, a scroll box,
 * a select — with nothing saying that the last two answer a different question
 * from the first two. Three headings turn it into "the document", "who it is
 * for" and "numbering", which is how a school describes it out loud.
 */
function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="space-y-0.5">
        <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * The classes this design prints for, with the ones it may not have marked.
 *
 * A class already carrying another admission form at this stage is shown rather
 * than hidden — the school needs to know it exists and which design holds it,
 * because the fix is to go and take it off that one. Hiding it would read as
 * the class not existing.
 */
function ClassPicker({
  classes,
  checked,
  setChecked,
  takenBy,
  words,
}: {
  /** The primary axis's rows — classes, or a staff design's departments. */
  classes: { id: string; name: string }[];
  checked: Set<string>;
  /**
   * Takes an UPDATER, not a value.
   *
   * Ticking three classes faster than React re-renders had each handler build
   * its next Set from the same stale `checked`, so the last click won and the
   * first two were silently dropped — a design mapped to one class when three
   * were ticked. Reading the previous Set inside the setter is the only form
   * that survives batching.
   */
  setChecked: Dispatch<SetStateAction<Set<string>>>;
  /** Class (or department) id → the design already using it at this stage. */
  takenBy: Map<string, string>;
  /** What one of these rows is called, so the counts read right. */
  words: AxisWords;
}) {
  const available = classes.filter((row) => !takenBy.has(row.id));
  const chosen = [...checked].filter((id) => !takenBy.has(id)).length;
  const allOn = available.length > 0 && chosen === available.length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {chosen === 0
            ? `No ${words.one} ticked — this design is available to ${words.every}.`
            : `${chosen} of ${available.length} ${available.length === 1 ? words.one : words.many} ticked.`}
        </p>
        {available.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => setChecked(allOn ? new Set() : new Set(available.map((row) => row.id)))}
          >
            {allOn ? 'Clear all' : 'Select all'}
          </Button>
        )}
      </div>

      <ScrollArea className="h-44 rounded-lg border p-1.5">
        {classes.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">No {words.many} defined yet.</p>
        ) : (
          <div className="grid gap-0.5 sm:grid-cols-2">
            {classes.map((classRecord) => {
              const heldBy = takenBy.get(classRecord.id);
              const on = checked.has(classRecord.id) && !heldBy;

              if (heldBy) {
                return (
                  <div
                    key={classRecord.id}
                    className="flex items-center gap-2 rounded-md px-2 py-1.5 opacity-70"
                    title={`Already on “${heldBy}”`}
                  >
                    <Ban className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm line-through">
                        {classRecord.name}
                      </span>
                      <span className="block truncate text-[0.7rem] text-muted-foreground">
                        on “{heldBy}”
                      </span>
                    </span>
                  </div>
                );
              }

              /*
                ONE control, not a `<label>` around a `Checkbox`.

                Radix renders the checkbox as a `<button>`, a button is a
                labelable element, and a `<label>` forwards activation to the
                control it wraps — so the click bubbled to the label, the label
                re-fired it at the button, and the two looped until the main
                thread stopped answering. The first tick in this picker froze the
                tab, which took out class-wise mapping on every gallery that
                uses it: the mapping dialog and the template dialog both.

                It does not present as an error — the dialog paints, then nothing
                responds. The row keeps its own markup and swaps only the
                control, and the name stays in a `<span className="block">`
                because the parser re-parents a `<p>` inside a button.
              */
              return (
                <button
                  key={classRecord.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => {
                    setChecked((prev) => {
                      const next = new Set(prev);
                      if (next.has(classRecord.id)) next.delete(classRecord.id);
                      else next.add(classRecord.id);
                      return next;
                    });
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors',
                    on ? 'bg-primary-subtle text-primary-subtle-foreground' : 'hover:bg-muted',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
                      on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                    )}
                  >
                    {on && <Check className="size-3" />}
                  </span>
                  <span className="block min-w-0 flex-1 truncate text-sm">{classRecord.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

/**
 * Which register this design's numbers come out of.
 *
 * ── Mapping only ───────────────────────────────────────────────────────────
 * The runs themselves are made on Document numbering and nowhere else. This
 * dialog picks between the ones that exist, which keeps a single place where
 * numbering is defined — a school that can invent a register from four
 * different screens ends up with four half-remembered registers and no screen
 * that lists them all. The link below goes to the screen that owns them.
 *
 * ── Why the choice is real ─────────────────────────────────────────────────
 * An admission design's run used to be inert: the number is stamped on the
 * enquiry RECORD, before any form is chosen, so nothing consulted it. 0227 made
 * a class hold one application form and one enquiry form, which gives "which
 * design serves this enquiry?" a single answer, and 0228 resolves that design
 * when the number is taken. What is picked here is now what is used.
 */
function NumberingChoice({
  numbering,
  runs,
  runId,
  setRunId,
}: {
  numbering: TemplateNumbering;
  runs: TemplateNumbering['runs'];
  runId: string;
  setRunId: (next: string) => void;
}) {
  const chosenRun = runs.find((run) => run.id === runId) ?? null;

  // Nothing to choose between. Said as a sentence rather than shown as a select
  // with one option in it, which is not a choice.
  if (runs.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Numbered from “{numbering.label}”, which this school keeps as one run. Add another under{' '}
        <Link href="/settings/numbering" className="underline underline-offset-2">
          Document numbering
        </Link>{' '}
        to give this design a register of its own.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <Select
        value={runId || DEFAULT_RUN}
        onValueChange={(value) => setRunId(value === DEFAULT_RUN ? '' : value)}
      >
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {/* Radix refuses an empty value, and the default run is the absence
              of a claim rather than a row — hence a sentinel. */}
          <SelectItem value={DEFAULT_RUN}>{numbering.label} — the usual run</SelectItem>
          {runs.map((run) => (
            <SelectItem key={run.id} value={run.id}>
              {run.name}
              {run.preview ? ` — e.g. ${run.preview}` : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <p className="text-xs text-muted-foreground">
        {/* A run may claim classes and fee heads as well as designs, and it
            numbers only a document matching ALL of them. Somebody putting a
            design on a run needs to know it may still not apply. */}
        {chosenRun
          ? chosenRun.claims > 0
            ? `Numbered from “${chosenRun.name}” where the document also matches the ${chosenRun.claims} other ${chosenRun.claims === 1 ? 'thing' : 'things'} that run claims.`
            : `Numbered from “${chosenRun.name}”.`
          : 'Numbered from the run every unclaimed design falls back to.'}
      </p>

      <p className="text-xs text-muted-foreground">
        Registers are created under{' '}
        <Link href="/settings/numbering" className="underline underline-offset-2">
          Document numbering
        </Link>
        .
      </p>
    </div>
  );
}

/**
 * The classes a design is mapped to, named.
 *
 * Capped at six with a count for the rest: a design mapped to all thirteen
 * classes would otherwise be a paragraph of chips on a card whose subject is
 * the design, not the list. Six is enough to recognise a pattern — "Nursery,
 * LKG, UKG" reads as the pre-primary form at a glance — and the full list is a
 * click away in Edit details.
 */
/**
 * What a design is used for, in one line under its name.
 *
 * ── Why the second axis is here too ────────────────────────────────────────
 * This printed classes alone, from when classes were the only axis. Once a
 * receipt — and now a fee certificate — can be mapped head-wise instead, a card
 * reading "Used by every class" was telling half the truth about a design that
 * is in fact the Transport one: true about classes, silent about the thing that
 * actually distinguishes it from its neighbour in the gallery.
 *
 * A design mapped on neither axis is the only one that reads "every class",
 * because that is the only case where it really is the whole answer.
 */
export function MappedClasses({
  classNames,
  everyClass,
  words,
  headNames = [],
}: {
  classNames: string[];
  everyClass: boolean;
  /** Whether those names are classes or departments, in words. */
  words: AxisWords;
  /** The fee heads or application fees this design names. Empty means any. */
  headNames?: string[];
}) {
  if (everyClass && headNames.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Used by <span className="font-medium text-foreground">{words.every}</span>
      </p>
    );
  }

  const shown = classNames.slice(0, 6);
  const rest = classNames.length - shown.length;
  const heads = headNames.slice(0, 4);
  const headRest = headNames.length - heads.length;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {everyClass ? (
        <span className="text-[0.7rem] text-muted-foreground">
          {words.every.charAt(0).toUpperCase() + words.every.slice(1)}
        </span>
      ) : (
        <>
          {shown.map((name) => (
            <span
              key={name}
              className="rounded bg-muted px-1.5 py-0.5 text-[0.7rem] font-medium text-muted-foreground"
            >
              {name}
            </span>
          ))}
          {rest > 0 && <span className="text-[0.7rem] text-muted-foreground">+{rest} more</span>}
        </>
      )}

      {/* The two axes are AND, not OR — "Grade 5 for Transport Fee" — so they
          are joined by a word rather than run together as one row of chips a
          reader would take for a single list. */}
      {heads.length > 0 && (
        <>
          <span className="text-[0.7rem] text-muted-foreground">for</span>
          {heads.map((name) => (
            <span
              key={name}
              className="rounded bg-primary/10 px-1.5 py-0.5 text-[0.7rem] font-medium text-primary-strong"
            >
              {name}
            </span>
          ))}
          {headRest > 0 && (
            <span className="text-[0.7rem] text-muted-foreground">+{headRest} more</span>
          )}
        </>
      )}
    </div>
  );
}
