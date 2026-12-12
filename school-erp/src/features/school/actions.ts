'use server';

import { revalidatePath } from 'next/cache';
import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage, requireTenant } from '@/lib/auth/session';
import { storagePathOf } from '@/lib/storage/public';
import { createClient } from '@/lib/supabase/server';
import { myProfileSchema, schoolProfileSchema } from '@/features/school/schema';

/**
 * The school's own record, as Settings → School profile fills it in.
 *
 * The school code is deliberately not editable here: staff sign in with it, so
 * changing it would lock out every existing account. The subdomain is not here
 * either, and is no longer editable by the school anywhere: it is one label in
 * a namespace every tenant shares, and it has to be set up on the deployment
 * before it answers. `setTenantDomain` in the operator console owns it.
 *
 * Every column is written on every save, including the ones the form left
 * blank. That is what makes clearing a field work: an update that only sent the
 * filled-in boxes would leave a deleted phone number standing in the database
 * and reappearing on the next render.
 *
 * `board` is NOT written. The trigger added in 0226 derives it from `boards[1]`
 * on the way in; sending both would mean two callers with an opinion about the
 * same fact, and the loser would be whichever one the trigger read last.
 */
export async function updateSchoolProfile(input: unknown): Promise<ActionResult<null>> {
  const parsed = schoolProfileSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('schools')
      .update({
        name: parsed.data.name,
        boards: parsed.data.boards,
        affiliation_no: parsed.data.affiliation_no,
        address: parsed.data.address,
        city: parsed.data.city,
        state: parsed.data.state,
        pincode: parsed.data.pincode,
        country: parsed.data.country,
        phone: parsed.data.phone,
        alternate_phone: parsed.data.alternate_phone,
        email: parsed.data.email,
        website: parsed.data.website,
        sms_sender_id: parsed.data.sms_sender_id,
        auth_sms_sender_id: parsed.data.auth_sms_sender_id,
      })
      .eq('id', session.schoolId);

    if (error) return failed(error, { action: 'updateSchoolProfile' });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateSchoolProfile' });
  }
}

/**
 * Store a picture the browser has just uploaded to the `logos` bucket.
 *
 * The column holds the storage PATH, never the address — see
 * `@/lib/storage/public` for the project move that broke every stored address.
 * A full public URL is still accepted, from a tab opened before the change,
 * and reduced to its path on the way in.
 *
 * Anything that does not name an object in this school's own folder is
 * refused rather than stored. The bucket is shared by every tenant, so a crest
 * pointing into another school's folder would change when THAT school replaced
 * its logo; and a `..` segment is refused because the browser collapses it in
 * the address and would fetch from somewhere the prefix check never saw.
 */
async function saveSchoolPicture(
  column: 'logo_url' | 'photo_url',
  stored: string | null,
  action: string,
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('settings', 'edit');

    const path = stored === null ? null : storagePathOf('logos', stored);
    if (
      stored !== null &&
      (!path || !path.startsWith(`${session.schoolId}/`) || /(^|\/)\.\.?(\/|$)/.test(path))
    ) {
      return fail("That picture is not in this school's storage. Please upload it again.", undefined, {
        kind: 'validation',
      });
    }

    const supabase = await createClient();
    const { error } = await supabase
      .from('schools')
      .update(column === 'logo_url' ? { logo_url: path } : { photo_url: path })
      .eq('id', session.schoolId);

    if (error) return failed(error, { action });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action });
  }
}

/**
 * The crest — small, square, on every receipt, mark sheet and the sign-in card.
 * Takes the storage path of the upload (null removes it). See
 * `updateSchoolPhoto` for the other picture a school has.
 */
export async function updateSchoolLogo(logoPath: string | null): Promise<ActionResult<null>> {
  return saveSchoolPicture('logo_url', logoPath, 'updateSchoolLogo');
}

/**
 * The school's photograph — the building, the gate, the field.
 *
 * A second image rather than a second use of the logo, because the two are
 * never interchangeable: the crest is a mark that has to stay legible at 24px
 * on a receipt, and the photograph is a wide picture that only works large. A
 * school given one box for "image" puts a photo in it, and then every receipt
 * has a blurry building where the crest should be.
 *
 * Shares the `logos` bucket. The bucket is public and tenant-prefixed by path,
 * so a second one would buy a second set of policies saying the same thing.
 * Takes the storage path, like `updateSchoolLogo`.
 */
