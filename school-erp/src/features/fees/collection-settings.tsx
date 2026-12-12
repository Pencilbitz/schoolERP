"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  Banknote,
  CalendarClock,
  ClipboardList,
  CreditCard,
  ListChecks,
  Lock,
  UserMinus,
  Wallet,
} from "@/components/icon-set";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";

import { SwitchField } from "@/components/shared/form-fields";
import { Checkbox } from "@/components/ui/checkbox";
import { Form } from "@/components/ui/form";
import { saveCollectionRules } from "@/features/fees/actions";
import {
  MODE_HINTS,
  MODE_LABELS,
  MODES_WITHOUT_REFERENCE,
  PAYMENT_MODES,
  type CollectableMode,
  type CollectionRules,
} from "@/features/fees/collection-rules";
import {
  collectionRulesSchema,
  type CollectionRulesInput,
} from "@/features/fees/schema";
import {
  RULE_ROW,
  SettingsCard,
  SettingsFooter,
  SettingsLede,
  SettingsNote,
  SettingsRules,
} from "@/features/fees/settings-chrome";
import { FeeHelp } from "@/features/fees/ui/fee-help";
import { useTransition } from "@/hooks/use-transition";
import { handleActionResult } from "@/lib/forms";
import { cn } from "@/lib/utils";

