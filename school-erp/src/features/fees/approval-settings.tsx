"use client";

import { FeeHelp } from "@/features/fees/ui/fee-help";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Receipt,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
} from "@/components/icon-set";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";

import { SwitchField } from "@/components/shared/form-fields";
import { Form } from "@/components/ui/form";
import {
  RULE_ROW,
  SettingsCard,
  SettingsFooter,
  SettingsLede,
  SettingsNote,
  SettingsRules,
} from "@/features/fees/settings-chrome";
import { saveApprovalSettings } from "@/features/fees/actions";
import type { ApprovalSettings } from "@/features/fees/approval-policy";
import type {
  ApprovalBandSet,
  BandCandidate,
} from "@/features/fees/approval-band-policy";
import { ApprovalBandsEditor } from "@/features/fees/approval-bands-editor";
import {
  DiscountLimitsEditor,
  type LimitCandidate,
} from "@/features/fees/discount-limits-editor";
import type { DiscountLimitGroup } from "@/features/fees/discount-limits";
import type { FeeGrantRoster } from "@/features/fees/approval-roster";
import {
  approvalSettingsSchema,
  type ApprovalSettingsInput,
} from "@/features/fees/schema";
import { useTransition } from "@/hooks/use-transition";
import { ACTION_LABELS, PERMISSION_ACTIONS } from "@/lib/auth/permissions";
import { handleActionResult } from "@/lib/forms";
import { cn } from "@/lib/utils";

/**
 * Fee Settings — Approvals.
 *
 * ── Why this is a tab and not a paragraph on Global ────────────────────────
 * "A refund needs a second person to approve it" used to sit on Global, three
 * cards below the order fines are consumed in, and it was the only approval
 * control in the module — concessions and write-offs were hard-wired to wait,
 * cancelling a receipt was hard-wired not to, and the two-person rule existed
 * for refunds alone and was invisible until somebody hit it.
 *
 * Approval is one question — who has to sign for money the school gives back or
 * gives up — and a school answers it once, for all four acts, in one place.
 *
 * ── Why the roster is under the switches ──────────────────────────────────
 * Every switch here creates a queue. A queue needs somebody at the end of it,
 * and "who can approve a concession?" was previously answerable only by opening
 * Roles & permissions and reading one column out of a thirty-one page matrix.
 * Worse, a school could turn every switch on with nobody holding the grant and
 * find out when the first family asked why their discount had not come off.
 * The roster is read-only — granting belongs to the roles editor, under a
 * different permission — but it is read HERE, where the decision is made.
 *
 * ── Why "sign" became "approve" ───────────────────────────────────────────
 * Nobody signs anything: they press a button on a queue. The screen said
 * "countersign", "a second signature" and "striking a receipt", which are three
 * different words for two things that already have names in the product —
 * Approve, and Cancel. The words on this screen are now the words on the button
 * the person will actually press.
 */
