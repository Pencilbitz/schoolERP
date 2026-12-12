'use client';

import Link from 'next/link';
import type { AppIcon } from '@/components/icon-set';

import { navTile, NavIcon, TONE_INK } from '@/components/layout/nav-icon';
import { canView, type AccessContext } from '@/lib/auth/permissions';
import {
  MODULE_SECTIONS,
  SETTINGS_GROUPS,
  type NavItem,
  type NavTone,
} from '@/lib/navigation';
import { useHoverPrefetchProps } from '@/components/layout/hover-prefetch';
import { cn } from '@/lib/utils';

/**
 * A module's own destinations, and the list that shows them.
 *
 * ── Why this exists at all ─────────────────────────────────────────────────
 * The rail is not just a set of links: pressing a glyph opens a panel of the
 * pages INSIDE that module, and for most of this product that panel is the only
 * way to reach them. `/fees/waivers/approve` is on no dashboard and in no
 * breadcrumb.
 *
 * So a person who switches the menu to a dock or to a grid must not thereby
 * lose eleven fee screens. Both new shapes show the same second level the rail
 * shows, and they show it by calling this rather than by each growing their own
 * copy of the section-filtering rules.
 *
 * The rail keeps its own bespoke panel — it is welded into a layout with a
 * search box, an admissions card and a heading that has to line up with the
 * glyph beside it, and prising that apart to share ~30 lines would be a large
 * edit to a working file for a small saving.
 */

export interface ModuleDestination {
  href: string;
  label: string;
  /** The sentence a Settings group carries. Module links have none. */
  detail?: string;
  /** The row's glyph, where its module has been given them. See `NavLink.icon`. */
  icon?: AppIcon;
  /**
   * What the glyph is coloured with — the row's own tone where it states one,
   * the module's otherwise, resolved here so both callers get the same answer.
   */
  tone?: NavTone;
}

export interface ModuleDestinationGroup {
  title: string;
  links: ModuleDestination[];
}

/**
 * Where a module can take you, filtered to what this caller may open.
 *
 * Settings is the one module built from `SETTINGS_GROUPS` rather than from
 * `MODULE_SECTIONS`, and it collapses to one row per group opening that group's
 * own page — thirty-four settings screens in a popover is a list nobody reads,
 * and the group page has room for the sentence each one needs.
 */
export function moduleDestinations(
  item: NavItem,
  access: AccessContext,
): ModuleDestinationGroup[] {
  if (item.href === '/settings') {
    const links = SETTINGS_GROUPS.map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => canView(access, entry.page)),
    }))
      .filter((group) => group.entries.length > 0)
      .map((group) => ({
        href: `/settings/${group.slug}`,
        label: group.title,
        detail: group.description,
        icon: group.icon,
        tone: group.tone,
      }));

    return links.length > 0 ? [{ title: 'Settings', links }] : [];
  }

  return (MODULE_SECTIONS[item.href] ?? [])
    .map((section) => ({
      title: section.title,
      links: section.links
        // `link.self` is a row whose ROUTE decides who may be there — see
        // `NavLink.self`. No page key can describe a named leave approver, so
        // gating on one hid the queue from the person it was waiting on.
        .filter((link) => link.self === true || canView(access, link.page))
        .map((link) => ({
          href: link.href,
          label: link.label,
          icon: link.icon,
          tone: link.tone ?? item.tone,
        })),
    }))
    .filter((section) => section.links.length > 0);
}

/**
 * Whether pressing this module should open a menu or simply go there.
 *
 * A module with no second level — Communication's index, Chat — must navigate
 * on the first press. Opening an empty panel, or one holding a single row
 * repeating the module's own name, is a click spent on nothing.
 */
export function hasModuleMenu(item: NavItem, access: AccessContext): boolean {
  return moduleDestinations(item, access).length > 0;
}

/**
 * The list itself, with the module's own glyph and tint at the top.
 *
 * The heading is not decoration: this list arrives over the page, from a
 * control the pointer has already left, and repeating the mark from the tile
 * that was pressed is what ties the new surface to the press that summoned it.
 */
export function ModuleMenu({
  item,
  groups,
  pathname,
  onNavigate,
  className,
}: {
  item: NavItem;
  groups: ModuleDestinationGroup[];
  pathname: string;
  onNavigate: () => void;
  className?: string;
}) {
  const hoverProps = useHoverPrefetchProps();

  const Icon = item.icon;
  const count = groups.reduce((total, group) => total + group.links.length, 0);

  return (
    <div className={cn('flex max-h-[60vh] min-h-0 flex-col', className)}>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border px-3.5 py-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            navTile(item.href, item.tone),
          )}
          aria-hidden
        >
          <NavIcon icon={Icon} href={item.href} className="size-4.5" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold tracking-tight">{item.label}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {count} {count === 1 ? 'page' : 'pages'}
          </span>
        </span>
      </div>

      {/* `min-h-0` is what makes this scroll rather than grow past the popover
          — a flex child sizes to its content without it. Same note as the
          rail's panel, for the same reason. */}
      {/* A native scroller, not the `ScrollArea` primitive the rail uses.

          `ScrollArea`'s viewport is `height: 100%`, and a percentage height
          needs a containing block with a DEFINITE height to resolve against.
          The rail gives it one (a fixed, full-height column); a panel bounded
          by `max-h-*` does not — the height is `auto` with a cap, so the
          viewport resolves to its content, grows to its full length and either
          spills out of the card or is clipped by it with no way to scroll to
          the rest. Measured at 1374px inside a 632px box.

          `overflow-y-auto` on a flex child with `min-h-0` needs no such
          resolution: the used height bounds it and the browser scrolls. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-3 p-2">
          {groups.map((group) => (
            <div key={group.title}>
              {/* A single section named after the module it is already under
                  is a heading that says nothing twice. */}
              {(groups.length > 1 || group.title !== item.label) && (
                <p className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  {group.title}
                </p>
              )}
              <ul className="space-y-0.5">
                {group.links.map((link) => {
                  const active = pathname === link.href;
                  const Icon = link.icon;
                  return (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        {...hoverProps(link.href)}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'block rounded-lg px-2.5 py-1.5 text-sm transition-colors',
                          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          active
                            ? 'bg-primary-subtle font-medium text-primary-subtle-foreground'
                            : 'text-foreground hover:bg-muted',
                        )}
                      >
                        <span className="flex items-center gap-2.5">
                          {Icon && (
                            <NavIcon
                              icon={Icon}
                              href={link.href}
                              trigger="inline"
                              className={cn('size-4 shrink-0', TONE_INK[link.tone ?? 'primary'])}
                            />
                          )}
                          <span className="truncate">{link.label}</span>
                        </span>
                        {link.detail && (
                          <span
                            className={cn(
                              'mt-0.5 block text-xs font-normal text-muted-foreground',
                              Icon && 'pl-[26px]',
                            )}
                          >
                            {link.detail}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
