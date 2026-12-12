'use client';

import {
  ArrowLeftRight,
  ArrowRight,
  Banknote,
  Building2,
  CircleAlert,
  CircleEllipsis,
  CreditCard,
  FileCheck,
  FileText,
  QrCode,
  Sparkles,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  Coins,
  CircleCheckBig,
  Download,
  ExternalLink,
  Landmark,
  Layers,
  ListChecks,
  Plus,
  Printer,
  Split as SplitIcon,
  TriangleAlert,
  Trash2,
  User,
  Wallet,
} from '@/components/icons';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  closeFeeInstrument,
  recordStudentFee,
  renderFeeReceipt,
} from '@/features/fees/actions';
import {
  MODE_LABELS,
  type CollectableMode,
  type CollectionRules,
  type PaymentMode,
} from '@/features/fees/collection-rules';
import type { ConcessionRules } from '@/features/fees/concession-rules';
import {
  MODE_SPECS,
  modeAsks,
  referenceRequired,
  staleBy,
  validateInstrument,
} from '@/features/fees/mode-fields';
import {
  describePool,
  isPoolable,
  residueAfter,
  validatePool,
  type PoolChoice,
  type PooledInstrument,
} from '@/features/fees/instrument-pool';
import {
  MAX_TENDERS,
  MIN_TENDERS,
  describeLeg,
  dominantMode,
  legReferenceRequired,
  splitBlocked,
  tendersBroken,
  validateTenders,
  type TenderDraft,
  type TenderErrors,
  type TenderLeg,
} from '@/features/fees/tenders';
import {
  spendable,
  validatePark,
  validateWithdrawal,
  walletBlock,
  type StudentWallet,
} from '@/features/fees/wallet';
import { FEE_RAIL, FEE_SWATCH } from '@/features/fees/colour';
import { distribute, type GeneralSettings, type GlobalSettings } from '@/features/fees/fee-policy';
import type { CounterData, CounterLine } from '@/features/fees/counter-data';
import { useTransition } from '@/hooks/use-transition';
import type { FeeColour } from '@/types/database';
import { CounterMapping } from '@/features/fees/counter-mapping';
import { NO_CATEGORY_PROBLEM } from '@/features/fees/card-problems';
import { formatCurrency, formatDate } from '@/lib/format';
import {
  documentFileName,
  downloadPdf,
  printHtml,
  warmPdfRenderer,
} from '@/lib/print-frame';
import { cn } from '@/lib/utils';

import { AdhocChargeDialog } from '@/features/fees/adhoc-charge-dialog';
import {
  AdhocConcessionDialog,
  type DiscountableLine,
} from '@/features/fees/adhoc-concession-dialog';
import type { ApprovalBand } from '@/features/fees/approval-band-policy';
import { arrearsBlock, type ArrearYear } from '@/features/fees/arrears';
import { LIST } from '@/features/fees/collect-return';
import { CounterYearSwitch } from '@/features/fees/counter-year-switch';
import type { CounterYear } from '@/features/fees/counter-years';

/**
 * The counter, screens two to four: what is being paid, how, and the receipt.
 *
 * ── Why one component and not three routes ──────────────────────────────────
 * Picking lines, choosing a mode and printing are one act with one back button.
 * Splitting them across routes would mean carrying a half-built payment in the
 * URL or in a draft row, and a draft receipt is a record of money that has not
 * arrived. Nothing is written until Confirm.
 *
 * ── What the clerk may change, and what they may not ────────────────────────
 * Paying Now and Fine are editable; Concession is not.
 *
 * A part payment is ordinary, so Paying Now opens at the full amount and can be
 * typed down. A late fee is a charge the school may waive at the window — it is
 * computed from the due date every night and never stored, so reducing it here
 * simply collects less of it, with nothing to reconcile afterwards.
 *
 * A concession is different: it is an approved grant with a record behind it,
 * and typing one in at the counter would reduce what a family owes with no
 * approval, no reason and nobody's name against it. It is shown because the
 * clerk is asked about it, and it is read-only because granting one is a
 * different act performed on a different screen.
 *
 * ── Why the total is a column and not a footer ──────────────────────────────
 * What is being collected used to be a strip under the table, which on a bill
 * of fourteen instalments is below the fold: the clerk ticked lines, scrolled to
 * read the total, scrolled back to change one, and scrolled again. The summary
 * is a panel beside the table that stays put — the running total, the date the
 * receipt will carry, and the button that takes the money are the three things
 * that must never be off screen while lines are being ticked.
 */

type Step = 'lines' | 'mode' | 'done';
type Filter = 'all' | 'today' | 'overdue';

/**
 * The answer to "how much are they paying", before any line is looked at.
 *
 * ── Why a counter needs this ────────────────────────────────────────────────
 * Almost every payment at a school window is one of three sentences: "clear
 * what's due", "clear the lot", or a number the parent says out loud. None of
 * them is a list of instalments — and yet the only way to express any of them
 * was to read a thirteen-row table and tick it into shape. The roll below is
 * still the truth of the bill and still editable line by line; it is just no
 * longer the FIRST thing a clerk has to operate.
 *
 * `custom` is not a button. It is what the screen falls into the moment a tick
 * or a figure is changed by hand, so the tiles stop claiming to describe a
 * selection they no longer describe.
 */
type Plan = 'today' | 'all' | 'part' | 'custom';

export interface OpenChallan {
  id: string;
  challanNo: string | null;
  amount: number;
  validTill: string | null;
}

interface RowState {
  selected: boolean;
  /** Raw text: a half-typed "1" must not become 1 and re-render as "1". */
  paying: string;
  fine: string;
}

function money(raw: string): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** One empty part of a split payment (0317). */
function blankLeg(key: string, mode: CollectableMode, amount: string): TenderDraft {
  return {
    key,
    mode,
    amount,
    reference: '',
    instrumentDate: '',
    instrumentBank: '',
    bankAccountId: '',
  };
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/**
 * A face for each mode, so the grid is scanned rather than read.
 *
 * Eight tiles of identical text is eight tiles you read every time. The icon is
 * doing the same job the fee-head colours do on the table below — it finds the
 * one you want before the word is parsed — which is why cheque and draft get
 * visibly different marks despite being neighbours in the list.
 */
const MODE_ICONS: Record<PaymentMode, typeof Banknote> = {
  cash: Banknote,
  cheque: FileText,
  dd: FileCheck,
  challan: Building2,
  online: ArrowLeftRight,
  card: CreditCard,
  qr: QrCode,
  other: CircleEllipsis,
  /*
   * Present so the record is total, and never rendered from this grid: `wallet`
   * is not one of the eight tiles a school switches on — it is offered as its
   * own choice above them, when the family has a balance to spend (0281).
   */
  wallet: Wallet,
};

/* -------------------------------------------------------------------------- */
/* Tone                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The four devices this screen paints a panel with, held in one place.
 *
 * ── Why the counter needed a palette at all ────────────────────────────────
 * It was correct and it was grey: white cards, hairline rules, small grey
 * uppercase labels, and one green button. Everything on it had the same weight,
 * so nothing on it had any — a clerk arriving at the screen had to READ it to
 * find where the work was, every time, all morning.
 *
 * The fee dashboards already solved this for their own tiles, and this borrows
 * their vocabulary rather than inventing a second one: a crown stripe along the
 * top edge, a tinted chip behind the icon, a diagonal wash from the corner the
 * chip sits in, and an edge the tone claims when the thing is chosen. Four
 * devices, one tone each, so a panel can never be striped in one colour and
 * washed in another.
 *
 * ── Why it is not glass ────────────────────────────────────────────────────
 * `globals.css` reserves blur and elevation for the overview screens, and the
 * reason it gives is worth keeping: depth means "this is a dashboard" only for
 * as long as the registers stay flat. None of this is depth. It is colour and
 * an edge — it works on a flat card, and the counter stays a work surface.
 */
type Tone = 'emerald' | 'amber' | 'violet' | 'sky';

const TONES: Record<
  Tone,
  { crown: string; chip: string; edge: string; wash: string; ink: string }
> = {
  emerald: {
    crown: 'from-emerald-500 via-emerald-500/60 to-emerald-500/5',
    chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
    edge: 'border-emerald-500',
    wash: 'from-emerald-50/90 dark:from-emerald-500/10',
    ink: 'text-emerald-700 dark:text-emerald-300',
  },
  amber: {
    crown: 'from-amber-400 via-amber-400/60 to-amber-400/5',
    chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
    edge: 'border-amber-400',
    wash: 'from-amber-50/90 dark:from-amber-500/10',
    ink: 'text-amber-700 dark:text-amber-300',
  },
  violet: {
    crown: 'from-violet-500 via-violet-500/60 to-violet-500/5',
    chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
    edge: 'border-violet-500',
    wash: 'from-violet-50/90 dark:from-violet-500/10',
    ink: 'text-violet-700 dark:text-violet-300',
  },
  sky: {
    crown: 'from-sky-500 via-sky-500/60 to-sky-500/5',
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
    edge: 'border-sky-500',
    wash: 'from-sky-50/90 dark:from-sky-500/10',
    ink: 'text-sky-700 dark:text-sky-300',
  },
};

/**
 * A panel's top edge, in its own tone.
 *
 * Inside the card's rounding rather than a `border-top`, which cannot follow a
 * radius without squaring the two corners off. Two pixels: enough to find the
 * panel by colour across the screen, not enough to become the panel's subject.
 */
function Crown({ tone }: { tone: Tone }) {
  return (
    <div
      className={cn('h-[3px] w-full bg-gradient-to-r', TONES[tone].crown)}
      aria-hidden
    />
  );
}

/**
 * The counter, in two parts.
 *
 * ── Why the screen needed saying out loud ──────────────────────────────────
 * Step one was seven surfaces stacked down the page — the child, the year's
 * figures, what they are mapped to, the step strip, the arrears, the bill, the
 * rail — each a card with a rim and a shadow, none of them saying which of the
 * two jobs it belonged to. A clerk arriving at it read a list of boxes.
 *
 * There are only ever two jobs here: settle WHO this is and what they are
 * charged, then build the payment. Three of those surfaces are now one card,
 * and a hairline rule with one word on it says where the first job ends and
 * the second begins. One word, because a heading that explains itself on a
 * screen somebody sits at all morning is a heading nobody reads twice.
 */
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <span className="text-[0.65rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
        {children}
      </span>
      <span className="h-px flex-1 bg-border" aria-hidden />
    </div>
  );
}

/**
 * The commit chord, under the button it commits.
 *
 * ── Why the key is drawn and not described ──────────────────────────────────
 * "Press Control and Enter to confirm" is a sentence a clerk reads once and
 * never again. A pair of keycaps under the button is a thing they see on every
 * one of a thousand payments until the day their hand does it without being
 * asked, which is the only way a shortcut ever gets adopted. The roll's search
 * box already teaches its `/` this way.
 *
 * ── Why it starts as Ctrl on every machine ──────────────────────────────────
 * The symbol depends on the platform and the platform is not knowable on the
 * server. Rendering ⌘ straight away would mean the server said "Ctrl" and the
 * browser said "⌘" for the same node, which React reports as a hydration
 * mismatch. It opens as Ctrl — correct for the Windows machines most school
 * counters run on — and corrects itself on a Mac during hydration, by which
 * point the markup has already matched.
 *
 * `useSyncExternalStore` rather than a state and an effect, for the reason
 * `lib/device.ts` gives about `localStorage`: the platform is an external value
 * that React does not own, and this hook is the one that can hand the server a
 * different answer from the browser without either of them being a re-render.
 * The palette in the app bar simply prints ⌘K and is wrong on Windows; a key a
 * clerk is meant to learn cannot afford that.
 */
const subscribePlatform = () => () => {};
const isMacClient = () => /Mac|iPhone|iPad/.test(navigator.platform);
const isMacServer = () => false;

function ShortcutHint({ children }: { children: React.ReactNode }) {
  const mac = useSyncExternalStore(subscribePlatform, isMacClient, isMacServer);

  return (
    <p className="flex items-center justify-center gap-1.5 text-[0.7rem] text-muted-foreground">
      <Kbd>{mac ? '\u2318' : 'Ctrl'}</Kbd>
      <Kbd>Enter</Kbd>
      <span>{children}</span>
    </p>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    /* h-5 / 0.65rem: the keycap the roll's search box and the wallet register
       already draw. A clerk crossing from the list to the counter should meet
       the same key, not a second house style for the same idea. */
    <kbd className="pointer-events-none inline-flex h-5 items-center rounded border border-border bg-muted px-1.5 font-mono text-[0.65rem] text-muted-foreground">
      {children}
    </kbd>
  );
}

/**
 * A panel's title bar: the tinted icon chip, the name, and what it is for.
 *
 * The name is a sentence, not a small grey capitalised label. Those are for
 * figures — a stat tile's caption has three words and no competition — and the
 * counter had put them over panels that are the whole job. It is the treatment
 * the fee dashboards already give their own panels, which is why this reads as
 * the same product rather than a second one.
 */
function PanelHead({
  tone,
  icon: Icon,
  title,
  hint,
  children,
}: {
  tone: Tone;
  icon: typeof Coins;
  title: string;
  hint?: string;
  /** Controls that belong to the panel, pushed to the right. */
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg',
          TONES[tone].chip,
        )}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>

      <span className="min-w-0">
        <span className="block text-sm leading-tight font-semibold">{title}</span>
        {hint && (
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{hint}</span>
        )}
      </span>

      {children && <span className="ml-auto flex items-center gap-2">{children}</span>}
    </div>
  );
}

/** Two letters for the head's chip, the way the reference product marks them. */
function headTag(line: CounterLine): string {
  if (line.code) return line.code.slice(0, 2).toUpperCase();
  return initials(line.head).slice(0, 2);
}

/**
 * How late a line is, in the words a parent is given at the window.
 *
 * A date alone answers "when was it due" and not "how late am I", which is the
 * question actually asked — and it is the question the late fee beside it is
 * the answer to. Whole days, counted from the due date in the same calendar the
 * card computed the fine in.
 */
