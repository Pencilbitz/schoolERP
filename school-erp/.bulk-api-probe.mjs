/**
 * Browserless driver for the bulk-upload API: signs in the way the skill's
 * driver does, then posts a workbook straight at the route.
 */
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  fs
    .readFileSync('/Users/mac/edu-erp/.env.local', 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
    .map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^["']|["']$/g, '')];
    }),
);

const REF = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];
const BASE = process.env.BASE ?? 'http://localhost:3001';

const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});
const { data, error } = await sb.auth.signInWithPassword({
  email: 'admin@demo.school',
  password: 'Demo@12345',
});
if (error) throw new Error(error.message);

const value = 'base64-' + Buffer.from(JSON.stringify(data.session)).toString('base64url');
const name = `sb-${REF}-auth-token`;
const SIZE = 3180;
const cookies =
  value.length <= SIZE
    ? [[name, value]]
    : Array.from({ length: Math.ceil(value.length / SIZE) }, (_, i) => [
        `${name}.${i}`,
        value.slice(i * SIZE, (i + 1) * SIZE),
      ]);
const cookie = cookies.map(([n, v]) => `${n}=${v}`).join('; ');

const [, , action, form, mode, file] = process.argv;

const body = new FormData();
body.append('file', new Blob([fs.readFileSync(file)]), file.split('/').pop());

const response = await fetch(`${BASE}/api/bulk-upload/${action}?form=${form}&mode=${mode}`, {
  method: 'POST',
  headers: { cookie },
  body,
});

const type = response.headers.get('Content-Type') ?? '';
if (type.includes('json')) {
  console.log(JSON.stringify(await response.json(), null, 1));
} else {
  const out = Buffer.from(await response.arrayBuffer());
  const to = `/private/tmp/claude-501/-Users-mac-edu-erp/1475ada8-5f8f-4901-96b6-e697a3a31dda/scratchpad/out-${action}.xlsx`;
  fs.writeFileSync(to, out);
  console.log(`${response.status} ${out.byteLength} bytes -> ${to}`);
}
