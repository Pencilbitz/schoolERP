'use client';

import {
  BadgePercent,
  CalendarClock,
  HandCoins,
  Hash,
  IndianRupee,
  Landmark,
  Layers,
  Receipt,
  Tags,
  UsersRound,
} from '@/components/icon-set';

import { StepPanel } from '@/components/shared/setup/step-panel';

import type { FeeSetupKey } from './readiness';
import { readinessFor, type FeeSetupData } from './setup-data';

/**
 * One step's card — the only place that says what a fee step is made of.
 *
 * Every card here is a `StepPanel`: it states what this school has and opens
 * the screen that owns the decision. Nothing on this page saves, and none of
 * these ten shrinks into an inline editor without becoming a second editor
 * writing the same rows a different way — the price list alone is a grid of
 * classes against heads against instalments, and the receipt is a document
 * designer with a canvas.
 *
 * ── Why each step explains so much ────────────────────────────────────────
 * The fee module's vocabulary is the part schools get wrong, not its buttons. A
 * head, a category, a structure and a schedule are four words for four things
 * that all sound like "the fee", and a guide that said "Add fee categories" and
 * moved on would leave somebody adding a category per class — which is exactly
 * the mistake that produces a hundred structures and a price list nobody can
 * reconcile. So each step says what the thing IS, and what breaks downstream
 * when it is skipped — in short sentences and plain words, because the clerk
 * reading it may not read English comfortably.
 */

/** The sentence above a step's card — what it decides, and why it is here. */
export const STEP_INTROS: Record<FeeSetupKey, string> = {
  heads:
    'A head is one line on a bill — Tuition, Transport, Exam, Admission. Every other screen in this module points to a head. So until you add heads, nothing can be priced, discounted, fined or reported.',
  categories:
    'A category is a group of children who pay a DIFFERENT amount — General, RTE, Staff Ward. It is not a class, and not a section. Every price list is written for one class AND one category. So even if your school charges all children the same, you still need one category.',
  schedule:
    'An instalment plan splits the year amount into demands with dates. This is what gives a bill its due date. Without it nothing can go overdue, nothing can get a late fee, and nothing can print on a challan.',
  structures:
    'The price list itself. What one class in one category pays, head by head, split over the plan. This step turns everything above into money owed.',
  allocation:
    'Which price list each child is billed from. If a student is in no category, the class-wide price list is used. If the school did not make one, the child is charged nothing.',
  concessions:
    'The discounts your school gives, and the amount above which a second signature is needed. Without them, the only way to reduce a bill is a write-off. A write-off is a correction made later, not a price you quoted to the family.',
  fines:
    'What a late payment costs, how many days of grace are given, and on which heads. Every screen that reads a bill applies this rule on its own. No clerk adds a late fee by hand.',
  counter:
    'How money is taken. Which modes a family may pay by, what the clerk must record, and which account the money goes into. Collection is also stopped here — and this is where a school finds out it was left stopped.',
  numbering:
    'The prefix and running number on a receipt, challan and refund voucher. This is the one setting you cannot correct later. Receipt number one keeps whatever was set at the moment it printed.',
  receipt:
    'The paper you hand to the family. A design with nothing drawn on it still shows in every picker, but every print path refuses it. So this step checks whether a design has something on it, not just whether one exists.',
};