export function CollectionSettings({
  rules,
  bankCount,
  canEdit,
}: {
  rules: CollectionRules;
  /** Requiring an account only means something once one exists. */
  bankCount: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<CollectionRulesInput>({
    resolver: zodResolver(collectionRulesSchema),
    values: {
      modes: rules.modes,
      require_reference: rules.require_reference,
      require_bank: rules.require_bank,
      require_allocation: rules.require_allocation,
      allow_inactive: rules.allow_inactive,
      block_on_arrears: rules.block_on_arrears,
      lock_collected_pricing: rules.lock_collected_pricing,
    },
  });

  const modes = (form.watch("modes") ?? []) as CollectableMode[];
  const cashOnly = modes.length === 1 && modes[0] === "cash";

  /** The modes a reference or bank rule can actually bite: everything but cash. */
  const cashless = modes.filter(
    (mode) => !MODES_WITHOUT_REFERENCE.includes(mode),
  );

  const needsReference = form.watch("require_reference");
  const needsBank = form.watch("require_bank");
  const needsAllocation = form.watch("require_allocation");
  const allowInactive = form.watch("allow_inactive");
  const blockOnArrears = form.watch("block_on_arrears");
  const lockCollectedPricing = form.watch("lock_collected_pricing");

  function toggleMode(mode: CollectableMode, on: boolean) {
    const next = on
      ? [...modes, mode]
      : modes.filter((entry) => entry !== mode);
    form.setValue("modes", next, { shouldDirty: true, shouldValidate: true });
  }

  function onSubmit(values: CollectionRulesInput) {
    startTransition(async () => {
      const result = await saveCollectionRules(values);
      if (
        handleActionResult(form, result, {
          successMessage: "Collection rules saved.",
        })
      ) {
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-4"
        noValidate
      >
        <SettingsLede
          icon={Wallet}
          title="What the counter can do"
          canEdit={canEdit}
        >
          Choose how staff record payments. Select the exclamation icon beside
          any option to see what it does.
        </SettingsLede>

        <SettingsCard
          accent="sky"
          icon={CreditCard}
          title="Ways this school takes money"
          description="Choose the payment methods staff can use at the counter."
          badge={
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
              {modes.length} of {PAYMENT_MODES.length} on
            </span>
          }
        >
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
            {PAYMENT_MODES.map((mode) => {
              const on = modes.includes(mode);
              const instrument = !MODES_WITHOUT_REFERENCE.includes(mode);
              return (
                <div
                  key={mode}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border py-1 pl-3 pr-1 text-sm transition-colors",
                    on
                      ? "border-primary/45 bg-primary-subtle text-primary-subtle-foreground"
                      : "border-border text-muted-foreground hover:bg-accent/60",
                  )}
                >
                  {/* Tick and tile text are PAIRED by id, never nested. Radix
                      draws the box as a `<button>`, a button is a labelable
                      element, and a `<label>` wrapped around one re-fires the
                      click it just received back at it — the two loop until the
                      tab stops answering, which reads as a dead server rather
                      than an error. */}
                  <Checkbox
                    id={`mode-${mode}`}
                    className="shrink-0"
                    checked={on}
                    onCheckedChange={(value) =>
                      toggleMode(mode, value === true)
                    }
                    disabled={!canEdit}
                  />
                  <label
                    htmlFor={`mode-${mode}`}
                    className={cn("min-w-0 flex-1", canEdit && "cursor-pointer")}
                  >
                    <span className="flex flex-wrap items-center gap-1.5 font-medium">
                      {MODE_LABELS[mode]}
                      {/* Marked only while a rule is on, and only on the modes
                            that rule reaches — a permanent badge on seven of
                            eight tiles would be wallpaper. */}
                      {on && instrument && (needsReference || needsBank) && (
                        <span className="rounded-full bg-background/70 px-1.5 py-px text-[0.65rem] font-medium text-muted-foreground">
                          {needsReference && needsBank
                            ? "needs number + bank"
                            : needsReference
                              ? "needs number"
                              : "needs bank"}
                        </span>
                      )}
                    </span>
                  </label>
                  <FeeHelp
                    iconOnly
                    title={MODE_LABELS[mode]}
                    notes={[
                      `Turn this on to let staff select ${MODE_LABELS[mode].toLowerCase()} when recording a payment.`,
                      MODE_HINTS[mode],
                    ]}
                  />
                </div>
              );
            })}
          </div>

          {cashless.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {`${cashless.length} of them ${cashless.length === 1 ? "has" : "have"} a number the rules below can ask for.`}
            </p>
          )}

          {form.formState.errors.modes?.message && (
            <p className="text-sm font-medium text-destructive">
              {form.formState.errors.modes.message}
            </p>
          )}
        </SettingsCard>

        <SettingsCard
          accent="violet"
          icon={ClipboardList}
          title="What the clerk must fill in"
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="require_reference"
              label="Require a payment reference"
              help={
                <FeeHelp
                  iconOnly
                  title="Require a payment reference"
                  notes={[
                    "When on, staff must enter a reference to save a non-cash receipt. Examples include a cheque number, a UPI or bank transfer reference, and a card approval code.",
                    "Cash payments are exempt.",
                  ]}
                />
              }
              disabled={!canEdit || cashOnly}
            />

            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="require_bank"
              label="Require a bank account"
              help={
                <FeeHelp
                  iconOnly
                  title="Require a bank account"
                  notes={[
                    "When on, staff must select the account the non-cash payment went into. Cash payments are exempt.",
                    "Add a bank account on the Banking page under Fees before turning this on.",
                  ]}
                />
              }
              disabled={!canEdit || cashOnly || bankCount === 0}
            />

            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="require_allocation"
              label="Require payments to be applied to specific fees"
              help={
                <FeeHelp
                  iconOnly
                  title="Require payments to be applied to specific fees"
                  notes={[
                    "When on, staff must choose the charges and instalments that each receipt pays. Staff need to allocate a round-amount payment before saving it.",
                  ]}
                />
              }
              disabled={!canEdit}
            />
          </SettingsRules>

          {bankCount === 0 && !cashOnly && (
            <SettingsNote icon={Banknote}>
              This rule stays switched off until there is a bank account to
              choose.{" "}
              <Link
                href="/fees/banking"
                className="font-medium underline underline-offset-2"
              >
                Add a bank account
              </Link>
              , then come back here.
            </SettingsNote>
          )}

          {cashOnly && (
            <SettingsNote tone="warning">
              This school takes cash only. The reference number and bank account
              rules have nothing to apply to, so they are switched off instead
              of sitting there looking active.
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsCard accent="rose" icon={UserMinus} title="Students who have left">
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="allow_inactive"
              label="Allow payments from students who have left"
              help={
                <FeeHelp
                  iconOnly
                  title="Allow payments from students who have left"
                  notes={[
                    "When on, staff can collect unpaid fees from inactive students. When off, the counter refuses receipts for those students.",
                  ]}
                />
              }
              disabled={!canEdit}
            />
          </SettingsRules>
        </SettingsCard>

        <SettingsCard
          accent="amber"
          icon={CalendarClock}
          title="Old dues from last year"
          tone={blockOnArrears ? "primary" : "neutral"}
          active={blockOnArrears}
          badge={
            blockOnArrears && (
              <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-medium text-primary-subtle-foreground">
                Oldest year first
              </span>
            )
          }
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="block_on_arrears"
              label="Collect the oldest year first"
              help={
                <FeeHelp
                  iconOnly
                  title="Collect the oldest year first"
                  notes={[
                    "When on, earlier years must be paid before current-year fees. One payment can clear earlier years and pay part of this year together.",
                    "When off, earlier dues still appear first. Staff can choose which year to collect.",
                  ]}
                />
              }
              disabled={!canEdit}
            />
          </SettingsRules>
        </SettingsCard>

        {/*
          Transport prices are derived, not stored on the child — so editing one
          re-prices instalments that have already been paid. That is a different
          kind of decision from the counter rules above, which is why it gets
          its own card rather than a sixth switch in the list.
        */}
        <SettingsCard
          accent="emerald"
          icon={Lock}
          title="Prices families have already paid"
          tone={lockCollectedPricing ? "primary" : "neutral"}
          active={lockCollectedPricing}
          badge={
            lockCollectedPricing && (
              <span className="rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-medium text-primary-subtle-foreground">
                Locked once collected
              </span>
            )
          }
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="lock_collected_pricing"
              label="Lock paid transport prices"
              help={
                <FeeHelp
                  iconOnly
                  title="Lock paid transport prices"
                  notes={[
                    "When on, staff cannot change a transport price that a family has already paid. This also applies to copying prices and bulk uploads.",
                    "When off, price changes recalculate past instalments. An increase can leave families with a balance due, and a decrease can create an overpayment.",
                  ]}
                />
              }
              disabled={!canEdit}
            />
          </SettingsRules>
        </SettingsCard>

        {/*
          The rules restated as one sentence about a person.
          A tab of eight checkboxes and four switches is a list of settings; what
          a bursar is actually deciding is what happens to the clerk at the
          window, and reading that back is the cheapest way to catch a
          combination nobody meant — cash-only with allocation required, say.

          A two-column list rather than six bullets: the left column names the
          thing, so a person checking one rule finds it without reading the
          other five, and the pill answers "must I?" before the sentence is read
          at all.
        */}
        <SettingsCard
          accent="lime"
          icon={ListChecks}
          tone="primary"
          active
          className="bg-surface"
          title="In short, at the counter"
          description="What the clerk will see once you save. Read this before you leave the page."
        >
          <dl className="divide-y divide-border text-sm">
            <Outcome
              term="Ways of paying"
              state={modes.length === 0 ? "blocked" : "open"}
              pill={modes.length === 0 ? "None" : `${modes.length} allowed`}
            >
              {modes.length === 0 ? (
                "No way of paying is switched on, so the clerk cannot take anything."
              ) : (
                <>
                  The clerk may take{" "}
                  {/* Not lower-cased. "QR / UPI" is an initialism and
                        "qr / upi" reads as a typo mid-sentence. */}
                  <strong className="text-foreground">
                    {modes.map((mode) => MODE_LABELS[mode]).join(", ")}
                  </strong>
                  .
                </>
              )}
            </Outcome>

            <Outcome
              term="Reference number"
              state={
                cashless.length === 0
                  ? "blocked"
                  : needsReference
                    ? "required"
                    : "open"
              }
              pill={
                cashless.length === 0
                  ? "Not used"
                  : needsReference
                    ? "Must fill"
                    : "Can skip"
              }
            >
              {cashless.length === 0
                ? "Only cash is taken, so no number is ever asked for."
                : needsReference
                  ? "A non-cash receipt cannot be saved without the cheque or transaction number."
                  : "A cheque can be receipted without its number."}
            </Outcome>

            <Outcome
              term="Bank account"
              state={
                bankCount === 0 ? "blocked" : needsBank ? "required" : "open"
              }
              pill={
                bankCount === 0
                  ? "None set up"
                  : needsBank
                    ? "Must fill"
                    : "Can skip"
              }
            >
              {bankCount === 0
                ? "No bank account exists yet, so money cannot be marked against one."
                : needsBank
                  ? "A non-cash receipt cannot be saved without naming the account the money went into."
                  : "Naming the bank account is up to the clerk."}
            </Outcome>

            <Outcome
              term="What the money pays"
              state={needsAllocation ? "required" : "open"}
              pill={needsAllocation ? "Must fill" : "Can skip"}
            >
              {needsAllocation
                ? "Every rupee must be tied to a fee head and instalment. A round-figure “towards fees” payment is refused."
                : "A lump sum can be receipted without saying which fees it pays."}
            </Outcome>

            <Outcome
              term="Students who left"
              state={allowInactive ? "open" : "blocked"}
              pill={allowInactive ? "Allowed" : "Refused"}
            >
              {allowInactive
                ? "Old dues can still be collected from a student who has left."
                : "A receipt for an inactive student is refused."}
            </Outcome>

            <Outcome
              term="Old dues"
              state={blockOnArrears ? "required" : "open"}
              pill={blockOnArrears ? "Oldest first" : "Any order"}
            >
              {blockOnArrears
                ? "A family that owes an earlier year cannot pay this year until that is cleared. One receipt may still do both."
                : "Old dues are carried forward and listed first, but this year can be paid alongside them."}
            </Outcome>
          </dl>
        </SettingsCard>

        <SettingsFooter
          canEdit={canEdit}
          pending={pending}
          dirty={form.formState.isDirty}
          label="Save collection rules"
        />
      </form>
    </Form>
  );
}

/**
 * One line of the summary: the thing, its state as a word, and the sentence.
 *
 * The pill is the point. "Must fill" and "Can skip" are the two answers a clerk
 * cares about, and colouring them means the whole summary can be checked at a
 * glance without reading six sentences to find the one that changed.
 */
const OUTCOME_TONES = {
  required: "bg-primary-subtle text-primary-subtle-foreground",
  open: "bg-success-subtle text-success-strong",
  blocked: "bg-muted text-muted-foreground",
} as const;

function Outcome({
  term,
  state,
  pill,
  children,
}: {
  term: string;
  state: keyof typeof OUTCOME_TONES;
  pill: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
      <dt className="flex items-center gap-2">
        <span className="font-medium text-foreground">{term}</span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[0.7rem] font-medium whitespace-nowrap",
            OUTCOME_TONES[state],
          )}
        >
          {pill}
        </span>
      </dt>
      <dd className="text-pretty text-muted-foreground">{children}</dd>
    </div>
  );
}
