/**
 * Next's request-scoped APIs, for fixture scripts run under plain Node.
 *
 * None of these are reached — a seed has no request. They sit on the import
 * graph of anything that pulls in a server action or `@/lib/auth/session`, and
 * without them resolution fails outright and the module cannot be loaded at
 * all. So this exists to resolve, not to behave.
 */
export async function cookies() {
  return { getAll: () => [], get: () => undefined, set: () => {} };
}

export async function headers() {
  return new Map();
}

export function revalidatePath() {}
export function revalidateTag() {}

export function redirect(to) {
  throw new Error(`fixture: unexpected redirect to ${to}`);
}

export function notFound() {
  throw new Error('fixture: unexpected notFound()');
}

/** `next/server`. `after` runs inline: a fixture has no response to run past. */
export function after(fn) {
  if (typeof fn === 'function') fn();
}

export function connection() {
  return Promise.resolve();
}

export class NextResponse {
  static next() {
    return new NextResponse();
  }
  static redirect() {
    return new NextResponse();
  }
  static json() {
    return new NextResponse();
  }
}

export class NextRequest {}
