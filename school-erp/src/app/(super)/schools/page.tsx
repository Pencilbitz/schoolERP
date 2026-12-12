import { permanentRedirect } from 'next/navigation';

/**
 * The console's tenant list moved to `/master/tenants` when every console
 * route was consolidated under one prefix. Kept as a permanent redirect so
 * existing bookmarks and links in old tickets keep working.
 */
export default function SchoolsRedirect(): never {
  permanentRedirect('/master/tenants');
}
