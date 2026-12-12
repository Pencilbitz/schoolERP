'use server';

import { revalidatePath } from 'next/cache';

import { describeError, failed, guardedAction, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import {
  deviceOptionsSchema,
  deviceSchema,
  enrolmentSchema,
  syncSettingsSchema,
} from '@/features/attendance/schema';

const PAGE = '/attendance/devices';

/* -------------------------------------------------------------------------- */
/* The terminals                                                              */
/* -------------------------------------------------------------------------- */

export async function createDevice(input: unknown): Promise<ActionResult<{ id: string }>> {
  return guardedAction('attendance', deviceSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('biometric_devices')
      .insert({
        school_id: session.schoolId,
        serial_no: values.serial_no,
        label: values.label,
        is_active: values.is_active,
      })
      .select('id')
      .single();

    if (error) {
      /**
       * The serial is unique across the *system*, not the school, so a
       * collision here usually means somebody mistyped — but it can also mean
       * the terminal is already registered to another school, and the generic
       * "that value already exists" would send them looking in their own list
       * for a row that is not there.
       */
      if (error.code === '23505') {
        throw new Error(
          `Serial ${values.serial_no} is already registered. Check the number on the device — if it is right, this platform is registered to another school.`,
        );
      }
      throw new Error(describeError(error));
    }

    /**
     * Registering the FIRST terminal is the school's opt-in to device sync.
     *
     * 0264's triggers read `biometric_sync_settings` and return when the row is
     * absent, which is deliberate — a school that has never touched biometrics
     * should not have its staff list silently pushed to hardware it does not
     * own. But that left a gap nobody could see from the screen: a school that
     * registered a terminal, hung it on the wall and went on adding staff got
     * NOTHING on the device, for ever, until somebody found the sync tab. One
     * school in the whole estate had the row.
     *
     * A registered terminal is not ambiguous. It is somebody saying "put our
     * people on this box". So the rule is armed here, once, with the defaults
     * the settings form itself offers: the whole active roll, auto-enrol on,
     * revoke on exit on.
     *
     * `sync_biometric_staff` does both halves in one call — it enrols everybody
     * already on the roll (the triggers only ever fire on a CHANGE, so without
     * this an existing staff list would sit there unenrolled) and upserts the
     * settings row, whose `auto_enrol` column defaults to true. From then on
     * every new appointment reaches the wall by itself.
     *
     * Only when there is no row yet: a school that has configured sync — or
     * deliberately switched auto-enrol OFF — must not have that undone by
     * registering a second terminal.
     */
    const { data: configured } = await supabase
      .from('biometric_sync_settings')
      .select('school_id')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    if (!configured) {
      /*
       * Failure here is not failure of the registration. The terminal IS
       * registered by this point and saying otherwise would send somebody to
       * re-enter a serial that is already taken — which answers "registered to
       * another school". The sync tab can always be opened by hand.
       */
      const { error: syncError } = await supabase.rpc('sync_biometric_staff', {
        p_group: null,
        p_all: true,
      });
      if (syncError) {
        console.error('[biometric] first-platform auto-sync failed:', syncError.message);
      }
    }

    revalidatePath(PAGE);
    return { id: data.id };
  });
}

export async function updateDevice(id: string, input: unknown): Promise<ActionResult<null>> {
  return guardedAction('attendance', deviceSchema, input, async (values) => {
    const supabase = await createClient();

    const { error } = await supabase
      .from('biometric_devices')
      .update({ serial_no: values.serial_no, label: values.label, is_active: values.is_active })
      .eq('id', id);

    if (error) throw new Error(describeError(error));

    revalidatePath(PAGE);
    return null;
  });
}

/**
 * Removing a terminal, and what survives it.
 *
 * The punches do not go with it. `device_id` is `on delete set null` and every
 * punch also carries `device_serial` as text, so a day built from a terminal
 * the school has since thrown away still says which box recorded it. Deleting
 * hardware must not silently rewrite attendance history.
 */
