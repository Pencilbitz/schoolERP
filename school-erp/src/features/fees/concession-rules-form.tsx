'use client';

import { FeeHelp } from "@/features/fees/ui/fee-help";
import { zodResolver } from '@hookform/resolvers/zod';
import { Hash, Layers, Percent, Scale } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { SelectField, TextField } from '@/components/shared/form-fields';
import { Form } from '@/components/ui/form';
import { saveConcessionRules } from '@/features/fees/actions';
import {
  describeConcessionRules,
  type ConcessionRules,
} from '@/features/fees/concession-rules';
import {
  concessionRulesSchema,
  type ConcessionRulesInput,
} from '@/features/fees/schema';
import {
  SettingsCard,
  SettingsFooter,
  SettingsLede,
  SettingsNote,
} from '@/features/fees/settings-chrome';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * Fee Settings — Concessions (0350).
 *
 * ── What this tab is for, and what it is not ───────────────────────────────
 * Approvals answers "who signs for a discount this big" and "what may this clerk
 * propose at all". Both are about the PERSON. This tab is the only place in the
 * module that asks the question from the STUDENT's side: how many discounts may
 * land on one child, and how much of their bill may be given away in total.
 *
 * A school can have every signature in place and every clerk inside their
 * ceiling and still end up with a child holding five overlapping concessions
 * that add to more than the fee — because nothing was ever asked from here.
 *
 * ── Why the count and the mode are one card ────────────────────────────────
 * "At most two" is not a rule until it says what happens at two, and the two
 * answers are genuinely different products: one refuses the third concession at
 * the window, the other records it and lets the bill choose. Splitting them
 * across two cards would let a school set one and not the other.
 *
 * ── Why the worked summary is at the bottom ────────────────────────────────
 * Four numbers and a mode do not read as a policy. The summary restates them as
 * the sentences a bursar would say out loud, from the same function the server
 * uses, so what the screen claims and what the bill does cannot drift.
 *
 * Every field here binds on the server. The count and the annual total refuse an
 * assignment outright (`concessionGate` in `actions.ts`); the per-line ceiling and
 * the best-N mode are arithmetic and bind in `applyConcessions`, which is the one
 * function the fee card, the dues register, the counter, the challan and the
 * parent portal all compute through.
 */