function daysLate(dueOn: string, today: string): number {
  const from = Date.parse(`${dueOn}T00:00:00`);
  const to = Date.parse(`${today}T00:00:00`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/**
 * The ticked lines, at what is actually being paid on each.
 *
 * Clamped on the way OUT, not on the way in: clamping while typing fights the
 * clerk who is halfway through "1500" on the way to "150".
 *
 * Outside the component because two `useMemo`s call it — one for this year's
 * lines, one for the arrears — and a closure rebuilt on every render is one
 * they would both have to omit from their dependency lists to memoize at all.
 */
function pick<T extends { key: string; due: number; fine: number }>(
  lines: T[],
  rows: Record<string, RowState>,
) {
  return lines
    .map((line) => ({ line, row: rows[line.key] }))
    .filter(({ row }) => row?.selected)
    .map(({ line, row }) => ({
      line,
      paying: Math.min(money(row.paying), line.due),
      fine: Math.min(money(row.fine), line.fine),
    }))
    .filter(({ paying, fine }) => paying > 0 || fine > 0);
}

export function CounterWorkspace({
  data,
  rules,
  general,
  concessionRules,
  consume,
  banks,
  canPrint,
  canCollect,
  backHref = LIST,
  openChallans,
  openPools,
  wallet = null,
  walletEnabled = false,
  walletCap = 0,
  sessionId = null,
  years = [],
  walletPanel = null,
  adhocConcessionApproval = true,
  adhocConcessionBands = [],
  concessionBands = [],
  approverNames = {},
}: {
  data: CounterData;
  rules: CollectionRules;
  general: GeneralSettings;
  /** The school's rules on what one student may be given (0350). */
  concessionRules: ConcessionRules;
  /** Which of fee and fine a lump sum eats first. Fee Settings → Global. */
  consume: GlobalSettings['consume'];
  banks: { id: string; name: string }[];
  canPrint: boolean;
  canCollect: boolean;
  /**
   * The roll this payment came from, as a link (see `collect-return.ts`).
   *
   * Every way out of the counter uses it. A clerk working II-A leaves this
   * screen back into II-A — with the child they just settled already gone from
   * the "With dues" view — instead of into an unfiltered list of the whole
   * school that they then re-narrow by hand, once per receipt.
   */
  backHref?: string;
  openChallans: OpenChallan[];
  /**
   * The cheques and drafts the school is still holding money on (0279).
   *
   * The whole school's, not this family's — see `loadOpenInstruments` for why a
   * pooled cheque cannot be narrowed to a family the counter can recognise.
   */
  openPools: PooledInstrument[];
  /**
   * This family's own balance, when the school is holding one (0281).
   *
   * Null for almost everybody, and the counter then looks exactly as it did
   * before wallets existed: no extra tile, no extra field. When it IS set, two
   * things become possible that were not — paying a fee out of it, and holding
   * back the change off a round figure instead of forcing it into an
   * instalment.
   */
  wallet: StudentWallet | null;
  /**
   * The deposit bar, built on the server and placed by this component (0281).
   *
   * Passed in rather than rendered here because it opens a dialog of its own
   * and knows nothing about the payment being built — but WHERE it goes is this
   * component's decision, not the page's. It belongs to step one: on the mode
   * screen the balance is already offered as a way to pay, and on the receipt
   * screen the payment is over.
   */
  walletPanel?: React.ReactNode;
  /**
   * Whether a one-off counter discount waits for a signature (0334).
   *
   * Passed down so the dialog can say which of the two things pressing its
   * button will do — move the bill, or queue a request that moves nothing —
   * before it is pressed. `raiseAdhocConcession` reads the same setting on the
   * server; this is the sentence, not the rule.
   */
  adhocConcessionApproval?: boolean;
  /**
   * The school's amount scale for a counter discount (0335).
   *
   * Empty is "no bands set", and the switch above then decides — the
   * null-versus-empty distinction `chainFor` makes, carried all the way to the
   * dialog so its sentence and the server's queue cannot disagree.
   */
  adhocConcessionBands?: ApprovalBand[];
  /**
   * The school's amount scale for a CATALOGUE concession (0272).
   *
   * Separate from the adhoc one since 0335, and read here so the picker beside
   * the bill can say who signs for each scheme it offers rather than repeating
   * one sentence over schemes worth ₹500 and ₹50,000 alike.
   */
  concessionBands?: ApprovalBand[];
  /** Approver id → name, so the dialog can name who has to sign. */
  approverNames?: Record<string, string>;
  /**
   * Whether the school takes money IN to be held (0281).
   *
   * Off hides the "also hold on account" box and nothing else. Paying a fee out
   * of an existing balance stays available, because a school switching this off
   * means "take no more" — a switch that also froze the balances would leave
   * families owed money they could neither spend nor be given back.
   */
  walletEnabled: boolean;
  /** The most one family may hold, or 0 for no ceiling (0281). */
  walletCap: number;
  /** The student's OWN session. Null when they are not enrolled in one. */
  sessionId?: string | null;
  /**
   * Every year THIS student has been enrolled, for the picker on the strip.
   *
   * Empty for a child with no promotion behind them, and the picker renders
   * nothing — a dropdown offering the one year you are already on is furniture.
   */
  years?: CounterYear[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [step, setStep] = useState<Step>('lines');
  const [filter, setFilter] = useState<Filter>('all');
  const [spreadValue, setSpreadValue] = useState('');
  /* Opens on `all` because that is what the rows are seeded as — everything
     ticked at full value. The tile is not choosing that state, it is naming
     the state the screen already opened in. */
  const [plan, setPlan] = useState<Plan>('all');

  /**
   * Last year's open lines, flattened, oldest year first (0275).
   *
   * Kept beside `data.lines` rather than merged into it. They are not the same
   * kind of row: an arrear settles a different `students` row in a different
   * session, carries a fine frozen at that year's close rather than one growing
   * tonight, and is what the school's oldest-first rule is about. Merging them
   * would put a 2026-27 instalment under a "Till today" filter that means
   * nothing for a year that has ended.
   *
   * The keys carry the session (`arrearKey`), so they cannot collide with the
   * current year's — which they otherwise would, since `fee_types` are
   * school-level and "Tuition, charged for the year" is the same head with the
   * same null instalment in both years.
   */
  const arrearLines = useMemo(
    () =>
      data.arrears.years.flatMap((year) =>
        year.lines.map((line) => ({
          ...line,
          sessionId: year.sessionId,
          sessionName: year.sessionName,
        })),
      ),
    [data.arrears],
  );

  const seedRows = () =>
    Object.fromEntries(
      // Everything ticked, at full value. The common act at a counter is
      // "clear what is owed"; the exceptions are typed down from there. The
      // arrears come first in the object for the same reason they come first on
      // the screen — that is the order the school asks for the money in.
      [...arrearLines, ...data.lines].map((line) => [
        line.key,
        { selected: true, paying: String(line.due), fine: String(line.fine) },
      ]),
    );

  const [rows, setRows] = useState<Record<string, RowState>>(seedRows);

  /**
   * Re-tick the lines when the bill they describe has changed underneath them.
   *
   * `rows` is seeded once, which was right while this screen only ever read the
   * bill. It can now change it: moving a category re-prices the year, a
   * concession reduces it, taking up an optional head adds a line. Each of
   * those refreshes the server data, and state keyed on the OLD lines would
   * leave the new ones unticked, the departed ones still counted, and a total
   * on the summary panel that no row on the table adds up to.
   *
   * Compared as a signature rather than by identity, and adjusted during render
   * rather than in an effect: React's own answer for state that has to follow a
   * prop, and it avoids the extra pass an effect would paint first.
   */
  const signature = [...arrearLines, ...data.lines]
    .map((line) => `${line.key}:${line.due}:${line.fine}`)
    .join('|');
  const [seeded, setSeeded] = useState(signature);
  if (seeded !== signature) {
    setSeeded(signature);
    setRows(seedRows);
    // Re-seeding IS the `all` plan. Leaving the tiles on whatever was pressed
    // before the bill changed would have one of them ticked over a selection
    // it no longer describes.
    setPlan('all');
    setSpreadValue('');
  }

  const [mode, setMode] = useState<PaymentMode>(rules.modes[0] ?? 'cash');
  const [reference, setReference] = useState('');
  /** The instrument's own date and bank, where its mode has them (0278). */
  const [instrumentDate, setInstrumentDate] = useState('');
  const [instrumentBank, setInstrumentBank] = useState('');

  /**
   * One cheque, several children (0279).
   *
   * `single` is the default and always will be: almost every payment is one
   * instrument for one child, and a counter that asked "is this shared?" before
   * every cheque would be asking a question whose answer is no.
   */
  const [poolChoice, setPoolChoice] = useState<PoolChoice>('single');
  /** The reconciliation number being drawn on, when `poolChoice` is `draw`. */
  const [poolId, setPoolId] = useState('');
  /** The whole instrument's face value, when `poolChoice` is `open`. */
  const [poolFace, setPoolFace] = useState('');

  /* ---- One payment, several modes (0317) ----------------------------------
   *
   * Off by default and always will be: almost every payment arrives one way,
   * and a counter that asked "did this come in parts?" before every payment
   * would be asking a question whose answer is no. It is turned on at the
   * moment a clerk is holding ₹2,000 in notes and being told the other ₹8,000
   * was transferred this morning.
   */
  const [splitOn, setSplitOn] = useState(false);
  const [legs, setLegs] = useState<TenderDraft[]>([]);
  /*
   * Keys that outlive a removal. Indexing the rows would make React reuse the
   * DOM node of a deleted part for the one that took its place — so a cheque
   * number typed into part 3 would appear in part 2 the moment part 2 was
   * removed, on a screen where every field describes money.
   */
  const legKey = useRef(0);

  const [bankId, setBankId] = useState<string>(banks[0]?.id ?? '');
  /**
   * How much of this payment is being HELD rather than put against a line
   * (0281).
   *
   * Empty on every ordinary payment. It is the ₹1,400 change off a ₹5,000 note
   * that the clerk used to have to either force into the last instalment —
   * which then read as overpaid for ever — or hand back with nothing recorded.
   */
  const [park, setPark] = useState('');
  const [challanId, setChallanId] = useState<string>(openChallans[0]?.id ?? '');
  const [remark, setRemark] = useState('');

  /**
   * The day the money arrived (0277).
   *
   * Opens at today, which is what a payment taken at the window is. It is a
   * field rather than a statement because the commonest thing a school cannot
   * otherwise record is ordinary: Saturday's cash entered on Monday, a cheque
   * dated the 28th banked on the 1st, a term's arrears written up from the old
   * book. The receipt, the day book and every collection report follow this
   * date; `created_at` still records when the row was actually written, so a
   * back-dated receipt is always visible as one.
   */
  const [paidOn, setPaidOn] = useState<string>(() =>
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
  );

  const [result, setResult] = useState<{
    receiptNo: string | null;
    amount: number;
    html: string | null;
    title: string;
    /**
     * How many lines this receipt actually settled — frozen, like `amount`.
     *
     * The done screen used to read this off the LIVE selection, and the live
     * selection is not what the receipt says. `router.refresh()` fires two
     * statements below: the card comes back without the lines just paid, the
     * ticks reset to whatever is still open, and `chosen` becomes the REMAINDER.
     * So a clerk who settled one line was told "₹500.00 collected against 14
     * lines" — the fourteen still outstanding, counted as though they had been
     * paid. The money was never wrong (`amount` was already frozen here); only
     * the sentence describing it was, which is the worse failure of the two
     * because it is the one the clerk reads out to the parent.
     */
    lines: number;
    /**
     * How it arrived, when it arrived in parts (0317) — frozen, like `amount`
     * and `lines` and for the same reason. The legs live in the form's state,
     * which the clerk may still be looking at when `router.refresh()` lands;
     * what the receipt SAYS is settled the moment it is written.
     */
    split: string | null;
  } | null>(null);

  /**
   * Today, in the school's own calendar.
   *
   * Read once per render rather than per row, so a screen open across midnight
   * cannot mark one line by yesterday's calendar and the next by today's. It is
   * the ceiling on the payment date — a payment cannot have arrived tomorrow —
   * and the line an overdue instalment is counted late from.
   *
   * `en-CA` because it formats as `yyyy-MM-dd`, and Asia/Kolkata because the
   * rest of the fee module reckons a day that way; `toISOString` would give the
   * UTC day, which before 05:30 IST is yesterday.
   */
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  const visible = useMemo(
    () =>
      data.lines.filter((line) =>
        filter === 'today' ? line.dueNow : filter === 'overdue' ? line.overdue : true,
      ),
    [data.lines, filter],
  );

  /**
   * The roll, chunked by fee head.
   *
   * ── Why a flat list of thirteen was hard to read ───────────────────────────
   * A quarterly bill with four heads is thirteen rows in which the words
   * "Tuition Fee" appear four times, "Transport Fee" four times and "Activity
   * Fee" four times — and a clerk reading it out to a parent has to do the
   * grouping in their head every single time, because the school charges for
   * four THINGS, not thirteen. As blocks it is four things with their
   * instalments under them, each with its own subtotal, and the row loses the
   * head name it was repeating.
   *
   * Grouped by `feeTypeId` rather than by the head's name: two heads may share
   * a name across categories, and a subtotal that silently merged them would be
   * a figure belonging to neither.
   *
   * Built from `visible`, so the filter above still decides what is on screen —
   * a head whose every instalment is filtered out has no block at all rather
   * than an empty one.
   */
  const groups = useMemo(() => {
    const byHead = new Map<string, { head: string; colour: FeeColour; tag: string; lines: CounterLine[] }>();
    for (const line of visible) {
      const found = byHead.get(line.feeTypeId);
      if (found) found.lines.push(line);
      else
        byHead.set(line.feeTypeId, {
          head: line.head,
          colour: line.colour,
          tag: headTag(line),
          lines: [line],
        });
    }
    return [...byHead.entries()].map(([id, group]) => ({ id, ...group }));
  }, [visible]);

  /**
   * The lines a one-off discount may come off (0334).
   *
   * `data.lines` and not `visible`: the filter above the roll decides what is
   * ON SCREEN, and a clerk who has narrowed to "Overdue" to find a line is
   * still discounting the same bill. Narrowing the dialog with it would make
   * which lines can be discounted depend on which tab happened to be open.
   *
   * Adhoc charges are left out. They carry no `installment_id`, and
   * `fee_concession_targets` has no column for one — a target written for a
   * charge would name the head-for-the-year bucket and discount whatever else
   * landed in it. `raiseAdhocConcession` refuses one for the same reason.
   */
  const discountable: DiscountableLine[] = useMemo(
    () =>
      data.lines
        .filter((line) => !line.adhocChargeId)
        .map((line) => ({
          key: line.key,
          feeTypeId: line.feeTypeId,
          installmentId: line.installmentId,
          head: line.head,
          installment: line.installment,
          colour: line.colour,
          gross: line.gross,
        })),
    [data.lines],
  );

  /** How many lines each filter would show, so the tab says what it holds. */
  const counts = useMemo(
    () => ({
      all: data.lines.length,
      today: data.lines.filter((line) => line.dueNow).length,
      overdue: data.lines.filter((line) => line.overdue).length,
    }),
    [data.lines],
  );

  const chosen = useMemo(() => pick(data.lines, rows), [data.lines, rows]);
  const chosenArrears = useMemo(() => pick(arrearLines, rows), [arrearLines, rows]);

  const totals = useMemo(() => {
    const both = [...chosenArrears, ...chosen];
    return {
      fee: both.reduce((sum, item) => sum + item.paying, 0),
      fine: both.reduce((sum, item) => sum + item.fine, 0),
      /** Of the above, what is going to years that have closed. */
      arrears: chosenArrears.reduce((sum, item) => sum + item.paying + item.fine, 0),
    };
  }, [chosen, chosenArrears]);
  const grand = totals.fee + totals.fine;

  /* ---- The family's own balance (0281) ------------------------------------
   *
   * `available` is the balance less anything already on a payout voucher
   * somebody has to sign, which is the figure a clerk may actually promise —
   * see `spendable`. Zero, and the wallet tile is not offered at all: a mode
   * that cannot be used is a mode that should not be on the screen.
   */
  const walletAvailable = wallet ? spendable(wallet) : 0;
  const canPayFromWallet = walletAvailable > 0;
  const payingFromWallet = mode === 'wallet';

  /**
   * Why this payment cannot be split, or null when it can.
   *
   * The same function `recordStudentFee` runs against what was actually posted,
   * and the same sentences the database refuses in. A control that cannot be
   * used is a control that should not be on the screen — so when this returns a
   * reason the toggle is not drawn, and the reason is said where the toggle
   * would have been.
   */
  const splitRefusal = useMemo(
    () =>
      splitBlocked({
        fromWallet: payingFromWallet,
        pooled: poolChoice !== 'single',
        modes: rules.modes,
      }),
    [payingFromWallet, poolChoice, rules.modes],
  );

  const splitting = splitOn && !splitRefusal;

  /** The legs as they will be posted: text turned into money, blanks into nulls. */
  const legValues = useMemo<TenderLeg[]>(
    () =>
      legs.map((leg) => ({
        payment_mode: leg.mode,
        amount: money(leg.amount),
        reference_no: leg.reference.trim() || null,
        instrument_date: leg.instrumentDate || null,
        instrument_bank: leg.instrumentBank.trim() || null,
        bank_account_id: leg.bankAccountId || null,
      })),
    [legs],
  );

  /**
   * What the receipt itself will be filed under (0317).
   *
   * The largest leg on a split — the same function the action derives it with,
   * and the same answer the database's trigger will hold the row to, so the
   * strip above and the receipt below cannot disagree about how this payment is
   * recorded.
   */
  const filedAs: PaymentMode = splitting ? (dominantMode(legValues) ?? mode) : mode;

  /**
   * The largest part — the one whose instrument the receipt itself will carry.
   *
   * Resolved beside `filedAs` because they are one fact: the receipt is filed
   * under this part's mode and stamped with this part's cheque number, and the
   * action copies both down from the legs it was posted. Two separate answers
   * here would be two chances for the strip and the receipt to disagree.
   */
  const splitLead = splitting
    ? (legValues.find((leg) => leg.payment_mode === filedAs) ?? null)
    : null;


  /**
   * Money the parent is handing over ON TOP of what the ticked lines settle.
   *
   * This screen has always derived the receipt total from the lines: `grand` IS
   * what is allocated, so there has never been a residue to hold. Parking is
   * therefore ADDITIVE — the parent hands over ₹5,000, ₹3,600 of it clears two
   * instalments and ₹1,400 goes on account — and the receipt is written for the
   * whole ₹5,000, which is what reached the drawer.
   *
   * Not offered when the payment is itself coming out of the wallet: money paid
   * out of a balance cannot be parked back into it, and the database refuses
   * the combination outright.
   */
  const parked = payingFromWallet || !walletEnabled ? 0 : money(park);
  /** What the receipt is written for. The lines, plus anything held back. */
  const receiptTotal = Math.round((grand + parked) * 100) / 100;

  /*
   * Both directions checked with the same functions the action runs, so a clerk
   * is never refused something this screen offered nor offered something the
   * save will refuse.
   */
  const walletErrors = useMemo(
    () => (payingFromWallet && wallet ? validateWithdrawal(wallet, grand) : {}),
    [payingFromWallet, wallet, grand],
  );

  const parkErrors = useMemo(() => {
    if (parked <= 0) return {};

    const arithmetic = validatePark({ amount: grand + parked, allocated: grand, park: parked });
    if (arithmetic.amount) return arithmetic;

    /*
     * And the school's own two rules (0281) — the same function
     * `recordStudentFee` runs against what was actually posted, so a clerk is
     * never refused something this screen offered.
     */
    const rule = walletBlock(
      { enabled: walletEnabled, max_balance: walletCap },
      wallet?.balance ?? 0,
      parked,
    );

    return rule ? { amount: rule } : {};
  }, [parked, grand, walletEnabled, walletCap, wallet]);

  const walletBroken =
    Object.keys(walletErrors).length > 0 || Object.keys(parkErrors).length > 0;

  /**
   * The school's oldest-first rule, as the clerk meets it.
   *
   * Measured against what would be LEFT after this very receipt, so a payment
   * that clears the arrears and starts the current year passes — which is the
   * payment the rule is asking for. The identical call is made on the server in
   * `recordStudentFee`, from the same function, so the sentence here and the
   * sentence on a refused save are the same sentence.
   */
  const blocked = useMemo(
    () =>
      chosen.length === 0
        ? null
        : arrearsBlock({
            enabled: rules.block_on_arrears,
            outstanding: data.arrears.total - totals.arrears,
            years: data.arrears.years,
            format: formatCurrency,
          }),
    [chosen.length, rules.block_on_arrears, data.arrears, totals.arrears],
  );

  /**
   * Figures typed above what the line they sit on actually owes.
   *
   * ── Why this is caught rather than absorbed ────────────────────────────────
   * `pick` clamps on the way out, so a mistyped ₹15,000 against a ₹1,500
   * instalment was never going to collect ₹15,000 — the arithmetic was always
   * safe. What was not safe was the screen: the cell went red, nothing said
   * why, and the summary beside it quietly showed ₹1,500. A counter that takes
   * a different figure from the one on screen without a word is the one thing a
   * money screen may never do, whichever way the difference falls.
   *
   * ── Why it holds Proceed shut ─────────────────────────────────────────────
   * Because it is a typing mistake and not a decision. There is no reading of
   * "pay ₹15,000 against a line that owes ₹1,500" that the school wants — the
   * clerk meant ₹1,500, or they meant to tick another line — and both are fixed
   * here in one keystroke. Exactly the treatment the instrument fields get on
   * the next step, for the same reason: refuse it where it was typed, in the
   * words of the field, rather than one round trip later.
   *
   * Both columns are checked. The fine box is editable — a late fee may be
   * waived at the window — but only downwards: collecting MORE late fee than
   * the card computed is money the school cannot account for.
   */
  const overTyped = useMemo(() => {
    const flagged: { key: string; head: string; installment: string; typed: number; max: number }[] =
      [];

    for (const line of [...arrearLines, ...data.lines]) {
      const row = rows[line.key];
      if (!row?.selected) continue;

      const paying = money(row.paying);
      if (paying > line.due) {
        flagged.push({
          key: `${line.key}-paying`,
          head: line.head,
          installment: line.installment,
          typed: paying,
          max: line.due,
        });
      }

      const fine = money(row.fine);
      if (fine > line.fine) {
        flagged.push({
          key: `${line.key}-fine`,
          head: `${line.head} — late fee`,
          installment: line.installment,
          typed: fine,
          max: line.fine,
        });
      }
    }

    return flagged;
  }, [arrearLines, data.lines, rows]);

  /**
   * How much of a typed lump sum the bill could not absorb.
   *
   * Measured against `grand` — what the ticks now add up to — rather than
   * against the bill's own total, because that is the figure the clerk is
   * looking at and the one the receipt will carry. Zero unless the part-payment
   * box has something in it: an empty box is not an overpayment.
   */
  const spreadOver = spreadValue ? Math.max(0, money(spreadValue) - grand) : 0;

  const allVisibleSelected =
    visible.length > 0 && visible.every((line) => rows[line.key]?.selected);

  /**
   * What each one-click answer would come to, quoted on its own tile.
   *
   * A tile that says only "Everything open" makes you press it to find out what
   * it costs, which is the opposite of the point: the figure IS the answer the
   * clerk is about to read out. Both include the arrears, because the school
   * asks for those first and a preset that quietly left last year out would be
   * offering to under-collect.
   *
   * `today` counts an arrear as due whatever its date said — the year it
   * belonged to has closed, so there is no "not yet" left in it.
   */
  const plans = useMemo(() => {
    const owed = (line: { due: number; fine: number }) => line.due + line.fine;
    const arrearsTotal = arrearLines.reduce((sum, line) => sum + owed(line), 0);
    const dueNow = data.lines.filter((line) => line.dueNow);

    return {
      today: {
        amount: arrearsTotal + dueNow.reduce((sum, line) => sum + owed(line), 0),
        lines: arrearLines.length + dueNow.length,
      },
      all: {
        amount: arrearsTotal + data.lines.reduce((sum, line) => sum + owed(line), 0),
        lines: arrearLines.length + data.lines.length,
      },
    };
  }, [arrearLines, data.lines]);

  /*
   * Every hand edit drops the screen out of whatever plan it was on.
   *
   * Untick one instalment of a "clear the lot" and it is no longer the lot —
   * and a tile still showing as pressed would be the screen asserting something
   * about the selection that stopped being true one click ago. On a money
   * screen that is the same class of lie as a total that does not match the
   * rows, so it is written into the setter rather than remembered at each call
   * site.
   */
  function setRow(key: string, patch: Partial<RowState>) {
    setPlan('custom');
    setRows((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  }

  /** Everything a plan ticks, at full value; everything else off. */
  function applyPlan(next: Exclude<Plan, 'part' | 'custom'>) {
    setSpreadValue('');
    setPlan(next);
    const entries: [string, RowState][] = [
      // A closed year is due by definition — there is no "not yet" left in it.
      ...arrearLines.map(
        (line) =>
          [line.key, { selected: true, paying: String(line.due), fine: String(line.fine) }] as [
            string,
            RowState,
          ],
      ),
      ...data.lines.map(
        (line) =>
          [
            line.key,
            {
              selected: next === 'all' || line.dueNow,
              paying: String(line.due),
              fine: String(line.fine),
            },
          ] as [string, RowState],
      ),
    ];
    setRows(Object.fromEntries(entries));
  }

  /**
   * Spread one figure across the lines, in the school's configured order.
   *
   * The commonest thing a parent says at a window is a number — "I can pay
   * five thousand today" — not a list of instalments. Typing that here fills
   * the rows from the top, oldest due date first, using the same `distribute`
   * the settings screen shows its worked example from.
   */
  function spread(raw: string) {
    setSpreadValue(raw);
    /* An emptied box is not a part payment — it is a clerk who has changed
       their mind, and the roll they are left looking at is whatever the spread
       last ticked. `custom` is the honest name for that. */
    setPlan(raw.trim() ? 'part' : 'custom');
    const total = Number(raw.replace(/[^\d.]/g, '')) || 0;
    /*
     * Arrears first, and that is not a preference — it is the order the school
     * asks for the money in. A parent saying "five thousand today" against
     * ₹4,300 of last year and ₹6,000 of this one clears last year and puts ₹700
     * on this one, rather than part-paying two years at once by accident.
     */
    const order = [...arrearLines, ...visible];
    const applied = distribute(
      total,
      order.map((line) => ({ due: line.due, fine: line.fine })),
      consume,
    );

    setRows((current) => {
      const copy = { ...current };
      for (const line of [...arrearLines, ...data.lines]) {
        copy[line.key] = { ...copy[line.key], selected: false };
      }
      order.forEach((line, index) => {
        const share = applied[index];
        copy[line.key] = {
          selected: share.fee > 0 || share.fine > 0,
          paying: String(share.fee),
          fine: String(share.fine),
        };
      });
      return copy;
    });
  }

  /** Every instalment of one head, at once — the block header's own tick. */
  function toggleGroup(lines: CounterLine[], next: boolean) {
    setSpreadValue('');
    setPlan('custom');
    setRows((current) => {
      const copy = { ...current };
      for (const line of lines) copy[line.key] = { ...copy[line.key], selected: next };
      return copy;
    });
  }

  function toggleAll(next: boolean) {
    setSpreadValue('');
    setPlan('custom');
    setRows((current) => {
      const copy = { ...current };
      for (const line of visible) copy[line.key] = { ...copy[line.key], selected: next };
      return copy;
    });
  }


  /** What the receipt will say it was for. */
  const feeFor = useMemo(() => {
    /*
     * Arrears are named by their year rather than by their heads. "2026-27
     * arrears" is what the office files the payment under and what a parent
     * asks about; "Tuition — Term 3" on a receipt dated eighteen months later
     * is a line nobody can place.
     */
    if (chosenArrears.length > 0) {
      const years = [...new Set(chosenArrears.map((item) => item.line.sessionName))];
      const arrearPart = `${years.join(', ')} arrears`;
      return (
        chosen.length === 0 ? arrearPart : `${arrearPart} + ${chosen.length} current instalments`
      ).slice(0, 120);
    }
    if (chosen.length === 0) return 'Fee payment';
    if (chosen.length === 1) {
      const only = chosen[0].line;
      return `${only.head} — ${only.installment}`.slice(0, 120);
    }
    const heads = [...new Set(chosen.map((item) => item.line.head))];
    const label =
      heads.length <= 2 ? heads.join(', ') : `${heads.slice(0, 2).join(', ')} +${heads.length - 2}`;
    return `${label} — ${chosen.length} instalments`.slice(0, 120);
  }, [chosen, chosenArrears]);

  /**
   * Everything wrong with the instrument, as the clerk types.
   *
   * The same function `recordStudentFee` runs on what is posted (0278), so the
   * screen cannot promise something the action refuses, and a refusal never
   * arrives in different words from the ones the field was using.
   */
  /* ---- The pooled cheque, if there is one (0279) -------------------------- */

  /*
   * A pool belongs to a mode, so only the ones matching the mode on screen are
   * offerable: a demand draft cannot take a cheque receipt, and showing it and
   * then refusing it is a worse screen than not showing it.
   */
  const poolsForMode = useMemo(
    () => openPools.filter((pool) => pool.mode === mode),
    [openPools, mode],
  );

  const chosenPool = poolsForMode.find((pool) => pool.id === poolId) ?? null;

  /**
   * The instrument's three facts as they will actually be stored.
   *
   * When the payment is drawn on a pool they come off the row, not off the
   * fields — exactly as `recordStudentFee` resolves them, and exactly as the
   * database trigger will write them. So the validation below, the staleness
   * warning and the receipt all describe the same cheque.
   */
  const drawing = poolChoice === 'draw' && chosenPool !== null;
  /*
   * On a split the receipt carries the LARGEST part's instrument (0317) — the
   * action copies it down and that is what the row will hold. Resolved here too
   * so the done screen quotes the cheque number that is actually on the
   * receipt, rather than an em dash over the empty receipt-level box the clerk
   * never typed into. Exactly the fix 0279 made for a pooled cheque, one case
   * further along.
   */
  const shownReference = drawing
    ? chosenPool.referenceNo
    : splitting
      ? (splitLead?.reference_no ?? '')
      : reference;
  const shownDate = drawing
    ? (chosenPool.instrumentDate ?? '')
    : splitting
      ? (splitLead?.instrument_date ?? '')
      : instrumentDate;
  const shownBank = drawing
    ? (chosenPool.instrumentBank ?? '')
    : splitting
      ? (splitLead?.instrument_bank ?? '')
      : instrumentBank;

  const instrumentErrors = useMemo(
    () =>
      validateInstrument(
        mode,
        {
          reference: shownReference,
          instrument_date: shownDate,
          instrument_bank: shownBank,
          remark,
        },
        rules,
        paidOn,
      ),
    [mode, shownReference, shownDate, shownBank, remark, rules, paidOn],
  );

  /*
   * Not asked at all while the payment is being split (0317): the receipt's own
   * three fields are hidden, each part carries its own instrument, and
   * `validateTenders` checks every one of them with this same function. Leaving
   * this live would hold Confirm shut over a "Cheque number is required" about
   * a box that is no longer on the screen.
   */
  const instrumentBroken = !splitting && Object.keys(instrumentErrors).length > 0;

  /**
   * Everything wrong with the pooling, as the clerk types.
   *
   * The same function `recordStudentFee` runs on what is posted, for the reason
   * `instrumentErrors` gives just above: a balance that the screen said was
   * enough must not become a refusal in different words one round trip later.
   */
  const poolErrors = useMemo(
    () =>
      validatePool({
        choice: poolChoice,
        mode,
        paying: grand,
        faceAmount: money(poolFace),
        chosen: chosenPool,
      }),
    [poolChoice, mode, grand, poolFace, chosenPool],
  );

  const poolBroken = Object.keys(poolErrors).length > 0;

  /** A cheque a bank would return. Said out loud, never refused — see the note. */
  const stale = staleBy(mode, shownDate, paidOn);

  /* ---- The split, as the clerk builds it (0317) ---------------------------- */


  /**
   * Everything wrong with the split, as the clerk types.
   *
   * Measured against `receiptTotal` and not against `grand`: the legs describe
   * what the parent handed over, and a payment that holds ₹1,400 back is a
   * ₹5,000 receipt arriving in parts that come to ₹5,000. The same function
   * `recordStudentFee` runs on what is posted, for the reason `instrumentErrors`
   * gives above.
   */
  const tenderErrors = useMemo(
    () => (splitting ? validateTenders(legValues, rules, receiptTotal, paidOn) : { legs: {} }),
    [splitting, legValues, rules, receiptTotal, paidOn],
  );

  const splitBroken = splitting && tendersBroken(tenderErrors);

  /** What the parts come to, and what is still unaccounted for. */
  const legsTotal = useMemo(
    () => legValues.reduce((sum, leg) => sum + Math.round(leg.amount * 100), 0) / 100,
    [legValues],
  );
  const unaccounted = Math.round((receiptTotal - legsTotal) * 100) / 100;

  /**
   * A cheque leg a bank would return. One warning per part that has one.
   *
   * Said out loud and never refused, exactly as the single-mode warning above
   * is: a school entering an old book, or recording a cheque it has already
   * banked, is doing something legitimate, and it is the clerk holding the leaf
   * who can tell the difference.
   */
  const staleLegs = useMemo(
    () =>
      splitting
        ? legs
            .map((leg, index) => ({
              index,
              days: staleBy(leg.mode, leg.instrumentDate, paidOn),
            }))
            .filter((item): item is { index: number; days: number } => item.days !== null)
        : [],
    [splitting, legs, paidOn],
  );

  /**
   * Does this payment settle a challan?
   *
   * On a split it is a question about any part of it: a family who paid ₹8,000
   * at the bank against a slip and handed over ₹2,000 in cash has settled that
   * slip, and hiding the picker because the receipt is not wholly a challan
   * payment would leave the demand open with the money in the drawer.
   */
  const settlesChallan = splitting
    ? legs.some((leg) => leg.mode === 'challan')
    : mode === 'challan';

  /**
   * Turning the split on and off.
   *
   * On: the first part opens at the mode already chosen for the WHOLE receipt
   * and at the whole figure, and the second opens empty. That is the shape of
   * the act — "all of it was going to be cash; actually ₹8,000 of it was a
   * transfer" — so the clerk types one figure down and presses Rest on the
   * other, rather than keying the same total twice.
   *
   * Off: the legs are dropped rather than kept for later, on `pickMode`'s
   * reasoning. A half-built split left behind is a set of figures nobody can
   * see that would be posted the next time the toggle was pressed.
   */
  function toggleSplit(next: boolean) {
    setSplitOn(next);

    if (!next) {
      setLegs([]);
      return;
    }

    const first = mode === 'wallet' ? (rules.modes[0] ?? 'cash') : (mode as CollectableMode);
    const second = rules.modes.find((option) => option !== first) ?? first;

    setLegs([
      blankLeg(`part-${legKey.current++}`, first, receiptTotal > 0 ? String(receiptTotal) : ''),
      blankLeg(`part-${legKey.current++}`, second, ''),
    ]);
  }

  /** One field of one part. */
  function setLeg(key: string, patch: Partial<TenderDraft>) {
    setLegs((current) =>
      current.map((leg) => {
        if (leg.key !== key) return leg;
        const next = { ...leg, ...patch };

        /*
         * A change of mode drops what the new one does not ask for, exactly as
         * `pickMode` does for a single-mode payment and for the same reason: a
         * cheque number left behind after switching a part to Cash is a
         * validation error the clerk did not cause.
         */
        if (patch.mode && patch.mode !== leg.mode) {
          if (!modeAsks(patch.mode, 'reference')) next.reference = '';
          if (!modeAsks(patch.mode, 'instrument_date')) next.instrumentDate = '';
          if (!modeAsks(patch.mode, 'instrument_bank')) next.instrumentBank = '';
        }

        return next;
      }),
    );
  }

  function addLeg() {
    setLegs((current) => {
      if (current.length >= MAX_TENDERS) return current;
      const used = new Set(current.map((leg) => leg.mode));
      // The first mode not already on the payment, so the commonest split —
      // one part per mode — needs no picking at all.
      const suggested = rules.modes.find((option) => !used.has(option)) ?? rules.modes[0] ?? 'cash';
      return [...current, blankLeg(`part-${legKey.current++}`, suggested, '')];
    });
  }

  function removeLeg(key: string) {
    setLegs((current) => current.filter((leg) => leg.key !== key));
  }

  /** Put everything still unaccounted for onto this part. */
  function fillRest(key: string) {
    setLegs((current) => {
      const others = current
        .filter((leg) => leg.key !== key)
        .reduce((sum, leg) => sum + Math.round(money(leg.amount) * 100), 0);
      const rest = Math.round(receiptTotal * 100) - others;
      return current.map((leg) =>
        leg.key === key ? { ...leg, amount: rest > 0 ? String(rest / 100) : '' } : leg,
      );
    });
  }

  /**
   * Switching mode drops what the new one does not ask for.
   *
   * A cheque number left behind after switching to Cash is either a stale
   * keystroke or a mode picked by mistake, and both end as a validation error
   * the clerk did not cause. Clearing is the only reading that is never wrong:
   * the fields the new mode DOES ask for are asked again anyway.
   */
  function pickMode(next: PaymentMode) {
    setMode(next);
    if (!modeAsks(next, 'reference')) setReference('');
    if (!modeAsks(next, 'instrument_date')) setInstrumentDate('');
    if (!modeAsks(next, 'instrument_bank')) setInstrumentBank('');

    /*
     * The pool cannot survive a change of mode either, and for a stronger
     * reason than the fields: a reconciliation number belongs to one physical
     * instrument, and a cheque's pool has nothing to do with a payment now
     * being recorded as a draft. Cleared rather than carried, so nothing can be
     * posted against a pool the new mode would be refused by.
     */
    setPoolId('');
    if (!isPoolable(next)) {
      setPoolChoice('single');
      setPoolFace('');
    }

    /*
     * Spending a balance is one act against one passbook (0281), so it cannot
     * arrive in parts — the database refuses it and so does the action. Dropped
     * rather than left on and greyed, so the clerk who came back off the wallet
     * tile is not handed a half-built split they did not ask for.
     */
    if (next === 'wallet' && splitOn) {
      setSplitOn(false);
      setLegs([]);
    }
  }

  /**
   * Switching between the three pooling answers.
   *
   * Each drops what the others own, on `pickMode`'s reasoning: a face value left
   * behind after switching to "already recorded" would be posted as a request to
   * open a second cheque, and the schema refuses both at once — which the clerk
   * would meet as a refusal they did nothing to cause.
   */
  function pickPoolChoice(next: PoolChoice) {
    setPoolChoice(next);

    /*
     * A pooled cheque is drawn on for the WHOLE receipt (0279), so a payment
     * against one cannot arrive in parts. Dropped on `pickMode`'s reasoning
     * directly above.
     */
    if (next !== 'single' && splitOn) {
      setSplitOn(false);
      setLegs([]);
    }
    if (next !== 'draw') setPoolId('');
    if (next !== 'open') setPoolFace('');
    if (next === 'draw') {
      // The row is the record of the instrument now, so what was typed into the
      // fields is neither used nor posted. Cleared so that going back to
      // "this student only" asks for it again rather than reviving a half-typed
      // cheque number from three clicks ago.
      setReference('');
      setInstrumentDate('');
      setInstrumentBank('');
    }
  }

  function confirm() {
    startTransition(async () => {
      const posted = await recordStudentFee({
        student_id: data.student.id,
        // The lines, plus anything the clerk is holding back (0281). What
        // reached the drawer, which is what the receipt is written for.
        amount: receiptTotal,
        fee_for: feeFor,
        /*
         * The largest leg on a split (0317), and the chosen mode otherwise. The
         * action derives the same answer from the legs and the database holds
         * the row to it — posting it keeps the three in step, exactly as the
         * pooled cheque's number does below.
         */
        payment_mode: filedAs,
        // The pool's own number when this is drawn on one, the typed one
        // otherwise (0279). The server resolves this the same way and the
        // database writes the same value; posting it keeps the three in step.
        reference_no: shownReference || null,
        bank_account_id: (drawing && chosenPool.bankAccountId) || bankId || null,
        remark: remark || null,
        challan_id: settlesChallan ? challanId || null : null,
        // The day the money arrived, which the clerk may have moved back (0277).
        paid_on: paidOn,
        instrument_date: shownDate || null,
        instrument_bank: shownBank || null,
        /*
         * The two pooling fields, and only ever one of them. `draw` names the
         * cheque already on file; `open` says what the whole instrument is for
         * and gets a reconciliation number back.
         */
        instrument_id: poolChoice === 'draw' ? poolId || null : null,
        instrument_amount: poolChoice === 'open' ? money(poolFace) : null,
        /*
         * Held on account rather than earned (0281). The trigger on the receipt
         * posts the passbook line from this figure, so there is no second write
         * that could fail after the money was taken.
         */
        wallet_credit: parked,
        /*
         * How it arrived, part by part (0317). Empty on every ordinary payment,
         * and empty means what it always meant: the whole receipt came in as
         * `payment_mode` says. The receipt's own reference, date and bank are
         * left as posted — the action copies the largest leg's down over them,
         * which is what the row will actually carry.
         */
        tenders: splitting ? legValues : [],
        allocations: [
          /*
           * Arrears first, so the receipt reads in the order the money was
           * asked for and the printed document lists last year above this one.
           * Each carries the year it settles; the current year's lines send
           * null, which the action reads as the student's own session.
           */
          ...chosenArrears.map((item) => ({
            fee_type_id: item.line.feeTypeId,
            installment_id: item.line.installmentId,
            adhoc_charge_id: item.line.adhocChargeId,
            academic_session_id: item.line.sessionId,
            amount: item.paying,
            fine_amount: item.fine,
          })),
          ...chosen.map((item) => ({
            fee_type_id: item.line.feeTypeId,
            installment_id: item.line.installmentId,
            // Which charge this settles, when the line is an adhoc one (0271).
            adhoc_charge_id: item.line.adhocChargeId,
            academic_session_id: null,
            amount: item.paying,
            fine_amount: item.fine,
          })),
        ],
      });

      if (!posted.ok) {
        notifyActionFailure(posted);
        return;
      }

      if (posted.data.warning) toast.warning(posted.data.warning);

      /*
       * What is left on the cheque, said at the one moment it is asked: the
       * parent who has just handed over ₹45,000 against a ₹15,000 bill is
       * standing at the window wanting to know what happens to the rest. The
       * figure is the database's, read back after the receipt landed, so a
       * second window's payment in the same second is already counted.
       */
      if (posted.data.pool) {
        toast.info(
          `${posted.data.pool.recoNo} — ${formatCurrency(posted.data.pool.balance)} left on this ${MODE_LABELS[
            mode
          ].toLowerCase()}. Quote that number to use it for another child.`,
          { duration: 10_000 },
        );
      }

      // Fetched here rather than on the print click so the receipt is on screen
      // the moment the payment lands — the parent is still at the window.
      let html: string | null = null;
      let title = `Fee Receipt ${posted.data.receiptNo ?? ''}`.trim();
      if (canPrint) {
        const rendered = await renderFeeReceipt(posted.data.receiptId);
        if (rendered.ok) {
          html = rendered.data.html;
          title = rendered.data.title;
        }
      }

      setResult({
        receiptNo: posted.data.receiptNo,
        amount: grand,
        // "Cash ₹2,000 · Online transfer ₹8,000, HDFCN52026090112345" — the
        // one line the clerk reads back to the parent at the window.
        split: splitting
          ? legValues.map((leg) => describeLeg(leg, formatCurrency)).join(' · ')
          : null,
        // Captured before `router.refresh()` below rebuilds the card.
        lines: chosen.length + chosenArrears.length,
        html,
        title,
      });
      setStep('done');
      router.refresh();
    });
  }

  /* ---------------------------------------------------------------------- */
  /* The two gates, decided once                                            */
  /* ---------------------------------------------------------------------- */
  /**
   * Whether the payment may leave the lines step, and whether it may be taken.
   *
   * Both used to be written out where they were needed — `canProceed` twice,
   * once for the step strip and once for the button under it, and the confirm
   * conditions twice more. Four copies of two rules is four chances for a strip
   * that offers a step the button refuses, and now that the keyboard reaches
   * the same two actions it would have been six. They are decided here and read
   * everywhere.
   */
  const canProceed =
    canCollect && grand > 0 && !general.lock_collection && !blocked && overTyped.length === 0;

  /** The card's problems, less the one the mapping panel is already showing. */
  const problems = data.problems.filter((problem) => problem !== NO_CATEGORY_PROBLEM);
  const canConfirm =
    !pending && grand > 0 && !instrumentBroken && !poolBroken && !walletBroken && !splitBroken;

  /**
   * The counter, from the keyboard.
   *
   * ── Why this screen in particular ───────────────────────────────────────
   * A thousand payments a day is a thousand trips to a button that is three
   * hundred pixels from the field just typed into, and the whole payment is
   * already keyable up to that point: the amount is a text box, the mode tiles
   * are focusable, the plan tiles are buttons. The one gesture with no key was
   * the one made most — twice per receipt, on Proceed and on Confirm.
   *
   * ── Why a modifier, and not bare Enter ──────────────────────────────────
   * Bare Enter belongs to whatever has focus. In an amount box it means "I have
   * finished this figure", and a screen where it ALSO meant "take the money"
   * would settle a payment the moment a clerk pressed Enter out of habit after
   * typing 1500 — against a bill they had not finished editing. ⌘/Ctrl+Enter is
   * the accepted "commit this form" chord and cannot be pressed by accident
   * while typing a number.
   *
   * ── Why it never does more than the button would ────────────────────────
   * It reads the same two gates as the buttons, so a key cannot take a payment
   * the screen is refusing — a locked collection, an unsettled arrear, a broken
   * cheque reference and a figure typed over the line's own all hold the
   * keyboard shut exactly as they hold the button shut. On the receipt step it
   * does nothing at all: the money is in, and there is no step to advance to.
   */
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Escape backs out of the mode step, which is the only step with a step
      // behind it. It is left alone everywhere else — a dialog or a select on
      // top of this screen owns Escape while it is open, and those stop the
      // event before it reaches the window.
      if (event.key === 'Escape') {
        if (step === 'mode' && !pending) setStep('lines');
        return;
      }

      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
      if (step === 'lines' && canProceed) {
        event.preventDefault();
        setStep('mode');
      } else if (step === 'mode' && canConfirm) {
        event.preventDefault();
        void confirm();
      }
    }

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // No dependency array, deliberately. The handler closes over the step, the
    // two gates and `confirm`, and all four change as the clerk edits the bill
    // — a list of them would be most of this component, and a stale one would
    // leave the keyboard confirming a payment against figures that have since
    // been typed over. Re-binding one window listener per render is cheaper
    // than either.
  });

  /* ---------------------------------------------------------------------- */
  /* Screen four — it worked                                                */
  /* ---------------------------------------------------------------------- */
  /**
   * The strip that says where in the job this is — see `CounterTabs`.
   *
   * Built once and rendered by each of the three branches below, rather than
   * each drawing its own: three copies of a step indicator is three chances for
   * one of them to disagree about which step it is on.
   */
  const tabs = (
    <CounterTabs
      step={step}
      onPick={setStep}
      lines={chosen.length + chosenArrears.length}
      grand={grand}
      // What the receipt will actually be filed as — the largest part on a
      // split (0317), so the strip and the receipt say the same word.
      mode={filedAs}
      parts={splitting ? legs.length : 0}
      receiptNo={result?.receiptNo ?? null}
      settled={Boolean(result)}
      canProceed={canProceed}
    />
  );

  if (step === 'done' && result) {
    return (
      <>
        <SectionLabel>Student</SectionLabel>
        <StudentStrip data={data} years={years} compact />

        <SectionLabel>Receipt</SectionLabel>
        {tabs}
        <ReceiptDone
          data={data}
          result={result}
          paidOn={paidOn}
          today={today}
          backHref={backHref}
          /* What the receipt was actually filed as — the largest part on a
             split (0317). */
          mode={filedAs}
          /* What was actually stored, which on a pooled payment is the
             instrument's number and not the empty box the clerk never typed
             into (0279). The done screen used to print an em dash over a
             receipt that carries a cheque number. */
          reference={shownReference}
          /* What this receipt settled, not what is still open — see `result`. */
          lines={result.lines}
        />
      </>
    );
  }

  /**
   * The things a clerk does at this window that are not this payment.
   *
   * Built here rather than inside the roll's header, where the charge and the
   * discount used to sit: they are not properties of the bill, they are errands
   * that arrive with the parent. In the rail they are reachable from either
   * working step without leaving the payment half-built.
   */
  const rail = canCollect ? (
    <QuickActions>
      {sessionId && data.adhocHeads.length > 0 && (
        <AdhocChargeDialog
          studentId={data.student.id}
          studentName={data.student.name}
          sessionId={sessionId}
          heads={data.adhocHeads}
        />
      )}
      {sessionId && data.classId && discountable.length > 0 && (
        <AdhocConcessionDialog
          studentId={data.student.id}
          studentName={data.student.name}
          classId={data.classId}
          sessionId={sessionId}
          lines={discountable}
          needsApproval={adhocConcessionApproval}
          bands={adhocConcessionBands}
          approverNames={approverNames}
        />
      )}
    </QuickActions>
  ) : null;

  /**
   * The right-hand column, built once and used by both working steps.
   *
   * Owed at the top, being collected under it, and the things that are not this
   * payment at the bottom — which is the order a clerk reads them in and the
   * order they matter. Two copies of this would be two chances for the counter
   * and the mode screen to grow different rails.
   */
  const summary = (
    <PaymentSummary
      today={today}
      paidOn={paidOn}
      lines={chosen.length + chosenArrears.length}
      arrears={totals.arrears}
      fee={totals.fee}
      fine={totals.fine}
      grand={grand}
      /* What the whole card is open for, so the total can say what share of it
         this payment is. It is the same figure the "Everything open" tile
         quotes — one number, one meaning, wherever it appears. */
      openTotal={plans.all.amount}
      dueToday={data.figures.tillDateDue}
      student={data.student.name}
    >
      {step === 'lines' ? (
        <>
          <Button
            className="w-full shadow-[0_1px_2px_0_oklch(0_0_0/0.12)]"
            size="lg"
            onClick={() => setStep('mode')}
            disabled={!canProceed}
          >
            Choose how to pay
            <ArrowRight className="size-4" aria-hidden />
          </Button>

          {/* The chord, shown rather than documented — the same way the roll's
              search box shows its `/`. A shortcut nobody is told about is a
              shortcut only the person who wrote it uses, and this is the key
              the counter is meant to be driven on. */}
          {canProceed && <ShortcutHint>to proceed</ShortcutHint>}

          {/* Why the button is shut, said next to the button.
              It was possible to have nothing selected, a locked collection, an
              arrears rule standing in the way or a mistyped figure — and in
              every one of those cases Proceed was simply grey, with the reason
              somewhere else on the screen or nowhere at all. A disabled control
              that does not say why is a control a clerk presses twice and then
              calls the office about. Most specific reason first: the ones
              further down are already stated in full above the table. */}
          {(overTyped.length > 0 ||
            grand <= 0 ||
            !canCollect ||
            general.lock_collection ||
            blocked) && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <CircleAlert
                className={cn(
                  'mt-0.5 size-3 shrink-0',
                  overTyped.length > 0 ? 'text-destructive' : 'text-muted-foreground',
                )}
                aria-hidden
              />
              <span className={overTyped.length > 0 ? 'text-destructive' : undefined}>
                {overTyped.length > 0
                  ? `Correct the ${overTyped.length === 1 ? 'figure' : `${overTyped.length} figures`} typed above what the line owes.`
                  : !canCollect
                    ? 'You may see this counter but not take money on it.'
                    : general.lock_collection
                      ? 'Fee collection is locked for the whole school.'
                      : blocked
                        ? 'Last year’s arrears have to be settled first.'
                        : 'Pick an answer above, or tick the lines yourself.'}
              </span>
            </p>
          )}

          <Button variant="ghost" className="w-full" asChild>
            <Link href={backHref}>Cancel</Link>
          </Button>
        </>
      ) : (
        <>
          {/* Held shut while the instrument is wrong, rather than letting the
              clerk press it and be refused by the server — the same check, run
              on the same values, one round trip earlier (0278). */}
          <Button
            className="w-full shadow-[0_1px_2px_0_oklch(0_0_0/0.12)]"
            size="lg"
            onClick={confirm}
            disabled={!canConfirm}
          >
            {/* The receipt total, not the ticked total: a payment that holds
                ₹1,400 back is a ₹5,000 receipt, and confirming it under the
                figure the lines add up to would be the button lying about what
                is being taken (0281). */}
            {pending ? 'Recording…' : `Confirm ${formatCurrency(receiptTotal)}`}
          </Button>
          {(instrumentBroken || poolBroken || walletBroken || splitBroken) && (
            <p className="flex items-start gap-1 text-xs text-destructive">
              <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
              {/* The split first: on a split payment it is the only one of
                  these that can be wrong, and it is the one holding the button
                  shut. Its own sentence before its parts', because "₹2,000 is
                  still unaccounted for" is what the clerk has to fix. */}
              {(splitBroken
                ? (tenderErrors.split ?? Object.values(tenderErrors.legs)[0])
                : undefined) ??
                Object.values(instrumentErrors)[0] ??
                Object.values(poolErrors)[0] ??
                Object.values(walletErrors)[0] ??
                Object.values(parkErrors)[0]}
            </p>
          )}
          {canConfirm && <ShortcutHint>to take the payment</ShortcutHint>}

          {/* Said on the way past, not as an error: holding money back is a
              thing the clerk chose, and the one figure they will be asked about
              at the window is what it leaves on the family's balance. */}
          {parked > 0 && !walletBroken && (
            <p className="text-xs text-muted-foreground">
              {`${formatCurrency(grand)} settles the ticked lines and ${formatCurrency(parked)} goes on account.`}
            </p>
          )}
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => setStep('lines')}
            disabled={pending}
          >
            Back to the lines
          </Button>
        </>
      )}
    </PaymentSummary>
  );

  /* ---------------------------------------------------------------------- */
  /* Screen three — how it arrived                                          */
  /* ---------------------------------------------------------------------- */
  if (step === 'mode') {
    return (
      <>
        <SectionLabel>Student</SectionLabel>
        <StudentStrip data={data} years={years} compact />

        <SectionLabel>Payment</SectionLabel>
        {tabs}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
          <div className="space-y-4">
            {/* ── How the money arrived ──────────────────────────────────
                A grid of modes rather than the rail this used to be. Eight
                modes in a 14rem column was a list you scrolled and read; as
                tiles they are all visible at once, each big enough to hit on a
                counter tablet, and each carrying the one sentence that says
                what choosing it MEANS — "not money yet, it clears or it comes
                back" is the thing a clerk needs to know about a cheque, and it
                was previously a hint that appeared only after choosing. */}
            <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
              <Crown tone="violet" />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg',
                    TONES.violet.chip,
                  )}
                  aria-hidden
                >
                  <Banknote className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm leading-tight font-semibold">
                    How did the money arrive?
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                    What you pick here is what the receipt and the day book will say.
                  </span>
                </span>
                <span className="ml-auto flex items-center gap-2">

                {/* ── One payment, several modes (0317) ────────────────────
                    In the header rather than as a ninth tile, and for the
                    reason the wallet is above the grid: it is not another way
                    money arrives, it is a statement that more than one of the
                    ways below did. As a tile it would read as a mode called
                    "Split", which is the thing this feature deliberately does
                    not create.

                    Absent, not greyed, when the payment cannot be split — a
                    control that cannot be used is a control that should not be
                    on the screen. The reason takes its place only once the
                    clerk is in the state that produced it. */}
                {splitRefusal ? (
                  poolChoice !== 'single' || payingFromWallet ? (
                    <p className="text-[0.7rem] text-muted-foreground">{splitRefusal}</p>
                  ) : null
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleSplit(!splitOn)}
                    aria-pressed={splitOn}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      splitOn
                        ? 'border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-200'
                        : 'border-border bg-background text-muted-foreground hover:border-violet-300 hover:text-foreground',
                    )}
                  >
                    <SplitIcon className="size-3.5" aria-hidden />
                    {splitOn ? 'Paid in one mode instead' : 'Paid in more than one mode'}
                  </button>
                )}
                </span>
              </div>

              {/* ── The family's own balance, offered before the eight ──────
                  Above the grid rather than inside it, and deliberately: it is
                  not one of the eight ways money ARRIVES — nothing arrives —
                  and a ninth tile beside "Cash" would read as one. It is a
                  different question, asked first, because when a family has
                  credit it is usually the answer (0281).

                  Shown only when there is something to spend. A tile that
                  cannot be used is a tile that should not be on the screen. */}
              {canPayFromWallet && wallet && (
                <div className="border-b border-border p-4 pb-0">
                  <button
                    type="button"
                    onClick={() => pickMode(payingFromWallet ? (rules.modes[0] ?? 'cash') : 'wallet')}
                    aria-pressed={payingFromWallet}
                    className={cn(
                      'flex w-full items-start gap-2.5 rounded-lg border p-3 text-left transition-colors',
                      payingFromWallet
                        ? 'border-violet-500 bg-violet-50 dark:bg-violet-500/15'
                        : 'border-border hover:border-violet-300 hover:bg-accent/40',
                    )}
                  >
                    <Wallet
                      className={cn(
                        'mt-0.5 size-4 shrink-0',
                        payingFromWallet
                          ? 'text-violet-600 dark:text-violet-300'
                          : 'text-muted-foreground',
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">
                        {`Pay from the wallet — ${formatCurrency(walletAvailable)} on account`}
                      </span>
                      <span className="mt-0.5 block text-[0.7rem] leading-snug text-muted-foreground">
                        {wallet.claimed > 0
                          ? `${formatCurrency(wallet.balance)} is held for this family, ${formatCurrency(wallet.claimed)} of it already on a payout voucher. No money changes hands today.`
                          : 'Money already banked for this family. No money changes hands today.'}
                      </span>
                    </span>
                  </button>

                  {payingFromWallet && Object.values(walletErrors)[0] && (
                    <p className="mt-2 flex items-start gap-1 text-xs text-destructive">
                      <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                      {Object.values(walletErrors)[0]}
                    </p>
                  )}
                </div>
              )}

              {/* The eight tiles, and the pooled-cheque question under them,
                  belong to a payment that arrived ONE way. While it is being
                  split, each part chooses its own mode in the panel below and a
                  grid above it would be a ninth answer nobody is giving. */}
              {!splitting && (
              <div className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-4">
                {rules.modes.map((option) => {
                  const Icon = MODE_ICONS[option];
                  const active = option === mode;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => pickMode(option)}
                      aria-pressed={active}
                      className={cn(
                        'flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors',
                        active
                          ? 'border-violet-500 bg-violet-50 dark:bg-violet-500/15'
                          : 'border-border hover:border-violet-300 hover:bg-accent/40',
                      )}
                    >
                      <Icon
                        className={cn(
                          'mt-0.5 size-4 shrink-0',
                          active ? 'text-violet-600 dark:text-violet-300' : 'text-muted-foreground',
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{MODE_LABELS[option]}</span>
                        <span className="mt-0.5 block text-[0.7rem] leading-snug text-muted-foreground">
                          {MODE_SPECS[option].hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              )}

              {/* ── One payment, several modes (0317) ─────────────────────── */}
              {splitting && (
                <SplitParts
                  legs={legs}
                  rules={rules}
                  banks={banks}
                  total={receiptTotal}
                  unaccounted={unaccounted}
                  paidOn={paidOn}
                  errors={tenderErrors}
                  filedAs={filedAs}
                  stale={staleLegs}
                  disabled={pending}
                  onChange={setLeg}
                  onAdd={addLeg}
                  onRemove={removeLeg}
                  onFillRest={fillRest}
                />
              )}

              {/* ── One instrument, or several children's worth? (0279) ─────
                  Only for the two modes where the school holds one physical
                  thing that can be worth more than one receipt. Everything else
                  goes straight to the fields below, as it always has. */}
              {!splitting && isPoolable(mode) && (
                <PoolPanel
                  mode={mode}
                  choice={poolChoice}
                  onChoice={pickPoolChoice}
                  pools={poolsForMode}
                  poolId={poolId}
                  onPick={setPoolId}
                  chosen={chosenPool}
                  face={poolFace}
                  onFace={setPoolFace}
                  paying={grand}
                  errors={poolErrors}
                  disabled={pending}
                  onClosed={() => {
                    setPoolId('');
                    setPoolChoice('single');
                    router.refresh();
                  }}
                />
              )}

              {/* ── What THIS mode asks for ─────────────────────────────────
                  Drawn from the mode table, so the questions are the ones the
                  thing in the clerk's hand can answer: "Cheque number" and
                  "Drawn on", never "Reference number".

                  Not asked at all when the payment is drawn on a cheque already
                  on file: the row above IS the answer, and a second set of
                  boxes describing the same leaf is a second set that can
                  disagree with it. */}
              <div className="space-y-4 border-t border-border p-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  {!splitting &&
                    poolChoice !== 'draw' &&
                    MODE_SPECS[mode].fields.map((field) => {
                    const value =
                      field.key === 'reference'
                        ? reference
                        : field.key === 'instrument_date'
                          ? instrumentDate
                          : instrumentBank;
                    const set =
                      field.key === 'reference'
                        ? setReference
                        : field.key === 'instrument_date'
                          ? setInstrumentDate
                          : setInstrumentBank;
                    const required =
                      field.alwaysRequired ||
                      (field.key === 'reference' && referenceRequired(mode, rules));
                    const error = instrumentErrors[field.key];

                    return (
                      <div key={field.key} className="space-y-1.5">
                        <Label htmlFor={`instrument-${field.key}`}>
                          {field.label}
                          {required && <span className="text-destructive"> *</span>}
                        </Label>
                        <input
                          id={`instrument-${field.key}`}
                          type={field.key === 'instrument_date' ? 'date' : 'text'}
                          value={value}
                          placeholder={field.placeholder}
                          // A date on the instrument cannot be after the day
                          // the money was taken — a post-dated cheque is not a
                          // payment.
                          max={field.key === 'instrument_date' ? paidOn : undefined}
                          maxLength={field.key === 'instrument_date' ? undefined : 80}
                          aria-invalid={Boolean(error)}
                          onChange={(event) => set(event.target.value)}
                          className={cn(
                            'h-9 w-full rounded-md border bg-background px-3 text-sm',
                            field.key === 'instrument_date' && 'tabular-nums',
                            error ? 'border-destructive' : 'border-input',
                          )}
                        />
                        {error ? (
                          <p className="flex items-start gap-1 text-xs text-destructive">
                            <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                            {error}
                          </p>
                        ) : (
                          field.hint && (
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {field.hint}
                            </p>
                          )
                        )}
                      </div>
                    );
                  })}

                  {/* Not asked when the payment comes out of the balance
                      (0281): the money was banked on the day it was deposited,
                      and the database refuses an account on a wallet receipt —
                      so a picker here would offer a choice about to be
                      overruled. */}
                  {banks.length > 0 && !payingFromWallet && (
                    <div className="space-y-1.5">
                      <Label htmlFor="bank">
                        Deposited into
                        {rules.require_bank && mode !== 'cash' && (
                          <span className="text-destructive"> *</span>
                        )}
                      </Label>
                      {/* A pooled instrument is banked ONCE, so the account is
                          the instrument's and not this receipt's — offering a
                          choice here would offer one the database is about to
                          overrule. Shown rather than hidden: the clerk still
                          has to be able to see where the money went. */}
                      {drawing && chosenPool.bankAccountId ? (
                        <p className="flex h-9 items-center rounded-md border border-input bg-muted/40 px-3 text-sm">
                          {chosenPool.bankAccountName ??
                            banks.find((bank) => bank.id === chosenPool.bankAccountId)?.name ??
                            'The account this cheque was banked into'}
                        </p>
                      ) : (
                        <Select value={bankId} onValueChange={setBankId}>
                          <SelectTrigger id="bank" className="w-full">
                            <SelectValue placeholder="Which account">
                              {banks.find((bank) => bank.id === bankId)?.name}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {banks.map((bank) => (
                              <SelectItem key={bank.id} value={bank.id}>
                                {bank.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      {/* Named apart from "Drawn on" deliberately: one is the
                          school's account, the other is the parent's bank, and
                          a reconciliation needs both. */}
                      <p className="text-xs text-muted-foreground">
                        {drawing && chosenPool.bankAccountId
                          ? `Fixed by ${chosenPool.recoNo} — the whole instrument was banked there.`
                          : 'The school’s own account this lands in.'}
                      </p>
                    </div>
                  )}

                  {/* ── The day the money arrived (0277) ─────────────────── */}
                  <div className="space-y-1.5">
                    <Label htmlFor="paid-on">Payment date</Label>
                    <input
                      id="paid-on"
                      type="date"
                      value={paidOn}
                      max={today}
                      onChange={(event) => setPaidOn(event.target.value || today)}
                      className={cn(
                        'h-9 w-full rounded-md border bg-background px-3 text-sm tabular-nums',
                        paidOn !== today ? 'border-warning text-warning-strong' : 'border-input',
                      )}
                    />
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {paidOn === today ? (
                        'Today. Move it back for cash taken on a day the office was shut.'
                      ) : (
                        <>
                          Back-dated to <strong>{formatDate(paidOn, 'EEE, dd MMM yyyy')}</strong>.
                          The receipt, the day book and the collection report all follow this
                          date; the entry is still stamped today.
                        </>
                      )}
                    </p>
                  </div>

                  {settlesChallan && (
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="challan">Against challan</Label>
                      {openChallans.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          This student has no open challan. The payment will be recorded without
                          closing one.
                        </p>
                      ) : (
                        <Select value={challanId} onValueChange={setChallanId}>
                          <SelectTrigger id="challan" className="w-full">
                            <SelectValue placeholder="Which challan does this settle">
                              {(() => {
                                const picked = openChallans.find((row) => row.id === challanId);
                                return picked
                                  ? `${picked.challanNo ?? 'Unnumbered'} · ${formatCurrency(picked.amount)}`
                                  : undefined;
                              })()}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {openChallans.map((challan) => (
                              <SelectItem key={challan.id} value={challan.id}>
                                {challan.challanNo ?? 'Unnumbered'} ·{' '}
                                {formatCurrency(challan.amount)}
                                {challan.validTill &&
                                  ` · valid till ${formatDate(challan.validTill)}`}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <p className="text-xs text-muted-foreground">
                        Settling a challan marks it paid against this receipt. A challan cannot be
                        marked paid any other way — the money has to exist first.
                      </p>
                    </div>
                  )}

                  {/* ── Holding the change (0281) ────────────────────────────
                      The ₹1,400 off a ₹5,000 note that used to be either forced
                      into the last instalment — where it read as overpaid for
                      ever — or handed back with nothing recorded anywhere.

                      Not offered on a payment made FROM the wallet: money paid
                      out of a balance cannot be parked back into it, and the
                      database refuses the combination outright. */}
                  {!payingFromWallet && walletEnabled && (
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="wallet-park">Also hold on account (optional)</Label>
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          id="wallet-park"
                          inputMode="decimal"
                          value={park}
                          placeholder="0.00"
                          aria-invalid={Boolean(parkErrors.amount)}
                          onChange={(event) => setPark(event.target.value)}
                          className={cn(
                            'h-9 w-40 rounded-md border bg-background px-3 text-sm tabular-nums',
                            parkErrors.amount ? 'border-destructive' : 'border-input',
                          )}
                        />
                        {parked > 0 && (
                          <span className="text-xs text-muted-foreground">
                            {`Receipt ${formatCurrency(receiptTotal)} — ${formatCurrency(grand)} against the lines, ${formatCurrency(parked)} held.`}
                          </span>
                        )}
                      </div>
                      {parkErrors.amount ? (
                        <p className="flex items-start gap-1 text-xs text-destructive">
                          <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                          {parkErrors.amount}
                        </p>
                      ) : (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {wallet && wallet.balance > 0
                            ? `Taken on top of the lines above and held for this family. ${formatCurrency(wallet.balance)} is already on their wallet.`
                            : 'Taken on top of the lines above and held against future fees. It settles nothing, and it can be spent or paid back later.'}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="remark">
                      Remarks
                      {/* Any part filed as Other asks for it (0317): the
                          remark is that part's only record of where its money
                          came from, and it is one note on the receipt rather
                          than one per part. */}
                      {(splitting
                        ? legs.some((leg) => leg.mode === 'other')
                        : MODE_SPECS[mode].requiresRemark) && (
                        <span className="text-destructive"> *</span>
                      )}
                    </Label>
                    <Textarea
                      id="remark"
                      value={remark}
                      onChange={(event) => setRemark(event.target.value)}
                      maxLength={300}
                      rows={3}
                      aria-invalid={Boolean(instrumentErrors.remark)}
                      className={cn(instrumentErrors.remark && 'border-destructive')}
                    />
                    {instrumentErrors.remark && (
                      <p className="flex items-start gap-1 text-xs text-destructive">
                        <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                        {instrumentErrors.remark}
                      </p>
                    )}
                  </div>
                </div>

                {/* A caution, not a refusal — see `CHEQUE_STALE_DAYS`. */}
                {!splitting && stale !== null && (
                  <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle/50 px-3 py-2 text-xs text-warning-strong">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>
                      This cheque is {stale} days old. A bank will normally refuse one over three
                      months — check it before taking it, or record it anyway if it has already
                      been banked.
                    </span>
                  </p>
                )}
              </div>
            </section>

            {/* What the receipt will settle, restated where the mode is chosen.
                The lines are two clicks behind by now, and "Confirm ₹12,400"
                with nothing saying which instalments is a figure the clerk has
                to take on trust. */}
            <ChosenLines
              items={[
                /*
                 * Arrears first, and listed at all. This panel is the last
                 * statement of what the money does before the clerk presses
                 * Confirm, and one that showed only the current year would say
                 * "1 line, ₹6,000" over a Confirm button reading ₹8,000 —
                 * the exact discrepancy a clerk is meant to catch here.
                 */
                ...chosenArrears.map((item) => ({
                  key: item.line.key,
                  head: item.line.head,
                  installment: `${item.line.sessionName} · ${item.line.installment}`,
                  // An arrear has no head colour on it — the year's card is
                  // where the swatch lives — so it is marked as what it is.
                  colour: 'amber' as keyof typeof FEE_SWATCH,
                  tag: 'BF',
                  paying: item.paying,
                  fine: item.fine,
                })),
                ...chosen.map((item) => ({
                  key: item.line.key,
                  head: item.line.head,
                  installment: item.line.installment,
                  colour: item.line.colour,
                  tag: headTag(item.line),
                  paying: item.paying,
                  fine: item.fine,
                })),
              ]}
              feeFor={feeFor}
            />
          </div>

          {/* 4.5rem, not 1rem: the app header is 56px tall and sticky, so a
            column that stuck at `top-4` slid its own "Collecting now" heading
            and the first line of the total underneath it the moment a
            thirteen-line bill was scrolled. */}
        <aside className="space-y-3 xl:sticky xl:top-[4.5rem]">
          {summary}
          {rail}
        </aside>
        </div>
      </>
    );
  }

  /* ---------------------------------------------------------------------- */
  /* Screen two — what is being paid                                        */
  /* ---------------------------------------------------------------------- */
  return (
    <>
      {/* ── One: who is paying ───────────────────────────────────────────────
          The child, what the year comes to, what they are charged on and what
          the family has on deposit — one card, because they are one answer. */}
      <SectionLabel>Student</SectionLabel>

      <StudentStrip
        data={data}
        years={years}
        mapping={
          <CounterMapping
            flush
            category={data.category}
            categoryOptions={data.categoryOptions}
            hasClassWideStructure={data.hasClassWideStructure}
            concessions={data.concessions}
            concessionOptions={data.concessionOptions}
            concessionBands={concessionBands}
            approverNames={approverNames}
            optionalHeads={data.optionalHeads}
            concessionTotal={data.figures.concession}
            concessionRules={concessionRules}
            concessionLimit={data.concessionLimit}
            classId={data.classId}
            sessionId={sessionId}
            studentId={data.student.id}
            studentName={data.student.name}
            canEdit={canCollect}
          />
        }
        wallet={walletPanel}
      />

      {/* ── Two: the payment ─────────────────────────────────────────────── */}
      <SectionLabel>Payment</SectionLabel>

      {tabs}

      {/* Everything wrong with this card that is not already on screen.
          `NO_CATEGORY_PROBLEM` is dropped because the panel immediately above
          states it in place AND carries the picker that fixes it — printing it
          again here was the same sentence twice, forty pixels apart, costing a
          band of the one screen with no room to spare. Filtered by identity so
          a reworded sentence cannot quietly start showing twice again. */}
      {problems.length > 0 && (
        <ul className="space-y-2">
          {problems.map((problem) => (
            <li
              key={problem}
              className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
              <span>{problem}</span>
            </li>
          ))}
        </ul>
      )}

      {general.lock_collection && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive-subtle/40 p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <span>
            <strong>Fee collection is locked.</strong>{' '}
            {general.lock_reason || 'Ask the office when it will reopen.'} Unlock it under
            Settings → Fee Collection → General.
          </span>
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
        <div className="space-y-3">
          {/* ── The question before the table ────────────────────────────────
              Three sentences cover almost every payment a school window takes,
              and each of them used to require reading a thirteen-row roll and
              ticking it into shape. They are one press now, and each press
              quotes what it will collect before it is made. The roll underneath
              is unchanged and still wins: touch any tick and the tiles stand
              down.

              INSIDE the grid, not above it. Above, it pushed the summary column
              — and with it Proceed — a tile's height further down the page, so
              pressing "Everything open" was answered by a button that had just
              moved off screen. Beside it, the answer and the way forward are in
              the same glance. */}
          {/* Not on a settled card. Three ways to answer "how much" is a
              question, and there is no question on a bill with nothing open —
              the panel below already says so in one sentence, and a row of
              ₹0.00 tiles above it would be the screen offering to collect
              nothing three different ways. */}
          {/* ── Last year first ─────────────────────────────────────────────
              Above the current year's bill, always, whether or not the school
              blocks on it. The order on the screen IS the order the money is
              asked for, and an arrears panel below the thing it takes priority
              over would be a rule stated in the wrong direction.

              It sits above the quick answers too, now that those are a band of
              the bill's card rather than a card in their own right — which
              reads the same way round: what a closed year is still owed is
              named before this year's bill is answered. */}
          <ArrearsPanel
            years={data.arrears.years}
            notRead={data.arrears.notRead}
            rows={rows}
            setRow={setRow}
            blocked={blocked}
            enforced={rules.block_on_arrears}
            settling={totals.arrears}
          />

          {/* ── The roll, as one panel ───────────────────────────────────────
              The filter bar used to be a card of its own floating above a
              second bordered box holding the table — two surfaces for one
              thing, with a gap between the control and what it controls. It is
              a panel now: crown, title, its own controls in its own header, and
              the bill inside it. */}
          <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <Crown tone="sky" />

          {/* One heading for one question. There were two — "How much are they
              paying?" over the tiles and "The bill, line by line" over the
              table — which is the same question asked twice, and it is why the
              screen read as a stack of boxes.

              The question is the survivor, not either noun. The tiles and the
              table are two ways of answering it, and the hint says so. It also
              cannot be the step strip's words ("What is being paid"), which sit
              forty pixels above: a panel that repeats the tab pointing at it
              teaches nothing and reads as a stutter. */}
          <PanelHead
            tone="sky"
            icon={ListChecks}
            title="How much are they paying?"
            hint="Press one, or tick the lines below."
          />

          {/* The three answers, as the top band of the bill they tick. */}
          {plans.all.amount > 0 && (
            <PayPlans
              plan={plan}
              today={plans.today}
              everything={plans.all}
              part={spreadValue}
              onPick={applyPlan}
              onPart={spread}
              disabled={!canCollect || general.lock_collection}
            />
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
            {/* Silent on a card whose current year is settled: "All 0 ticked"
                over a total that belongs entirely to the arrears panel above is
                a sentence about a table with no rows in it. */}
            {visible.length > 0 && (
              <span className="min-w-0 text-xs leading-snug text-muted-foreground">
                {chosen.length === visible.length
                  ? `All ${visible.length} ticked · ${formatCurrency(grand)}`
                  : `${chosen.length} of ${visible.length} ticked · ${formatCurrency(grand)}`}
              </span>
            )}

            <div className="ml-auto flex items-center gap-1 rounded-lg bg-muted p-0.5">
              {(
                [
                  ['all', 'All', counts.all],
                  ['today', 'Till today', counts.today],
                  ['overdue', 'Overdue', counts.overdue],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-sm transition-colors',
                    filter === value
                      ? 'bg-card font-medium text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                  <span className="ml-1.5 text-xs tabular-nums opacity-70">{count}</span>
                </button>
              ))}
            </div>

            {/* Raised here because the parent is already at the window. It puts
                a line on the bill; it does not take the money — the clerk ticks
                it below like any other line. */}

          </div>

          {/* ── The part of a lump sum that had nowhere to go ────────────────
              `distribute` fills the lines from the top and stops when they are
              full. Anything left over was simply dropped: a parent saying "take
              twenty thousand" against a bill of ₹14,600 got a screen showing
              ₹14,600 and no word about the ₹5,400 — which is exactly the moment
              a clerk needs to be told, because the answer is either "you have
              overpaid" or "this belongs on the arrears above".

              A caution, never a refusal. Handing over more than the bill is an
              ordinary thing to do at a window, and the school may well be
              taking it — but it has to be said out loud before it is taken. */}
          {spreadOver > 0 && (
            <p className="flex items-start gap-2 border-b border-warning/40 bg-warning-subtle/40 px-4 py-2.5 text-xs text-warning-strong">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                <strong className="font-semibold tabular-nums">
                  {formatCurrency(spreadOver)}
                </strong>{' '}
                of the {formatCurrency(money(spreadValue))} typed has nowhere to go — every open
                line is full, so only {formatCurrency(grand)} will be collected. Take the rest as
                an advance, or check whether a line is missing.
              </span>
            </p>
          )}

          {/* ── Figures typed above what the line owes ──────────────────────
              Above the table rather than inside it: the red cell says WHICH
              box, and a box on row eleven of a fourteen-line bill can be off
              screen while the clerk is looking at a grey Proceed button
              wondering what is wrong. This says what, by how much, and what
              the line actually owes — which is the number they meant to type.
              See `overTyped`. */}
          {overTyped.length > 0 && (
            <div
              role="alert"
              className="border-b border-destructive/50 bg-destructive-subtle/40 px-4 py-3 text-sm"
            >
              <p className="flex items-start gap-2 font-medium text-destructive">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                {overTyped.length === 1
                  ? 'One figure is more than the line owes.'
                  : `${overTyped.length} figures are more than their lines owe.`}
              </p>
              <ul className="mt-1.5 space-y-0.5 pl-6 text-xs text-muted-foreground">
                {overTyped.map((item) => (
                  <li key={item.key}>
                    <strong className="font-medium text-foreground">{item.head}</strong>{' '}
                    <span className="opacity-80">{item.installment}</span> — typed{' '}
                    <span className="tabular-nums">{formatCurrency(item.typed)}</span>, owes{' '}
                    <span className="font-medium tabular-nums text-foreground">
                      {formatCurrency(item.max)}
                    </span>
                    .
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 pl-6 text-xs text-muted-foreground">
                Type the smaller figure, or tick another line if the rest belongs elsewhere.
              </p>
            </div>
          )}

          {data.lines.length === 0 ? (
            <div className="px-4 py-14 text-center">
              <CircleCheckBig
                className={cn(
                  'mx-auto size-8 opacity-70',
                  arrearLines.length > 0 ? 'text-warning-strong' : 'text-success-strong',
                )}
                aria-hidden
              />
              <p className="mt-3 text-sm font-medium">
                {arrearLines.length > 0 ? 'Nothing is owed for this year' : 'Nothing is owed'}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {arrearLines.length > 0
                  ? 'This year is settled. What is open was brought forward, above.'
                  : 'Every instalment is settled, with no late fee standing.'}
              </p>
              <Button variant="outline" size="sm" className="mt-4" asChild>
                <Link href={`/students/${data.student.id}/fees`}>Open the full fee card</Link>
              </Button>
            </div>
          ) : visible.length === 0 ? (
            <p className="px-4 py-12 text-center text-sm text-muted-foreground">
              No line is {filter === 'overdue' ? 'overdue' : 'due yet'}. Switch to All for the
              whole bill.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[58rem] text-sm">
                <thead className="border-b border-border bg-surface/70">
                  <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                    <th className="w-10">
                      <Checkbox
                        checked={allVisibleSelected}
                        onCheckedChange={(next) => toggleAll(next === true)}
                        aria-label="Select every line shown"
                      />
                    </th>
                    {/* The head and its instalment stay one column — "Tuition,
                        October" is one fact — but the concession is its own,
                        because "which grant, and how much did it take off" is
                        the question a parent asks at the window and a figure
                        tucked under Charged is one a clerk has to hunt for.
                        The table scrolls sideways rather than dropping Paying
                        Now, the only cell on the row anybody types into. */}
                    <th>Instalment</th>
                    <th>Due date</th>
                    <th className="text-right">Charged</th>
                    <th className="text-right">Concession</th>
                    <th className="text-right">Paid</th>
                    <th className="text-right">Fine</th>
                    <th className="text-right">To pay</th>
                    <th className="text-right">Paying now</th>
                  </tr>
                </thead>
                {groups.map((group) => {
                  /* The block's own state, so the header can tick four
                     instalments at once and say what they come to. `paying` is
                     what is actually going on them right now — a clerk who has
                     typed one instalment down sees the block's figure follow,
                     which is the check they would otherwise do by adding four
                     cells in their head. */
                  const ticked = group.lines.filter((line) => rows[line.key]?.selected);
                  const paying = ticked.reduce(
                    (sum, line) =>
                      sum +
                      Math.min(money(rows[line.key]?.paying ?? '0'), line.due) +
                      Math.min(money(rows[line.key]?.fine ?? '0'), line.fine),
                    0,
                  );
                  const owed = group.lines.reduce((sum, line) => sum + line.due + line.fine, 0);
                  const late = group.lines.filter((line) => line.overdue).length;

                  return (
                    <tbody key={group.id} className="divide-y divide-border">
                      {/* ── The head, said once ─────────────────────────────
                          Everything about the CHARGE lives on this row — its
                          colour, its name, how many instalments it has, how
                          overdue it is and what it comes to — so the rows below
                          are free to be nothing but instalments. */}
                      <tr className="border-t-2 border-border bg-surface/70">
                        {/* The head's colour, full strength, down the left edge
                            of its own block — `FEE_RAIL`'s whole argument, and
                            the thing that makes four blocks findable from a
                            distance at which the chip beside the name has
                            already blurred into it. */}
                        <td className="relative px-4 py-2.5">
                          <span
                            className={cn(
                              'absolute inset-y-0 left-0 w-1',
                              FEE_RAIL[group.colour],
                            )}
                            aria-hidden
                          />
                          <Checkbox
                            checked={
                              ticked.length === group.lines.length
                                ? true
                                : ticked.length > 0
                                  ? 'indeterminate'
                                  : false
                            }
                            onCheckedChange={(next) => toggleGroup(group.lines, next === true)}
                            aria-label={`Pay every instalment of ${group.head}`}
                          />
                        </td>
                        <td colSpan={6} className="px-4 py-2.5">
                          <span className="flex flex-wrap items-center gap-2.5">
                            <span
                              className={cn(
                                'flex size-8 shrink-0 items-center justify-center rounded-lg text-[0.7rem] font-semibold text-white',
                                FEE_SWATCH[group.colour],
                              )}
                              aria-hidden
                            >
                              {group.tag}
                            </span>
                            <span className="text-[0.9rem] font-semibold">{group.head}</span>
                            <span className="text-xs text-muted-foreground">
                              {group.lines.length}{' '}
                              {group.lines.length === 1 ? 'instalment' : 'instalments'}
                            </span>
                            {/* The tone chip rather than the shared warning
                                Badge: that badge is dark amber on a dark
                                ground in the night theme, and "2 overdue" is
                                the one word on this row a clerk must not have
                                to squint at. */}
                            {late > 0 && (
                              <span
                                className={cn(
                                  'rounded-md px-1.5 py-0.5 text-[0.7rem] font-medium',
                                  TONES.amber.chip,
                                )}
                              >
                                {late} overdue
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          {formatCurrency(owed)}
                        </td>
                        <td
                          className={cn(
                            'px-4 py-2.5 text-right font-semibold tabular-nums',
                            paying > 0 ? 'text-primary' : 'text-muted-foreground',
                          )}
                        >
                          {formatCurrency(paying)}
                        </td>
                      </tr>

                      {group.lines.map((line) => {
                    const row = rows[line.key];
                    const fine = Math.min(money(row?.fine ?? '0'), line.fine);
                    const late = line.overdue && line.dueOn ? daysLate(line.dueOn, today) : 0;

                    return (
                      <tr
                        key={line.key}
                        className={cn(
                          'transition-colors',
                          row?.selected ? 'bg-primary/[0.06]' : 'hover:bg-accent/30',
                        )}
                      >
                        <td className="px-4 py-2.5">
                          <Checkbox
                            checked={row?.selected ?? false}
                            onCheckedChange={(next) =>
                              setRow(line.key, { selected: next === true })
                            }
                            aria-label={`Pay ${line.head} ${line.installment}`}
                          />
                        </td>
                        {/* The head's name, colour and tag are on the block
                            header above; repeating them on every instalment is
                            what made a four-head bill read as thirteen
                            unrelated rows. What is left is the instalment
                            itself, indented under the head it belongs to. */}
                        <td className="px-4 py-2.5 pl-10">
                          <span className="block font-medium">{line.installment}</span>
                          {/* The clerk is who a parent asks why October is
                              not the schedule's figure. Answering it needs
                              the sentence here, not on another screen. */}
                          {line.proRata && (
                            <span className="block text-[0.7rem] text-muted-foreground opacity-80">
                              {line.proRata}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="text-muted-foreground">
                            {line.dueOn ? formatDate(line.dueOn) : 'No date'}
                          </span>
                          {line.overdue ? (
                            <span className="block text-[0.7rem] font-medium text-destructive">
                              {late > 0 ? `${late} day${late === 1 ? '' : 's'} late` : 'Overdue'}
                            </span>
                          ) : (
                            line.dueOn &&
                            !line.dueNow && (
                              <span className="block text-[0.7rem] text-muted-foreground opacity-80">
                                Not due yet
                              </span>
                            )
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {formatCurrency(line.gross)}
                          {line.tax > 0 && (
                            <span className="block text-[0.7rem] text-muted-foreground">
                              + {formatCurrency(line.tax)} tax
                            </span>
                          )}
                        </td>
                        {/* The grant that reached THIS line, named. A line an
                            approved concession does not target is a dash, not a
                            zero — nothing was taken off it because nothing was
                            meant to be. */}
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {line.concession > 0 ? (
                            <>
                              <span className="text-success-strong">
                                −{formatCurrency(line.concession)}
                              </span>
                              {line.appliedConcessions.length > 0 && (
                                <span className="block text-[0.7rem] text-muted-foreground">
                                  {line.appliedConcessions.join(', ')}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-success-strong">
                          {line.paid > 0 ? formatCurrency(line.paid) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {line.fine > 0 ? (
                            <NumberBox
                              value={row?.fine ?? '0'}
                              max={line.fine}
                              disabled={!row?.selected}
                              onChange={(value) => setRow(line.key, { fine: value })}
                              label={`Fine collected on ${line.head} ${line.installment}`}
                            />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium tabular-nums">
                          {formatCurrency(line.due + fine)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <NumberBox
                            value={row?.paying ?? '0'}
                            max={line.due}
                            disabled={!row?.selected}
                            onChange={(value) => setRow(line.key, { paying: value })}
                            label={`Paying now against ${line.head} ${line.installment}`}
                          />
                        </td>
                      </tr>
                    );
                  })}
                    </tbody>
                  );
                })}
                <tfoot className="border-t-2 border-border bg-surface/70 font-semibold">
                  <tr>
                    <td colSpan={6} className="px-4 py-3">
                      Selected {chosen.length} of {visible.length}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatCurrency(totals.fine)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(grand)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(grand)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          </section>

          {!canCollect && (
            <p className="text-sm text-muted-foreground">
              View only. Taking money needs edit permission on Fees.
            </p>
          )}
        </div>

        {/* 4.5rem, not 1rem: the app header is 56px tall and sticky, so a
            column that stuck at `top-4` slid its own "Collecting now" heading
            and the first line of the total underneath it the moment a
            thirteen-line bill was scrolled. */}
        <aside className="space-y-3 xl:sticky xl:top-[4.5rem]">
          {summary}
          {rail}
        </aside>
      </div>
    </>
  );
}

/**
 * The three things a clerk does at this window that are not this payment.
 *
 * ── Why they are here and not in the flow ──────────────────────────────────
 * Each of them arrives with the parent rather than after them — "and can you
 * reprint last term's receipt", "the principal said to take ₹500 off", "there
 * is a ₹300 breakage" — and each used to be a control somewhere else on the
 * screen, or on another screen entirely. Gathered in the rail they are found
 * without leaving the payment, and they are visibly NOT steps of it: nothing
 * here moves the three-step flow along.
 */
function QuickActions({ children }: { children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg',
            TONES.violet.chip,
          )}
          aria-hidden
        >
          <Sparkles className="size-4" />
        </span>
        <span className="text-sm leading-tight font-semibold">Also here</span>
      </div>

      <div className="grid grid-cols-2 gap-2 p-3">{children}</div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* How much are they paying                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The three sentences a school window actually hears.
 *
 * ── Why tiles and not a dropdown ───────────────────────────────────────────
 * Each one carries a figure, and the figure is the whole point: a clerk reads
 * "eleven thousand four hundred" off the tile to the parent and presses it. A
 * select would hide two of the three answers behind a click and quote none of
 * them, which turns a decision anybody can make in a second into a menu.
 *
 * ── Why the part payment is a box and not a fourth choice ──────────────────
 * Because the parent has already said the number. There is nothing to choose —
 * there is a figure to type — so the tile IS the field, and typing into it is
 * the act of choosing it. Anything else would be a click to reveal a box.
 *
 * ── Why none of them is a save ─────────────────────────────────────────────
 * Every tile only ticks rows. The roll below shows exactly what was ticked and
 * stays editable line by line, and nothing is written until Confirm two screens
 * on. A press here is a shortcut through the table, never past it.
 */
function PayPlans({
  plan,
  today,
  everything,
  part,
  onPick,
  onPart,
  disabled,
}: {
  plan: Plan;
  today: { amount: number; lines: number };
  everything: { amount: number; lines: number };
  /** The raw text in the part-payment box — half-typed figures included. */
  part: string;
  onPick: (plan: 'today' | 'all') => void;
  onPart: (raw: string) => void;
  disabled: boolean;
}) {
  /*
   * A tile that would tick exactly what the tile beside it ticks is a second
   * button for one act. It happens on the ordinary bill whose instalments have
   * all fallen due — and on that bill "Due till today" and "Everything open"
   * are the same press quoting the same figure, which reads as two answers to a
   * question that has one.
   */
  const sameThing = today.amount === everything.amount && today.lines === everything.lines;

  const partTone = TONES.violet;

  /*
   * A band of the bill's own card, not a card of its own.
   *
   * It used to be a second panel — crown, icon chip, "How much are they
   * paying?", its own rim and shadow — stacked directly above a panel titled
   * "The bill, line by line". Two surfaces, two headings and two borders for
   * one question, and the answer was separated from the evidence it summarises
   * by a gap and a card edge. A clerk reading down the counter met a box, then
   * a box, then a box.
   *
   * The tiles ARE the top of the bill: pressing one ticks the rows underneath,
   * which is why the comment on `PlanTile` calls it a shortcut through the
   * table and never past it. So they live inside that card now, above the
   * lines they set, under the one heading that covers both.
   */
  return (
    <div
      className={cn(
        'grid gap-3 border-b border-border p-4',
        sameThing ? 'sm:grid-cols-2' : 'sm:grid-cols-3 2xl:grid-fill-3',
      )}
    >
        {!sameThing && (
          <PlanTile
            tone="amber"
            icon={CalendarClock}
            label="Due till today"
            amount={today.amount}
            caption={
              today.lines === 0
                ? 'Nothing overdue'
                : `${today.lines} line${today.lines === 1 ? '' : 's'} already asked for`
            }
            active={plan === 'today'}
            disabled={disabled || today.amount <= 0}
            onClick={() => onPick('today')}
          />
        )}

        <PlanTile
          tone="emerald"
          icon={Coins}
          label={sameThing ? 'The whole bill' : 'Everything open'}
          amount={everything.amount}
          caption={
            everything.lines === 0
              ? 'This card is settled'
              : `All ${everything.lines} open line${everything.lines === 1 ? '' : 's'}, due or not`
          }
          active={plan === 'all'}
          disabled={disabled || everything.amount <= 0}
          onClick={() => onPick('all')}
        />

        {/* ── A figure the parent said out loud ──────────────────────────────
            Oldest first, always: a family handing over five thousand against
            last year's four and this year's six clears last year and starts
            this one, rather than part-paying two years at once by accident.
            That rule is the school's, and it is `distribute` that applies it. */}
        <div
          className={cn(
            'rounded-xl border-2 bg-gradient-to-br to-transparent p-4 transition-colors',
            plan === 'part'
              ? cn(partTone.edge, partTone.wash)
              : 'border-border from-transparent',
            disabled && 'opacity-50',
          )}
        >
          <span className="flex items-center gap-2.5">
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-lg',
                partTone.chip,
              )}
              aria-hidden
            >
              <Banknote className="size-4" />
            </span>
            <Label htmlFor="part-payment" className="text-sm font-semibold">
              Part payment
            </Label>
          </span>

          <div className="mt-2.5 flex items-center gap-1.5">
            <span className="text-2xl leading-none font-semibold text-muted-foreground">₹</span>
            <input
              id="part-payment"
              inputMode="decimal"
              placeholder="0"
              value={part}
              disabled={disabled}
              aria-label="Spread this amount across the lines, oldest first"
              onChange={(event) => onPart(event.target.value)}
              className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-2xl leading-none font-semibold tracking-tight tabular-nums outline-none focus-visible:border-violet-500 focus-visible:ring-[3px] focus-visible:ring-violet-500/25"
            />
          </div>

          <p className="mt-2 text-xs leading-snug text-muted-foreground">
            Spread oldest first
          </p>
      </div>
    </div>
  );
}

/**
 * One pressable answer, with the figure it would collect printed on it.
 *
 * The tone is the tile's identity and not decoration: a clerk who does this all
 * morning reaches for the amber one or the green one, and reaches faster than
 * they can read either. Chosen, the tile claims its edge and lights from the
 * corner the chip sits in — the same treatment, and the same reasoning, as the
 * washed panels on the fee dashboards.
 */
function PlanTile({
  tone,
  icon: Icon,
  label,
  amount,
  caption,
  active,
  disabled,
  onClick,
}: {
  tone: Tone;
  icon: typeof Coins;
  label: string;
  amount: number;
  caption: string;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const paint = TONES[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        'group flex flex-col rounded-xl border-2 bg-gradient-to-br to-transparent p-4 text-left transition-all',
        active
          ? cn(paint.edge, paint.wash, 'shadow-[var(--card-shadow)]')
          : 'border-border from-transparent hover:border-foreground/15 hover:bg-accent/30',
        disabled && 'cursor-not-allowed opacity-50 hover:border-border hover:bg-transparent',
      )}
    >
      <span className="flex w-full items-center gap-2.5">
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors',
            active ? paint.chip : 'bg-muted text-muted-foreground group-hover:bg-accent',
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
        <span className="text-sm font-semibold">{label}</span>
        {active && (
          <span
            className={cn(
              'ml-auto flex size-5 shrink-0 items-center justify-center rounded-full',
              paint.chip,
            )}
            aria-hidden
          >
            <Check className="size-3.5" />
          </span>
        )}
      </span>

      <span
        className={cn(
          'mt-2.5 text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums',
          active && paint.ink,
        )}
      >
        {formatCurrency(amount)}
      </span>

      <span className="mt-2 text-xs leading-snug text-muted-foreground">{caption}</span>
    </button>
  );
}

/**
 * What is still open from the years before this one (0275).
 *
 * ── Why this is a section and not more rows in the table ────────────────────
 * An arrear is a different kind of row and reads wrong among the current
 * year's. Its fine is frozen rather than growing; its due date is a date in a
 * year that has ended, so "12 days late" is a meaningless caption and "Not due
 * yet" is impossible; and the "Till today" filter above the main table has
 * nothing to say about it. Above all, it is what the school's oldest-first rule
 * is ABOUT — and a rule whose subject is scattered through a list of
 * twenty-two rows is a rule nobody can see.
 *
 * ── Why the lines are still individually settleable ─────────────────────────
 * The school's rule is year order, not line order: previous years must clear
 * before the current one, and inside a year the clerk chooses. A family paying
 * off last year's transport but not last year's tuition is an ordinary
 * arrangement, and collapsing the year to a single figure would refuse it.
 */
function ArrearsPanel({
  years,
  notRead,
  rows,
  setRow,
  blocked,
  enforced,
  settling,
}: {
  years: ArrearYear[];
  notRead: number;
  rows: Record<string, RowState>;
  setRow: (key: string, patch: Partial<RowState>) => void;
  /** The sentence the counter is stopped by, or null. */
  blocked: string | null;
  /** Whether the school actually blocks, or merely lists these first. */
  enforced: boolean;
  /** What is being paid towards these years on this receipt. */
  settling: number;
}) {
  if (years.length === 0) return null;

  const total = years.reduce((sum, year) => sum + year.total, 0);
  const left = total - settling;

  return (
    <section
      className={cn(
        'overflow-hidden rounded-lg border',
        blocked ? 'border-destructive/50' : 'border-warning/50',
      )}
    >
      <header
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5',
          blocked ? 'bg-destructive-subtle/40' : 'bg-warning/10',
        )}
      >
        <TriangleAlert
          className={cn('size-4 shrink-0', blocked ? 'text-destructive' : 'text-warning-strong')}
          aria-hidden
        />
        <p className="text-sm font-semibold">
          Brought forward — {formatCurrency(total)} from{' '}
          {years.map((year) => year.sessionName).join(', ')}
        </p>
        <p className="ml-auto text-xs text-muted-foreground tabular-nums">
          {settling > 0
            ? `${formatCurrency(settling)} on this receipt · ${formatCurrency(Math.max(0, left))} left`
            : enforced
              ? 'Collected before this year'
              : 'Listed before this year'}
        </p>
      </header>

      {blocked && (
        <p className="border-b border-destructive/30 bg-destructive-subtle/20 px-4 py-2.5 text-sm">
          {blocked}
        </p>
      )}

      {years.map((year) => (
        <div key={year.sessionId} className="border-t border-border first:border-t-0">
          <div className="flex flex-wrap items-baseline gap-x-2 bg-muted/40 px-4 py-1.5">
            <span className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
              {year.sessionName}
            </span>
            {year.fine > 0 && (
              <span className="text-[0.7rem] text-muted-foreground">
                {/* Said out loud, because a frozen penalty is the one figure on
                    this screen that will NOT be different tomorrow, and a
                    parent asking "will it go up if I wait" deserves the
                    school's actual answer. */}
                includes {formatCurrency(year.fine)} late fee, frozen at{' '}
                {year.endsOn ? formatDate(year.endsOn) : 'the year’s close'}
              </span>
            )}
            <span className="ml-auto text-xs font-medium tabular-nums">
              {formatCurrency(year.total)}
            </span>
          </div>

          <ul className="divide-y divide-border">
            {year.lines.map((line) => {
              const row = rows[line.key];
              const fine = Math.min(money(row?.fine ?? '0'), line.fine);

              return (
                <li
                  key={line.key}
                  className={cn(
                    'flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm transition-colors',
                    row?.selected ? 'bg-primary/[0.06]' : 'hover:bg-accent/30',
                  )}
                >
                  <Checkbox
                    checked={row?.selected ?? false}
                    onCheckedChange={(next) => setRow(line.key, { selected: next === true })}
                    aria-label={`Pay ${year.sessionName} ${line.head} ${line.installment}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{line.head}</span>
                    <span className="block text-xs text-muted-foreground">
                      {line.installment}
                      {line.dueOn && ` · was due ${formatDate(line.dueOn)}`}
                    </span>
                  </span>

                  {line.fine > 0 && (
                    <span className="flex items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">Fine</span>
                      <NumberBox
                        value={row?.fine ?? '0'}
                        max={line.fine}
                        disabled={!row?.selected}
                        onChange={(value) => setRow(line.key, { fine: value })}
                        label={`Fine collected on ${year.sessionName} ${line.head} ${line.installment}`}
                      />
                    </span>
                  )}

                  <span className="w-24 text-right font-medium tabular-nums">
                    {formatCurrency(line.due + fine)}
                  </span>

                  <NumberBox
                    value={row?.paying ?? '0'}
                    max={line.due}
                    disabled={!row?.selected}
                    onChange={(value) => setRow(line.key, { paying: value })}
                    label={`Paying now against ${year.sessionName} ${line.head} ${line.installment}`}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {notRead > 0 && (
        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
          {notRead} older {notRead === 1 ? 'year is' : 'years are'} not shown here. The counter
          reads six years back; anything before that is settled from the student’s own fee card.
        </p>
      )}
    </section>
  );
}

/**
 * The running total, the date, and the button that takes the money.
 *
 * Beside the table rather than under it, and sticky, because these are the
 * three things a clerk checks between every tick — and a total that scrolls off
 * a fourteen-line bill is a total nobody reads until the end.
 */
function PaymentSummary({
  today,
  paidOn,
  lines,
  fee,
  fine,
  grand,
  arrears = 0,
  openTotal = 0,
  dueToday = 0,
  student,
  children,
}: {
  today: string;
  /** The day the money arrived — today unless the clerk moved it back (0277). */
  paidOn: string;
  lines: number;
  fee: number;
  fine: number;
  grand: number;
  /**
   * How much of this payment is going to years that have closed (0275).
   *
   * Stated in the running total rather than left to be inferred from the ticks:
   * "₹9,000" and "₹9,000, of which ₹4,300 is last year" are different things to
   * say to a parent, and the clerk is the one saying them.
   */
  arrears?: number;
  /**
   * Everything this card has open, for the share line under the total.
   *
   * "₹15,800" is a figure; "₹15,800 — the whole of what is open" and "₹5,000 of
   * ₹15,800 open" are answers. The clerk is asked which of the two it is on
   * nearly every part payment, and until now they worked it out by scrolling
   * back to the student card and subtracting.
   */
  openTotal?: number;
  /**
   * What has fallen due and stayed open, on one rule under the total.
   *
   * ── Why it is a line here and not a card above ─────────────────────────
   * It was its own panel at the top of this column, with its own rim, its own
   * tinted icon and a link out — directly under a student card stating the
   * same figure at heading size two hundred pixels higher. One number, twice,
   * in one screenful. The rail's copy is the one worth keeping (the rail is
   * sticky; the student card scrolls away on a fourteen-line bill), so the
   * card became the rule it always was: "owed" sitting against "collecting",
   * which is the comparison the clerk is actually making.
   */
  dueToday?: number;
  student: string;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      {/* ── The figure, on the screen's only filled ground ──────────────────
          Everything else on this counter is ink on white. This one panel is
          reversed out in the primary, and that is the whole of its job: on a
          screen of eleven surfaces the clerk must never have to look for the
          number the screen exists to produce, and a filled card is found
          before it is read. It is also the only place a filled card is legal
          here — a second one and neither would mean anything. */}
      <div className="bg-primary px-5 pt-4 pb-5 text-primary-foreground">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[0.65rem] font-semibold tracking-[0.11em] uppercase opacity-80">
              Collecting now
            </p>
            <p className="mt-2 text-[2.25rem] leading-none font-semibold tracking-tight tabular-nums">
              {formatCurrency(grand)}
            </p>
            <p className="mt-2 text-xs opacity-80">
              {lines === 0 ? 'Nothing selected' : `${lines} line${lines === 1 ? '' : 's'} · ${student}`}
            </p>
          </div>

          {/* Only once there is something to collect. A tick over ₹0.00 would
              be the panel congratulating the clerk on an empty selection. */}
          {grand > 0 && (
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-foreground/15"
              aria-hidden
            >
              <CircleCheckBig className="size-5" />
            </span>
          )}
        </div>
      </div>

      {/* Owed, against collecting — the two figures compared, one rule apart. */}
      <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-2">
        <span className="text-xs text-muted-foreground">Due till today</span>
        <span
          className={cn(
            'text-sm font-semibold tabular-nums',
            dueToday > 0 ? 'text-warning-strong' : 'text-muted-foreground',
          )}
        >
          {formatCurrency(dueToday)}
        </span>
      </div>

      <div className="space-y-3 px-4 py-4">

        {/* ── How much of the bill this is ──────────────────────────────────
            A bar, because the question it answers is a proportion and a
            proportion is the one thing a figure is bad at. It is never the
            authority on anything — every rupee is stated in words above and
            below it — which is what makes it safe to draw on a money screen:
            it says "most of it" at a glance and defers to the numbers for
            "how much".

            Absent when there is nothing to be a share OF, and when the payment
            is the whole of it: a full bar under "the whole of what is open" is
            a picture of a sentence. */}
        {openTotal > 0 && grand > 0 && grand < openTotal && (
          <div>
            <div
              className="h-1.5 overflow-hidden rounded-full bg-muted"
              role="presentation"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-200"
                style={{ width: `${Math.min(100, (grand / openTotal) * 100)}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              of {formatCurrency(openTotal)} open
            </p>
          </div>
        )}

        {openTotal > 0 && grand >= openTotal && (
          <p className="flex items-start gap-1.5 rounded-md bg-success-subtle/50 px-3 py-2 text-xs text-success-strong">
            <CircleCheckBig className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Clears everything open on this card.
          </p>
        )}

        <dl className="space-y-1.5 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Fee</dt>
            <dd className="tabular-nums">{formatCurrency(fee)}</dd>
          </div>
          {arrears > 0 && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Of that, arrears</dt>
              <dd className="tabular-nums text-warning-strong">{formatCurrency(arrears)}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Late fee</dt>
            <dd className={cn('tabular-nums', fine > 0 && 'text-warning-strong')}>
              {formatCurrency(fine)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border pt-1.5 font-semibold">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatCurrency(grand)}</dd>
          </div>
        </dl>

        {/* The date the receipt will carry, spelt out — with the weekday,
            because "Tue, 01 Sep 2026" is what a clerk checks against the day
            book they are writing in. It is tinted when it has been moved: a
            back-dated receipt is an ordinary thing to write and an easy thing
            to write by accident, and this is the last place it can be caught
            before the number is issued. */}
        <div
          className={cn(
            'flex items-start gap-2 rounded-md px-3 py-2 text-xs',
            paidOn === today ? 'bg-muted/50' : 'bg-warning-subtle text-warning-strong',
          )}
        >
          <CalendarDays
            className={cn(
              'mt-0.5 size-3.5 shrink-0',
              paidOn === today ? 'text-muted-foreground' : 'text-warning-strong',
            )}
            aria-hidden
          />
          <span>
            <span className={paidOn === today ? 'text-muted-foreground' : undefined}>
              Payment date{' '}
            </span>
            <strong className="font-medium">{formatDate(paidOn, 'EEE, dd MMM yyyy')}</strong>
            <span className={cn('block', paidOn === today && 'text-muted-foreground')}>
              {paidOn === today ? 'Today · change on step 2' : 'Back-dated — entry stamped today'}
            </span>
          </span>
        </div>

        <div className="space-y-1.5 pt-1">{children}</div>
      </div>
    </section>
  );
}

/**
 * What the payment settles, listed where the mode is being chosen.
 *
 * ── Why it folds ───────────────────────────────────────────────────────────
 * This is a re-statement, not a decision: the clerk ticked these lines on the
 * previous step and the running total beside them has not moved. On a quarterly
 * bill it is thirteen rows — six hundred pixels of already-answered question
 * standing between the mode tiles and the bottom of the screen — and on a bill
 * of three it is a useful glance. So it opens at three and folds at seven, and
 * the fold still says how many and how much, which is the check somebody
 * actually performs here.
 */
const CHOSEN_FOLD_AT = 7;

function ChosenLines({
  items,
  feeFor,
}: {
  items: {
    key: string;
    head: string;
    installment: string;
    colour: keyof typeof FEE_SWATCH;
    tag: string;
    paying: number;
    fine: number;
  }[];
  feeFor: string;
}) {
  const [open, setOpen] = useState(items.length < CHOSEN_FOLD_AT);

  if (items.length === 0) return null;

  const total = items.reduce((sum, item) => sum + item.paying + item.fine, 0);

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <Crown tone="sky" />
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 border-b border-border px-4 py-3 text-left transition-colors hover:bg-accent/40"
      >
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg',
            TONES.sky.chip,
          )}
          aria-hidden
        >
          <ListChecks className="size-4" />
        </span>
        <span className="text-sm font-semibold">What this receipt settles</span>
        <Badge variant="secondary" className="ml-auto">
          {items.length} {items.length === 1 ? 'line' : 'lines'} · {formatCurrency(total)}
        </Badge>
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>

      {open && (
      <ul className="divide-y divide-border">
        {items.map((item) => (
          <li key={item.key} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full text-[0.6rem] font-semibold text-white',
                FEE_SWATCH[item.colour],
              )}
              aria-hidden
            >
              {item.tag}
            </span>
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium">{item.head}</span>
              <span className="text-muted-foreground"> · {item.installment}</span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              {formatCurrency(item.paying)}
              {item.fine > 0 && (
                <span className="block text-[0.7rem] text-warning-strong">
                  + {formatCurrency(item.fine)} fine
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      )}

      <p className="border-t border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
        The receipt will read “{feeFor}”.
      </p>
    </section>
  );
}

/**
 * Screen four — the money is in, and the paper it produces.
 *
 * ── Why the receipt is offered three ways ──────────────────────────────────
 * Print is the counter's own act. Download is the one a school asks for the
 * moment a parent is not standing there: a file to attach to an email or a
 * WhatsApp, which "print to PDF" only gets you if the person at the counter
 * knows to pick that from the print sheet. Preview is what makes either safe to
 * press — a receipt with a blank field on it is worth seeing before it is
 * handed over, not after.
 *
 * The saved file is standalone HTML rather than a PDF for the reason
 * `print-frame` gives: there is no renderer on the server, and every browser
 * already turns this into a PDF from the print sheet.
 */
function ReceiptDone({
  data,
  result,
  paidOn,
  today,
  mode,
  reference,
  lines,
  backHref,
}: {
  data: CounterData;
  result: {
    receiptNo: string | null;
    amount: number;
    html: string | null;
    title: string;
    /** How it arrived, when it arrived in parts (0317). Null on nearly all. */
    split: string | null;
  };
  /** The day the money arrived — what the receipt itself is dated (0277). */
  paidOn: string;
  today: string;
  mode: PaymentMode;
  reference: string;
  lines: number;
  /** Back to the roll this payment came from — see the workspace's own prop. */
  backHref: string;
}) {
  /**
   * The rendered receipt, ready to be shown, printed or saved.
   *
   * This used to strip a self-printing script out of the markup by hand: the
   * builders ended every receipt with `window.print()`, which is right for a
   * window opened solely to print and wrong everywhere else — a preview that
   * opens the print dialog on load is a preview nobody can read, and a saved
   * file that does it is a file nobody can open twice. The builders take
   * `autoPrint` now and default it off, so the markup arrives inert and
   * printing is triggered deliberately, through the hidden frame.
   */
  const paper = result.html;
  const fileName = documentFileName(
    `${result.title}${result.receiptNo ? '' : ` ${data.student.name}`}`,
  );

  /*
   * Open the PDF engine the moment this panel appears.
   *
   * Money has just been taken and the receipt is already rendered — `paper` is
   * the markup, so Download here is one POST with no server action in front of
   * it to hide behind. Without a warm-up the clerk's press pays the whole of
   * the Chromium launch nakedly, and this is the screen a counter is on all
   * day, so it is usually the first download the server process ever serves.
   *
   * Gated on `paper` rather than fired on mount: a clerk without the grant to
   * print receipts sees a sentence here instead of the two buttons, and
   * launching a browser for them would be a Chromium nobody can ask for.
   */
  useEffect(() => {
    if (paper) warmPdfRenderer();
  }, [paper]);

  return (
    <>
      <section className="overflow-hidden rounded-lg border border-success/40 bg-card">
        <div className="flex flex-wrap items-start gap-4 bg-success-subtle/40 p-5">
          <CircleCheckBig className="mt-0.5 size-6 shrink-0 text-success-strong" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-success-strong">Payment recorded</h2>
            <p className="mt-1 text-sm">
              <strong className="tabular-nums">{formatCurrency(result.amount)}</strong> collected
              from {data.student.name}
              {lines > 0 && ` against ${lines} line${lines === 1 ? '' : 's'}`}.
            </p>
          </div>
          {result.receiptNo && (
            <p className="rounded-md bg-success px-3 py-1.5 font-mono text-sm font-medium text-success-foreground">
              Receipt No. {result.receiptNo}
            </p>
          )}
        </div>

        <dl className="grid gap-px border-t border-border bg-border sm:grid-cols-4 2xl:grid-fill-4">
          {[
            { label: 'Amount', value: formatCurrency(result.amount) },
            {
              label: paidOn === today ? 'Date' : 'Paid on',
              value: formatDate(paidOn, 'EEE, dd MMM yyyy'),
            },
            { label: 'Mode', value: MODE_LABELS[mode] },
            { label: 'Reference', value: reference || '—' },
          ].map((fact) => (
            <div key={fact.label} className="bg-card px-4 py-3">
              <dt className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
                {fact.label}
              </dt>
              <dd className="mt-0.5 text-sm font-medium tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>

        {/* How it arrived, in full, under the four facts (0317).
            The Mode cell above can only ever hold one word, and on a split that
            word is the largest part — true, and not the whole truth. This is
            the sentence the clerk reads back to the parent, and it is the same
            breakdown the receipt itself prints. */}
        {result.split && (
          <p className="flex items-start gap-2 border-t border-border bg-surface/50 px-4 py-3 text-sm">
            <SplitIcon className="mt-0.5 size-4 shrink-0 text-violet-500" aria-hidden />
            <span>
              <span className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
                Paid in parts
              </span>
              <span className="mt-0.5 block font-medium tabular-nums">{result.split}</span>
            </span>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-4">
          {paper ? (
            <>
              <Button size="sm" onClick={() => printHtml(paper)}>
                <Printer className="size-4" aria-hidden />
                Print receipt
              </Button>
              <Button
                size="sm"
                variant="outline"
                onPointerEnter={warmPdfRenderer}
                onFocus={warmPdfRenderer}
                onClick={() => {
                  void downloadPdf(paper, fileName).then((saved) => {
                    if (saved) toast.success(`Saved ${fileName}.`);
                  });
                }}
              >
                <Download className="size-4" aria-hidden />
                Download
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              The payment is recorded. You do not have permission to print receipts, so somebody
              with that grant will need to hand one over.
            </p>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="ghost">
              <Link href={`/students/${data.student.id}/fees`}>
                Fee card
                <ExternalLink className="size-4" aria-hidden />
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={backHref}>Collect another fee</Link>
            </Button>
          </div>
        </div>
      </section>

      {paper && (
        <section className="overflow-hidden rounded-lg border border-border">
          <h2 className="border-b border-border bg-surface px-4 py-2.5 text-[0.65rem] font-semibold tracking-[0.11em] text-surface-foreground uppercase">
            Receipt preview
          </h2>
          <iframe title="Fee receipt" className="h-[36rem] w-full bg-white" srcDoc={paper} />
        </section>
      )}
    </>
  );
}

/**
 * A number the clerk types.
 *
 * `inputMode="decimal"` rather than `type="number"`: a number input on a laptop
 * has a scroll wheel that silently changes an amount when the page is scrolled
 * past it, which is not a property money should have.
 */
function NumberBox({
  value,
  max,
  disabled,
  onChange,
  label,
}: {
  value: string;
  max: number;
  disabled?: boolean;
  onChange: (value: string) => void;
  label: string;
}) {
  const over = money(value) > max;
  return (
    <input
      value={value}
      inputMode="decimal"
      disabled={disabled}
      aria-label={label}
      aria-invalid={over}
      /* The ceiling, in the cell. There is no room here for a message under the
         box — this is one of eight columns on a bill — so the cap is carried on
         the control itself, where a hover or a screen reader finds it, and the
         sentence version is the band above the table. Both come off the same
         `max`, so they cannot disagree. */
      title={
        over
          ? `More than this line owes — at most ${formatCurrency(max)}.`
          : `At most ${formatCurrency(max)}`
      }
      onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, ''))}
      className={cn(
        'h-8 w-24 rounded-md border bg-background px-2 text-right text-sm tabular-nums',
        /* A red border alone is invisible to anybody who cannot see red, and
           this is the one control on the screen where being wrong matters. The
           tinted fill and the ring carry the same signal without the hue. */
        over
          ? 'border-destructive bg-destructive-subtle/40 text-destructive ring-2 ring-destructive/30'
          : 'border-input',
        disabled && 'opacity-40',
      )}
    />
  );
}

/**
 * Who is paying, what they owe today, and the money already on account.
 *
 * ── Why one figure is bigger than the other seven ───────────────────────────
 * The band under the name was eight tiles of equal weight — payable, paid,
 * till-date due, annual due, fee amount, concession, fine, unallocated — and a
 * clerk with a parent at the window is asking exactly one of them: what is owed
 * right now. The other seven answer "why is it that figure", which is the
 * follow-up and not the question, so one is a heading and the rest are a line
 * of small print with a drawer behind it.
 *
 * It was also 130px of screen nobody had asked for. The eight-tile band put the
 * fee table's first row at y=916 on a 900px counter monitor — every payment
 * began by scrolling past figures, before a single line could be ticked.
 *
 * ── Why the wallet is a row of this card and not a card of its own ──────────
 * What the school is already holding for this family is a fact about the family
 * — the same kind of fact as what they owe — and it was a full-width card above
 * the name, which on the ordinary student spent the most valuable band on the
 * screen saying "Nothing held on account". As the last row of this card the
 * offer is exactly as findable and costs a rule instead of a panel.
 *
 * ── Why steps two and three get the name and nothing else ───────────────────
 * `compact`. Once the lines are chosen, the identity is a check and not a
 * briefing, and the figures are worse than redundant on the receipt step: they
 * are the card as it stood BEFORE the money went in, so a receipt screen was
 * quoting a due that had just been settled.
 */
function StudentStrip({
  data,
  years,
  compact = false,
  mapping,
  wallet,
}: {
  data: CounterData;
  years: CounterYear[];
  /** Steps two and three: the name, the class, and no figures. */
  compact?: boolean;
  /**
   * What the child is charged on, as this card's own last band (see the note
   * on `flush` in `counter-mapping.tsx`). It used to be a card of its own
   * directly underneath, which put a second rim and a second shadow around the
   * third answer to the one question this card asks.
   */
  mapping?: React.ReactNode;
  /** The family's balance, rendered as this card's last row. */
  wallet?: React.ReactNode;
}) {
  const { student, figures } = data;
  const [openAccount, setOpenAccount] = useState(false);
  const classSection = [student.className, student.section].filter(Boolean).join(' - ');

  /* The card's tone is the answer to the question it exists to ask. Amber while
     something has fallen due and stayed open, emerald once nothing has — so a
     clerk knows which kind of conversation this is before reading a figure. */
  const tone: Tone = figures.tillDateDue > 0 ? 'amber' : 'emerald';
  const paint = TONES[tone];

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <Crown tone={tone} />

      <div
        className={cn(
          'flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br to-transparent px-4 py-4',
          compact ? 'from-transparent' : paint.wash,
        )}
      >
        <Avatar className="size-12 ring-2 ring-card ring-offset-2 ring-offset-border">
          {student.photoUrl && <AvatarImage src={student.photoUrl} alt="" />}
          <AvatarFallback>{initials(student.name)}</AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-xl leading-tight font-semibold tracking-tight">
              {student.name}
            </h2>
            {student.status !== 'active' && (
              <Badge variant="warning" className="capitalize">
                {student.status}
              </Badge>
            )}
          </div>
          {/* Four facts on one line rather than four stacked lines: they are
              read together — the clerk checks the face, the admission number
              and the class before taking a rupee. */}
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
            <span>
              Adm. No. <strong className="font-medium text-foreground">{student.admissionNo ?? '—'}</strong>
            </span>
            <span>
              Class <strong className="font-medium text-foreground">{classSection || '—'}</strong>
            </span>
            <span>
              Category{' '}
              <strong className="font-medium text-foreground">
                {student.categoryName ?? 'not allocated'}
              </strong>
            </span>
            {/*
              The session is the picker when there is more than one to pick, and
              plain text otherwise. Beside the class and the admission number
              because it is the fourth fact a clerk checks before taking a rupee
              — and because a year control anywhere near the page's top-right
              would read as the app-wide one, which this deliberately is not.
            */}
            {years.length > 1 ? (
              <span className="flex items-center gap-1.5">
                Session
                <CounterYearSwitch years={years} />
              </span>
            ) : (
              student.sessionName && (
                <span>
                  Session{' '}
                  <strong className="font-medium text-foreground">{student.sessionName}</strong>
                </span>
              )
            )}
          </div>
        </div>

        {/* ── The question the window is actually asking ─────────────────
            One figure, at heading size, on the right of the name it belongs
            to. `tillDateDue` and not a sum of it and the fine: adding the two
            would invent a figure that appears nowhere else on the screen and
            disagrees with the table’s own To pay column. The fine is said
            underneath, in its own words, because waiving it is a decision the
            clerk may take a line at a time below. */}
        {!compact && (
          <div
            className={cn(
              'shrink-0 rounded-xl border-2 bg-card/70 px-4 py-2.5 text-right',
              paint.edge,
            )}
          >
            <p className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
              Due till today
            </p>
            <p
              className={cn(
                'mt-1 text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums',
                paint.ink,
              )}
            >
              {formatCurrency(figures.tillDateDue)}
            </p>
            {/* Three words, not a sentence. The caption under a figure is
                read at a glance beside the figure it qualifies; a clause was
                being skipped by everybody and cost the tile a line. */}
            <p className="mt-1.5 text-[0.7rem] leading-snug text-muted-foreground">
              {figures.fineDue > 0
                ? `+ ${formatCurrency(figures.fineDue)} late fee`
                : figures.tillDateDue > 0
                  ? 'Overdue and open'
                  : 'Nothing overdue'}
            </p>
          </div>
        )}

        <Button asChild variant="outline" size="sm">
          <Link href={`/students/${student.id}/fees`}>
            Full fee card
            <ExternalLink className="size-4" aria-hidden />
          </Link>
        </Button>
      </div>

      {/* ── The year, in one line ─────────────────────────────────────────
          What the year costs, what has come in, and what is left — the three
          figures a parent asks for after the first one, on a single rule
          instead of three tiles. Everything that explains HOW those three were
          arrived at is behind the disclosure, because it is read once a month,
          not once a payment.

          Each label lost its qualifier ("Payable this year", "Still open"): the
          rule belongs to a card that has already named the session two lines
          above, and a one-word caption under a figure is read where a
          three-word one is skipped. */}
      {!compact && (
        <>
          <div
            className={cn(
              'flex flex-wrap items-center gap-x-6 gap-y-1.5 border-t border-border bg-gradient-to-r to-transparent px-4 py-2.5',
              paint.wash,
            )}
          >
            <Inline label="Fees charged" value={figures.payable} />
            <Inline label="Fees paid" value={figures.paid} tone="success" />
            <Inline label="Fees due" value={figures.annualDue} />

            <button
              type="button"
              onClick={() => setOpenAccount((current) => !current)}
              aria-expanded={openAccount}
              className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              Breakdown
              <ChevronDown
                className={cn('size-3.5 transition-transform', openAccount && 'rotate-180')}
                aria-hidden
              />
            </button>
          </div>

          {openAccount && (
            <dl className="grid gap-px border-t border-border bg-border sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
              <Figure label="Fee amount" value={figures.feeAmount} hint="Before concession" />
              <Figure
                label="Concession"
                value={figures.concession}
                hint="Approved grants reaching this child"
              />
              <Figure
                label="Fine due"
                value={figures.fineDue}
                tone={figures.fineDue > 0 ? 'warning' : undefined}
                hint="As it stands today"
              />
              {figures.tax > 0 ? (
                <Figure label="Tax" value={figures.tax} hint="Already inside the payable" />
              ) : (
                /* The sentence that used to sit alone under the fee table, a
                   thousand pixels from the figure it explains. It belongs to
                   this number and nowhere else. */
                <Figure
                  label="Unallocated receipts"
                  value={data.unattributed}
                  hint="Received, but matched to no instalment. It reduces the balance without closing any line"
                />
              )}
            </dl>
          )}
        </>
      )}

      {student.status !== 'active' && (
        <p className="border-t border-border bg-warning-subtle/40 px-4 py-2.5 text-xs">
          This student is <strong>{student.status}</strong>. Whether arrears may be taken is set
          under Settings → Fee Collection.
        </p>
      )}

      {/* Bare, both of them, and the rule is each panel's own: the wallet
          returns null on the school that takes no deposits for a family that
          has left none, and a wrapper holding the border would leave a stray
          hairline under the card. */}
      {!compact && mapping}
      {wallet}
    </section>
  );
}

/** One figure of the year, said on a rule rather than given a tile. */
function Inline({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: 'success';
}) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-[0.65rem] font-medium tracking-[0.09em] text-muted-foreground uppercase">
        {label}
      </span>
      <strong
        className={cn(
          'text-sm font-semibold tabular-nums',
          tone === 'success' && value > 0 ? 'text-success-strong' : 'text-foreground',
        )}
      >
        {formatCurrency(value)}
      </strong>
    </span>
  );
}

function Figure({
  label,
  value,
  tone,
  strong,
  hint,
}: {
  label: string;
  value: number;
  tone?: 'success' | 'warning';
  strong?: boolean;
  hint?: string;
}) {
  return (
    <div className="bg-card px-4 py-3">
      <dt className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
        {label}
      </dt>
      <dd
        className={cn(
          'mt-0.5 tabular-nums',
          strong ? 'text-xl font-semibold' : 'text-base font-medium',
          tone === 'success' && 'text-success-strong',
          tone === 'warning' && value > 0 && 'text-warning-strong',
        )}
      >
        {formatCurrency(value)}
      </dd>
      {hint && <p className="mt-0.5 text-[0.7rem] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * How this payment arrived, part by part (0317).
 *
 * ── Why the parts are rows and not a second mode grid ──────────────────────
 * The grid above answers one question — "which one of these was it" — and it is
 * eight tiles because eight tiles can be scanned. This answers a different
 * question, "how much of it came each way", and every part carries a figure, a
 * mode, and whatever that mode's instrument needs. That is a row: a table of
 * amounts against modes is the shape a clerk already reads at the top of this
 * screen, and it is the shape the receipt will print.
 *
 * ── Why the remainder is a chip and not an error ───────────────────────────
 * "₹8,000 still unaccounted for" is not a mistake while the clerk is still
 * typing the second part — it is the state of the job, and it is the figure
 * they are working towards. It reads as progress until Confirm is pressed, and
 * the Rest button beside each row is what turns it into zero without arithmetic
 * at a window with a parent waiting. The refusal, when it comes, comes from the
 * same function the server runs and says the same sentence.
 *
 * ── Why each part gets its own instrument fields ───────────────────────────
 * Because a payment that is half cash and half cheque has exactly ONE cheque
 * number, and it belongs to the cheque. Asking for it at the receipt level —
 * which is what a single "Reference number" box would do — would put a cheque
 * number on a receipt filed as an online transfer half the time, which is the
 * confusion 0278 exists to have ended.
 */
function SplitParts({
  legs,
  rules,
  banks,
  total,
  unaccounted,
  paidOn,
  errors,
  filedAs,
  stale,
  disabled,
  onChange,
  onAdd,
  onRemove,
  onFillRest,
}: {
  legs: TenderDraft[];
  rules: CollectionRules;
  banks: { id: string; name: string }[];
  /** What the receipt will be written for — the lines, plus anything held. */
  total: number;
  /** What the parts have not covered yet. Negative means they overshoot. */
  unaccounted: number;
  paidOn: string;
  errors: TenderErrors;
  /** The mode the receipt itself will be filed under — the largest part. */
  filedAs: PaymentMode;
  stale: { index: number; days: number }[];
  disabled: boolean;
  onChange: (key: string, patch: Partial<TenderDraft>) => void;
  onAdd: () => void;
  onRemove: (key: string) => void;
  onFillRest: (key: string) => void;
}) {
  const settled = Math.abs(unaccounted) < 0.005;
  /*
   * Nothing wrong with any individual part. Kept apart from `settled`, because
   * the two can disagree the moment the panel opens: part 1 holds the whole
   * figure and part 2 holds nothing, so the arithmetic already balances while
   * the payment is plainly not described yet. Saying "the parts add up" in
   * green over a part that is still empty is the screen contradicting itself.
   */
  const clean = Object.keys(errors.legs).length === 0;

  return (
    <div className="space-y-3 p-4">
      {/* What this panel is for, said once. A clerk meeting it for the first
          time is holding notes in one hand and a phone showing a transfer in
          the other, and the sentence they need is what to do next. */}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {`Say how much of the ${formatCurrency(total)} arrived each way. The parts have to add up to the receipt exactly — the whole payment is one receipt with one number.`}
      </p>

      <div className="space-y-2">
        {legs.map((leg, index) => {
          const error = errors.legs[index];
          const staleDays = stale.find((item) => item.index === index)?.days ?? null;
          const spec = MODE_SPECS[leg.mode];
          /*
           * A part with no figure in it yet is not a mistake, it is a field
           * nobody has reached. It still holds Confirm shut — the summary panel
           * says so, beside the button — but painting a freshly added row red
           * before the clerk has typed into it is the screen telling them off
           * for its own initial state.
           */
          const untouched = leg.amount.trim() === '';
          const flagged = Boolean(error) && !untouched;

          return (
            <div
              key={leg.key}
              className={cn(
                'rounded-lg border p-3',
                flagged ? 'border-destructive bg-destructive/5' : 'border-border bg-surface/40',
              )}
            >
              <div className="flex flex-wrap items-end gap-2">
                {/* The ordinal, so the sentences this panel and the server
                    write — "already on part 2 of this payment" — point at a
                    row the clerk can see. */}
                <span className="flex size-6 shrink-0 items-center justify-center self-center rounded-full bg-violet-500 text-xs font-semibold text-white">
                  {index + 1}
                </span>

                <div className="min-w-[9rem] flex-1 space-y-1.5">
                  <Label htmlFor={`part-mode-${leg.key}`} className="text-xs">
                    How
                  </Label>
                  <Select
                    value={leg.mode}
                    onValueChange={(value) => onChange(leg.key, { mode: value as CollectableMode })}
                    disabled={disabled}
                  >
                    <SelectTrigger id={`part-mode-${leg.key}`} className="w-full">
                      {/* The label as children, not as a placeholder — the
                          trigger renders blank otherwise, app-wide. */}
                      <SelectValue placeholder="Mode">{MODE_LABELS[leg.mode]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {rules.modes.map((option) => (
                        <SelectItem key={option} value={option}>
                          {MODE_LABELS[option]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="w-32 space-y-1.5">
                  <Label htmlFor={`part-amount-${leg.key}`} className="text-xs">
                    How much
                  </Label>
                  <input
                    id={`part-amount-${leg.key}`}
                    inputMode="decimal"
                    value={leg.amount}
                    placeholder="0.00"
                    disabled={disabled}
                    aria-invalid={flagged}
                    onChange={(event) => onChange(leg.key, { amount: event.target.value })}
                    className={cn(
                      'h-9 w-full rounded-md border bg-background px-3 text-sm tabular-nums',
                      flagged ? 'border-destructive' : 'border-input',
                    )}
                  />
                </div>

                {/* Everything not yet accounted for, onto this row. The whole
                    reason a clerk can take a split without doing arithmetic in
                    their head while a parent watches. */}
                {(!settled || untouched) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-9"
                    disabled={disabled}
                    onClick={() => onFillRest(leg.key)}
                  >
                    Rest
                  </Button>
                )}

                {/* Two parts is the fewest a split can have, so the second
                    cannot be removed down to one — the toggle above is how a
                    clerk goes back to a single mode. */}
                {legs.length > MIN_TENDERS && (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-9 text-muted-foreground hover:text-destructive"
                    disabled={disabled}
                    onClick={() => onRemove(leg.key)}
                    aria-label={`Remove part ${index + 1}`}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </div>

              {/* What THIS part's mode asks for, from the same table the
                  single-mode fields are drawn from (0278) — so a cheque part is
                  asked for a cheque number in those words and a cash part is
                  asked for nothing at all. */}
              {(spec.fields.length > 0 || banks.length > 1) && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {spec.fields.map((field) => {
                    const value =
                      field.key === 'reference'
                        ? leg.reference
                        : field.key === 'instrument_date'
                          ? leg.instrumentDate
                          : leg.instrumentBank;

                    return (
                      <div key={field.key} className="space-y-1">
                        <Label
                          htmlFor={`part-${field.key}-${leg.key}`}
                          className="text-xs text-muted-foreground"
                        >
                          {field.label}
                          {field.key === 'reference' &&
                            legReferenceRequired(leg.mode, rules) && (
                              <span className="text-destructive"> *</span>
                            )}
                        </Label>
                        <input
                          id={`part-${field.key}-${leg.key}`}
                          type={field.key === 'instrument_date' ? 'date' : 'text'}
                          value={value}
                          placeholder={field.placeholder}
                          // A part's instrument cannot be dated after the day
                          // the money was taken, for the receipt's own reason.
                          max={field.key === 'instrument_date' ? paidOn : undefined}
                          maxLength={field.key === 'instrument_date' ? undefined : 80}
                          disabled={disabled}
                          onChange={(event) =>
                            onChange(leg.key, {
                              [field.key === 'reference'
                                ? 'reference'
                                : field.key === 'instrument_date'
                                  ? 'instrumentDate'
                                  : 'instrumentBank']: event.target.value,
                            })
                          }
                          className={cn(
                            'h-9 w-full rounded-md border border-input bg-background px-3 text-sm',
                            field.key === 'instrument_date' && 'tabular-nums',
                          )}
                        />
                      </div>
                    );
                  })}

                  {/* Where THIS part landed — offered only where there is a
                      choice to make. A school with one account has nothing to
                      say here, and the receipt's own account already says it. */}
                  {banks.length > 1 && leg.mode !== 'cash' && (
                    <div className="space-y-1">
                      <Label
                        htmlFor={`part-bank-${leg.key}`}
                        className="text-xs text-muted-foreground"
                      >
                        Deposited into
                      </Label>
                      <Select
                        value={leg.bankAccountId || 'receipt'}
                        onValueChange={(value) =>
                          onChange(leg.key, { bankAccountId: value === 'receipt' ? '' : value })
                        }
                        disabled={disabled}
                      >
                        <SelectTrigger id={`part-bank-${leg.key}`} className="w-full">
                          <SelectValue placeholder="Which account">
                            {banks.find((bank) => bank.id === leg.bankAccountId)?.name ??
                              'Same as the receipt'}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="receipt">Same as the receipt</SelectItem>
                          {banks.map((bank) => (
                            <SelectItem key={bank.id} value={bank.id}>
                              {bank.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              )}

              {error && (
                <p
                  className={cn(
                    'mt-2 flex items-start gap-1 text-xs',
                    flagged ? 'text-destructive' : 'text-muted-foreground',
                  )}
                >
                  <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                  {error}
                </p>
              )}

              {staleDays !== null && (
                <p className="mt-2 flex items-start gap-1.5 text-xs text-warning-strong">
                  <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                  {`This cheque is ${staleDays} days old. A bank will normally refuse one over three months.`}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onAdd}
          disabled={disabled || legs.length >= MAX_TENDERS}
        >
          <Plus className="size-4" aria-hidden />
          Another part
        </Button>

        {/* The running arithmetic, where the parts are. Not an error while it
            is still being typed — see the note above the component. */}
        <p
          className={cn(
            'text-xs tabular-nums',
            settled && clean
              ? 'text-success-strong'
              : unaccounted < 0
                ? 'text-destructive'
                : 'text-muted-foreground',
          )}
        >
          {settled
            ? clean
              ? `The parts add up to ${formatCurrency(total)}. This receipt will be filed as ${MODE_LABELS[filedAs].toLowerCase()}.`
              : // Balanced, but a part is still blank or wrong. Says what is
                // left to do rather than congratulating the arithmetic.
                'Finish every part below — each one needs a figure.'
            : unaccounted > 0
              ? `${formatCurrency(unaccounted)} of ${formatCurrency(total)} still unaccounted for.`
              : `${formatCurrency(Math.abs(unaccounted))} more than this receipt is for.`}
        </p>
      </div>

      {errors.split && (
        <p className="flex items-start gap-1 text-xs text-destructive">
          <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
          {errors.split}
        </p>
      )}
    </div>
  );
}

/**
 * The counter's three steps, as tabs on one page.
 *
 * ── Why tabs and not a wizard ──────────────────────────────────────────────
 * It WAS a wizard: pick the lines, press Proceed, choose a mode, press Confirm,
 * and only then find out where you were. Three screens that looked like three
 * pages, with nothing on any of them saying how many there were or which one
 * you were on — so a clerk who wanted to check a figure had to go backwards
 * through a form and hope the way forward was still there.
 *
 * They are the same three steps. Saying so out loud costs one strip and buys
 * the two things the wizard never had: you can see the whole shape of the job
 * before starting it, and you can move around inside it. Ticking a line and
 * choosing a mode are not a sequence a school should be marched through, and
 * the one genuine ordering — nothing may be confirmed twice — is enforced by
 * disabling what is not available rather than by hiding where you are.
 *
 * ── Why each tab carries its own figure ────────────────────────────────────
 * A tab that says only "Payment" makes you open it to find out what is on it.
 * The strip is also the running state of the job: what is selected, how it is
 * arriving, and what number came out — so the answer to "where am I" and the
 * answer to "what have I done so far" are the same glance.
 *
 * ── Why colour ─────────────────────────────────────────────────────────────
 * Three steps that look alike are three steps you have to READ to tell apart,
 * every time, and this is a screen somebody sits at all morning. A hue per step
 * is recognised before the words are — the same argument the fee heads and the
 * category tiles already make in `colour.ts`. It is an accent on a rail and a
 * numeral, never a filled panel: the figures still have to be the loudest thing
 * on a money screen.
 */
const TAB_TONES = {
  lines: { numeral: 'bg-sky-500 text-white' },
  mode: { numeral: 'bg-violet-500 text-white' },
  done: { numeral: 'bg-emerald-500 text-white' },
} as const;

/**
 * The step you are on, reversed out in the product's own green.
 *
 * ── Why one colour and not three ───────────────────────────────────────────
 * The rail carried a hue per step, on the argument that colour is recognised
 * before words are. True — but it answers the wrong question here. A hue per
 * step says WHICH step this is, which the numeral and the label already say;
 * what a clerk needs from a wayfinder is WHERE THEY ARE, and that is one thing,
 * so it is one mark. Three filled colours also made the rail compete with the
 * collecting panel, which is the other filled surface and the one that must
 * win.
 *
 * The per-step hues survive on the numerals, where they cost nothing and still
 * tell a finished step from a waiting one.
 */
const TAB_FILLED = 'bg-primary text-primary-foreground';

function CounterTabs({
  step,
  onPick,
  lines,
  grand,
  mode,
  parts,
  receiptNo,
  settled,
  canProceed,
}: {
  step: Step;
  onPick: (step: Step) => void;
  lines: number;
  grand: number;
  mode: PaymentMode;
  /** How many modes this payment is arriving in. Zero when it is not a split. */
  parts: number;
  receiptNo: string | null;
  /** The payment is recorded. Nothing before the receipt may be opened again. */
  settled: boolean;
  /** There is something to take, and this clerk is allowed to take it. */
  canProceed: boolean;
}) {
  const tabs = [
    {
      key: 'lines' as const,
      numeral: '1',
      label: 'What is being paid',
      detail:
        lines === 0
          ? 'Nothing selected'
          : `${lines} line${lines === 1 ? '' : 's'} · ${formatCurrency(grand)}`,
      // Once the money is in, the lines it settled are history. Re-opening them
      // would offer a second payment against a bill that has already moved.
      enabled: !settled,
    },
    {
      key: 'mode' as const,
      numeral: '2',
      label: 'Pay',
      detail:
        settled || step === 'mode'
          ? // A split says so on the strip, because "Cash" over a payment that
            // was mostly a transfer is the exact misreading this feature
            // exists to remove (0317).
            parts > 1
            ? `${parts} modes · mostly ${MODE_LABELS[mode].toLowerCase()}`
            : MODE_LABELS[mode]
          : 'Choose payment type',
      enabled: !settled && canProceed,
    },
    {
      key: 'done' as const,
      numeral: '3',
      label: 'Receipt',
      detail: settled ? (receiptNo ?? 'Recorded') : 'Print',
      enabled: settled,
    },
  ];

  return (
    <nav
      aria-label="Steps in taking this payment"
      className="grid grid-cols-3 gap-px overflow-hidden rounded-card border border-card-border bg-border shadow-[var(--card-shadow)]"
    >
      {tabs.map((tab) => {
        const tone = TAB_TONES[tab.key];
        const active = step === tab.key;

        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => tab.enabled && onPick(tab.key)}
            disabled={!tab.enabled}
            aria-current={active ? 'step' : undefined}
            className={cn(
              'flex min-w-0 flex-col items-center gap-1.5 px-2 py-3 text-center transition-colors focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none sm:flex-row sm:gap-3 sm:px-4 sm:py-3.5 sm:text-left',
              active
                ? TAB_FILLED
                : tab.enabled
                  ? 'bg-card hover:bg-accent/50'
                  : 'bg-card opacity-45',
            )}
          >
            {/* Reversed out when it is the step you are on. Three tabs that
                differ only by a tinted background are three tabs a clerk has to
                read to place themselves; one filled tile is found before it is
                read, which is the whole job of a wayfinder on a screen somebody
                sits at all morning. */}
            <span
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-lg text-xs font-semibold transition-colors',
                active
                  ? 'bg-white/20 text-current'
                  : tab.key === 'done' && settled
                    ? tone.numeral
                    : 'bg-muted text-muted-foreground',
              )}
              aria-hidden
            >
              {tab.numeral}
            </span>
            <span className="min-w-0">
              <span className="block text-sm leading-tight font-semibold">{tab.label}</span>
              <span
                className={cn(
                  'hidden truncate text-xs tabular-nums sm:block',
                  active ? 'opacity-85' : 'text-muted-foreground',
                )}
              >
                {tab.detail}
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/* -------------------------------------------------------------------------- */
/* One cheque, several children (0279)                                        */
/* -------------------------------------------------------------------------- */

/**
 * The three answers, in the order a clerk meets them.
 *
 * `single` is first and is the default, because it is what almost every cheque
 * is. The other two are the same act at two moments: the first child of a shared
 * cheque opens it, every child after that draws on it — and which of the two
 * this is, is a thing the clerk knows by looking at whether the cheque is
 * already in the list.
 */
const POOL_CHOICES: {
  key: PoolChoice;
  icon: typeof Landmark;
  label: string;
  hint: string;
}[] = [
  {
    key: 'single',
    icon: User,
    label: 'This student only',
    hint: 'The whole cheque settles this child’s fees and nothing else.',
  },
  {
    key: 'open',
    icon: Layers,
    label: 'Covers other children too',
    hint: 'Record the whole amount once. A reconciliation number is issued and the rest stays on it.',
  },
  {
    key: 'draw',
    icon: Landmark,
    label: 'Already on file',
    hint: 'Quote the reconciliation number and take this child’s share out of what is left.',
  },
];

/**
 * Where a cheque stops being one payment and becomes a pool.
 *
 * ── Why this is on the mode screen and not a screen of its own ─────────────
 * Because the moment it is decided is the moment the clerk is holding the leaf.
 * A separate "record a cheque" screen would have to be visited BEFORE the first
 * child's payment — which means knowing, before taking any money, that a second
 * child is coming — and every clerk who did not know would end up right back at
 * the workaround this replaces.
 *
 * ── What it shows and why in that order ───────────────────────────────────
 * The choice, then only the fields that choice needs. Opening a pool asks for
 * one figure the counter does not otherwise know — what the WHOLE instrument is
 * for — and says what will be left. Drawing on one asks for nothing at all
 * except which cheque, and answers the only question a clerk has about it: is
 * there enough on it, and who has it already been used for.
 */
function PoolPanel({
  mode,
  choice,
  onChoice,
  pools,
  poolId,
  onPick,
  chosen,
  face,
  onFace,
  paying,
  errors,
  disabled,
  onClosed,
}: {
  mode: PaymentMode;
  choice: PoolChoice;
  onChoice: (next: PoolChoice) => void;
  /** Only the open instruments of THIS mode — a draft cannot take a cheque receipt. */
  pools: PooledInstrument[];
  poolId: string;
  onPick: (id: string) => void;
  chosen: PooledInstrument | null;
  face: string;
  onFace: (value: string) => void;
  /** What this receipt comes to, fine included. */
  paying: number;
  errors: ReturnType<typeof validatePool>;
  disabled: boolean;
  /** The picked instrument was closed and is gone from the list. */
  onClosed: () => void;
}) {
  const label = MODE_LABELS[mode].toLowerCase();
  const residue = chosen ? residueAfter(chosen, paying) : 0;

  return (
    <div className="space-y-3 border-t border-border p-4">
      <div>
        <p className="text-sm font-medium">Who is this {label} for?</p>
        {/* One string, not JSX text wrapped around an expression: a text chunk
            that begins on an earlier line loses the space before the
            expression, and the sentence comes out as "One chequeoften
            settles". Every line below that names the mode is written this way
            for the same reason. */}
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          {`One ${label} often settles more than one child’s fees. When it does, it is recorded ` +
            `once under a reconciliation number and drawn down as each child is taken — so the ` +
            `bank statement’s single debit and the receipt book’s several credits can be put side ` +
            `by side.`}
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {POOL_CHOICES.map((option) => {
          const Icon = option.icon;
          const active = option.key === choice;
          /* Nothing on file is not an error and is not hidden — it is the
             ordinary state of a school that has not taken a shared cheque this
             week, and saying so is what tells a clerk they want the middle
             option instead of hunting for a list that is empty. */
          const empty = option.key === 'draw' && pools.length === 0;

          return (
            <button
              key={option.key}
              type="button"
              onClick={() => onChoice(option.key)}
              disabled={disabled || empty}
              aria-pressed={active}
              className={cn(
                'flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors',
                active
                  ? 'border-violet-500 bg-violet-50 dark:bg-violet-500/15'
                  : 'border-border hover:border-violet-300 hover:bg-accent/40',
                empty && 'cursor-not-allowed opacity-55 hover:border-border hover:bg-transparent',
              )}
            >
              <Icon
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  active ? 'text-violet-600 dark:text-violet-300' : 'text-muted-foreground',
                )}
                aria-hidden
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{option.label}</span>
                <span className="mt-0.5 block text-[0.7rem] leading-snug text-muted-foreground">
                  {empty
                    ? `No ${label} on file with anything left on it.`
                    : option.key === 'draw'
                      ? `${pools.length} on file with money still on ${pools.length === 1 ? 'it' : 'them'}.`
                      : option.hint}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {choice === 'open' && (
        <div className="grid gap-4 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pool-face">
              {`What the whole ${label} is for`}
              <span className="text-destructive"> *</span>
            </Label>
            <input
              id="pool-face"
              inputMode="decimal"
              value={face}
              placeholder="45000"
              onChange={(event) => onFace(event.target.value)}
              aria-invalid={Boolean(errors.instrument_amount)}
              className={cn(
                'h-9 w-full rounded-md border bg-background px-3 text-sm tabular-nums',
                errors.instrument_amount ? 'border-destructive' : 'border-input',
              )}
            />
            {errors.instrument_amount ? (
              <p className="flex items-start gap-1 text-xs text-destructive">
                <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                {errors.instrument_amount}
              </p>
            ) : (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {`The figure written on the ${label} — not this child’s share of it.`}
              </p>
            )}
          </div>

          {/* What the clerk is actually deciding, said as the arithmetic they
              would otherwise do in their head while a parent waits. */}
          <div className="space-y-1 rounded-md border border-border bg-background p-3 text-xs">
            <Split label="This receipt" value={formatCurrency(paying)} />
            <Split
              label="Left for other children"
              value={formatCurrency(Math.max(0, money(face) - paying))}
              strong
            />
            <p className="pt-1 text-[0.7rem] leading-relaxed text-muted-foreground">
              A reconciliation number is issued when this receipt is confirmed. Quote it at the
              window for the next child.
            </p>
          </div>
        </div>
      )}

      {choice === 'draw' && (
        <DrawOnPool
          mode={mode}
          pools={pools}
          poolId={poolId}
          onPick={onPick}
          chosen={chosen}
          paying={paying}
          residue={residue}
          error={errors.instrument_id}
          disabled={disabled}
          onClosed={onClosed}
        />
      )}
    </div>
  );
}

/** One label-and-figure line. Two of these are the whole of the split. */
function Split({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('tabular-nums', strong ? 'font-semibold' : 'font-medium')}>{value}</span>
    </div>
  );
}

/**
 * Picking the cheque this child's share comes off.
 *
 * ── Why the list says who it has been used for ────────────────────────────
 * "RECO0007 · Cheque 004417 · HDFC" is not enough to recognise a leaf at a
 * window — a school takes several HDFC cheques a morning. The clerk taking the
 * second child is usually not the one who took the first, and the fact they can
 * check against the parent in front of them is whose fees it has already paid.
 *
 * ── Why closing lives here ────────────────────────────────────────────────
 * Because this is where the residue is discovered. A ₹200 remainder nobody will
 * claim is found by the clerk who is looking at the list and sees it; sending
 * them to a register elsewhere to tidy it means it is never tidied, and a picker
 * full of unusable rows is a picker that stops being read.
 */
function DrawOnPool({
  mode,
  pools,
  poolId,
  onPick,
  chosen,
  paying,
  residue,
  error,
  disabled,
  onClosed,
}: {
  mode: PaymentMode;
  pools: PooledInstrument[];
  poolId: string;
  onPick: (id: string) => void;
  chosen: PooledInstrument | null;
  paying: number;
  residue: number;
  error?: string;
  disabled: boolean;
  onClosed: () => void;
}) {
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const label = MODE_LABELS[mode].toLowerCase();

  function close() {
    if (!chosen) return;
    startTransition(async () => {
      const done = await closeFeeInstrument({ id: chosen.id, reason });
      if (!done.ok) {
        notifyActionFailure(done);
        return;
      }
      toast.success(
        `${done.data.recoNo} closed. ${formatCurrency(done.data.released)} was left on it and will not be drawn.`,
      );
      setClosing(false);
      setReason('');
      onClosed();
    });
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
      <div className="space-y-1.5">
        <Label htmlFor="pool">
          Reconciliation number
          <span className="text-destructive"> *</span>
        </Label>
        <Select value={poolId} onValueChange={onPick} disabled={disabled}>
          <SelectTrigger id="pool" className="w-full">
            {/* The label is passed as children, not left to Radix to find:
                the trigger renders blank otherwise, app-wide. */}
            <SelectValue placeholder={`Which ${label}`}>
              {chosen ? `${chosen.recoNo} · ${describePool(chosen)}` : ''}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {pools.map((pool) => (
              <SelectItem key={pool.id} value={pool.id}>
                <span className="flex flex-col">
                  <span className="font-medium">
                    {pool.recoNo} · {describePool(pool)}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatCurrency(pool.balance)} left of {formatCurrency(pool.amount)}
                    {pool.takenFrom.length > 0 && ` · used for ${pool.takenFrom.join(', ')}`}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {error && (
          <p className="flex items-start gap-1 text-xs text-destructive">
            <CircleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>

      {chosen && (
        <div className="space-y-2 rounded-md border border-border bg-background p-3 text-xs">
          <Split label={`Whole ${label}`} value={formatCurrency(chosen.amount)} />
          <Split label="Already receipted" value={formatCurrency(chosen.utilised)} />
          <Split label="This receipt" value={formatCurrency(paying)} />
          <div className="border-t border-border pt-2">
            <Split
              label="Left after this"
              value={formatCurrency(Math.max(0, residue))}
              strong
            />
          </div>

          {chosen.takenFrom.length > 0 && (
            <p className="pt-1 text-[0.7rem] leading-relaxed text-muted-foreground">
              {`Already used for ${chosen.takenFrom.join(', ')}.`}
            </p>
          )}
          {chosen.remark && (
            <p className="text-[0.7rem] leading-relaxed text-muted-foreground">{chosen.remark}</p>
          )}

          {/* ── Tidying the residue ─────────────────────────────────────────
              Only offered once something has actually been taken off it: a
              cheque nobody has drawn on is one that was recorded a moment ago,
              and "close it" next to a brand new row invites the very mistake
              it would be hardest to undo. */}
          {chosen.utilised > 0 &&
            (closing ? (
              <div className="space-y-2 border-t border-border pt-2">
                <Label htmlFor="close-reason" className="text-xs">
                  {`Why nothing more will be drawn on ${chosen.recoNo}`}
                </Label>
                <input
                  id="close-reason"
                  value={reason}
                  placeholder="Returned by the bank / the family is not claiming the rest"
                  maxLength={200}
                  onChange={(event) => setReason(event.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                <p className="text-[0.7rem] leading-relaxed text-muted-foreground">
                  The receipts already taken against it are not touched. Cancelling one of those
                  is a separate act, done on the receipt.
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={close}
                    disabled={pending || reason.trim().length < 3}
                  >
                    {pending ? 'Closing…' : `Close ${chosen.recoNo}`}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setClosing(false);
                      setReason('');
                    }}
                    disabled={pending}
                  >
                    Never mind
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setClosing(true)}
                className="pt-1 text-[0.7rem] text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {`Nothing more will be drawn on this ${label} — close it`}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