export async function deleteDevice(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('biometric_devices').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteDevice' });

    revalidatePath(PAGE);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteDevice' });
  }
}

/**
 * Issue the device a new secret.
 *
 * Worth having even though most eSSL firmware cannot send the secret back: the
 * column is what a school with path-configurable firmware relies on, and a
 * secret that can never be changed is not a credential. Rotating it is also the
 * right first move when a terminal is stolen, before anybody has worked out
 * whether that model could carry the key at all.
 */
export async function rotateDeviceSecret(id: string): Promise<ActionResult<{ secret: string }>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    // Generated here rather than by asking Postgres for a default, because
    // `update` has no way to say "give this column its default again".
    const secret = Array.from(crypto.getRandomValues(new Uint8Array(24)))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');

    const { error } = await supabase
      .from('biometric_devices')
      .update({ secret })
      .eq('id', id);

    if (error) return failed(error, { action: 'rotateDeviceSecret' });

    revalidatePath(PAGE);
    return ok({ secret });
  } catch (error) {
    return failed(error, { action: 'rotateDeviceSecret' });
  }
}

/* -------------------------------------------------------------------------- */
/* Who a PIN belongs to                                                       */
/* -------------------------------------------------------------------------- */

/**
 * How many times to re-ask for a free number before giving up.
 *
 * `next_biometric_pin` reads the highest number in use and adds one, which two
 * clerks enrolling at the same moment can both be told. The loser hits 0264's
 * unique index — which is the point of that index — and simply asks again, by
 * which time the winner's row is visible. Three attempts covers a race between
 * more people than any office has at one keyboard; past that, something else is
 * wrong and an error is the honest answer.
 */
const PIN_ATTEMPTS = 3;

/**
 * Put one person on the terminals.
 *
 * ── Why no PIN comes in ────────────────────────────────────────────────────
 * It is allocated. See 0264: the number must be free on this school's
 * enrolments AND on what the hardware reports holding, and nobody at a keyboard
 * can check the second — a school handed a number a terminal already knows
 * would overwrite a stranger's fingerprint with `DATA UPDATE USERINFO`, which
 * the device performs silently.
 *
 * The insert IS the push. 0090's trigger fires on it and queues this person
 * onto every active terminal, which is why nothing here contacts a device.
 */
export async function createEnrolment(input: unknown): Promise<ActionResult<{ id: string; pin: string }>> {
  return guardedAction('attendance', enrolmentSchema, input, async (values, session) => {
    const supabase = await createClient();

    for (let attempt = 1; attempt <= PIN_ATTEMPTS; attempt += 1) {
      const { data: pin, error: pinError } = await supabase.rpc('next_biometric_pin', {
        p_school: session.schoolId,
      });
      if (pinError) throw new Error(describeError(pinError));

      const { data, error } = await supabase
        .from('biometric_enrolments')
        .insert({
          school_id: session.schoolId,
          // Exactly one, which the schema has already checked and 0086 enforces.
          staff_id: values.subject === 'staff' ? (values.staff_id as string) : null,
          student_id: values.subject === 'student' ? (values.student_id as string) : null,
          device_pin: pin as string,
        })
        .select('id, device_pin')
        .single();

      if (!error) {
        revalidatePath(PAGE);
        return { id: data.id, pin: data.device_pin };
      }

      /**
       * Two different collisions land on the same code, and they need opposite
       * responses. A clash on the PIN is a race worth retrying. A clash on the
       * person is 0264's one-PIN-per-person index saying they are already on
       * the terminals, which retrying would only repeat.
       */
      if (error.code === '23505' && !error.message.includes('one_per')) {
        if (attempt < PIN_ATTEMPTS) continue;
        throw new Error(
          'Could not find a free number for the platforms — somebody else is enrolling at the same moment. Try once more.',
        );
      }
      if (error.code === '23505') {
        throw new Error('That person is already on the platforms.');
      }
      throw new Error(describeError(error));
    }

    // Unreachable: the loop either returns or throws.
    throw new Error('Could not allocate a platform number.');
  });
}

