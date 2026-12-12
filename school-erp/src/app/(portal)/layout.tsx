import type { ReactNode } from 'react';

/**
 * The public admission portal's shell.
 *
 * Deliberately nothing like the dashboard: no sidebar, no header, no navigation
 * to anywhere else in the application. This is a page a school posts a link to
 * on social media, opened by somebody who has no account and should never be
 * shown a way into one.
 *
 * The school's own identity is rendered by the page, from the config the portal
 * function published, rather than here — this layout has no idea which school
 * it is, and that is correct: it is the same shell for every tenant.
 */
export default function PortalLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-background">{children}</div>;
}
