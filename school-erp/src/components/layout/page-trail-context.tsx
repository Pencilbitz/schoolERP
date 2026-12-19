'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import {
  Banknote,
  BarChart3,
  BookOpen,
  Briefcase,
  Bus,
  CalendarDays,
  ChevronRight,
  CircleDot,
  ClipboardCheck,
  FileText,
  FolderOpen,
  GraduationCap,
  History,
  LayoutDashboard,
  LifeBuoy,
  MessageSquare,
  Package,
  Plus,
  Receipt,
  School,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Upload,
  UserCheck,
  Users,
  Wallet,
  type AppIcon,
} from '@/components/icon-set';
import { cn } from '@/lib/utils';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface PageCrumb {
  label: string;
  href?: string;
}

interface Registration {
  path: string;
  crumbs: PageCrumb[];
  title?: string;
  token: symbol;
}

interface TrailApi {
  register: (registration: Registration) => void;
  release: (token: symbol) => void;
}

/**
 * The words a page has for its own path, handed up to the shell's trail.
 *
 * The shell draws the trail from the address, which knows every level's name
 * except a record's: `/students/8f21c…` is a child the route table has never
 * heard of. The page does know, and `PageHeader` has always been told, through
 * its `breadcrumbs` and its `title`. So the header registers those here and
 * the trail borrows the names it is missing, while the header stops drawing a
 * second trail of its own underneath.
 *
 * Two contexts, so registering does not re-render the page: the setter never
 * changes, and only the trail reads the value.
 *
 * `useLayoutEffect` rather than `useEffect`: on a client navigation the name
 * lands in the same frame as the page, so a record's crumb never flickers
 * through a placeholder. A hard load still paints the server's HTML first,
 * which is why the trail has a placeholder at all.
 */
const ApiContext = createContext<TrailApi | null>(null);
const ValueContext = createContext<Registration | null>(null);

export function PageTrailProvider({ children }: { children: ReactNode }) {
  const [registration, setRegistration] = useState<Registration | null>(null);

  const register = useCallback((next: Registration) => setRegistration(next), []);
  // Only the header that registered may clear it: a page that swaps one header
  // for another unmounts the old one AFTER the new one has registered.
  const release = useCallback(
    (token: symbol) => setRegistration((current) => (current?.token === token ? null : current)),
    [],
  );
  const api = useMemo(() => ({ register, release }), [register, release]);

  return (
    <ApiContext.Provider value={api}>
      <ValueContext.Provider value={registration}>{children}</ValueContext.Provider>
    </ApiContext.Provider>
  );
}

/** What the page on `pathname` registered, or null if it registered nothing. */
export function usePageCrumbs(pathname: string): Pick<Registration, 'crumbs' | 'title'> | null {
  const registration = useContext(ValueContext);
  return registration?.path === pathname ? registration : null;
}

/**
 * The glyph beside a crumb.
 *
 * What a crumb is called decides it, so the same word looks the same in every
 * module ("Reports" is always the report glyph); the first crumb is the module
 * itself and takes the module's. Anything unrecognised is the name of a record
 * and gets a plain dot, so a student's or a route's name is never mislabelled.
 */
const MODULE_ICONS: Record<string, AppIcon> = {
  transport: Bus,
  students: GraduationCap,
  staff: Users,
  admission: UserCheck,
  attendance: ClipboardCheck,
  exams: FileText,
  fees: Wallet,
  payroll: Banknote,
  library: BookOpen,
  inventory: Package,
  purchases: ShoppingCart,
  procurement: ShoppingCart,
  communication: MessageSquare,
  chat: MessageSquare,
  helpdesk: LifeBuoy,
  settings: Settings,
  academics: School,
  'front-office': Briefcase,
  tasks: ClipboardCheck,
  transactions: Receipt,
  dashboard: LayoutDashboard,
};

const WORD_ICONS: [RegExp, AppIcon][] = [
  [/dashboard|overview|\bhub\b/i, LayoutDashboard],
  [/report|summary|analytics/i, BarChart3],
  [/setting|setup|configur|rules|template|design/i, Settings],
  [/upload|import|bulk/i, Upload],
  [/histor|log\b|audit/i, History],
  [/approv/i, ShieldCheck],
  [/\bnew\b|\badd\b|create/i, Plus],
  [/leave|calendar|timetable|schedule|holiday/i, CalendarDays],
  [/fee|payment|receipt|invoice|collect|dues/i, Wallet],
  [/attendance/i, ClipboardCheck],
  [/assign/i, UserCheck],
  [/student|family|sibling/i, GraduationCap],
  [/staff|employee|driver|teacher/i, Users],
  [/message|chat|compose|notice|communication/i, MessageSquare],
  [/document|letter|certificate|form/i, FolderOpen],
];

function crumbIcon(label: string, index: number, pathname: string): AppIcon {
  if (index === 0) {
    const section = pathname.split('/')[1] ?? '';
    if (MODULE_ICONS[section]) return MODULE_ICONS[section];
  }
  return WORD_ICONS.find(([pattern]) => pattern.test(label))?.[1] ?? CircleDot;
}

function StepTrail({ crumbs, pathname }: { crumbs: PageCrumb[]; pathname: string }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm font-medium">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          const Icon = crumbIcon(crumb.label, index, pathname);
          const look = cn(
            'inline-flex max-w-[16rem] items-center gap-1.5 rounded-md px-2 py-1 leading-none',
            last
              ? 'border-primary/30 bg-card text-primary-strong border font-semibold shadow-xs'
              : 'text-muted-foreground',
          );
          const body = (
            <>
              <Icon className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{crumb.label}</span>
            </>
          );

          return (
            <li key={`${crumb.label}-${index}`} className="flex items-center gap-1">
              {index > 0 && (
                <ChevronRight className="text-muted-foreground/60 size-3.5 shrink-0" aria-hidden />
              )}
              {crumb.href && !last ? (
                <Link
                  href={crumb.href}
                  className={cn(
                    look,
                    'hover:bg-accent hover:text-foreground focus-visible:ring-ring transition-colors focus-visible:ring-2 focus-visible:outline-none',
                  )}
                >
                  {body}
                </Link>
              ) : (
                <span className={look} aria-current={last ? 'page' : undefined}>
                  {body}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * `PageHeader`'s trail.
 *
 * It hands its crumbs to the shell AND draws them itself, as icon steps — a
 * chevron between crumbs and the current page lifted into a bordered chip
 * (VisionBitz, 2026-12-19; Transport first, then every module).
 */
export function PageHeaderCrumbs({ crumbs, title }: { crumbs?: PageCrumb[]; title?: string }) {
  const api = useContext(ApiContext);
  const pathname = usePathname();
  // A server page hands down a fresh array on every render; compare by value.
  const key = JSON.stringify(crumbs ?? []);

  useLayoutEffect(() => {
    if (!api) return;
    const token = Symbol('page-crumbs');
    api.register({ path: pathname, crumbs: JSON.parse(key) as PageCrumb[], title, token });
    return () => api.release(token);
  }, [api, pathname, key, title]);

  if (!crumbs || crumbs.length === 0) return null;

  // Drawn here whatever the shell does: the provider above takes the crumbs but
  // no bar was ever drawing them, so every page showed no trail at all.
  return <StepTrail crumbs={crumbs} pathname={pathname} />;
}