/**
 * Move a mapping to a different person, keeping the number.
 *
 * The PIN travels with the row rather than being reallocated, which is
 * deliberate: the number is already registered on the wall against a finger,
 * and 0090's update trigger would otherwise remove one user and add another for
 * what the office thinks of as a correction. What it cannot do is repair the
 * finger — the biometric on that PIN still belongs to whoever enrolled it, so
 * the screen tells somebody to re-enrol at the device.
 */
export async function updateEnrolment(id: string, input: unknown): Promise<ActionResult<null>> {
  return guardedAction('attendance', enrolmentSchema, input, async (values) => {
    const supabase = await createClient();

    const { error } = await supabase
      .from('biometric_enrolments')
      .update({
        staff_id: values.subject === 'staff' ? (values.staff_id as string) : null,
        student_id: values.subject === 'student' ? (values.student_id as string) : null,
      })
      .eq('id', id);

    if (error) {
      if (error.code === '23505') {
        throw new Error('That person is already on the platforms under another number.');
      }
      throw new Error(describeError(error));
    }

    revalidatePath(PAGE);
    return null;
  });
}

/**
 * Unmap a PIN.
 *
 * The punches already filed stay exactly where they are — they are claims about
 * moments that happened, and un-enrolling somebody today does not mean they
 * were not at work last Tuesday. What stops is future punches on that number
 * being recognised, which is the whole intent.
 */
export async function deleteEnrolment(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('biometric_enrolments').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteEnrolment' });

    revalidatePath(PAGE);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteEnrolment' });
  }
}

/* -------------------------------------------------------------------------- */
/* Talking to the hardware                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Why every one of these queues rather than does.
 *
 * None of them can reach a terminal. The device sits on the school's own
 * network with no listening port and polls this server every few seconds, so
 * the honest verb for all of it is "queued" — and the screens say so. A button
 * that reported "synced" the moment it was pressed would be lying about a
 * terminal that has been unplugged since Tuesday, which is exactly the failure
 * this whole feature exists to make visible.
 */

/**
 * Ask a terminal to re-upload everything it holds, and to describe itself.
 *
 * Two commands, not one, because they answer different questions. `CHECK` sends
 * back the users and templates — who is enrolled and with what. `INFO` sends
 * back the device's own counts, which is the only way to notice that a terminal
 * reporting 380 users has only handed over 200 of them.
 */
export async function syncDevice(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    for (const kind of ['check', 'info'] as const) {
      const { error } = await supabase.rpc('queue_biometric_command', {
        p_device: id,
        p_kind: kind,
      });
      if (error) return failed(error, { action: 'syncDevice' });
    }

    revalidatePath(PAGE);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'syncDevice' });
  }
}

/**
 * Send the whole roll again.
 *
 * The triggers in 0090 already push on every mapping and every new terminal, so
 * this is for what they cannot see: a name corrected in the staff record after
 * the fact, a device the vendor reset and handed back empty, a queue somebody
 * cleared. Re-pushing is safe by construction — the device writes the same user
 * over itself — so this is allowed to be a blunt instrument.
 *
 * `null` means every active terminal.
 */
export async function pushRoll(deviceId: string | null): Promise<ActionResult<{ queued: number }>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('push_biometric_roll', { p_device: deviceId });
    if (error) return failed(error, { action: 'pushRoll' });

    revalidatePath(PAGE);
    return ok({ queued: data ?? 0 });
  } catch (error) {
    return failed(error, { action: 'pushRoll' });
  }
}

