/** Installs the `@/…` resolver in ./alias-hook.mjs. Use with `node --import`. */
import { register } from 'node:module';

register('./alias-hook.mjs', import.meta.url);
