import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { signOut } from '@/features/auth/actions';
import { brandingForHost } from '@/features/auth/branding';
import { listDoors } from '@/lib/auth/doors';
import { enterDoor } from '@/lib/auth/enter-door';
import { landingFor } from '@/lib/auth/landing';
import { createClient } from '@/lib/supabase/server';
import { APP_HOST } from '@/lib/tenant-host';

import { DoorPicker } from './door-picker';

export const metadata: Metadata = { title: 'Choose how to continue' };

/**
 * Which way in?
 *
 * ── Two questions that turned out to be one ────────────────────────────────
 * "Which school?" — because one account can belong to several (0195). And "as
 * what?" — because at a single school a teacher whose own child studies there
 * has two entirely different sessions available: the dashboard where she marks
 * a register, and the family portal where she reads her daughter's report.
 *
 * Both are answered by picking a **door** (see `@/lib/auth/doors`), so there is
 * one screen and one list rather than a school picker that sometimes opens a
 * second picker.
 *
 * ── What the address is allowed to change ──────────────────────────────────
 * On a tenant subdomain — `tamilnadu.example.in` — the school is not a choice.
 * The doors are computed narrowed to that school, so the other schools this
 * person belongs to are never read, never sent, and never searchable: what is
 * left is "parent or staff", which is the only question that address may ask.
 * On the common address every door is offered.
 *
 * ── Why it usually does not appear ─────────────────────────────────────────
 * One door is not a question. `signIn` walks somebody through it without ever
 * routing here, and this page does the same for anyone who arrives with one —
 * so the great majority never see it, and the few who need it pay one tap.
 *
 * ── Why it has a layout of its own ─────────────────────────────────────────
 * It is a full-width page rather than a panel in the sign-in card: see the note
 * in `(chooser)/layout.tsx`. The URL is unchanged — a route group is a folder,
 * not a path segment — so every redirect naming `/choose-school` still lands
 * here.
 */
