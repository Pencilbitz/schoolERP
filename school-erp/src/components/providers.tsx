'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { Suspense, useState, type ReactNode } from 'react';

import { ActionWatchdog } from '@/components/feedback/action-watchdog';
import { RouteProgress } from '@/components/layout/route-progress';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';

/**
 * Client-side providers. The QueryClient is created inside state so each
 * browser tab (and each SSR pass) gets its own cache instead of sharing one
 * module-level singleton across requests.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Server components deliver the first paint; client queries only
            // need to cover interactive refetches.
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: false,
            retry: (failureCount, error) => {
              // Never retry an RLS denial or a missing row.
              const code = (error as { code?: string })?.code;
              if (code === '42501' || code === 'PGRST116') return false;
              return failureCount < 2;
            },
          },
          mutations: { retry: 0 },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="light"
        enableSystem
        disableTransitionOnChange
        /* next-themes renders an inline <script> that sets the theme class
           before first paint. It only ever runs from the server's HTML. When
           React instead builds this tree in the browser (error recovery, a
           client-rendered fallback) it warns "Encountered a script tag", unless
           the script is a data block. So: a real script on the server, a
           non-JS type in the browser. The type mismatch on hydration is covered
           by the suppressHydrationWarning next-themes puts on that script. */
        scriptProps={{
          type: typeof window === 'undefined' ? undefined : 'application/json',
        }}
      >
        <TooltipProvider delayDuration={200}>
          {children}
          {/* AFTER `children`, and that ordering is the contract rather than a
              formatting choice: effects run in tree order, so a route's
              `RouteBusy` registers its hold before this component's effect
              clears the click that started the navigation. Moved above, the bar
              would blink off at the commit and back on a frame later.

              Suspense because it reads the query string, and `useSearchParams`
              in a component this high would opt every statically renderable
              route under the root layout into client rendering without one. */}
          <Suspense fallback={null}>
            <RouteProgress />
          </Suspense>
          <Toaster richColors closeButton position="top-right" />
          {/* AFTER the Toaster: it reports through toasts, and a notice raised
              before the toaster has mounted is a notice nobody sees. Watches
              server-action requests for slowness and for a connection that
              dropped mid-save. */}
          <ActionWatchdog />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
