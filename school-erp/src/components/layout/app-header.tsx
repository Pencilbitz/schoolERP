"use client";

import {
  Building2,
  ChevronDown,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Settings,
  Sun,
  UserRound,
} from "@/components/icon-set";
import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AccountSwitcherItems } from "@/components/layout/account-switcher";
import { AppGrid } from "@/components/layout/app-grid";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { MenuSectionLabel } from "@/components/layout/menu-section-label";
import { NavStyleItems } from "@/components/layout/nav-style-menu";
import { YearSwitcher } from "@/components/layout/year-switcher";
import { GlobalSearch } from "@/components/layout/global-search";
import { NotificationBell } from "@/components/layout/notification-bell";
import { selectAcademicYear } from "@/features/academic-year/actions";
import { signOut } from "@/features/auth/actions";
import { MarkTile } from "@/features/auth/brand-mark";
import { guardFormAction, useTransition } from "@/hooks/use-transition";
import type { AcademicYearContext } from "@/lib/academic-year";
import type { SavedAccount } from "@/lib/auth/account-types";
import type { AccessContext } from "@/lib/auth/permissions";
import { initials, titleCase } from "@/lib/format";
import { toastResult } from "@/lib/forms";
import type { NavItem } from "@/lib/navigation";
import type { NavPrefs, ResolvedNavGroup } from "@/lib/navigation-prefs";
import { cn } from "@/lib/utils";

/**
 * The menu customiser, fetched when it is opened.
 *
 * It is the only thing in the header that needs `@dnd-kit` — three packages and
 * ~44KB of client JS for the drag-to-reorder list — and it lives behind a menu
 * item most people never touch. Imported statically it was in the header's
 * chunk, which the dashboard layout puts on all 422 routes.
 *
 * `ssr: false` because the customiser only ever renders in response to a click,
 * so there is no first paint for the server to contribute to. The call site
 * below is already guarded by `customising`, so nothing is fetched until then.
 */
const NavCustomizer = dynamic(
  () =>
    import("@/components/layout/nav-customizer").then((m) => m.NavCustomizer),
  { ssr: false },
);

interface AppHeaderProps {
  schoolName: string;
  schoolCode: string;
  logoUrl: string | null;
  /** What the menu shows: this person's arrangement, already filtered by grant. */
  navItems: NavItem[];
  /**
   * Every module they MAY open, hidden ones included, in `PRIMARY_NAV` order.
   * The editor needs the ones that are switched off — they are exactly what it
   * exists to switch back on — and the mobile sheet and the grid must not.
   */
  allNavItems: NavItem[];
  /** `navItems` filed under headings, for the grid. */
  navGroups: ResolvedNavGroup[];
  navPrefs: NavPrefs;
  userId: string;
  userName: string;
  userEmail: string | null;
  userRole: string;
  /**
   * Every role held in THIS school, by name. A person who is a Teacher here and
   * a Parent at another school sees which one they are currently signed in as,
   * without opening a menu — see `SessionContext.roleNames`.
   */
  roleNames: string[];
  /**
   * Ways in this login has — schools × kind (0195/0224). Only a count reaches
   * the client: the list itself is a cross-tenant read, and the menu needs to
   * know whether to offer the switch, not what is behind it.
   */
  doorCount: number;
  unreadNotifications: number;
  year: AcademicYearContext;
  access: AccessContext;
  /** Every login this browser is holding — see `@/components/layout/account-switcher`. */
  accounts: SavedAccount[];
}

