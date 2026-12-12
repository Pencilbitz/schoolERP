import 'server-only';

import { headers } from 'next/headers';

import { createClient } from '@/lib/supabase/server';
import { publicStorageUrl } from '@/lib/storage/public';
import { resolveLayout, type ResolvedGroup } from '@/features/custom-fields/layout';
import type { FormLayout } from '@/types/database';
import type { AgePolicy, AgeRule } from '@/features/admission/age-rules';

/**
 * Which school a public admission link belongs to.
 *
 * The school is NEVER read from anything the browser can set as data — not a
 * query parameter, not a form field, not a hidden input. It comes from the host
 * the request arrived on, or from a code in the path that is resolved
 * server-side into an id. Everything downstream takes the resolved id, so a
 * crafted request cannot post one school's application into another's records.
 *
 * Two ways in, because a school may not have a subdomain yet:
 *
 *   https://stmarys.example.com/apply     — the host names the school
 *   https://example.com/apply/s/STM       — the path does
 *
 * The second is also what makes the portal testable on localhost, which has no
 * subdomain to read.
 */

export interface PortalConfig {
  schoolId: string;
  schoolName: string;
  logoUrl: string | null;
  board: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  intro: string | null;
  thankYou: string | null;
  /** The window the form is published in. Both ends optional, both inclusive. */
  opensOn: string | null;
  closesOn: string | null;
  /**
   * The school's switches for this form — see 0079. Read here rather than
   * fetched separately so the form cannot render against one school's options
   * and another school's questions.
   */
  options: Record<string, unknown>;
  sessionId: string | null;
  sessionName: string | null;
  /**
   * Each class carries its own age window when the school enforces one (0231).
   * The fields are absent — not null — when the check is switched off, so the
   * form cannot advertise a range the database is not applying.
   */
  classes: ({ id: string; name: string } & AgeRule)[];
  /**
   * The age rule the form shows before a parent submits, so the requirement is
   * on screen rather than arriving as a refusal afterwards. Assembled here, on
   * the server, from the same `options` the trigger reads.
   */
  agePolicy: AgePolicy;
  /**
   * How this school has arranged the public form. Fetched through
   * `portal_form_layout`, which is `security definer` and gated on the same
   * conditions as `portal_config` — the parent filling this in has no session,
   * so the layout has to be readable without one.
   */
  layout: ResolvedGroup[];
  /**
   * The APPLICATION form's arrangement — the same one the office's own screens
   * render (0250).
   *
   * Empty on the apply page, which has no application to fill in yet, and
   * populated on the status page, where a family that has been let through
   * fills in the whole form rather than a portal-flavoured subset of it. One
   * layout, two doors: a field a school adds to the application form in March
   * appears here without anyone touching the portal.
   */
  applicationLayout: ResolvedGroup[];
  /**
   * Whether the school has ARRANGED each of the two forms, as opposed to
   * merely having one (0498).
   *
   * An unconfigured form is not an empty form: `resolveLayout` merges a
   * school's stored overrides onto the shipped registry, so a form nobody has
   * ever opened resolves to every field the product ships, all of them
   * optional. That is the right default for rendering and exactly the wrong
   * signal for CHOOSING between the two — "the application form has fields on
   * it" was true for every school in the deployment, so the public form's own
   * Step 2 could never win, and a school that had carefully arranged one was
   * shown the office's whole record instead. See `ApplicationJourney`.
   *
   * Both are false on the apply page, which resolves neither question and asks
   * neither.
   */
  portalArranged: boolean;
  applicationArranged: boolean;
}

/**
 * Has anyone touched this form?
 *
 * Sections and field settings only. A custom field's PLACEMENT is not evidence:
 * defining a field with a stakeholder attaches it to every form that
 * stakeholder implies, so a school that added one question to its portal would
 * otherwise read as having arranged its application form too.
 */
function isArranged(layout: FormLayout | null | undefined): boolean {
  return (layout?.groups?.length ?? 0) > 0 || (layout?.builtins?.length ?? 0) > 0;
}

/** Hosts that carry no tenant subdomain, so `/apply` alone cannot resolve. */
const BARE_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0']);

/**
 * The subdomain of the incoming request, or null.
 *
 * `x-forwarded-host` is preferred because behind a proxy the `host` header is
 * the proxy's own. Both are attacker-controllable in principle — which is why
 * this can only ever *select* a school that has published a form, never create
 * a write into one that has not: `portal_config` returns nothing for a school
 * whose portal is off, and every downstream function re-checks.
 */
async function requestSubdomain(): Promise<string | null> {
  const list = await headers();
  const raw = (list.get('x-forwarded-host') ?? list.get('host') ?? '').split(',')[0].trim();
  const hostname = raw.split(':')[0].toLowerCase();

  if (!hostname || BARE_HOSTS.has(hostname)) return null;

  const labels = hostname.split('.');
  // `example.com` has no subdomain; `stmarys.example.com` does.
  if (labels.length < 3) return null;
  if (labels[0] === 'www') return null;

  return labels[0];
}

/**
 * Resolve the school, then ask the database what its public form should say.
 *
 * Returns null when there is no such school, when its portal is switched off,
 * and when its closing date has passed — deliberately indistinguishable. A
 * stranger learning that a school exists but is not currently accepting
 * applications is more than the form needs to tell them, and a withdrawn link
 * should stop working rather than half-work.
 */
