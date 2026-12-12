/** Installs the `@/…` resolver and the Next stubs. Use with `node --import`. */
import { register } from 'node:module';

register('../ci/alias-hook.mjs', import.meta.url);
register('./next-stub-hook.mjs', import.meta.url);
// Relative `./thing` → `./thing.ts`. See the hook for why this is separate.
register('./relative-ts-hook.mjs', import.meta.url);
