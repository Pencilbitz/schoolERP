import { NextResponse, type NextRequest } from 'next/server';

import type { Session, User } from '@supabase/supabase-js';

import { captureActiveAccount, rememberSession } from '@/lib/auth/account-vault';
import {
  GOOGLE_UNLINKED_ROLE,
  INTERNAL_STAFF_ROLE,
  STAFF_ACCESS_ROUTE,
  isInternalStaffDomain,
  normaliseStaffEmail,
} from '@/lib/auth/internal-staff';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import type { ProfileRow } from '@/types/database';

/**
 * Where Google sends the browser back to.
 *
 * ── The rule this route exists to enforce ──────────────────────────────────
 * A valid Google login proves who somebody is. It proves nothing about whether
 * they belong to a school on this system, and the two must not be confused: an
 * OAuth provider is an identity service, not an admissions desk.
 *
 * So the session is exchanged and then immediately tested against `profiles`.
 * No profile means no administrator has ever invited this person, and the
 * session is thrown away again before it reaches a page. Without that check,
 * anybody with a Google account would hold a signed-in session on a school
 * records system — RLS would show them nothing, but "authenticated with no
 * tenant" is a state worth never having rather than one to rely on being empty.
 *
 * ── Why the redirect mirrors signIn() ──────────────────────────────────────
 * The same three destinations as the password path, resolved from the same two
 * fields, because arriving through a different door should not land somebody
 * somewhere different: super admins to the console, tenant users to their
 * dashboard, and a user with no school yet to setup.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get('code');
  const oauthError = searchParams.get('error_description') ?? searchParams.get('error');

  // Google itself refused — the user cancelled the chooser, most often.
  if (oauthError) {
    return NextResponse.redirect(`${origin}/login?error=oauth`);
  }

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=oauth`);
  }

  const supabase = await createClient();

  // Whoever is signed in now, saved before the exchange replaces their cookie —
  // adding a Google account from inside the app is a switcher case like any
  // other. See `@/lib/auth/account-vault`.
  await captureActiveAccount(supabase);

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user) {
    return NextResponse.redirect(`${origin}/login?error=oauth`);
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, school_id, is_active')
    .eq('id', data.user.id)
    .maybeSingle();

  // Never invited. See the header: authentication is not membership.
  // 'local' discards only the session this exchange just minted.
  if (!profile) {
    await supabase.auth.signOut({ scope: 'local' });
    return NextResponse.redirect(`${origin}/login?error=nolink`);
  }

  // The SchoolRadar team, and Google sign-ups that are not on its list (0707).
  const accountRole: string = profile.role;
  if (accountRole === INTERNAL_STAFF_ROLE || accountRole === GOOGLE_UNLINKED_ROLE) {
    return finishInternalStaff(supabase, data.user, data.session, accountRole, origin);
  }

  if (profile.is_active === false) {
    // 'global': a deactivated account loses every session, every device.
    await supabase.auth.signOut({ scope: 'global' });
    return NextResponse.redirect(`${origin}/login?error=deactivated`);
  }

  if (data.session) await rememberSession(supabase, data.session);

  /**
   * `next` is where the link asked to land — an email-change confirmation
   * belongs back on the account page that started it, not on a dashboard that
   * says nothing about whether the change took.
   *
   * Only a path is honoured, never a full URL. `next=https://elsewhere/` on a
   * link that arrives by email is an open redirect wearing the school's domain,
   * and the one thing a confirmation link must not become is a way to send
   * somebody somewhere else.
   */
  const next = searchParams.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : null;

  const redirectTo =
    safeNext ??
    (profile.role === 'super_admin' ? '/master' : profile.school_id ? '/dashboard' : '/setup');

  return NextResponse.redirect(`${origin}${redirectTo}`);
}

/**
 * A Google sign-in by somebody with no school profile: an employee, or nobody.
 *
 * Admitted only when all three hold: a verified address, on one of the two
 * company domains, and on the CRM's `internal_staff` list with sign-in allowed.
 * The trigger (0707) already asked the same question when the account was
 * created; it is asked again because the list changes, in both directions,
 * after an account exists.
 *
 * A refused first-time sign-up is deleted outright. It was created a moment
 * ago by Google's redirect, holds nothing, and left in place it is an auth user
 * that exists for no reason. If the person is added to the list later, their
 * next sign-in simply creates it again.
 */
async function finishInternalStaff(
  supabase: Awaited<ReturnType<typeof createClient>>,
  user: User,
  session: Session | null,
  role: string,
  origin: string,
) {
  const admin = createAdminClient();
  const email = normaliseStaffEmail(user.email);
  const verified = Boolean(user.email_confirmed_at);
  const onDomain = isInternalStaffDomain(email);

  const { data: staff } =
    onDomain && verified
      ? await admin.from('internal_staff').select('can_sign_in').eq('email', email).maybeSingle()
      : { data: null };

  if (!staff?.can_sign_in) {
    await supabase.auth.signOut({ scope: role === INTERNAL_STAFF_ROLE ? 'global' : 'local' });
    if (role === GOOGLE_UNLINKED_ROLE) {
      await admin.auth.admin.deleteUser(user.id).then(undefined, () => {});
    }
    const reason = !onDomain ? 'nolink' : staff ? 'staff_blocked' : 'staff_not_listed';
    return NextResponse.redirect(`${origin}/login?error=${reason}`);
  }

  // Added to the list after a refused attempt that could not be cleaned up.
  if (role === GOOGLE_UNLINKED_ROLE) {
    await admin
      .from('profiles')
      // An account role `UserRole` deliberately does not list; see ProfileRow.
      .update({ role: INTERNAL_STAFF_ROLE as ProfileRow['role'] })
      .eq('id', user.id);
  }

  await admin
    .from('internal_staff')
    .update({ last_sign_in_at: new Date().toISOString() })
    .eq('email', email);

  if (session) await rememberSession(supabase, session);

  return NextResponse.redirect(`${origin}${STAFF_ACCESS_ROUTE}`);
}
