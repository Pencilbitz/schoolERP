"use client";

import { FeeHelp } from "@/features/fees/ui/fee-help";
import {
  CalendarRange,
  CreditCard,
  Globe,
  ListOrdered,
  Users,
  Wrench,
} from "@/components/icon-set";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { SwitchField } from "@/components/shared/form-fields";
import { Form } from "@/components/ui/form";
import { saveGlobalSettings } from "@/features/fees/actions";
import {
  RULE_ROW,
  SettingsCard,
  SettingsFooter,
  SettingsLede,
  SettingsNote,
  SettingsRules,
} from "@/features/fees/settings-chrome";
import { convenienceFeeFor } from "@/features/fees/convenience-fee";
import { distribute, type GlobalSettings } from "@/features/fees/fee-policy";
import {
  PRO_RATA_BASES,
  PRO_RATA_LABELS,
  PRO_RATA_NOTES,
  proRataFor,
  proRate,
  type ProRataBasis,
} from "@/features/fees/pro-rata";
import {
  globalSettingsSchema,
  type GlobalSettingsInput,
} from "@/features/fees/schema";
import { useTransition } from "@/hooks/use-transition";
import { formatCurrency } from "@/lib/format";
import { handleActionResult } from "@/lib/forms";
import { cn } from "@/lib/utils";

/**
 * Fee Settings — Global.
 *
 * Two settings, both of which change behaviour the moment they are saved. The
 * reference product's Global tab has seventeen; the rest govern Tally, e-NACH,
 * EMI lenders, a mobile app and a security deposit, none of which this product
 * has. They arrive with their features — see the last card on this screen.
 *
 * The student wallet used to be on that list. It arrived in 0281 and has a tab
 * of its own, which is the shape this card has always promised: an absence is
 * listed until the feature exists, and then it is listed nowhere because it is
 * somewhere.
 *
 * ── The field that is here but not on the screen ──────────────────────────
 * `refund_approval` is still in this form's values and still submitted, but it
 * is edited on the Approvals tab now — approval is one question and a school
 * answers it in one place. It stays in the payload because this form writes the
 * whole `global` bag: dropping the field from the submit would delete a
 * school's refund rule as a side effect of turning the gateway off. See
 * `saveApprovalSettings`, which keeps the two copies in step from the other
 * direction.
 */