export default async function ChooseSchoolPage() {
  const supabase = await createClient();

  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (!userId) redirect('/login');

  const [{ data: profile }, hostSchool] = await Promise.all([
    supabase.from('profiles').select('role, school_id, full_name, email').eq('id', userId).maybeSingle(),
    brandingForHost(),
  ]);

  // Operators belong to no school and came through the master door; there is
  // nothing here for them to choose between.
  if (profile?.role === 'super_admin') redirect('/master');

  const doors = await listDoors(userId, hostSchool?.id ?? null);

  /**
   * No way in from here.
   *
   * ── Why this cannot be a redirect ──────────────────────────────────────────
   * It used to send them to `landingFor(...)`, which is right on the common
   * address — somebody with no doors at all belongs wherever their profile
   * already points — and a loop on a tenant one. The middleware now holds the
   * address to its word: a session whose school is not the school in the
   * address is sent HERE. Answering that with `/dashboard` bounces straight
   * back, forever, and the browser gives up with a redirect error rather than
   * anything a person could act on.
   *
   * So when the ADDRESS named the school, the honest answer is a refusal with
   * the reason on it. `signIn` already says exactly this at the same door
   * ("This account does not belong to this school") — this is the same sentence
   * for a session that was issued before it arrived.
   *
   * With no school in the address there is no loop and nothing to refuse, so
   * the original redirect stands.
   */
  if (doors.length === 0) {
    if (!hostSchool) redirect(landingFor(profile?.role ?? undefined, profile?.school_id ?? null));
    return <NoDoorHere schoolName={hostSchool.name} userName={who(profile)} />;
  }

  /*
    One door, and they are not already through it — walk them through rather
    than showing a list with a single row, which is a question with one possible
    answer. `enterDoor` is idempotent, so the case where they ARE already
    through it costs one refused RPC and lands in the same place.
  */
  if (doors.length === 1) {
    const entered = await enterDoor(userId, doors[0]);
    if (entered.ok) redirect(entered.redirectTo);
    // The door was listed and then refused — the membership was revoked between
    // the two calls, or the RPC failed. Same loop as above if we redirect into
    // a school this session still does not hold, so the same refusal.
    if (hostSchool) return <NoDoorHere schoolName={hostSchool.name} userName={who(profile)} />;
    redirect(landingFor(profile?.role ?? undefined, profile?.school_id ?? null));
  }

  /**
   * Which door is the one they are standing in, and where "Cancel" goes.
   *
   * A door is the current one when its school is active on the profile AND its
   * kind matches the role that profile carries — otherwise a teacher-and-parent
   * at one school would see both of her doors ticked.
   *
   * ── Why `parent` has to mean two things here ──────────────────────────────
   * A STUDENT-portal login's session role is `parent`. That is not a mistake
   * to be corrected on this screen: `activateStudentAccounts` mints the
   * profile with the portal role, and `listDoors` emits the third kind from
   * `students.profile_id`, which is the only evidence such a login leaves. So
   * a role of 'parent' is satisfied by EITHER a parent door or a student one,
   * and the student door is preferred when the school has both — a login that
   * is a pupil and a guardian is standing in the pupil's door, because that is
   * the one `(student)/my` was minted for. Reading `kind === 'parent'` alone
   * could never tick a student door, so Cancel had nowhere to go on the one
   * screen that exists to get somebody out of the wrong one.
   *
   * Cancel is dropped when nothing matches, which is the case where the profile
   * points somewhere these doors do not cover: there would be nothing behind it
   * to go back to.
   */
  const here = doors.filter((door) => door.schoolId === profile?.school_id);
  const current =
    profile?.role === 'parent'
      ? (here.find((door) => door.kind === 'student') ??
        here.find((door) => door.kind === 'parent'))
      : here.find((door) => door.kind === 'staff');

  return (
    <DoorPicker
      doors={doors}
      currentKey={current ? `${current.schoolId}:${current.kind}` : null}
      backHref={current ? landingFor(profile?.role ?? undefined, current.schoolId) : null}
      userName={profile?.full_name ?? profile?.email ?? 'your account'}
      lockedSchoolName={hostSchool?.name ?? null}
    />
  );
}

/** The most human name we hold for whoever is signed in. */
function who(profile: { full_name: string | null; email: string | null } | null): string {
  return profile?.full_name ?? profile?.email ?? 'This account';
}

/**
 * The dead end, said plainly.
 *
 * Two ways out and no third: sign in as somebody who does belong here, or go to
 * the plain address and carry on as whoever you already are. Both are real
 * links rather than a back button, because the browser's back button leads to
 * the page that redirected here.
 *
 * It is centred in a narrow measure rather than laid out across the page: this
 * is four lines of apology and two buttons, and stretching that to the width
 * the door grid needs would put the two buttons a hand-span apart.
 */
function NoDoorHere({ schoolName, userName }: { schoolName: string; userName: string }) {
  return (
    <div className="auth-rise mx-auto flex w-full max-w-md flex-col gap-6 text-center [--rise-index:1]">
      <div className="space-y-2.5">
        <h1 className="text-[1.75rem] leading-tight font-light tracking-tight text-white">
          You do not have access to <span className="font-medium">{schoolName}</span>
        </h1>
        <p className="text-sm leading-relaxed text-white/50">
          {userName} does not have a staff or parent account at {schoolName}. Ask the school office to add you.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <form action={signOut}>
          <Button
            type="submit"
            size="lg"
            className="h-12 w-full rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 font-semibold text-emerald-950 hover:from-emerald-300 hover:to-teal-200"
          >
            Sign in as someone else
          </Button>
        </form>
        <Button asChild variant="ghost" className="w-full text-white/60 hover:text-white">
          <a href={`https://${APP_HOST}/`}>Continue at {APP_HOST}</a>
        </Button>
      </div>
    </div>
  );
}