export async function loadPortalConfig(code?: string): Promise<PortalConfig | null> {
  const supabase = await createClient();

  let schoolId: string | null = null;

  if (code) {
    const { data } = await supabase.rpc('school_by_code', { p_code: code });
    schoolId = data?.[0]?.id ?? null;
  } else {
    const subdomain = await requestSubdomain();
    if (!subdomain) return null;
    const { data } = await supabase.rpc('school_by_subdomain', { p_subdomain: subdomain });
    schoolId = data?.[0]?.id ?? null;
  }

  if (!schoolId) return null;

  // Fetched together: a public form that painted its fields before it knew
  // which ones this school asks would show a stranger the wrong questions and
  // then rearrange them.
  const [{ data }, { data: rawLayout }] = await Promise.all([
    supabase.rpc('portal_config', { p_school_id: schoolId }),
    supabase.rpc('portal_form_layout', { p_school_id: schoolId }),
  ]);

  const config = data?.[0];
  if (!config) return null;

  const options = (config.options ?? {}) as Record<string, unknown>;
  const classes = Array.isArray(config.classes)
    ? (config.classes as ({ id: string; name: string } & AgeRule)[])
    : [];

  return {
    schoolId: config.school_id,
    schoolName: config.school_name,
    logoUrl: publicStorageUrl('logos', config.logo_url),
    board: config.board,
    address: config.address,
    phone: config.phone,
    email: config.email,
    intro: config.intro,
    thankYou: config.thank_you,
    opensOn: config.opens_on,
    closesOn: config.closes_on,
    options,
    sessionId: config.session_id,
    sessionName: config.session_name,
    classes,
    agePolicy: {
      // `portal_config` only publishes the windows when the school enforces
      // them, so a class carrying one is itself the signal.
      enabled: options.age_criteria === true,
      mode: options.age_mode === 'age' ? 'age' : 'dob',
      // Resolved here rather than in the browser: the trigger measures against
      // the DATABASE's date, and a parent's laptop clock is not that.
      reference:
        options.age_reference === 'date' && typeof options.age_reference_date === 'string'
          ? options.age_reference_date
          : new Date().toISOString().slice(0, 10),
      byClass: Object.fromEntries(
        classes.map((entry) => [
          entry.name,
          {
            dob_from: entry.dob_from ?? null,
            dob_to: entry.dob_to ?? null,
            min_age: entry.min_age ?? null,
            max_age: entry.max_age ?? null,
          },
        ]),
      ),
    },
    layout: resolveLayout('portal', rawLayout),
    // Not fetched here. This is the page a stranger opens, and the application
    // form is for a family that already has a reference.
    applicationLayout: [],
    portalArranged: isArranged(rawLayout),
    applicationArranged: false,
  };
}

/**
 * The school behind a status page, which outlives the form.
 *
 * `loadPortalConfig` returns null the day after the closing date, and for the
 * form that is right — a withdrawn link should stop working. For the status
 * page it is wrong: an application submitted in June is still being decided in
 * July, and the parent chasing it would be shown a page saying the school does
 * not exist.
 *
 * So the status pages resolve the school through `portal_school_card`, which is
 * gated on the portal switch alone and publishes strictly less: an identity, a
 * session name, and whether the form is currently taking applications. No
 * classes, no options, no layout — a page holding one of these cannot submit.
 *
 * Shaped as a `PortalConfig` so `PortalShell` renders it unchanged. The fields
 * it cannot know are empty rather than invented, and `classes` being empty is
 * what stops anything trying to draw a form from it.
 */
export async function loadPortalSchool(
  code?: string,
): Promise<(PortalConfig & { accepting: boolean }) | null> {
  const supabase = await createClient();

  let schoolId: string | null = null;

  if (code) {
    const { data } = await supabase.rpc('school_by_code', { p_code: code });
    schoolId = data?.[0]?.id ?? null;
  } else {
    const subdomain = await requestSubdomain();
    if (!subdomain) return null;
    const { data } = await supabase.rpc('school_by_subdomain', { p_subdomain: subdomain });
    schoolId = data?.[0]?.id ?? null;
  }

  if (!schoolId) return null;

  // The layout comes too, and for one reason: the parent finishing their
  // application from the status page is filling in the school's own Step 2
  // sections. Without it that panel has no fields, renders nothing, and the
  // page silently offers no way to carry on — which is exactly the dead end the
  // whole journey exists to remove.
  //
  // Publishing it here is safe because a layout is not a write. Every function
  // that accepts an answer re-checks the window, the stage and the record for
  // itself; this only decides which boxes are drawn.
  const [{ data }, { data: rawLayout }, { data: rawApplication }] = await Promise.all([
    supabase.rpc('portal_school_card', { p_school_id: schoolId }),
    supabase.rpc('portal_form_layout', { p_school_id: schoolId }),
    supabase.rpc('portal_application_form', { p_school_id: schoolId }),
  ]);

  const card = data?.[0];
  if (!card) return null;

  return {
    schoolId: card.school_id,
    schoolName: card.school_name,
    logoUrl: publicStorageUrl('logos', card.logo_url),
    board: card.board,
    address: card.address,
    phone: card.phone,
    email: card.email,
    intro: null,
    thankYou: null,
    opensOn: null,
    closesOn: null,
    options: {},
    sessionId: null,
    sessionName: card.session_name,
    classes: [],
    agePolicy: { enabled: false, mode: 'dob', reference: '', byClass: {} },
    layout: resolveLayout('portal', rawLayout),
    applicationLayout: resolveLayout('application', rawApplication),
    portalArranged: isArranged(rawLayout),
    applicationArranged: isArranged(rawApplication),
    accepting: card.accepting,
  };
}

// Path arithmetic lives in `paths.ts`, which the client-side apply form can
// import without dragging a server client into the browser bundle.
export { portalBase } from '@/features/admission/portal/paths';