export function GlobalSettingsForm({
  settings,
  canEdit,
}: {
  settings: GlobalSettings;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<GlobalSettingsInput>({
    resolver: zodResolver(globalSettingsSchema),
    /*
     * Flattened on the way in, reassembled on the way out.
     *
     * The stored shape nests the surcharge — one bag a school's rate, tax and
     * cap live in together, so it can never be half-applied. The FORM is flat
     * because `zodResolver` needs `z.input` and `z.output` to be the same type,
     * and a nested object carrying defaults makes them differ. `saveGlobalSettings`
     * puts it back.
     */
    values: {
      gateway_enabled: settings.gateway_enabled,
      consume: settings.consume,
      refund_approval: settings.refund_approval,
      pro_rata: settings.pro_rata,
      convenience_borne_by: settings.convenience_fee.borne_by,
      convenience_percent: settings.convenience_fee.percent,
      convenience_fixed: settings.convenience_fee.fixed,
      convenience_tax_percent: settings.convenience_fee.tax_percent,
      convenience_cap: settings.convenience_fee.cap,
      parent_choice: settings.parent_choice,
      parent_order_lock: settings.parent_order_lock,
    },
  });

  const gateway = form.watch("gateway_enabled");
  const parentChoice = form.watch("parent_choice") ?? "due_only";
  const consume = form.watch("consume") ?? "fee_first";
  const proRata = form.watch("pro_rata") ?? "off";

  /*
   * The worked example, computed by the real function rather than written out.
   *
   * A school deciding whether to pass the gateway's charge on is deciding what
   * four hundred families will be charged, and the only way to make that
   * concrete is to show it on a round number. Running `convenienceFeeFor` means
   * the sentence cannot drift from what the order path will actually do.
   */
  const surcharge = convenienceFeeFor(2000, {
    borne_by: form.watch("convenience_borne_by") ?? "school",
    percent: Number(form.watch("convenience_percent")) || 0,
    fixed: Number(form.watch("convenience_fixed")) || 0,
    tax_percent: Number(form.watch("convenience_tax_percent")) || 0,
    cap: Number(form.watch("convenience_cap")) || 0,
  });
  const borneBy = form.watch("convenience_borne_by") ?? "school";
  const passOn = borneBy === "parent";

  function onSubmit(values: GlobalSettingsInput) {
    startTransition(async () => {
      const result = await saveGlobalSettings(values);
      if (
        handleActionResult(form, result, {
          successMessage: "Global settings saved.",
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
          icon={Globe}
          title="Rules for the whole fee module"
          canEdit={canEdit}
        >
          These settings reach every screen in Fees, not only the counter: whether
          parents can pay online at all, whether a payment clears the fee or
          the fine first, and what a student who joins in the middle of the
          year has to pay. Who approves a refund or a discount is on the
          Approvals tab.
        </SettingsLede>

        <SettingsCard
          accent="sky"
          icon={CreditCard}
          tone={gateway ? "primary" : "neutral"}
          active={gateway}
          title="Online payment"
          badge={
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                gateway
                  ? "bg-primary-subtle text-primary-subtle-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {gateway ? "Parents can pay online" : "Switched off"}
            </span>
          }
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="gateway_enabled"
              label="Payment gateway for fees"
              help={
                <FeeHelp iconOnly title="Payment gateway for fees">
                  {"The main switch for every payment link and the public payment page. It is checked before the gateway's own login details. So a school changing payment provider can switch it off here, instead of letting parents meet the failure at the bank's end. If it is off, creating a payment link is refused, with a message naming this switch."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
          </SettingsRules>
        </SettingsCard>

        {/* Sits under the gateway switch because it only means anything when
            the gateway is on — what a family may CHOOSE is a question about
            the portal's payment screen, and there is no payment screen with
            the master switch off. */}
        <SettingsCard
          accent="violet"
          icon={Users}
          tone={parentChoice === "select" ? "primary" : "neutral"}
          active={parentChoice === "select"}
          title="What a parent may choose to pay"
          description="Applies to the parent portal only. The fee counter is not affected. A clerk has always been able to allocate a payment to whichever lines they decide, because a clerk is a staff member acting for the school."
          badge={
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                parentChoice === "select"
                  ? "bg-primary-subtle text-primary-subtle-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {parentChoice === "select" ? "Parents pick the lines" : "Due amounts only"}
            </span>
          }
        >
          <fieldset className="space-y-2">
            <legend className="sr-only">What a parent may choose to pay</legend>
            {(
              [
                [
                  "due_only",
                  "Only the amounts the school has worked out",
                  "The portal offers two buttons: what has fallen due, and the whole year. A family pays one or the other. This is how the portal behaved before this setting existed.",
                ],
                [
                  "select",
                  "Let the family tick the instalments they can pay",
                  "Each unpaid instalment gets a checkbox, with a running total and one Pay button. For families who pay in irregular amounts rather than by term.",
                ],
              ] as const
            ).map(([value, label, note]) => (
              <div
                key={value}
                className={cn(
                  "flex items-start gap-1 rounded-lg border p-1 transition-colors",
                  parentChoice === value
                    ? "border-primary/45 bg-primary-subtle"
                    : "border-border hover:bg-accent/60",

                )}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer gap-3 p-2">
                  <input
                    type="radio"
                    name="parent_choice"
                    value={value}
                    checked={parentChoice === value}
                    disabled={!canEdit}
                    onChange={() =>
                      form.setValue("parent_choice", value, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span className="space-y-1">
                    <span className="block text-sm font-medium">{label}</span>
                  </span>
                </label>
                <FeeHelp iconOnly title={label}>{note}</FeeHelp>
              </div>
            ))}
          </fieldset>

          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="parent_order_lock"
              label="Older instalments must be paid first"
              help={
                <FeeHelp iconOnly title="Older instalments must be paid first">
                  {"Everything due before a ticked instalment must be paid in the same payment. Two fee heads due on the same day count as one tier, so a family can still pay them together or separately. If this is off, a family may pay Quarter 3 while Quarter 1 is still unpaid. That leaves the school with an arrear that is hard to explain, a fine still running on it, and a receipt saying the family has paid. This is checked on the server against a freshly read fee card, not only by the checkbox."}
                </FeeHelp>
              }
              disabled={!canEdit || parentChoice !== "select"}
            />
          </SettingsRules>
          {parentChoice !== "select" && (
            <SettingsNote>
              This rule applies only when families are allowed to tick instalments. With
              “due amounts only”, the school has already decided what is being paid.
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsCard
          accent="amber"
          icon={ListOrdered}
          title="Which is paid first: the fee or the fine"
          description="When a payment is not enough to cover both, this decides which one is cleared first. It is applied at the counter as soon as a clerk enters a lump sum in Spread across, and the receipt is saved with exactly that split. Parents do check this arithmetic, so the example under each choice is worked out by the same code the counter uses."
        >
          <fieldset className="space-y-2">
            <legend className="sr-only">Order of settlement</legend>
            {(
              [
                ["fee_first", "Pay the fee first, then the fine"],
                ["fine_first", "Pay the fine first, then the fee"],
              ] as const
            ).map(([value, label]) => (
              <div
                key={value}
                className={cn(
                  "flex items-start gap-1 rounded-lg border p-1 transition-colors",
                  consume === value
                    ? "border-primary/45 bg-primary-subtle"
                    : "border-border hover:bg-accent/60",

                )}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer gap-3 p-2">
                  <input
                    type="radio"
                    name="consume"
                    value={value}
                    checked={consume === value}
                    disabled={!canEdit}
                    onChange={() =>
                      form.setValue("consume", value, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span className="space-y-1">
                    <span className="block text-sm font-medium">{label}</span>
                    <Worked order={value} />
                  </span>
                </label>
                <FeeHelp iconOnly title={label}>{value === "fee_first" ? "The payment covers the fee first. Any remainder goes toward the late fee." : "The payment covers the late fee first. Any remainder goes toward the fee."}</FeeHelp>
              </div>
            ))}
          </fieldset>
        </SettingsCard>

        <SettingsCard
          accent="emerald"
          icon={CreditCard}
          tone={passOn ? "primary" : "neutral"}
          active={passOn}
          title="Who pays the gateway's charge"
          badge={
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                passOn
                  ? "bg-primary-subtle text-primary-subtle-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {passOn ? "Parent pays" : "School absorbs"}
            </span>
          }
          description={
            <>
              A gateway keeps a commission, and GST on that commission.
              Absorbed, a {formatCurrency(2000)} bill leaves the school with{" "}
              <strong>less</strong> than it billed. Passed on, the parent is
              charged the extra and the school receives exactly{" "}
              {formatCurrency(2000)}.
            </>
          }
        >
          <fieldset className="space-y-2">
            <legend className="sr-only">Who bears the gateway charge</legend>
            {(
              [
                {
                  value: "school" as const,
                  label: "The school absorbs it",
                  note: "How this has always worked. The settlement arrives short by the commission.",
                },
                {
                  value: "parent" as const,
                  label: "The parent pays it",
                  note: "Added on top of the fee at checkout. The school receives the full amount it billed.",
                },
              ]
            ).map((option) => (
              <div
                key={option.value}
                className={cn(
                  "flex items-start gap-1 rounded-lg border p-1 transition-colors",
                  borneBy === option.value
                    ? "border-primary/45 bg-primary-subtle"
                    : "border-border hover:bg-accent/60",

                )}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer gap-3 p-2">
                  <input
                    type="radio"
                    disabled={!canEdit}
                    name="convenience_borne_by"
                    value={option.value}
                    checked={borneBy === option.value}
                    onChange={() =>
                      form.setValue("convenience_borne_by", option.value, {
                        shouldDirty: true,
                      })
                    }
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{option.label}</span>
                  </span>
                </label>
                <FeeHelp iconOnly title={option.label}>{option.note}</FeeHelp>
              </div>
            ))}
          </fieldset>

          {passOn && (
            <div className="mt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-4 2xl:grid-fill-4">
                {(
                  [
                    { name: "convenience_percent" as const, label: "Percent of fee", note: "The portion of the fee amount added to the gateway charge. Enter 2 for 2%." },
                    { name: "convenience_fixed" as const, label: "Flat, per payment", note: "A flat amount added once per payment, alongside any percentage charge." },
                    { name: "convenience_tax_percent" as const, label: "GST on the charge", note: "The GST rate applied to the gateway charge." },
                    { name: "convenience_cap" as const, label: "Cap (0 = none)", note: "The maximum gateway charge including GST. Enter 0 to leave it uncapped." },
                  ]
                ).map((box) => (
                  <div key={box.name} className="space-y-1">
                    <div className="flex items-center gap-1">
                                          <label htmlFor={box.name} className="text-xs font-medium">
                        {box.label}
                      </label>
                      <FeeHelp iconOnly title={box.label}>{box.note}</FeeHelp>
                    </div>
                    <input
                      id={box.name}
                      type="number"
                      step="0.01"
                      min={0}
                      disabled={!canEdit}
                      {...form.register(box.name, { valueAsNumber: true })}
                      className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-sm tabular-nums disabled:opacity-60"
                    />
                  </div>
                ))}
              </div>

              {/*
                The worked example, computed by the real function.

                A school setting 2% and 18% cannot picture the result, and the
                result is what four hundred families will ring up about if it
                surprises them. Running `convenienceFeeFor` means this sentence
                cannot drift from what the order path actually charges.
              */}
              <div className="rounded-lg border border-border bg-surface px-4 py-3">
                <p className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                  On a {formatCurrency(2000)} bill
                </p>
                <dl className="mt-2 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Fee billed</dt>
                    <dd className="tabular-nums">{formatCurrency(surcharge.fee)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Gateway charge</dt>
                    <dd className="tabular-nums">{formatCurrency(surcharge.charge)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">GST on the charge</dt>
                    <dd className="tabular-nums">{formatCurrency(surcharge.tax)}</dd>
                  </div>
                  <div className="flex justify-between gap-3 border-t border-border pt-1 font-semibold">
                    <dt>The parent pays</dt>
                    <dd className="tabular-nums">{formatCurrency(surcharge.total)}</dd>
                  </div>
                </dl>
                <p className="mt-2.5 text-xs leading-relaxed text-success-strong">
                  The school receives the full {formatCurrency(surcharge.fee)} it billed.
                  {surcharge.capped ? " The cap applied to this bill." : ""}
                </p>
              </div>
            </div>
          )}
        </SettingsCard>

        <SettingsCard
          accent="lime"
          icon={CalendarRange}
          tone={proRata === "off" ? "neutral" : "primary"}
          active={proRata !== "off"}
          title="Part fees for a student who joins mid-year"
          badge={
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                proRata === "off"
                  ? "bg-muted text-muted-foreground"
                  : "bg-primary-subtle text-primary-subtle-foreground",
              )}
            >
              {proRata === "off" ? "Whole year" : PRO_RATA_LABELS[proRata]}
            </span>
          }
          description={
            <>
              What a student who is admitted <strong>during</strong> the year has to pay. A student who is already in the school is never affected.
              The rule only looks at an admission date that falls inside the
              year being billed. That is why it is safe to switch on at a
              school that has been running for years.
            </>
          }
        >
          <fieldset className="space-y-2">
            <legend className="sr-only">Pro rata basis</legend>
            {PRO_RATA_BASES.map((value) => (
              <div
                key={value}
                className={cn(
                  "flex items-start gap-1 rounded-lg border p-1 transition-colors",
                  proRata === value
                    ? "border-primary/45 bg-primary-subtle"
                    : "border-border hover:bg-accent/60",

                )}
              >
                <label className="flex min-w-0 flex-1 cursor-pointer gap-3 p-2">
                  <input
                    type="radio"
                    name="pro_rata"
                    value={value}
                    checked={proRata === value}
                    disabled={!canEdit}
                    onChange={() =>
                      form.setValue("pro_rata", value, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span className="space-y-1">
                    <span className="block text-sm font-medium">
                      {PRO_RATA_LABELS[value]}
                    </span>
                    <ProRataWorked basis={value} />
                  </span>
                </label>
                <FeeHelp iconOnly title={PRO_RATA_LABELS[value]}>{PRO_RATA_NOTES[value]}</FeeHelp>
              </div>
            ))}
          </fieldset>

          {proRata !== "off" && <ProRataSample basis={proRata} />}

          {proRata !== "off" && (
            <SettingsNote tone="warning">
              <strong>
                This changes what mid-year joiners owe, on every screen.
              </strong>{" "}
              The fee card, the counter, the dues register, the challan and the
              parent portal all use the same calculation, so they all change
              together the moment you save. Two things are never reduced: a fee
              line whose instalment has no dates, and a <em>new admission</em>{" "}
              fee, which is charged exactly because the child is new.
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsFooter
          canEdit={canEdit}
          pending={pending}
          dirty={form.formState.isDirty}
          label="Save global settings"
        />

        <SettingsCard
          icon={Wrench}
          title="Not built yet, and why"
          description="These are listed here instead of being shown as switches. A switch for something that does not exist would save a setting that is never used, and that is usually discovered only during an audit."
        >
          <dl className="divide-y divide-border text-sm">
            {ABSENT.map(([label, why]) => (
              <div
                key={label}
                className="grid gap-x-6 gap-y-0.5 py-2.5 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]"
              >
                <dt className="font-medium text-foreground">{label}</dt>
                <dd className="text-muted-foreground">{why}</dd>
              </div>
            ))}
          </dl>
        </SettingsCard>
      </form>
    </Form>
  );
}

/** What the reference product ships here that this one does not, and why not. */
const ABSENT: ReadonlyArray<readonly [string, string]> = [
  ["Tally / accounting integration", "there is no accounting export yet"],
  ["Recurring payment (e-NACH)", "no bank mandates can be registered"],
  ["EMI through a lender", "no lender is connected"],
  ["Mobile app widgets", "there is no mobile app"],
  [
    "Security deposit adjustment",
    "a deposit is a fee head here, not a balance",
  ],
  [
    "Parent and student login rules",
    "the family portal has its own permission list",
  ],
  [
    "Back-dated collection window",
    "a receipt is always dated the day it was written",
  ],
];

/**
 * One line under each radio: what this basis does to the month a child joins.
 *
 * The full sample is the table below the fieldset; this is the one figure that
 * distinguishes the three options, kept beside the option itself so the choice
 * can be made without reading further.
 */
function ProRataWorked({ basis }: { basis: ProRataBasis }) {
  const october = proRataFor({ ...SAMPLE_YEAR, basis, period: SAMPLE_OCT });
  const september = proRataFor({ ...SAMPLE_YEAR, basis, period: SAMPLE_SEP });

  // "A ₹2,400 instalment becomes ₹2,400" is not an example, it is noise. The
  // option's own sentence already says every student is billed in full.
  if (basis === "off") return null;

  return (
    <span className="block text-xs text-muted-foreground tabular-nums">
      A ₹2,400 October instalment becomes{" "}
      {formatCurrency(proRate(2400, october))} · a ₹2,400 September instalment
      becomes {formatCurrency(proRate(2400, september))}
    </span>
  );
}

const SAMPLE_YEAR = {
  sessionStart: "2026-04-01",
  sessionEnd: "2027-03-31",
  joinedOn: "2026-10-12",
} as const;
const SAMPLE_OCT = { start: "2026-10-01", end: "2026-10-31" } as const;
const SAMPLE_SEP = { start: "2026-09-01", end: "2026-09-30" } as const;

/**
 * The whole rule on one child, priced by the real function.
 *
 * ── Why a table and not a sentence ────────────────────────────────────────
 * Three things about pro rata surprise people, and prose carries none of them:
 * that two heads on two schedules split DIFFERENTLY on the same joining date;
 * that the instalments before they arrived drop to nothing rather than being
 * reduced; and that a line whose schedule has no period dates falls back to the
 * year and is therefore charged even for a month the child was absent.
 *
 * Every figure here is `proRate(price, proRataFor(...))` — the same call the
 * fee card makes — so this cannot drift from what a family is actually billed.
 */
function ProRataSample({ basis }: { basis: ProRataBasis }) {
  const rows = [
    {
      head: "Tuition",
      schedule: "Monthly",
      period: "Sep 1 – 30",
      price: 2400,
      span: SAMPLE_SEP as { start: string | null; end: string | null },
    },
    {
      head: "Tuition",
      schedule: "Monthly",
      period: "Oct 1 – 31",
      price: 2400,
      span: SAMPLE_OCT as { start: string | null; end: string | null },
    },
    {
      head: "Tuition",
      schedule: "Monthly",
      period: "Nov 1 – 30",
      price: 2400,
      span: { start: "2026-11-01", end: "2026-11-30" },
    },
    {
      head: "Transport",
      schedule: "Quarterly",
      period: "Jul 1 – Sep 30",
      price: 6000,
      span: { start: "2026-07-01", end: "2026-09-30" },
    },
    {
      head: "Transport",
      schedule: "Quarterly",
      period: "Oct 1 – Dec 31",
      price: 6000,
      span: { start: "2026-10-01", end: "2026-12-31" },
    },
    {
      head: "Lab fee",
      schedule: "Monthly",
      period: "not dated",
      price: 2400,
      span: { start: null, end: null },
    },
  ];

  const priced = rows.map((row) => {
    const share = proRataFor({ ...SAMPLE_YEAR, basis, period: row.span });
    return { ...row, charged: proRate(row.price, share) };
  });

  const listed = priced.reduce((sum, row) => sum + row.price, 0);
  const charged = priced.reduce((sum, row) => sum + row.charged, 0);

  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3">
      <p className="text-xs font-medium text-foreground">
        Example — a child admitted on <strong>12 October</strong>, in a year
        running 1 Apr – 31 Mar
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Tuition is billed monthly, transport quarterly, and one fee head has no
        dates on its schedule. Every figure below is worked out by the same code
        the fee card uses.
      </p>

      <div className="-mx-1 mt-2 overflow-x-auto px-1">
        <table className="w-full min-w-[30rem] text-xs tabular-nums">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="py-1.5 pr-3 font-medium">
                Head
              </th>
              <th scope="col" className="py-1.5 pr-3 font-medium">
                Schedule
              </th>
              <th scope="col" className="py-1.5 pr-3 font-medium">
                Period
              </th>
              <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                Listed
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Charged
              </th>
            </tr>
          </thead>
          <tbody>
            {priced.map((row) => (
              <tr
                key={`${row.head}-${row.period}`}
                className="border-b border-border/60 last:border-0"
              >
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                  {row.head}
                </th>
                <td className="py-1.5 pr-3 text-muted-foreground">
                  {row.schedule}
                </td>
                <td
                  className={cn(
                    "py-1.5 pr-3",
                    row.period === "not dated"
                      ? "text-warning-strong"
                      : "text-muted-foreground",
                  )}
                >
                  {row.period}
                </td>
                <td className="py-1.5 pr-3 text-right text-muted-foreground">
                  {formatCurrency(row.price)}
                </td>
                <td
                  className={cn(
                    "py-1.5 text-right font-medium",
                    row.charged === 0
                      ? "text-muted-foreground"
                      : row.charged < row.price
                        ? "text-primary-strong"
                        : "text-foreground",
                  )}
                >
                  {formatCurrency(row.charged)}
                </td>
              </tr>
            ))}
            <tr className="border-t border-border">
              <th
                scope="row"
                colSpan={3}
                className="py-1.5 pr-3 text-left font-medium"
              >
                Total this child pays
              </th>
              <td className="py-1.5 pr-3 text-right text-muted-foreground line-through">
                {formatCurrency(listed)}
              </td>
              <td className="py-1.5 text-right font-semibold">
                {formatCurrency(charged)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
        <li>
          <strong className="text-foreground">
            Two schedules, two answers.
          </strong>{" "}
          Tuition is split by the month and transport by the quarter, each using
          the dates set on its own schedule.
        </li>
        <li>
          <strong className="text-foreground">
            Before the child joined, nothing is charged.
          </strong>{" "}
          September and the July quarter come to zero under both choices.
        </li>
        <li>
          <strong className="text-warning-strong">
            A schedule with no dates falls back to the year.
          </strong>{" "}
          The lab fee is charged {formatCurrency(priced[5].charged)} of{" "}
          {formatCurrency(priced[5].price)}, which is the share of the whole
          year. It cannot be split by month because it has no month. Put dates
          on the schedule to bill it exactly.
        </li>
      </ul>
    </div>
  );
}

/**
 * The example, computed rather than written out.
 *
 * The reference product prints its worked example as static prose. Running the
 * real function instead means the sentence cannot drift from the behaviour —
 * if `distribute` ever changes, this changes with it.
 */
function Worked({ order }: { order: GlobalSettings["consume"] }) {
  const [applied] = distribute(1000, [{ due: 1000, fine: 100 }], order);
  const feeLeft = 1000 - applied.fee;
  const fineLeft = 100 - applied.fine;

  return (
    <span className="block text-xs text-muted-foreground tabular-nums">
      Example — ₹1,000 fee and ₹100 fine are owed, and ₹1,000 is paid:{" "}
      {formatCurrency(applied.fee)} goes to the fee and{" "}
      {formatCurrency(applied.fine)} to the fine. Still owing:{" "}
      {formatCurrency(feeLeft)} fee and {formatCurrency(fineLeft)} fine
      {feeLeft > 0 ? ", and the fine keeps growing on what is left." : "."}
    </span>
  );
}