export async function updateSchoolPhoto(photoPath: string | null): Promise<ActionResult<null>> {
  return saveSchoolPicture('photo_url', photoPath, 'updateSchoolPhoto');
}

/** Every authenticated tenant user may update their own display details. */
export async function updateMyProfile(input: unknown): Promise<ActionResult<null>> {
  const parsed = myProfileSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireTenant();
    const supabase = await createClient();

    const { error } = await supabase
      .from('profiles')
      .update({ full_name: parsed.data.full_name, phone: parsed.data.phone || null })
      .eq('id', session.userId);

    if (error) return failed(error, { action: 'updateMyProfile' });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateMyProfile' });
  }
}

/* -------------------------------------------------------------------------- */
/* Proving the sender address                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Mail a one-time link to the address this school sends as.
 *
 * ── What is being proved, and what is not ─────────────────────────────────
 * That somebody at the school can READ the mailbox parents will reply into.
 * That is the whole claim. It is not a claim that the provider will relay as
 * this address — Gmail sends only as the account that authenticated or an alias
 * verified inside that Gmail account, and no button here can change it. The
 * screen says so beside the badge, because a tick that quietly meant something
 * narrower than the reader assumes is worse than no tick.
 *
 * ── Why the raw token never reaches the database ──────────────────────────
 * Only its sha256 is stored. Every admin of this school can read the `schools`
 * row, so a raw token in it would be a link they could follow without going
 * near the mailbox — which would make the proof "somebody here has database
 * access" rather than "somebody here can read the mail".
 *
 * ── Why the address is re-read on the server ──────────────────────────────
 * The caller does not say where to send. It goes to whatever is on the profile
 * right now, so a form that has been edited but not saved cannot cause a link
 * to be mailed somewhere the school never committed to.
 */
export async function sendSenderVerification(): Promise<ActionResult<{ sentTo: string }>> {
  try {
    const session = await requirePage('settings', 'edit');
    const supabase = await createClient();

    const { data: school, error: readError } = await supabase
      .from('schools')
      .select('id, name, email')
      .eq('id', session.schoolId)
      .maybeSingle();

    if (readError) return failed(readError, { action: 'sendSenderVerification' });

    const address = school?.email?.trim() || null;
    if (!address) {
      return fail('Add an email address on this page and save it before verifying.');
    }

    const { createHash, randomBytes } = await import('node:crypto');
    const token = randomBytes(32).toString('hex');
    const hash = createHash('sha256').update(token).digest('hex');

    // An hour is long enough for somebody to walk to the office computer and
    // short enough that a forwarded mail is not a standing key.
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const { error: writeError } = await supabase
      .from('schools')
      .update({ email_verify_hash: hash, email_verify_expires: expires })
      .eq('id', session.schoolId);

    if (writeError) return failed(writeError, { action: 'sendSenderVerification' });

    const { sendEmail } = await import('@/lib/messaging/send');
    const { verificationEmail } = await import('@/features/school/sender-verification');
    const link = await verificationLink(token);
    const body = verificationEmail(school?.name ?? 'your school', address, link);

    const outcome = await sendEmail(
      {
        schoolId: session.schoolId,
        actorId: session.userId,
        purpose: 'school.sender_verification',
        entityType: 'schools',
        entityId: session.schoolId,
      },
      address,
      body.subject,
      body.html,
      body.text,
    );

    // `skipped` is the interesting one: it means email is not switched on for
    // this school at all, which the operator has to fix and the school cannot.
    if (outcome.status !== 'sent') return fail(outcome.detail);

    revalidatePath('/settings/school-profile');
    return ok({ sentTo: address });
  } catch (error) {
    return failed(error, { action: 'sendSenderVerification' });
  }
}

/**
 * The absolute address of the link, built from the request's own host.
 *
 * Not from an env var: this app is served on a different hostname per tenant
 * and in development on whatever port was free, and a link built from a
 * hard-coded base is one that works everywhere except where somebody is
 * actually reading it.
 */
async function verificationLink(token: string): Promise<string> {
  const { headers } = await import('next/headers');
  const requestHeaders = await headers();
  const host = requestHeaders.get('host') ?? 'localhost:3000';
  const proto =
    requestHeaders.get('x-forwarded-proto') ??
    (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
  return `${proto}://${host}/verify-sender/${token}`;
}