export function AppHeader({
  schoolName,
  schoolCode,
  logoUrl,
  navItems,
  allNavItems,
  navGroups,
  navPrefs,
  userId,
  userName,
  userEmail,
  userRole,
  roleNames,
  doorCount,
  unreadNotifications,
  year,
  access,
  accounts,
}: AppHeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  /**
   * The editor is a sibling of the dropdown, not a child of it.
   *
   * A dialog rendered inside `DropdownMenuContent` is unmounted the instant the
   * item that opened it is chosen, because choosing an item closes the menu and
   * takes its children with it — the dialog flashes and disappears. Hoisting
   * the state here is the standard fix, and mounting the editor only while it
   * is open gives it a fresh edit buffer every time, so Cancel is honoured.
   */
  const [customising, setCustomising] = useState(false);

  const pathname = usePathname();
  const canOpenSettings = navItems.some((item) => item.href === "/settings");
  const inSettings = pathname === "/settings" || pathname.startsWith("/settings/");

  return (
    /*
      Joined to the side menu and to the window's top edge: no gap and no
      rounding. Its bottom border meets the menu's right border, and the menu's
      brand row is the same 56px tall, so one line runs across the whole shell.

      The bar is translucent over a saturated blur rather than a flat white
      slab. Everything that scrolls under it — a tinted stat card, the aurora
      wash on the dashboard — shows through as colour instead of vanishing at a
      hard edge, which is what makes a sticky bar read as glass sitting ON the
      page rather than a lid bolted over it.

      The shadow is a hairline plus a very soft, very short drop. A sticky
      element with only a border looks pasted on the instant content slides
      beneath it; a full `shadow-md` looks like a toolbar from 2014. This is the
      smallest amount of depth that still separates the two planes.
    */
    <header
      className={cn(
        "sticky top-0 z-40 flex h-14 items-center gap-1.5 px-3 sm:gap-2 sm:px-4",
        "border-b border-header-border bg-header/75 backdrop-blur-xl backdrop-saturate-150",
        "shadow-[0_1px_2px_-1px_var(--header-border)]",
      )}
    >
      {/* Mobile: the sidebar becomes a sheet. */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="size-5" />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-[17rem] p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <AppSidebar
            schoolName={schoolName}
            logoUrl={logoUrl}
            items={navItems}
            year={year}
            access={access}
            collapsible={false}
            onNavigate={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* In grid mode the menu has no permanent chrome at all, so this is the
          whole of it — put where the sheet trigger already is on small screens,
          which keeps "the menu opens from here" one answer at every width
          rather than two. */}
      {navPrefs.mode === "grid" && (
        <div className="hidden lg:block">
          <AppGrid groups={navGroups} access={access} year={year} />
        </div>
      )}

      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
        {/*
          The crest, and the one rule about where it may appear.

          The rail already carries it in a tile at its own top, so on a wide
          screen in rail mode this would be the SECOND copy of the same mark
          sitting an inch from the first. It is therefore hidden exactly there
          and nowhere else: the dock and the grid have no permanent chrome to
          hold a crest, and below `lg` the rail is gone in all three modes, so
          the bar is the only thing left that can say whose product this is.
        */}
        <BrandMark
          schoolName={schoolName}
          logoUrl={logoUrl}
          className={cn(navPrefs.mode === "rail" && "lg:hidden")}
        />

        {/*
          The school name is no longer only a mobile affordance.

          It used to be `lg:hidden`, because on a wide screen the sidebar was
          already showing it and repeating it was noise. That held while an
          account belonged to exactly one school. Since 0195 it can belong to
          several — staff at one, a parent at two others — and the question
          "which school am I in right now?" became one somebody can genuinely
          get wrong, with a fee screen or a child's report card on the other
          side of the answer. It is cheap to answer permanently, so it is
          answered permanently, on every width.
        */}
        <p className="truncate text-sm font-semibold tracking-tight">
          {schoolName}
        </p>
        {/*
          The year moved here when the menu became a rail of glyphs: 4.75rem has
          no room for "2026-27" and a chevron, and this is the one control that
          scopes every record on every page. A global scope belongs where it is
          always visible, not behind a panel somebody has to open first.
        */}
        <div className="hidden md:block">
          <YearSwitcher {...year} />
        </div>
        <ReadOnlyBadge year={year} />
      </div>

      {/*
        Search takes the middle, on its own.

        It used to sit in the right-hand cluster, shoulder to shoulder with the
        bell and the avatar. That put every control in the bar inside one dense
        block against the right edge with a hand's width of nothing beside the
        school name — the bar read as lopsided at every width above `md`,
        because it was. Search is also the one control here that is neither
        identity nor account: it acts on the whole school's data, so it belongs
        to neither of the groups it was wedged between.

        The two flanking zones are both `flex-1`, which is what actually centres
        this — not a translate, so nothing can overlap the school name when it
        runs long, and the field simply gives ground on a narrow screen.
      */}
      <div className="flex shrink-0 items-center justify-center px-1">
        <GlobalSearch />
      </div>

      {/*
        The account end of the bar: what is happening TO you (the bell) and who
        you are signed in AS, with the hairline between them saying they are
        related but not the same. `flex-1` mirrors the identity zone on the far
        side so the middle lands centred, and `justify-end` keeps this cluster
        pinned to the edge as the bar widens.
      */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-0.5 sm:gap-1">
        {/* Settings lives here rather than in the side menu: it is where you
            configure the school, not a module you work in. Shown only to a
            person whose menu would have offered it. */}
        {canOpenSettings && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon"
                className={cn(inSettings && "bg-accent text-accent-foreground")}
              >
                <Link
                  href="/settings"
                  aria-label="Settings"
                  aria-current={inSettings ? "page" : undefined}
                >
                  <Settings className="size-4" />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Settings</TooltipContent>
          </Tooltip>
        )}

        <NotificationBell initialUnread={unreadNotifications} />

        <div
          className="mx-1 hidden h-6 w-px shrink-0 bg-header-border sm:block"
          aria-hidden
        />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/*
            A pill with an edge, not three bare elements floating in the bar.

            The trigger holds an avatar, two lines of text and a chevron, and
            without a container of its own that reads as loose debris pushed
            against the right margin. The border is transparent until the menu
            is open, so the chip is quiet at rest and visibly "held down" while
            its menu is up — which is the affordance that was missing entirely
            when the only hint that this opened anything was that it happened
            to be an avatar.
          */}
            <Button
              variant="ghost"
              className={cn(
                "h-10 shrink-0 gap-2 rounded-full border border-transparent py-0 pr-1.5 pl-1 text-foreground",
                "hover:border-border hover:bg-accent",
                "data-[state=open]:border-border data-[state=open]:bg-accent",
              )}
              aria-label={`Account menu for ${userName}`}
            >
              <Avatar className="size-8">
                <AvatarFallback className="bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground ring-1 ring-primary/15 ring-inset">
                  {initials(userName)}
                </AvatarFallback>
              </Avatar>
              {/*
              Name over roles, not name beside role.

              `userRole` is the coarse one — "Staff" — which is the same word
              for a teacher and for the bursar. The roles that actually decide
              what this person can do are the named ones, and there may be
              several, so they get the line rather than the coarse word. The
              coarse word stays in the menu below for the case where somebody
              holds no named role at all.
            */}
              <span className="hidden text-left leading-tight lg:block">
                <span className="block max-w-36 truncate text-sm font-medium">
                  {userName}
                </span>
                {roleNames.length > 0 && (
                  <span className="block max-w-36 truncate text-xs font-normal text-muted-foreground">
                    {roleNames.join(", ")}
                  </span>
                )}
              </span>
              <ChevronDown
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
            </Button>
          </DropdownMenuTrigger>

          {/*
          `p-0`, because the top of this menu is a card rather than a row.

          Everything below it keeps the normal `p-1.5` item padding in its own
          wrapper — which the separators depend on, since `DropdownMenuSeparator`
          bleeds itself `-mx-1` into exactly that.
        */}
          <DropdownMenuContent
            align="end"
            sideOffset={8}
            className="w-[19.5rem] overflow-hidden p-0"
          >
            {/*
            Who you are, as one block with a face on it.

            This used to be four lines of small grey text stacked in a label —
            name, email, role, school — which is the same information with no
            hierarchy at all, and the school line truncated mid-word because the
            menu was 240px wide. The avatar anchors it, the tinted ground
            separates it from the actions below, and the widened menu means the
            school's name fits.
          */}
            <div className="border-b border-border bg-primary-subtle/40 px-3.5 py-3">
              <div className="flex items-center gap-3">
                <Avatar className="size-10">
                  <AvatarFallback className="bg-primary-subtle text-sm font-semibold text-primary-subtle-foreground ring-1 ring-primary/20 ring-inset">
                    {initials(userName)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold tracking-tight">
                    {userName}
                  </p>
                  {userEmail && (
                    <p className="truncate text-xs text-muted-foreground">
                      {userEmail}
                    </p>
                  )}
                </div>
              </div>

              {/*
              Which school, and what you are IN it — the pair only means
              something together, which is why they sit inside the identity
              block rather than below it. A role without its school is a claim
              about nothing: "Administrator" is true at Greenwood and false at
              the school this same login opens in the next tab.

              The roles are chips, because there can be three of them and
              comma-joined prose in a 12px grey line is the one shape that makes
              three roles look like one long job title.
            */}
              <div className="mt-3 flex items-start gap-2 border-t border-primary/15 pt-2.5">
                <Building2
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">
                    {schoolName}
                    <span className="ml-1.5 font-mono font-normal text-muted-foreground">
                      {schoolCode}
                    </span>
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {(roleNames.length > 0
                      ? roleNames
                      : [titleCase(userRole)]
                    ).map((role) => (
                      <Badge
                        key={role}
                        variant="default"
                        className="px-1.5 py-0 text-[0.6875rem]"
                      >
                        {role}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="max-h-[min(70vh,34rem)] overflow-y-auto p-1.5">
              <AccountSwitcherItems
                accounts={accounts}
                currentUserId={userId}
                currentName={userName}
                currentEmail={userEmail}
                currentRole={userRole}
                currentSchoolName={schoolName}
                doorCount={doorCount}
              />
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <a href="/settings/profile">
                  <UserRound className="size-4" aria-hidden />
                  My profile
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href="/settings/profile#password">
                  <KeyRound className="size-4" aria-hidden />
                  Change password
                </a>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <NavStyleItems
                prefs={navPrefs}
                onCustomise={() => setCustomising(true)}
              />
              <DropdownMenuSeparator />
              {/*
              The theme lives here rather than as its own button in the bar.
              It is a preference belonging to the person, not to the school, and
              everything else about the person is already behind this avatar.
            */}
              <ThemeChoice />
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild variant="destructive">
                <form action={guardFormAction(signOut)} className="w-full">
                  <button
                    type="submit"
                    className="flex w-full items-center gap-2.5"
                  >
                    <LogOut className="size-4" aria-hidden />
                    Sign out
                  </button>
                </form>
              </DropdownMenuItem>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {customising && (
        <NavCustomizer
          items={allNavItems}
          prefs={navPrefs}
          open
          onOpenChange={setCustomising}
        />
      )}
    </header>
  );
}

/**
 * The school's crest, sized to sit inside a 56px bar.
 *
 * A tile rather than a bare image: school logos arrive as squares, circles and
 * wide wordmarks scanned at whatever resolution the office had, and dropping
 * them straight into the bar means the left edge of the product changes shape
 * per tenant. The tinted rounded tile is a fixed frame — `object-contain` fits
 * whatever is inside it — and the fallback cap means a school that has uploaded
 * nothing still gets a mark rather than a hole.
 *
 * It is a link to the dashboard, because a crest in the top-left corner is the
 * one piece of chrome every user on earth already tries to click.
 */
function BrandMark({
  schoolName,
  logoUrl,
  className,
}: {
  schoolName: string;
  logoUrl: string | null;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href="/dashboard"
          aria-label={`${schoolName} — dashboard`}
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-strong",
            "ring-1 ring-primary/15 ring-inset transition-colors hover:bg-primary/15",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            className,
          )}
        >
          {logoUrl ? (
            <Image
              src={logoUrl}
              alt=""
              width={24}
              height={24}
              className="size-6 rounded-md object-contain"
              unoptimized
            />
          ) : (
            /* Same rule as the rail: the school's mark, or ours. */
            <MarkTile className="size-6 rounded-md" />
          )}
        </Link>
      </TooltipTrigger>
      <TooltipContent>{schoolName} — dashboard</TooltipContent>
    </Tooltip>
  );
}

const THEMES = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

/**
 * The theme, as three choices rather than one toggle.
 *
 * The toggle it replaces could only ever swing between light and dark, which
 * quietly took "System" away from anybody who had it: the first tap wrote an
 * explicit theme and there was no way back to following the OS. Three segments
 * cost one row and restore the option, and they say which one is in force
 * instead of only naming the one you are not in — "Dark mode" as a label is
 * ambiguous about whether it is a state or a destination.
 *
 * ── Why reading `theme` here is hydration-safe ─────────────────────────────
 * `next-themes` cannot know the resolved theme on the server, so a component
 * that styles itself from it will mismatch — unless it never renders on the
 * server at all. This one does not: `DropdownMenuContent` mounts through a
 * Radix portal that renders nothing while the menu is closed, so the first
 * time this exists it is already on the client, after hydration. That is what
 * lets it read `theme` directly rather than needing a `mounted` flag.
 *
 * Buttons, not `DropdownMenuItem`s — a menu item takes a full row and the arrow
 * keys would walk through three of them on the way to Sign out. `onSelect` is
 * moot for the same reason: a plain button inside the menu does not close it,
 * so you can try all three and stop where you like.
 */
function ThemeChoice() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="px-2 py-1.5">
      <MenuSectionLabel className="px-0">Appearance</MenuSectionLabel>
      <div
        role="radiogroup"
        aria-label="Colour theme"
        className="mt-1 flex gap-1 rounded-lg bg-muted p-1"
      >
        {THEMES.map(({ value, label, icon: Icon }) => {
          const current = theme === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={current}
              onClick={() => setTheme(value)}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-md px-1.5 py-1.5 text-xs font-medium transition-colors",
                "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                current
                  ? "bg-background text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The app bar's answer to "why did that not save?".
 *
 * A past academic year makes every record in it read-only, and the server
 * refuses the write whether or not anything on screen says so. This is what says
 * so — permanently visible, in the one place that is on every screen, with the
 * way out attached rather than described.
 *
 * Nothing renders in the current year: a badge that is always there is a badge
 * nobody reads.
 */
function ReadOnlyBadge({ year }: { year: AcademicYearContext }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  if (!year.isHistorical) return null;
  const active = year.active;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2 rounded-md py-1 pr-1 pl-2.5 ring-1 ring-inset",
        "bg-warning-subtle text-warning-foreground ring-warning/40",
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex cursor-default items-center gap-1.5 text-xs font-medium">
            <Lock className="size-3.5" aria-hidden />
            <span className="hidden sm:inline">Read only ·&nbsp;</span>
            {year.selected?.name}
          </span>
        </TooltipTrigger>
        <TooltipContent>
          You are looking at {year.selected?.name}, which is not the current
          academic year. Its records can be read and printed, but not changed.
        </TooltipContent>
      </Tooltip>

      {active && (
        <Button
          size="sm"
          variant="ghost"
          className="h-6 rounded-sm px-2 text-xs text-warning-foreground hover:bg-warning/25 hover:text-warning-foreground"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await selectAcademicYear(active.id);
              if (!result.ok) return void toastResult(result);
              router.refresh();
            })
          }
        >
          {pending && <Loader2 className="size-3 animate-spin" aria-hidden />}
          Back to {active.name}
        </Button>
      )}
    </div>
  );
}
