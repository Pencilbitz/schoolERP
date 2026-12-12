'use client';

import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import {
  Building2,
  Keyboard,
  LogOut,
  Moon,
  Plus,
  Sun,
  type LucideIcon,
} from '@/components/icons';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { signOut } from '@/features/auth/actions';
import type { ConsoleNavGroup } from '@/features/platform/navigation';

interface CommandContextValue {
  open: () => void;
  openShortcuts: () => void;
}

const CommandContext = createContext<CommandContextValue | null>(null);

/** Lets any console component open the palette (the header's search box does). */
export function useConsoleCommand(): CommandContextValue {
  const ctx = useContext(CommandContext);
  if (!ctx) throw new Error('useConsoleCommand must be used inside ConsoleCommandProvider');
  return ctx;
}

export interface CommandTenant {
  id: string;
  name: string;
  code: string;
  status: string;
}

interface ProviderProps {
  groups: ConsoleNavGroup[];
  /** Recent tenants, so the palette is useful before a single keystroke. */
  tenants: CommandTenant[];
  canCreateTenant: boolean;
  children: ReactNode;
}

export function ConsoleCommandProvider({
  groups,
  tenants,
  canCreateTenant,
  children,
}: ProviderProps) {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable === true;

      // ⌘K works everywhere, including inside inputs — it is the escape hatch.
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((prev) => !prev);
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === '/') {
        event.preventDefault();
        setOpen(true);
      } else if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const run = useCallback((action: () => void) => {
    setOpen(false);
    // Let the dialog finish closing before navigating, so focus restoration
    // does not fight the route change.
    requestAnimationFrame(action);
  }, []);

  const contextValue: CommandContextValue = {
    open: () => setOpen(true),
    openShortcuts: () => setShortcutsOpen(true),
  };

  return (
    <CommandContext.Provider value={contextValue}>
      {children}

      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Console command palette"
        description="Jump to a screen, find a school, or run an action."
        commandProps={{ shouldFilter: true }}
      >
        <CommandInput placeholder="Search schools, screens and actions…" />
        <CommandList>
          <CommandEmpty>Nothing found. Try a school name, its code, or a screen.</CommandEmpty>

          {tenants.length > 0 && (
            <CommandGroup heading="Schools">
              {tenants.map((tenant) => (
                <CommandItem
                  key={tenant.id}
                  value={`tenant ${tenant.name} ${tenant.code}`}
                  onSelect={() => run(() => router.push(`/master/tenants/${tenant.id}`))}
                >
                  <Building2 aria-hidden />
                  <span className="flex-1 truncate">{tenant.name}</span>
                  <span className="text-xs text-muted-foreground">{tenant.code}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {groups.map((group) => (
            <CommandGroup key={group.label} heading={group.label}>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <CommandItem
                    key={item.href}
                    value={`${item.label} ${item.keywords?.join(' ') ?? ''}`}
                    onSelect={() => run(() => router.push(item.href))}
                  >
                    <Icon aria-hidden />
                    <span className="flex-1">{item.label}</span>
                    {item.planned && <span className="text-xs text-muted-foreground">Soon</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ))}

          <CommandSeparator />

          <CommandGroup heading="Actions">
            {canCreateTenant && (
              <CommandItem
                value="new school create tenant onboard application purchase order"
                onSelect={() => run(() => router.push('/master/onboarding/new'))}
              >
                <Plus aria-hidden />
                New school
                <CommandShortcut>n</CommandShortcut>
              </CommandItem>
            )}
            <CommandItem
              value="toggle theme dark light appearance"
              onSelect={() => run(() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark'))}
            >
              {resolvedTheme === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
              Switch to {resolvedTheme === 'dark' ? 'light' : 'dark'} theme
            </CommandItem>
            <CommandItem
              value="keyboard shortcuts help"
              onSelect={() => run(() => setShortcutsOpen(true))}
            >
              <Keyboard aria-hidden />
              Keyboard shortcuts
              <CommandShortcut>?</CommandShortcut>
            </CommandItem>
            <CommandItem value="sign out log out" onSelect={() => run(() => void signOut())}>
              <LogOut aria-hidden />
              Sign out
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </CommandContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */
/* Shortcut reference                                                          */
/* -------------------------------------------------------------------------- */

const SHORTCUTS: { keys: string[]; label: string; icon?: LucideIcon }[] = [
  { keys: ['⌘', 'K'], label: 'Open the command palette' },
  { keys: ['/'], label: 'Search' },
  { keys: ['?'], label: 'Show this list' },
  { keys: ['n'], label: 'New record on the current screen' },
  { keys: ['f'], label: 'Open filters' },
  { keys: ['Esc'], label: 'Close a dialog, drawer or palette' },
];

function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Keyboard shortcuts"
      description="Every console screen supports these."
      commandProps={{ shouldFilter: false }}
    >
      <CommandList className="max-h-none py-2">
        <CommandGroup heading="Shortcuts">
          {SHORTCUTS.map((shortcut) => (
            <div
              key={shortcut.label}
              className="flex items-center justify-between gap-4 px-2 py-2 text-sm"
            >
              <span className="text-muted-foreground">{shortcut.label}</span>
              <span className="flex items-center gap-1">
                {shortcut.keys.map((key) => (
                  <kbd
                    key={key}
                    className="inline-flex h-6 min-w-6 items-center justify-center rounded border bg-muted px-1.5 font-mono text-[0.6875rem] font-medium"
                  >
                    {key}
                  </kbd>
                ))}
              </span>
            </div>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
