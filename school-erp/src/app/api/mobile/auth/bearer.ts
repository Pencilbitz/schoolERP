/**
 * The access token off an `Authorization: Bearer …` header.
 *
 * The app carries its session in a header rather than a cookie, which is the
 * one structural difference between these routes and every other one in the
 * application. Nothing here trusts the token — it is handed to
 * `admin.auth.getUser()`, which is what actually proves it.
 */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? request.headers.get('Authorization');
  if (!header) return null;

  const [scheme, token] = header.split(' ');
  if (!token || scheme.toLowerCase() !== 'bearer') return null;

  return token.trim() || null;
}
