'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
 * `PageHeader`'s trail.
 *
 * Inside a shell with a trail bar it renders nothing and hands its crumbs to
 * the bar. Anywhere else (a screen rendered outside the shells, a console page
 * whose own header draws the trail) it draws them inline exactly as the header
 * always did, so no page loses its trail by being somewhere unusual.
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

  if (api || !crumbs || crumbs.length === 0) return null;

  return (
    <nav aria-label="Breadcrumb">
      <ol className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${crumb.label}-${index}`} className="flex items-center gap-1.5">
              {index > 0 && (
                <span
                  className="text-muted-foreground/55 translate-y-px leading-none font-normal select-none"
                  aria-hidden
                >
                  /
                </span>
              )}
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="hover:text-primary-strong focus-visible:ring-ring rounded-sm underline-offset-4 transition-colors hover:underline focus-visible:ring-2 focus-visible:outline-none"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span
                  className={last ? 'text-foreground font-semibold' : 'text-foreground'}
                  aria-current={last ? 'page' : undefined}
                >
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
