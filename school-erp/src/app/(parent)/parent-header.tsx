'use client';

import Image from 'next/image';

import { House } from '@/components/icons';
import { NotificationBell } from '@/components/layout/notification-bell';
import { PortalAccountMenu } from '@/features/auth/portal-account-menu';
import { ChildSwitcher, type SwitcherChild } from '@/app/(parent)/child-switcher';
import { YearSwitcher } from '@/app/(parent)/year-switcher';
import type { SavedAccount } from '@/lib/auth/account-types';
import type { PortalYear } from '@/lib/auth/parent-session';
import styles from './parent-portal.module.css';

/**
 * The portal's header — the staff header's shape, with one control swapped.
 *
 * `AppHeader` is `h-14`, sticky at `z-40`, translucent over a blur, with the
 * scope switcher on the left and the account menu on the right. Every one of
 * those is true here, because a parent and a clerk are looking at one product.
 *
 * The one control that is gone is the MENU button. It opened a sheet holding the
 * portal's twelve destinations, and there is no longer anything behind it: since
 * the shell traded its rail for `ParentApps`, those destinations are app icons on
 * the page itself — a grid on `/parent`, a strip stuck under this header
 * everywhere else. A hamburger over a menu that is already on screen is a door
 * in front of an open door.
 *
 * The controls in the middle are the scope. On the staff side that is the
 * ACADEMIC YEAR, because it is what scopes every record on every page there.
 * Here it is the CHILD **and** the year, because a family has several of the
 * first and — since a promotion copies a child into a new `students` row — a
 * separate record under each of the second. Between them the two name exactly
 * one row, which is what every page below is about. The year hides itself for a
 * family in their first year at the school.
 *
 * ── The bar's shape, and the 390px budget it is drawn against ──────────────
 * Four things want to be in this bar and only three fit on a phone: the school,
 * the child, the year, and the account. The rule that settles it is that the
 * bar belongs to the CHILD — every page under it is about one student, and the
 * parent opened the app to read that student's record. So the child gets a
 * pill: a ringed photograph, the name, and the class under it, on a raised
 * surface that says "this is the thing the rest of the screen is about". It is
 * the widest control in the bar and it is allowed to be.
 *
 * Everything else yields width to it in order of how badly it is needed:
 *
 *  - the SCHOOL keeps its 28px mark at every width (it is the only branding
 *    left in the shell, and on a phone it is the only thing naming the tenant)
 *    and shows its name from `md` up, where there is room;
 *  - the YEAR collapses to its calendar glyph on a phone — UNLESS the portal is
 *    off the current year, which is the one case where the label is the point,
 *    so a past or future year keeps its tint and its digits at every width;
 *  - the ACCOUNT was already initials-only below `sm`.
 *
 * Before that budget was drawn the child's name rendered as "Nity…" at 390px,
 * which is the one truncation this bar cannot afford: a family with two
 * children could not tell which of them they were looking at.
 *
 * ── Why it is not a flat slab ──────────────────────────────────────────────
 * Translucent over a saturated blur, with a hairline shadow and a brand wash
 * that fades out across the bar — the same treatment as the staff header, for
 * the same reason: what scrolls under it shows through as colour rather than
 * disappearing at a hard edge. The inner row is held to the content column's
 * width and padding, so the school's mark sits directly over the page's left
 * margin instead of floating a few pixels outside it.
 *
 * What is deliberately absent: global search (a family has eleven pages, and a
 * palette to find them would be furniture). The notification bell used to be
 * absent for the same reason — "nothing writes portal notifications yet" — but
 * that stopped being true once a Major/Serious incident started notifying a
 * family's activated portal logins automatically (`features/health/notify-incident.ts`).
 * It reuses `NotificationBell` and the `notifications` table/RLS unchanged —
 * a guardian's portal login is a `profiles` row exactly like a staff login is,
 * so the same "your own bell, via `profile_id = auth.uid()`" rule already covers it.
 */