export function FeeSetupStep({ step, data }: { step: FeeSetupKey; data: FeeSetupData }) {
  const { canEdit } = data;

  // The same ten verdicts the rail reads, so a panel can never disagree with
  // the row that opened it.
  const status = Object.fromEntries(
    readinessFor(data).map((entry) => [entry.key, entry.status]),
  ) as Record<FeeSetupKey, ReturnType<typeof readinessFor>[number]['status']>;

  const unallocated = Math.max(0, data.activeStudents - data.allocatedStudents);
  const uncovered = Math.max(0, data.classCount - data.coveredClasses);

  switch (step) {
    case 'heads':
      return (
        <StepPanel
          icon={IndianRupee}
          title="Fee heads"
          description="Every line that can appear on a bill, and the ledger each one reports under."
          tone="primary"
          status={status.heads}
          canEdit={canEdit}
          facts={[
            {
              label: 'Heads',
              value: data.headCount === 0 ? 'None yet' : String(data.headCount),
              warn: data.headCount === 0,
            },
            {
              label: 'Charged to everybody',
              value:
                data.mandatoryHeads === 0
                  ? 'None are mandatory'
                  : `${data.mandatoryHeads} mandatory`,
              warn: data.mandatoryHeads === 0,
            },
            {
              label: 'Ledgers',
              value:
                data.ledgerCount === 0
                  ? 'Not in use'
                  : `${data.ledgerCount}, ${data.headsWithoutLedger} head${data.headsWithoutLedger === 1 ? '' : 's'} unfiled`,
              warn: data.ledgerCount > 0 && data.headsWithoutLedger > 0,
            },
          ]}
          href="/fees/types"
          linkLabel="Open Fee Heads"
          secondary={[{ href: '/fees/ledgers', label: 'Fee Ledgers' }]}
          note="The NATURE of a fee head decides who is billed. Mandatory bills every student in the class. Optional bills only the students added to its take-up list. Adhoc is never on a price list — you raise it by hand, one child at a time. If all your heads are Optional, the module looks set up but bills nobody."
        />
      );

    case 'categories':
      return (
        <StepPanel
          icon={Tags}
          title="Fee categories"
          description="The groups of children who are charged differently from one another."
          tone="info"
          status={status.categories}
          canEdit={canEdit}
          facts={[
            {
              label: 'Categories',
              value: data.categoryCount === 0 ? 'None yet' : String(data.categoryCount),
              warn: data.categoryCount === 0,
            },
            {
              label: 'Students on the roll',
              value: data.activeStudents === 0 ? 'None yet' : String(data.activeStudents),
            },
            {
              label: 'Price lists this allows',
              value:
                data.categoryCount === 0
                  ? 'None — this blocks pricing'
                  : `${data.categoryCount} per class`,
              warn: data.categoryCount === 0,
            },
          ]}
          href="/fees/categories"
          linkLabel="Open Fee Categories"
          note="One category is enough. Even if every child pays the same, you still need one, because a price list is always written for a class AND a category. There is no price list without a category. Making one category for each class is the most common mistake here, and it gives you a price list nobody can match."
        />
      );

    case 'schedule':
      return (
        <StepPanel
          icon={CalendarClock}
          title="Instalment plans"
          description="How a year's fee is broken into dated demands."
          tone="info"
          status={status.schedule}
          canEdit={canEdit}
          facts={[
            {
              label: 'Plans',
              value: data.scheduleCount === 0 ? 'None yet' : String(data.scheduleCount),
              warn: data.scheduleCount === 0,
            },
            {
              label: 'Instalments',
              value:
                data.installmentCount === 0 ? 'None — no due dates' : String(data.installmentCount),
              warn: data.installmentCount === 0,
            },
            {
              label: 'Classes in this year',
              value: data.classCount === 0 ? 'None yet' : String(data.classCount),
              warn: data.classCount === 0,
            },
          ]}
          href="/fees/schedules"
          linkLabel="Open Instalment Plans"
          note="Every instalment has two pairs of dates. Do not mix them up. The DUE pair is what a parent sees, and the late fee is counted from it. The PERIOD pair is the months the instalment covers, and it is used to work out part fees for a child who joins in the middle of the year. A plan with no instalments is the real trap: the row is there, the screen shows it, and nothing ever goes overdue."
        />
      );

    case 'structures':
      return (
        <StepPanel
          icon={Layers}
          title="Class fee structure"
          description="What one class in one category pays, head by head, across the instalments."
          tone="primary"
          status={status.structures}
          canEdit={canEdit}
          facts={[
            {
              label: 'Structures',
              value: data.structureCount === 0 ? 'None yet' : String(data.structureCount),
              warn: data.structureCount === 0,
            },
            {
              label: 'Classes with a price list',
              value:
                data.classCount === 0
                  ? 'No classes yet'
                  : `${data.coveredClasses} of ${data.classCount}`,
              warn: uncovered > 0,
            },
            {
              label: 'Priced lines',
              value: data.pricedLines === 0 ? 'Nothing priced' : String(data.pricedLines),
              warn: data.pricedLines === 0,
            },
          ]}
          href="/fees/structures"
          linkLabel="Open Class Fee Structure"
          secondary={[{ href: '/fees/structures/build', label: 'Build structures' }]}
          note="A price list with no amounts in it bills families nothing, but every screen that counts rows still calls it done. The same happens for a class with no price list at all. So this step shows cover and prices separately, because a school can pass one and fail the other."
        />
      );

    case 'allocation':
      return (
        <StepPanel
          icon={UsersRound}
          title="Students in a category"
          description="Which price list each enrolled child is billed from."
          tone="warning"
          status={status.allocation}
          canEdit={canEdit}
          facts={[
            {
              label: 'On the roll',
              value: data.activeStudents === 0 ? 'None yet' : String(data.activeStudents),
            },
            {
              label: 'In a category',
              value:
                data.activeStudents === 0
                  ? '—'
                  : `${data.allocatedStudents} of ${data.activeStudents}`,
              warn: unallocated > 0,
            },
            {
              label: 'Billed nothing',
              value:
                unallocated === 0
                  ? 'None'
                  : `up to ${unallocated}, if no class-wide list exists`,
              warn: unallocated > 0,
            },
          ]}
          href="/fees/categories/assign"
          linkLabel="Allocate students"
          secondary={[{ href: '/fees/reports/category-changes', label: 'Category changes' }]}
          note="This link fails quietly. A child in no category is billed from the class-wide price list if the school made one, and billed nothing if it did not. On every screen in this module, a ₹0 charge looks exactly the same as a family who has paid in full."
        />
      );

    case 'concessions':
      return (
        <StepPanel
          icon={BadgePercent}
          title="Concessions"
          description="The named discounts, their eligibility rules, and who signs one off."
          tone="success"
          status={status.concessions}
          canEdit={canEdit}
          facts={[
            {
              label: 'Concession types',
              value: data.concessionCount === 0 ? 'None yet' : String(data.concessionCount),
            },
            {
              label: 'Approval bands',
              value:
                data.approvalBands === 0
                  ? 'None — any amount, one signature'
                  : String(data.approvalBands),
            },
            {
              label: 'Students on the roll',
              value: data.activeStudents === 0 ? 'None yet' : String(data.activeStudents),
            },
          ]}
          href="/fees/concessions"
          linkLabel="Open Concession Types"
          secondary={[
            { href: '/fees/concessions/assign', label: 'Grant a concession' },
            { href: '/fees/approvals', label: 'Approval inbox' },
          ]}
          note="Percentages are added up first and stop at 100. Then fixed amounts are taken off what is left. So the order in which you give two concessions never changes the bill. With no concession type, the only way to reduce a bill is a write-off, and a write-off is recorded as a correction against the demand, not as a price you quoted the family."
        />
      );

    case 'fines':
      return (
        <StepPanel
          icon={HandCoins}
          title="Late fee fines"
          description="What a late payment costs, how many days of grace are given, and on which heads and classes."
          tone="warning"
          status={status.fines}
          canEdit={canEdit}
          facts={[
            {
              label: 'Rules',
              value: data.fineCount === 0 ? 'None yet' : String(data.fineCount),
            },
            {
              label: 'In force',
              value:
                data.fineCount === 0
                  ? '—'
                  : data.activeFines === 0
                    ? 'None — all switched off'
                    : String(data.activeFines),
              warn: data.fineCount > 0 && data.activeFines === 0,
            },
            {
              label: 'Instalments to charge against',
              value: data.installmentCount === 0 ? 'None — nothing can be late' : String(data.installmentCount),
              warn: data.installmentCount === 0,
            },
          ]}
          href="/fees/fines"
          linkLabel="Open Late Fee Fines"
          secondary={[{ href: '/fees/fines/settings', label: 'Fine settings' }]}
          note="Grace is counted from the due date, so three days' grace on a bill due on the 10th starts charging on the 14th. A slab table can be read in two ways and the school chooses: applicable charges only the band the delay falls into, while cumulative charges every band it passed through. Cumulative is the correct reading for a table of daily rates, and it overcharges badly if used on a table of flat amounts."
        />
      );

    case 'counter':
      return (
        <StepPanel
          icon={Landmark}
          title="The counter and the bank"
          description="The ways a family may pay, what the clerk must record, and which account the money goes into."
          tone={data.collectionLocked ? 'warning' : 'info'}
          status={status.counter}
          canEdit={canEdit}
          facts={[
            {
              label: 'Collection',
              value: data.collectionLocked ? 'LOCKED' : 'Open',
              warn: data.collectionLocked,
            },
            {
              label: 'Payment modes',
              value: data.modeLabels.length === 0 ? 'None' : data.modeLabels.join(', '),
            },
            {
              label: 'Bank accounts',
              value: data.bankCount === 0 ? 'None' : String(data.bankCount),
              warn: data.needsBank && data.bankCount === 0,
            },
          ]}
          href="/settings/fee-collection"
          linkLabel="Open Counter Settings"
          secondary={[{ href: '/fees/banking', label: 'Bank accounts & routing' }]}
          note={
            data.collectionLocked
              ? 'Collection is locked right now. Until you unlock it, no money can be taken at the counter, no challan can be issued, and nothing can be paid into a wallet. The clerk only sees that the counter is closed. This is the switch a school turns on for the day-end count and then forgets.'
              : 'Cash needs no bank account. Cheque, DD, card and transfer all go into some account. If you offer a mode with no account to deposit into, the clerk cannot finish recording that payment.'
          }
        />
      );

    case 'numbering':
      return (
        <StepPanel
          icon={Hash}
          title="Fee number series"
          description="The prefix and running number a receipt, challan and refund voucher take."
          tone="muted"
          status={status.numbering}
          canEdit={canEdit}
          facts={[
            {
              label: 'Series',
              value: data.sequenceCount === 0 ? 'None — built-in numbering' : String(data.sequenceCount),
            },
            {
              label: 'Default series',
              value: data.hasDefaultSequence ? 'Set' : 'Not set',
              warn: data.sequenceCount > 0 && !data.hasDefaultSequence,
            },
            {
              label: 'Receipt designs',
              value: data.receipts.total === 0 ? 'None' : String(data.receipts.total),
            },
          ]}
          href="/settings/fee-numbering"
          linkLabel="Open Fee Number Series"
          note="Do this before the first receipt, not after. A receipt takes its number from the series named in its design. If there is none, it uses the school default, then the built-in one. A number already printed and given to a parent cannot be used again. If you set the prefix later, the series will have a permanent break in it, and your auditor will ask about it."
        />
      );

    case 'receipt':
      return (
        <StepPanel
          icon={Receipt}
          title="Receipt and the other fee paper"
          description="The document a family is handed, and the five others this module can print."
          tone="primary"
          status={status.receipt}
          canEdit={canEdit}
          facts={[
            {
              label: 'Receipt designs',
              value: data.receipts.total === 0 ? 'None yet' : String(data.receipts.total),
              warn: data.receipts.total === 0,
            },
            {
              label: 'With something drawn',
              value:
                data.receipts.total === 0
                  ? '—'
                  : `${data.receipts.drawn} of ${data.receipts.total}`,
              warn: data.receipts.drawn === 0,
            },
            {
              label: 'Challans, certificates, vouchers',
              value: `${data.otherPrintables.drawn} of ${data.otherPrintables.total} ready`,
              warn: data.otherPrintables.total > 0 && data.otherPrintables.drawn === 0,
            },
          ]}
          href="/settings/fee-printables?doc=receipt"
          linkLabel="Open Receipt Design"
          secondary={[{ href: '/settings/fee-printables', label: 'All fee printables' }]}
          note="An active design with nothing in it is the real trap. Every picker shows it, and every print path refuses it. So the counter looks ready until the first parent is standing there waiting for paper. The other five are truly optional. A school can run without a fee certificate, but it cannot take money and hand over nothing."
        />
      );
  }
}
