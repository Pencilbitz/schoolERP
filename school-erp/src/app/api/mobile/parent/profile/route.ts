import { NextResponse } from 'next/server';

import { loadMyChildsProfile } from '@/features/parents/child-profile';
import { requireParentPage } from '@/lib/auth/parent-session';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * One child's record for the parent app, in the school's own arrangement.
 *
 * The phone cannot read the school's Student record layout under a guardian's
 * RLS (it sits behind the `settings` grant), and porting `resolveLayout` and
 * the field registry to Dart would be a second copy to keep in step. So the app
 * asks here, and gets the SAME `loadMyChildsProfile` `/parent/profile` renders:
 * sections in the school's order, under the school's names, with custom fields,
 * values already in words.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const studentId = body ? uuidOf(body, 'studentId') : null;
  if (!studentId) {
    return NextResponse.json({ ok: false, message: 'Name the child.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open the profile.', async () => {
    const session = await requireParentPage('parent_profile');
    if (!session.children.some((child) => child.id === studentId)) {
      return {
        ok: false,
        message:
          'This child is not on your account for the year selected. Switch the year or child and try again.',
      };
    }

    const profile = await loadMyChildsProfile(studentId);
    if (!profile) return { ok: false, message: 'The school record could not be read.' };

    return { ok: true, groups: profile.groups, blankCount: profile.blankCount };
  });
}