export function ApprovalSettingsForm({
  settings,
  roster,
  bands,
  candidates,
  limits,
  limitCandidates,
  canEdit,
}: {
  settings: ApprovalSettings;
  roster: FeeGrantRoster;
  bands: ApprovalBandSet;
  candidates: BandCandidate[];
  /** The named ceilings on what one person may give away (0336). */
  limits: DiscountLimitGroup[];
  /** Everybody who may edit fees — the people a ceiling can be put on. */
  limitCandidates: LimitCandidate[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ApprovalSettingsInput>({
    resolver: zodResolver(approvalSettingsSchema),
    values: { ...settings },
  });

  const queues = [
    form.watch("concession_approval"),
    form.watch("adhoc_concession_approval"),
    form.watch("waiver_approval"),
    form.watch("refund_approval"),
    form.watch("cancel_queue"),
  ].filter(Boolean).length;
  const cancelNeedsApprove = form.watch("cancel_approval");
  const cancelQueue = form.watch("cancel_queue");
  const fourEyes = form.watch("four_eyes");

  /**
   * The configuration that looks careful and stops the school dead.
   *
   * Switches on, and nobody but an administrator holding the grant to answer
   * them. Administrators bypass the matrix, so it is not a deadlock — it is
   * every discount in the school queueing behind the two people who never
   * intended to be the approvals desk.
   */
  const nobodyToSign =
    (queues > 0 || cancelNeedsApprove || cancelQueue) &&
    roster.approvers.length === 0;

  /**
   * The other one: one person, both hats, and a rule that forbids it.
   *
   * A single approver plus the two-person rule means nothing that person raises
   * can ever be decided — by them or by anyone, since they are the only one who
   * may decide. Worth saying before a clerk meets it at the window.
   */
  const soloApprover =
    fourEyes &&
    queues > 0 &&
    roster.approvers.length === 1 &&
    roster.approvers[0].people <= 1 &&
    roster.admins === 0;

  function onSubmit(values: ApprovalSettingsInput) {
    startTransition(async () => {
      const result = await saveApprovalSettings(values);
      if (
        handleActionResult(form, result, {
          successMessage: "Approval rules saved.",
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
          icon={ShieldCheck}
          title="Who has to approve money the school gives back"
          canEdit={canEdit}
        >
          Four things reduce what a family owes, or hand money back: a discount, a
          write-off, a refund, and cancelling a receipt. The switches below
          decide whether each one needs a second person to approve it. The
          bands further down are more exact: how much can go through without
          asking anyone, and who approves above that. Every rule is checked
          when the action is saved, not by hiding a button.
        </SettingsLede>

        {nobodyToSign && (
          <SettingsNote tone="danger" icon={ShieldAlert}>
            <strong>No role can approve anything in Fees.</strong> These rules
            will leave every discount and refund waiting for an administrator,
            because nobody else has the Approve permission.{" "}
            <Link
              href="/settings/roles"
              className="font-medium underline underline-offset-2"
            >
              Give a role the Approve permission on Fee Configuration
            </Link>
            , or switch the rules below off.
          </SettingsNote>
        )}

        {soloApprover && (
          <SettingsNote tone="warning">
            <strong>
              Only one person can approve, and they cannot approve their own
              request.
            </strong>{" "}
            Anything {roster.approvers[0].roleName} raises will sit in the queue
            with nobody able to decide it. Either give a second role the Approve
            permission, or switch off the two-person rule below.
          </SettingsNote>
        )}

        <SettingsCard
          accent="violet"
          icon={UserCheck}
          tone={queues > 0 ? "primary" : "neutral"}
          title="What needs a second person to approve"
          badge={
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
                queues > 0
                  ? "bg-primary-subtle text-primary-subtle-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {queues === 0 ? "Nothing waits" : `${queues} of 4 wait`}
            </span>
          }
          description={
            <>
              On: the request is saved, but nothing changes on the bill until
              someone with the <strong>Approve</strong> permission on Fees
              decides it. Off: it takes effect the moment it is saved, and the
              record shows who did it.
            </>
          }
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="concession_approval"
              label="A discount (concession) given to a student"
              help={
                <FeeHelp iconOnly title="A discount (concession) given to a student">
                  {"If this is on, the discount waits under Fees, Concessions, Approve, and nothing is taken off the bill until it is approved. If it is off, giving the discount also approves it. The family's bill drops at once, and the person who gave it is recorded as the approver."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
            {/* Under the catalogue switch, because it is the same money given
                away by a different route — and a school reading this list wants
                the two discounts next to each other, not one of them filed
                under the counter. */}
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="adhoc_concession_approval"
              label="A one-off discount raised at the fee counter"
              help={
                <FeeHelp iconOnly title="A one-off discount raised at the fee counter">
                  {"The discount a clerk gives at the counter for a case with no scheme behind it, where the amount, the fee heads and the reason are all decided at that moment. If this is on, the discount waits under Fees, Concessions, Approve, and nothing is taken off the bill until it is approved. If it is off, the clerk who gives the discount also approves it."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="waiver_approval"
              label="Writing off a fee or a late fee"
              help={
                <FeeHelp iconOnly title="Writing off a fee or a late fee">
                  {"If this is on, the family still owes the money until the write-off is approved. If it is off, the amount is taken off the bill at once. Either way, you can never write off more than is still owed, because this is checked against the current balance."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="refund_approval"
              label="Refunding money the school has already receipted"
              help={
                <FeeHelp iconOnly title="Refunding money the school has already receipted">
                  {"If this is on, the refund waits, and the dues do not reopen until someone decides. This is safer, because a family should not be told they owe money again before the school has agreed to the refund. If it is off, the refund is recorded as approved at once."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
          </SettingsRules>
        </SettingsCard>

        <SettingsCard
          accent="sky"
          icon={Receipt}
          tone={cancelNeedsApprove || cancelQueue ? "primary" : "neutral"}
          active={cancelNeedsApprove || cancelQueue}
          title="Cancelling a receipt"
          description="A cancelled receipt keeps its number and can still be printed, stamped CANCELLED. But it no longer pays for anything, so the family's dues come back. This is the one action at the counter that removes money the school had recorded as received."
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="cancel_approval"
              label="Cancelling needs the Approve permission, not just Edit"
              help={
                <FeeHelp iconOnly title="Cancelling needs the Approve permission, not just Edit">
                  {"Off is how this starts, so anyone who can collect fees can also cancel a receipt. If you turn it on, that same clerk is refused with a message naming this setting, and only a role with Approve permission on Fees can cancel."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="cancel_queue"
              label="Cancelling a receipt waits for a second person"
              help={
                <FeeHelp iconOnly title="Cancelling a receipt waits for a second person">
                  {"If this is on, the clerk raises a request instead. The receipt stays valid, and the family's dues do not change until someone decides. It is cancelled at the moment of approval, by the approver, and both names are recorded. If it is off, it is cancelled at once."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
          </SettingsRules>

          {cancelQueue && (
            <SettingsNote tone="success" icon={ShieldCheck}>
              Requests appear on <strong>Fees → Cancel / Refund</strong>, where
              whoever the band below names decides them. A bounced cheque still
              cancels the receipt straight away — the bank has already taken the
              money back, so there is nothing to decide.
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsCard
          accent="emerald"
          icon={Users}
          tone={fourEyes ? "primary" : "neutral"}
          active={fourEyes}
          title="The two-person rule"
          badge={
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium",
                fourEyes
                  ? "bg-primary-subtle text-primary-subtle-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {fourEyes ? "On" : "Off"}
            </span>
          }
          description="Whether someone who can both raise and approve is allowed to approve their own request."
        >
          <SettingsRules>
            <SwitchField
              className={RULE_ROW}
              control={form.control}
              name="four_eyes"
              label="No one may approve their own request"
              help={
                <FeeHelp iconOnly title="No one may approve their own request">
                  {"This applies to discounts, write-offs, refunds and receipt cancellations. The person who raised it is refused with a message explaining why, instead of a disabled button with no explanation."}
                </FeeHelp>
              }
              disabled={!canEdit}
            />
          </SettingsRules>

          {!fourEyes && (
            <SettingsNote tone="warning">
              One person can give a discount and approve it in the same minute.
              For a small office that is often the honest arrangement, and the
              record still names them on both actions.
            </SettingsNote>
          )}
        </SettingsCard>

        <SettingsFooter
          canEdit={canEdit}
          pending={pending}
          dirty={form.formState.isDirty}
          label="Save approval rules"
        />
      </form>

      {/*
        The bands sit OUTSIDE the form above, and that is not a layout accident.
        They are rows in a table with their own action and their own audit line,
        while the switches are five booleans in one jsonb bag. Nested inside,
        every "Save bands" click would be a submit of the switches too, and a
        validation failure in a band would refuse a switch that had nothing
        wrong with it.
      */}
      <div className="space-y-4 pt-2">
        <div className="space-y-1 border-l-2 border-primary/40 pl-3">
          <h3 className="text-sm font-semibold">
            How much can go through before someone has to approve
          </h3>
          <p className="text-sm text-pretty text-muted-foreground">
            The switches above can only say “always” or “never”. A band says what a school
            really means. Up to a certain amount, nobody has to be asked.
            Above that, a named person approves. Above that, someone more
            senior. Where you set bands, the bands decide. The switch above is
            used only by schools that have set no bands at all.
          </p>
        </div>

        <ApprovalBandsEditor
          action="fee_waiver"
          title="Writing off what a family owes"
          description="Based on the amount being written off, as entered on the student's fee card. Late-fee write-offs use the same bands, because they are the same action carried out by the same staff."
          bands={bands.fee_waiver}
          candidates={candidates}
          fallbackOn={settings.waiver_approval}
          canEdit={canEdit}
        />

        <ApprovalBandsEditor
          action="fee_concession"
          title="Giving a student a discount"
          description="Based on the value of a fixed-amount discount. A percentage discount has no rupee value until it is applied to a student's bill. So it always goes in the highest band, and your most senior approver decides it."
          bands={bands.fee_concession}
          candidates={candidates}
          fallbackOn={settings.concession_approval}
          canEdit={canEdit}
        />

        {/* ── The counter's own discount, on its own scale (0335) ────────────
            Directly under the catalogue one, because they are the same money
            given away by two different routes and a bursar setting one wants to
            see the other. Separate, because they are not the same act: a
            catalogue concession applies a policy the school wrote down and
            priced last year, while this one decides the policy and applies it
            in the same breath, at a window, by the person taking the money. A
            school will reasonably put a lower ceiling and a different name on
            the second. */}
        <ApprovalBandsEditor
          action="fee_adhoc_concession"
          title="Giving a one-off discount at the counter"
          description="Based on the amount taken off each line. A percentage concession has no rupee value until it is applied to a student's bill, so it always goes in the highest band. These approvals are recorded with the catalogue concessions and cleared in the same queue. Only two things are set here: the approver, and the amount above which approval is needed."
          bands={bands.fee_adhoc_concession}
          candidates={candidates}
          fallbackOn={settings.adhoc_concession_approval}
          canEdit={canEdit}
        />

        {/* ── The ceiling, under the two scales it is not ────────────────────
            Last of the three discount controls and deliberately after them,
            because it is the one that answers a different question. The bands
            above decide who signs; this decides whether the request may be made
            at all — and a school reads them in that order: how much needs
            asking about, then how much may be proposed. */}
        <DiscountLimitsEditor
          groups={limits}
          candidates={limitCandidates}
          canEdit={canEdit}
        />

        {/*
          The two acts above reduce a bill. These two put cash back out of the
          door, which is a different conversation with a bursar — so they are
          introduced rather than simply listed fourth and fifth.
        */}
        <div className="mt-6 space-y-1 border-l-2 border-primary/40 pl-3">
          <h3 className="text-sm font-semibold">When money goes back out</h3>
          <p className="text-sm text-pretty text-muted-foreground">
            A refund and a cancelled receipt both undo money the school has
            already told a family it received. They use the same kind of ladder.
            The people named here are exactly who the queues on{" "}
            <strong>Fees → Refunds</strong> and{" "}
            <strong>Fees → Cancel / Refund</strong> wait for.
          </p>
        </div>

        <ApprovalBandsEditor
          action="fee_refund"
          title="Refunding money already receipted"
          description="Based on the amount being refunded, not on what the receipt collected. A ₹500 refund against a ₹50,000 receipt is a ₹500 decision. Until every approval is given, the dues do not reopen and no voucher can be printed."
          bands={bands.fee_refund}
          candidates={candidates}
          fallbackOn={settings.refund_approval}
          canEdit={canEdit}
        />

        <ApprovalBandsEditor
          action="fee_receipt_cancel"
          title="Cancelling a receipt"
          description="Based on the whole receipt, because a receipt is always cancelled in full. There is no part cancellation. The setting above must be on before a band can hold anything for approval. If it is off, a receipt is cancelled at once, whatever is set here."
          bands={bands.fee_receipt_cancel}
          candidates={candidates}
          fallbackOn={settings.cancel_queue}
          canEdit={canEdit}
        />
      </div>

      <Roster roster={roster} />
    </Form>
  );
}

/**
 * Who holds what on Fees, as the roles editor has it.
 *
 * Read-only on purpose — see the note on `approval-roster.ts`. The people count
 * is the column that matters: a role with the approve permission and nobody in it is
 * the same as no approver at all, and it is the failure that looks like success
 * on a permissions matrix.
 */
function Roster({ roster }: { roster: FeeGrantRoster }) {
  return (
    <SettingsCard
      accent="sky"
      className="mt-4"
      icon={Users}
      title="Who can do what in Fees"
      description={
        <>
          Taken from Roles &amp; permissions, where it is set.{" "}
          {roster.admins > 0 && (
            <>
              {roster.admins} administrator
              {roster.admins === 1 ? " is" : "s are"} not limited by this table
              and can do all of it.{" "}
            </>
          )}
          <Link
            href="/settings/roles"
            className="font-medium underline underline-offset-2"
          >
            Change a permission
          </Link>
          .
        </>
      }
    >
      <>
        {!roster.readable ? (
          <p className="text-sm text-muted-foreground">
            Your role cannot read the school&rsquo;s roles, so this list cannot
            be shown. The rules above still apply.
          </p>
        ) : roster.roles.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No staff role has been given access to Fees. Today, only
            administrators can work in this module.
          </p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Role
                  </th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">
                    People
                  </th>
                  {PERMISSION_ACTIONS.map((action) => (
                    <th
                      key={action}
                      scope="col"
                      className="py-2 pr-3 text-center font-medium"
                    >
                      {ACTION_LABELS[action]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roster.roles.map((role) => (
                  <tr
                    key={role.roleId}
                    className="border-b border-border/60 last:border-0"
                  >
                    <th scope="row" className="py-2 pr-3 text-left font-medium">
                      {role.roleName}
                    </th>
                    <td
                      className={cn(
                        "py-2 pr-3 text-right tabular-nums",
                        role.people === 0 && "text-muted-foreground",
                      )}
                    >
                      {role.people === 0 ? "none" : role.people}
                    </td>
                    {PERMISSION_ACTIONS.map((action) => (
                      <td key={action} className="py-2 pr-3 text-center">
                        <span className="sr-only">
                          {role.grants[action] ? "granted" : "not granted"}
                        </span>
                        <span
                          aria-hidden
                          className={cn(
                            "inline-block size-2 rounded-full",
                            role.grants[action] ? "bg-primary" : "bg-border",
                          )}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    </SettingsCard>
  );
}
