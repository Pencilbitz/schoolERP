import type { PageKey } from '@/lib/auth/permissions';

/**
 * The approvals hub's tabs — every place this school decides who signs off.
 *
 * ── Why one screen ─────────────────────────────────────────────────────────
 * Approval configuration was in four buildings. Who agrees to a child leaving
 * was on `/settings/approvals`; whether a campaign is read before it goes out
 * was on `/settings/message-approval`; whether a refund needs a second person
 * was the second tab of `/settings/fee-collection`; and who signs a leave
 * request was behind a dialog on the fifth tab of `/settings/leave`.
 *
 * They are one question — WHO HAS TO AGREE, AND TO WHAT — asked four times, and
 * a school answering it in four places will eventually answer it inconsistently
 * and never know. Worse, three of the four were unfindable: nobody hunting for
 * "who approves a refund" opens a screen called Fee collection settings.
 *
 * ── What this file is, and is not ──────────────────────────────────────────
 * It is the tab list and nothing else. Each tab still renders the module's OWN
 * editor — `ApprovalSettingsForm`, `MessageApprovalForm`, `ApprovalChainEditor`
 * — rather than a second copy of it, so the hub cannot drift from the screen it
 * gathered. A hub that re-implemented four editors would be the very problem it
 * was built to solve, with one more place to fix a bug.
 *
 * ── Why the tab is the URL and not client state ────────────────────────────
 * Because only the active tab's data is read. The Fees tab alone costs a policy
 * row, the grant roster, the bands, the band candidates, the discount limits
 * and a profile list; loading all four tabs' worth to render one would make the
 * hub slower than the four screens it replaced. Every tab is also a link
 * somebody can bookmark, mail, or land on from the settings hub's search.
 *
 * ── Why no runtime directive on this file ──────────────────────────────────
 * The server page reads `?tab=` and decides which panel to build; the rail in
 * the browser builds the links. A guard exported from a `'use client'` module
 * crosses the boundary as a *reference*, not a function, and `isApprovalTab(x)`
 * would fail at runtime with "is not a function". Same reasoning, and the same
 * shape, as `features/leave/config/tabs.ts`.
 */

export const APPROVAL_TABS = ['acts', 'fees', 'messages', 'leave'] as const;

export type ApprovalTab = (typeof APPROVAL_TABS)[number];

export function isApprovalTab(value: string | null | undefined): value is ApprovalTab {
  return Boolean(value) && (APPROVAL_TABS as readonly string[]).includes(value as string);
}

export interface ApprovalTabDef {
  key: ApprovalTab;
  /** The rail's label. Short: four of these share 390px on a phone. */
  label: string;
  /** The sentence under the title, which changes with the tab. */
  description: string;
  /**
   * The hue this area is drawn in, fed to `.nav-chip`'s `--nav-h` and to the
   * card's crown.
   *
   * ── Why a number and not a tone token ────────────────────────────────────
   * There are four areas and the semantic palette has two colours that are not
   * a verdict — `primary` and `info`. Painting Fees `warning` and Leave
   * `destructive` to make four would say "money approval is a caution" and
   * "leave approval is a danger", which is not what a settings tab means. A
   * hue is identity with no verdict attached, which is exactly what is wanted:
   * the reader learns "gold is the money one" in one visit.
   *
   * Lightness and chroma are held by `.nav-chip` so the four read as equally
   * bright — the thing that goes wrong when colours are hand-picked, because
   * the eye reads the brightest chip in a row as the selected one.
   */
  hue: number;
  /**
   * The grant a reader must hold for this tab to exist for them.
   *
   * Not `settings`: `settings` opens the hub, and it is the module's own grant
   * that decides whether somebody may see — and whose server action will accept
   * — that module's approval rules. A bursar with no communication grant gets
   * three tabs, not a fourth that refuses to save.
   */
  page: PageKey;
  /** Where the same rules are also reachable from, when they are. */
  alsoAt?: {
    label: string;
    href: string;
    /**
     * This hub tab SHOWS the rules but does not edit them.
     *
     * True only for leave, where the chains moved off policies in 0516 and the
     * editor here would have been saving to tables nothing reads. The other
     * tabs still edit in place, so the line the header prints has to differ.
     */
    readOnly?: boolean;
  };
}

export const APPROVAL_TAB_DEFS: ApprovalTabDef[] = [
  {
    key: 'acts',
    label: 'Who signs off',
    description:
      'The actions that need an approval, and who this school expects to give it.',
    hue: 163,
    page: 'settings',
  },
  {
    key: 'fees',
    label: 'Money',
    description:
      'Who must countersign money the school gives back or gives up, and the most any one person may give away.',
    hue: 62,
    page: 'fees',
    alsoAt: { label: 'Fee collection settings', href: '/settings/fee-collection?tab=approvals' },
  },
  {
    key: 'messages',
    label: 'Messages',
    description:
      'Whether a campaign is reviewed by someone else before it is sent, and which kinds of message that applies to.',
    hue: 255,
    page: 'communication',
  },
  {
    key: 'leave',
    label: 'Staff leave',
    description:
      'The approval chain a leave request follows. You can set one for the whole school, and a separate one for any department or person that needs something different.',
    hue: 300,
    page: 'leave_management',
    // `?tab=policies` is a retired tab. It still resolves — the leave page maps
    // the old names onto their new homes — but pointing at it from here would
    // keep the retired vocabulary alive in the one place a reader looks to
    // learn where things live.
    alsoAt: { label: 'Leave setup', href: '/settings/leave?tab=approvals', readOnly: true },
  },
];

export const APPROVAL_TAB_BY_KEY: Record<ApprovalTab, ApprovalTabDef> = Object.fromEntries(
  APPROVAL_TAB_DEFS.map((tab) => [tab.key, tab]),
) as Record<ApprovalTab, ApprovalTabDef>;