/**
 * One person: send them again, and ask the terminals what they actually hold.
 *
 * The second half is the one worth having. A push alone answers "she is not on
 * the device"; it cannot tell a person whose fingerprint was never enrolled
 * from one whose enrolment simply never reached this ERP — and those need
 * opposite responses, one a walk to the terminal and one a wait.
 */
export async function resyncPerson(enrolmentId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('resync_biometric_person', { p_enrolment: enrolmentId });
    if (error) return failed(error, { action: 'resyncPerson' });

    revalidatePath(PAGE);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'resyncPerson' });
  }
}

/**
 * Put the stored fingerprints and faces back onto a terminal.
 *
 * The case this exists for: a device fails, the vendor supplies a replacement,
 * and the alternative is asking four hundred people to enrol again — which in
 * practice means the register stops being used. Registering the new serial
 * already sends it everybody's NAME; this sends what makes those names work.
 *
 * Two things it deliberately does not do. It skips PINs no current enrolment
 * claims, so a stranger's finger left on the old device does not become
 * permanent by being copied onto new hardware. And it skips what the terminal
 * already holds, so pressing it twice on a healthy device is close to free.
 *
 * It cannot promise the templates will take. A fingerprint template is one
 * vendor's algorithm against one sensor generation, so a restore across
 * different models may be refused by the device — which is why the return code
 * it sends back is kept and shown rather than assumed to be success.
 */
export async function restoreTemplates(
  deviceId: string,
): Promise<ActionResult<{ queued: number }>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('restore_biometric_templates', {
      p_device: deviceId,
    });
    if (error) return failed(error, { action: 'restoreTemplates' });

    revalidatePath(PAGE);
    return ok({ queued: data ?? 0 });
  } catch (error) {
    return failed(error, { action: 'restoreTemplates' });
  }
}

/**
 * Take everybody down to one finger.
 *
 * ── Why this is a button and not only a trigger ────────────────────────────
 * 0265 trims a surplus finger the moment a terminal reports it, which handles
 * everything from today onwards. It cannot handle yesterday: every school
 * already running these devices has people holding three fingers enrolled
 * before the rule existed, and no ingest will ever see those templates again
 * unless the device is asked for them. This is what clears that backlog.
 *
 * It also honours the press when automatic enforcement is switched OFF, which
 * the trigger does not. A school watching its surplus before cutting still
 * means it when it presses a button labelled "remove the extra fingers".
 *
 * Faces are not touched by any of it. Somebody may hold a face and a finger,
 * and usually should — that is the point of capping the fingers rather than
 * the credentials.
 *
 * `null` means every terminal.
 */
export async function trimExtraFingerprints(
  deviceId: string | null,
): Promise<ActionResult<{ removed: number }>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('enforce_fingerprint_limit', {
      p_device: deviceId,
    });
    if (error) return failed(error, { action: 'trimExtraFingerprints' });

    revalidatePath(PAGE);
    return ok({ removed: data ?? 0 });
  } catch (error) {
    return failed(error, { action: 'trimExtraFingerprints' });
  }
}

/* -------------------------------------------------------------------------- */
/* What a terminal is told to do                                              */
/* -------------------------------------------------------------------------- */

/**
 * Save one terminal's operating settings.
 *
 * These are per device, not per school, because two terminals in one building
 * are routinely on different networks — the gate on a mobile dongle, the office
 * on fibre — and the poll interval that keeps one alive floods the other.
 *
 * Nothing is pushed. The device reads these back on its next handshake, so a
 * change reaches a healthy terminal within a poll and an unplugged one whenever
 * it returns. That is also why a poll interval of an hour is allowed but a
 * silent terminal is not: 0097's constraints refuse the values that would make
 * a device stop calling in at all.
 */
