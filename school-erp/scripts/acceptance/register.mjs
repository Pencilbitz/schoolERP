/** The `@/…` alias plus a REAL request scope. Use with `node --import`. */
import { register } from 'node:module';

register('../ci/alias-hook.mjs', import.meta.url);
register('./next-request-hook.mjs', import.meta.url);