export function ParentHeader({
  schoolName,
  logoUrl,
  childOptions,
  activeChildId,
  years,
  activeYearId,
  accounts,
  userId,
  userName,
  userRole,
  doorCount,
  initialUnread,
}: {
  schoolName: string;
  /** The school's own mark, shown beside its name. Null falls back to a glyph. */
  logoUrl: string | null;
  /**
   * Not `children`: React reserves that prop name for nested JSX, and an array
   * of student rows arriving under it works until somebody wraps this in
   * something.
   */
  childOptions: SwitcherChild[];
  activeChildId: string | null;
  /** Every year this family has a child in. Fewer than two hides the control. */
  years: PortalYear[];
  activeYearId: string | null;
  accounts: SavedAccount[];
  userId: string;
  userName: string;
  userRole: string;
  /** Ways in this login has — a parent at two schools gets a switcher. */
  doorCount: number;
  initialUnread: number;
}) {
  return (
    <header
      className={[
        'sticky top-0 z-40 h-14',
        'border-b border-header-border bg-header/80 backdrop-blur-xl backdrop-saturate-150',
        'shadow-[0_1px_2px_-1px_var(--header-border)]',
      ].join(' ')}
    >
      {/*
        The tint. A flat translucent bar over a green-washed canvas reads as a
        grey lid; this is the smallest amount of the app's own hue that makes it
        read as part of the same room. It fades to nothing by two thirds so the
        right-hand controls sit on plain glass and keep their contrast.

        `pointer-events-none` because it lies over the whole bar, and `-z-10`
        with `isolate` on the row below so it cannot come out on top of a
        control. Dropdown content is portalled, so the stacking context the
        header creates never traps an open menu.
      */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-primary/[0.07] via-primary/[0.02] to-transparent"
      />

      {/* Held to the content column, so the mark lines up with the page's left
          margin rather than sitting a few pixels outside it. */}
      <div className={`isolate flex h-full items-center gap-1.5 sm:gap-2.5 ${styles.frame}`}>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
          {/*
            Always visible here, for the same reason as the staff header: since
            0197 one account can be a parent at more than one school, so "whose
            portal is this?" is a question a person can now get wrong — with
            another family's child on the other side of the answer.

            The mark is 28px at every width; the NAME joins it from `md`, where
            there is room for it beside the child pill. Below that it was the
            loser of a fight it could not win — what rendered was "D…", a
            truncation that identifies no school at all — and the school is
            named in the account menu, which since the navigation sheet went is
            the only other place that says it.
          */}
          <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm">
            {logoUrl ? (
              <Image
                src={logoUrl}
                alt=""
                width={32}
                height={32}
                className="size-8 rounded-xl object-contain"
                unoptimized
              />
            ) : (
              <span className="flex size-8 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <House className="size-4" aria-hidden />
              </span>
            )}
          </span>

          <span className="hidden min-w-0 md:block">
            <span className="block max-w-44 truncate text-sm leading-tight font-semibold tracking-tight">
              {schoolName}
            </span>
            {/* Which of this account's doors is open. The account menu says it
                too, but only once opened, and a parent who is also on the staff
                lands here from a switch with no other confirmation. */}
            <span className="block text-[11px] leading-tight text-muted-foreground">
              Parent portal
            </span>
          </span>

          {/* A rule, not a gap: the school and the child are two different
              things being named, and at a glance the row otherwise reads as one
              run of avatars. */}
          <span aria-hidden className="hidden h-7 w-px shrink-0 bg-border/70 md:block" />

          <ChildSwitcher options={childOptions} activeId={activeChildId} />

          {/*
            Both scope controls, side by side, because between them they name
            exactly one `students` row — and every record on every page hangs off
            that row. The staff header puts the year in this slot for the same
            reason; a family needs the child as well because they have more than
            one of those and only one school.

            It renders itself away when there is only one year, so a family in
            their first year sees the header they saw before.
          */}
          <YearSwitcher years={years} activeId={activeYearId} />
        </div>

        <NotificationBell initialUnread={initialUnread} />

        <PortalAccountMenu
          accounts={accounts}
          currentUserId={userId}
          currentName={userName}
          currentEmail={null}
          currentRole={userRole}
          currentSchoolName={schoolName}
          doorCount={doorCount}
        />
      </div>
    </header>
  );
}
