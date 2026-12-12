import { tenantMode, tenantThemeCss } from '@/lib/brand-theme';
import type { SchoolTheme } from '@/types/database';

import { TenantAppearance } from './tenant-appearance';

/**
 * The school's saved theme, applied.
 *
 * Two halves, because a theme is two different kinds of thing. The colours and
 * the corner radius are pure CSS and go out as a stylesheet, which costs no
 * JavaScript and is correct on first paint. The light/dark default is a
 * *preference* — the reader may already have their own — so it goes to a client
 * component that defers to them.
 *
 * Rendered inside the shell rather than the root layout: the root layout has no
 * tenant, and giving it one would put a database read in front of the sign-in
 * page. The `<style>` element is valid where it stands, and being later in the
 * document than the stylesheet is what lets a same-specificity `:root` block
 * win without an `!important` anywhere.
 */
export function TenantTheme({ theme }: { theme: SchoolTheme | null | undefined }) {
  const css = tenantThemeCss(theme);
  const mode = tenantMode(theme);

  return (
    <>
      {css && <style data-tenant-theme dangerouslySetInnerHTML={{ __html: css }} />}
      {mode !== 'system' && <TenantAppearance mode={mode} />}
    </>
  );
}