export function ConcessionRulesForm({
  settings,
  canEdit,
}: {
  settings: ConcessionRules;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ConcessionRulesInput>({
    resolver: zodResolver(concessionRulesSchema),
    values: { ...settings },
  });

  const watched = form.watch();
  const count = Number(watched.max_count) || 0;
  const mode = watched.over_count ?? 'refuse';

  /*
   * The summary is computed from the FORM rather than from the saved settings,
   * so it moves as the boxes are typed in. Coerced through Number because every
   * `TextField` hands back a string and `describeConcessionRules` is the same
   * function the server calls with real numbers — handing it "60" would print
   * "60% of the year" by luck and compare wrongly the first time it has to.
   */
  const summary = describeConcessionRules({
    max_count: count,
    over_count: mode,
    max_annual_percent: Number(watched.max_annual_percent) || 0,
    max_annual_amount: Number(watched.max_annual_amount) || 0,
    max_line_percent: Number(watched.max_line_percent) || 0,
    max_line_amount: Number(watched.max_line_amount) || 0,
  });

  function onSubmit(values: ConcessionRulesInput) {
    startTransition(async () => {
      const result = await saveConcessionRules(values);
      if (handleActionResult(form, result, { successMessage: 'Concession rules saved.' })) {
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <SettingsLede icon={Scale} title="What one student may be given" canEdit={canEdit}>
          How many concessions may sit on one child, and how much of their fee may be
          given away. Put 0 in any box for no limit. That is how all four
          start, so nothing here changes a single bill until you set
          something.
        </SettingsLede>

        <SettingsCard
          accent="violet"
          icon={Hash}
          title="How many concessions one student may hold"
          description="Approved concessions and concessions waiting for approval are counted together. A concession sitting in the approval queue still uses up a slot."
          active={count > 0}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="max_count"
              label="Most concessions per student"
              help={
                <FeeHelp iconOnly title="Most concessions per student">
                  {"0 means no limit."}
                </FeeHelp>
              }
              type="number"
              min={0}
              max={20}
              disabled={!canEdit}
            />
            <SelectField
              control={form.control}
              name="over_count"
              label="When a student is already at that number"
              help={
                <FeeHelp iconOnly title="When a student is already at that number">
                  {"Choose whether to refuse a new concession or keep it and apply only the largest concessions to each eligible fee line."}
                </FeeHelp>
              }
              options={[
                { value: 'refuse', label: 'Refuse the new one' },
                { value: 'best', label: `Count only the best ${count > 0 ? count : 'N'}` },
              ]}
              disabled={!canEdit || count === 0}
            />
          </div>

          {count > 0 && mode === 'best' && (
            <SettingsNote>
              Counted <strong>per line</strong>. Where three concessions reach the same head in the
              same instalment, the {count} that take the most off that line are applied and the
              others are not — so a concession for the bus and a concession for tuition do not
              compete, because they are not discounting the same money. The fee card names anything
              that counted for nothing.
            </SettingsNote>
          )}

          {count > 0 && mode === 'refuse' && (
            <SettingsNote tone="warning">
              Lowering this number does <strong>not</strong> take concessions off students who
              already have more. It governs what can be assigned from now on. Switching off three of
              a child’s five concessions would re-bill a family against receipts they already hold —
              use <strong>count only the best</strong> if you want the bill itself to choose.
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsCard
          accent="emerald"
          icon={Percent}
          title="The most that may be given away, per student per year"
          description="Counted across every concession a student holds. If you set both, the lower limit applies."
          active={
            Number(watched.max_annual_percent) > 0 || Number(watched.max_annual_amount) > 0
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="max_annual_percent"
              label="As a share of the year’s fee (%)"
              help={
                <FeeHelp iconOnly title="As a share of the year’s fee (%)">
                  {"Measured against the fees a concession can actually apply to. Bus fares and charges raised at the counter are never discounted, so they are not included."}
                </FeeHelp>
              }
              type="number"
              min={0}
              max={100}
              step="0.01"
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="max_annual_amount"
              label="As a figure (₹)"
              help={
                <FeeHelp iconOnly title="As a figure (₹)">
                  {"A flat ceiling on the whole year, whatever the bill comes to."}
                </FeeHelp>
              }
              type="number"
              min={0}
              step="0.01"
              disabled={!canEdit}
            />
          </div>

          <SettingsNote>
            This limit does two things. A student who has already reached it{' '}
            <strong>cannot be assigned another concession</strong> at all. And where the concessions
            on a bill add to more than it, the bill itself is capped: the discount runs from the{' '}
            <strong>earliest instalment</strong> until the limit is used up, and the family pays full price from there. Oldest
            first, so an instalment already paid at a discount is never
            reopened. The fee card says in words when this has happened.
          </SettingsNote>
        </SettingsCard>

        <SettingsCard
          accent="sky"
          icon={Layers}
          title="The most that may come off any one line"
          description="One fee head, in one instalment. This is a separate question from the yearly total: a child who is free in April and pays full price in May is at 50% for the year and at 100% on one line."
          active={Number(watched.max_line_percent) > 0 || Number(watched.max_line_amount) > 0}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="max_line_percent"
              label="As a share of the line (%)"
              help={
                <FeeHelp iconOnly title="As a share of the line (%)">
                  {"100 means a line may be reduced to zero, which is what happens now when no limit is set."}
                </FeeHelp>
              }
              type="number"
              min={0}
              max={100}
              step="0.01"
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="max_line_amount"
              label="As a figure (₹)"
              help={
                <FeeHelp iconOnly title="As a figure (₹)">
                  {"The most any single instalment of any single head may be discounted by."}
                </FeeHelp>
              }
              type="number"
              min={0}
              step="0.01"
              disabled={!canEdit}
            />
          </div>
        </SettingsCard>

        {summary.length > 0 ? (
          <SettingsNote tone="success">
            <span>
              <strong>What this school will do:</strong>
              <span className="mt-1.5 block space-y-1">
                {summary.map((line) => (
                  <span key={line} className="block">
                    · {line}
                  </span>
                ))}
              </span>
            </span>
          </SettingsNote>
        ) : (
          <SettingsNote>
            Nothing is limited. A student may hold any number of concessions and they may together
            take a bill to zero — which is how this module behaved before this tab existed.
          </SettingsNote>
        )}

        <SettingsFooter
          canEdit={canEdit}
          pending={pending}
          dirty={form.formState.isDirty}
          label="Save concession rules"
        />
      </form>
    </Form>
  );
}
