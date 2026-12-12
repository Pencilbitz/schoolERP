/**
 * Installs everything a fixture script needs to import application modules.
 * Use with `node --experimental-strip-types --import ./scripts/fixtures/register.mjs`.
 *
 * ── The order is the reverse of how it reads ────────────────────────────────
 * Node runs the MOST RECENTLY registered resolve hook first. The alias hook is
 * therefore registered first and the swaps last, or the alias hook would answer
 * `@/lib/supabase/server` with the real cookie-bound module before the swap was
 * ever consulted. Getting this backwards fails as a missing `next/headers`,
 * which points at the wrong file entirely.
 */
import { register } from 'node:module';

register('../ci/alias-hook.mjs', import.meta.url);
register('./resolve-hook.mjs', import.meta.url);
