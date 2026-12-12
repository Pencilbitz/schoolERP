'use client';

import { useRouter } from 'next/navigation';

import { Check, Columns2, LayoutGrid, Loader2, PanelBottom, Sliders } from '@/components/icons';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { MenuSectionLabel } from '@/components/layout/menu-section-label';
import { saveNavPrefs } from '@/features/navigation/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import {
  NAV_MODES,
  NAV_MODE_LABELS,
  type NavMode,
  type NavPrefs,
} from '@/lib/navigation-prefs';

/**
 * The menu's own shape, offered from the menu that already holds everything
 * else about the person.
 *
 * It sits behind the avatar for the same reason the theme does: how the
 * product looks to you belongs to you, not to the school, and the app bar was
 * already carrying five controls across a 56px strip. A fourth permanent
 * button for a preference somebody sets twice a year would cost more than it
 * saves.
 *
 * ── Three rows, then the editor ───────────────────────────────────────────
 * Switching shape is one click here and saves at once, because it is one
 * reversible decision you can see the result of immediately — the same
 * contract as the theme row above it. Everything slower than that (which
 * modules, what order, which heading) is behind "Customise", where edits are
 * buffered until Save. Putting the whole editor behind the first click would
 * make trying the dock a five-step task.
 *
 * `onSelect` is prevented on the three shape rows so the menu stays open while
 * the layout rebuilds underneath it: switching to the dock and watching the
 * menu vanish makes it awkward to switch straight back, which is the one thing
 * people do while trying these out.
 */

const MODE_ICONS: Record<NavMode, typeof Columns2> = {
  rail: Columns2,
  dock: PanelBottom,
  grid: LayoutGrid,
};

export function NavStyleItems({
  prefs,
  onCustomise,
}: {
  prefs: NavPrefs;
  /** Opens the editor, which lives outside this dropdown — see `AppHeader`. */
  onCustomise: () => void;
}) {
  const router = useRouter();
  const [pending, startSaving] = useTransition();

  function choose(mode: NavMode) {
    if (mode === prefs.mode) return;
    startSaving(async () => {
      // The rest of the arrangement rides along unchanged: the action stores
      // the whole preference, so sending only the mode would silently reset
      // somebody's order and un-hide everything they had switched off.
      const result = await saveNavPrefs({ ...prefs, mode });
      if (!result.ok) return void toastResult(result);
      router.refresh();
    });
  }

  return (
    <>
      <MenuSectionLabel className="flex items-center gap-2">
        Menu style
        {pending && <Loader2 className="size-3 animate-spin" aria-hidden />}
      </MenuSectionLabel>

      {NAV_MODES.map((mode) => {
        const Icon = MODE_ICONS[mode];
        const current = prefs.mode === mode;
        return (
          <DropdownMenuItem
            key={mode}
            onSelect={(event) => {
              event.preventDefault();
              choose(mode);
            }}
          >
            <Icon className="size-4" aria-hidden />
            {NAV_MODE_LABELS[mode]}
            {current && <Check className="ml-auto size-4" aria-hidden />}
            {current && <span className="sr-only">(current)</span>}
          </DropdownMenuItem>
        );
      })}

      <DropdownMenuSeparator />

      <DropdownMenuItem onSelect={onCustomise}>
        <Sliders className="size-4" aria-hidden />
        Customise menu…
      </DropdownMenuItem>
    </>
  );
}
