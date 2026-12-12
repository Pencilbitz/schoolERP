"use client";

import { FeeHelp } from "@/features/fees/ui/fee-help";
import { zodResolver } from "@hookform/resolvers/zod";
import { Lock, PenLine, Printer, Ruler, ScrollText } from "@/components/icon-set";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";

import { SwitchField, TextField } from "@/components/shared/form-fields";
import { Form } from "@/components/ui/form";
import { saveGeneralSettings } from "@/features/fees/actions";
import {
  RULE_ROW,
  SettingsCard,
  SettingsFooter,
  SettingsLede,
  SettingsNote,
  SettingsRules,
} from "@/features/fees/settings-chrome";
import type { GeneralSettings } from "@/features/fees/fee-policy";
import {
  generalSettingsSchema,
  type GeneralSettingsInput,
} from "@/features/fees/schema";
import { useTransition } from "@/hooks/use-transition";
import { handleActionResult } from "@/lib/forms";
import { cn } from "@/lib/utils";

/**
 * Fee Settings — General.
 *
 * Every switch here binds to something on the server, and the sentence under
 * each label says where: a school turning "lock collection" on is entitled to
 * know whether it stops a receipt or merely greys out a button.
 *
 * The lock card is the one place in this module that takes the danger tone. It
 * is not decoration: saved on, nothing in the school can take a rupee, and a
 * rule with that reach should not look like the signatory's name.
 */
export function GeneralSettingsForm({
  settings,
  canEdit,
}: {
  settings: GeneralSettings;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<GeneralSettingsInput>({
    resolver: zodResolver(generalSettingsSchema),
    values: { ...settings },
  });

  const locked = form.watch("lock_collection");

  function onSubmit(values: GeneralSettingsInput) {
    startTransition(async () => {
      const result = await saveGeneralSettings(values);
      if (
        handleActionResult(form, result, {
          successMessage: "General settings saved.",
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
          icon={ScrollText}
          title="Your school’s own paperwork and limits"
          canEdit={canEdit}
        >
          Who signs a fee document, whether the counter is open at all, what a receipt
          prints, and two limits the school sets on itself. Everything on this
          tab is applied on the server. The line under each field says exactly
          what it changes.
        </SettingsLede>

        <SettingsCard
          accent="violet"
          icon={PenLine}
          title="Who signs fee documents"
          description="This name and designation are printed on paid fee certificates, due certificates and receipts."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="signatory_name"
              label="Name"
              help={
                <FeeHelp iconOnly title="Name">
                  {"Printed wherever a design uses the {{signatory_name}} field."}
                </FeeHelp>
              }
              placeholder="e.g. R. Sundaram"
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="signatory_role"
              label="Designation"
              help={
                <FeeHelp iconOnly title="Designation">
                  {"Printed from the {{signatory_role}} field."}
                </FeeHelp>
              }
              placeholder="Principal"
              disabled={!canEdit}
            />
          </div>
        </SettingsCard>

        <SettingsCard
          accent="amber"
          icon={Lock}
          tone={locked ? "danger" : "neutral"}
          active={locked}
          title="Stop fee collection"
          badge={
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
                locked
                  ? "bg-destructive-subtle text-destructive"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {locked ? "Counter closed" : "Counter open"}
            </span>
          }
          description="Use this for a day-end count, an audit, or a change of academic year. It is applied on the server, so a clerk who still has yesterday's page open is also stopped."
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="lock_collection"
              label="Stop all fee collection and payment"
              help={
                <FeeHelp iconOnly title="Stop all fee collection and payment">
                  {"No payment can be taken and no challan can be issued while this is on."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
          </SettingsRules>

          {locked && (
            <>
              <TextField
                control={form.control}
                name="lock_reason"
                label="Reason"
                help={
                  <FeeHelp iconOnly title="Reason">
                    {"Shown to anyone who is stopped, so they know whether to wait or to ask someone."}
                  </FeeHelp>
                }
                placeholder="e.g. Day-end count in progress — reopens at 9am"
                disabled={!canEdit}
              />
              <SettingsNote tone="danger">
                While this is saved as on, nobody can write a receipt or issue a
                challan — not even an administrator. Switch it off to open the
                counter again.
              </SettingsNote>
            </>
          )}
        </SettingsCard>

        <SettingsCard
          accent="sky"
          icon={Printer}
          title="What a receipt prints"
          description="Two rules about the paper a family goes home with: one blocks a repeated cheque number, one fills in the address."
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="validate_reference"
              label="Refuse a transaction number that has already been used"
              help={
                <FeeHelp iconOnly title="Refuse a transaction number that has already been used">
                  {"The same cheque number entered twice is either a duplicate receipt or a typing mistake. Both are usually found weeks later, when the accounts are checked. Cancelled receipts release their number so it can be used again."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="show_address_on_receipt"
              label="Print the family’s address on fee documents"
              help={
                <FeeHelp iconOnly title="Print the family’s address on fee documents">
                  {"Fills in the {{student_address}} field. If this is off, the space is simply left blank, so a parent never sees {{student_address}} printed on their receipt."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
          </SettingsRules>
        </SettingsCard>

        <SettingsCard
          accent="emerald"
          icon={Ruler}
          title="Limits your school sets on itself"
          description="Put 0 in the box for no limit. That is how it starts."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="admission_no_padding"
              label="Pad the admission number on a challan to (digits)"
              help={
                <FeeHelp iconOnly title="Pad the admission number on a challan to (digits)">
                  {"Bank challan scanners need every number to be the same length. Only numbers made entirely of digits are padded with leading zeros. A number like 2024/117 is left unchanged."}
                </FeeHelp>
              }
              type="number"
              min={0}
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="backdate_days"
              label="Most days back a receipt may be dated"
              help={
                <FeeHelp iconOnly title="Most days back a receipt may be dated">
                  {"Stops a payment being entered against a day your cash book has already closed. Someone with the fees approve permission can still date a receipt further back to correct a mistake. 0 means no limit."}
                </FeeHelp>
              }
              type="number"
              min={0}
              max={366}
              disabled={!canEdit}
            />
          </div>

          {/*
            "Most concessions one student may have" used to be the other box in
            this pair. It moved to the Concessions tab in 0350, where the three
            rules that complete it live — what happens AT that number, and the
            ceilings on how much of a bill may be given away.

            A pointer rather than a silent removal: this is the screen somebody
            looking for the cap will open, because it is where it was.
          */}
          <SettingsNote>
            Looking for <strong>“most concessions one student may have”</strong>? It moved to the{' '}
            <Link
              href="/settings/fee-collection?tab=concessions"
              className="font-medium underline underline-offset-2"
            >
              Concessions tab
            </Link>
            , beside the rules that go with it — what happens when a student is at that number, and
            the most of a bill that may be given away. Your school’s own figure came with it.
          </SettingsNote>
        </SettingsCard>

        <SettingsFooter
          canEdit={canEdit}
          pending={pending}
          dirty={form.formState.isDirty}
          label="Save general settings"
        />
      </form>
    </Form>
  );
}
