import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The kiosk's tables and functions, read through an untyped view of a client.
 *
 * `face_kiosks`, `face_kiosk_scans`, `face_staff_options` and the `kiosk_*` /
 * `*_face_kiosk*` functions arrive with 0646 and are not in `@/types/database`
 * — that file is shared, and the kiosk's shapes live in `./types` instead. The
 * client underneath is unchanged (same session, same RLS, or the same service
 * role); only the compile-time table list is set aside, and every row read
 * through this is mapped onto a type of ours before it leaves the module.
 */
export function kioskDb(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

/**
 * Whether an error only means 0646 has not been run on this database yet.
 *
 * The code can be deployed before the migration; until it runs, the office's
 * page says so plainly instead of failing, and starts working the moment it
 * does.
 */
export function kioskNotInstalled(error: { code?: string; message: string }): boolean {
  return (
    error.code === 'PGRST205' ||
    error.code === 'PGRST202' ||
    error.code === '42P01' ||
    error.code === '42883' ||
    (/face_kiosk|face_staff_options/.test(error.message) &&
      /schema cache|does not exist/.test(error.message))
  );
}