export async function updateDeviceOptions(
  id: string,
  input: unknown,
): Promise<ActionResult<null>> {
  return guardedAction('attendance', deviceOptionsSchema, input, async (values) => {
    const supabase = await createClient();

    const { error } = await supabase
      .from('biometric_devices')
      .update({
        poll_seconds: values.poll_seconds,
        error_delay_seconds: values.error_delay_seconds,
        transaction_interval: values.transaction_interval,
        realtime: values.realtime,
        accept_user_sync: values.accept_user_sync,
        // Empty means "leave the platform's own clock alone", which is not the
        // same as zero — zero is UTC, and would move every register.
        timezone_offset:
          values.timezone_offset === '' || values.timezone_offset === null
            ? null
            : Number(values.timezone_offset),
      })
      .eq('id', id);

    if (error) throw new Error(describeError(error));

    revalidatePath(PAGE);
    return null;
  });
}

/**
 * The three instructions that are not routine.
 *
 * Kept apart from `syncDevice` and given their own database function, because
 * they differ in kind rather than degree: one interrupts service, one moves the
 * clock that decides which DAY a punch belongs to, and one erases every
 * fingerprint on the unit.
 *
 * Erasing is defensible to offer only because 0096 made it recoverable — the
 * names go back with a push and the fingerprints with a restore. What does not
 * come back is any punch the terminal had not yet sent, and the confirmation on
 * screen says so rather than leaving somebody to find out.
 */
export async function runDeviceAdminCommand(
  id: string,
  kind: 'reboot' | 'set_clock' | 'clear_users',
): Promise<ActionResult<null>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('queue_biometric_admin_command', {
      p_device: id,
      p_kind: kind,
    });
    if (error) return failed(error, { action: 'runDeviceAdminCommand' });

    revalidatePath(PAGE);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'runDeviceAdminCommand' });
  }
}

/* -------------------------------------------------------------------------- */
/* Which people belong on the terminals                                       */
/* -------------------------------------------------------------------------- */

/**
 * Save the standing rule.
 *
 * Writing this row is the school's opt-in: 0264's triggers read it first and do
 * nothing when it is absent, so a school that has never opened this screen sees
 * no change in what adding a member of staff does. Saving it for the first time
 * is therefore a real decision, and the screen says so before the switch is on.
 *
 * `__all__` is the select's way of spelling "the whole active roll", which the
 * database stores as a null group. It is an explicit option rather than a blank
 * because a rule covering everybody should be something an office chose.
 */
export async function saveSyncSettings(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('attendance', syncSettingsSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { error } = await supabase.from('biometric_sync_settings').upsert(
      {
        school_id: session.schoolId,
        staff_group_id: values.staff_group_id === '__all__' ? null : values.staff_group_id,
        auto_enrol: values.auto_enrol ?? true,
        revoke_on_exit: values.revoke_on_exit ?? true,
        pin_start: Number(values.pin_start),
        fingerprint_limit: Number(values.fingerprint_limit ?? 1),
        enforce_fingerprint_limit: values.enforce_fingerprint_limit ?? true,
      },
      { onConflict: 'school_id' },
    );

    if (error) throw new Error(describeError(error));

    revalidatePath(PAGE);
    return null;
  });
}

/**
 * Enrol everybody the rule covers who is not on the terminals yet.
 *
 * The counts come back split — added, already there, queued — because one
 * integer cannot tell the three sentences apart, and the second press of this
 * button should read as "nothing to do" rather than as a second success.
 *
 * `group` overrides the saved rule for this run only. The screen passes what
 * somebody has just chosen but not yet saved, so a school can see the result
 * before committing to the standing rule.
 */
export async function syncStaffToTerminals(
  group: string | null,
  all = false,
): Promise<ActionResult<{ added: number; already: number; devices: number; queued: number }>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('sync_biometric_staff', {
      p_group: group,
      p_all: all,
    });
    if (error) return failed(error, { action: 'syncStaffToTerminals' });

    revalidatePath(PAGE);
    return ok(data ?? { added: 0, already: 0, devices: 0, queued: 0 });
  } catch (error) {
    return failed(error, { action: 'syncStaffToTerminals' });
  }
}
