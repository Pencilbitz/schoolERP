import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * Who a phone number or an email address actually belongs to.
 *
 * ── Why this is needed at all ─────────────────────────────────────────────
 * `message_log.recipient` stores what was DIALLED — `9000000002`,
 * `lakshmi.agarwal@example.com` — because that is the only thing the gateway
 * was given, and storing a person id beside it would be a claim the transport
 * cannot make. It is the right thing to store and the wrong thing to read: a
 * delivery list of four hundred phone numbers cannot be checked by anybody,
 * and the question asked of it is always "which family is that?".
 *
 * So the addresses are resolved back to people at READ time, here, and the
 * answer is decoration on a row rather than a fact anybody stores. If a number
 * is later reassigned, the old log row still says what was dialled and this
 * simply stops recognising it — which is honest, and is why the address itself
 * is always printed beside the name.
 *
 * ── Why the whole roll is indexed rather than queried per address ─────────
 * A campaign has hundreds of attempts and `in('phone', [...400 numbers])` is
 * one query per column per table with a URL long enough to be refused. Three
 * reads of three columns, indexed in memory, answers every address at once and
 * costs the same for one as for four hundred.
 */

type SupabaseLike = Awaited<ReturnType<typeof createClient>>;

export interface RecipientIdentity {
  name: string;
  /** What they are to the school, in one word. */
  kind: 'student' | 'parent' | 'staff';
  /** The class, or the department — whichever places them. */
  detail: string | null;
  /** Admission or employee number, when they have one. */
  reference: string | null;
}

/**
 * The last ten digits, which is the only part two spellings of one Indian
 * mobile agree on: `+919000000001`, `919000000001` and `9000000001` are the
 * same phone, and a gateway may have been handed any of them.
 */
function phoneKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

function emailKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.includes('@') ? trimmed : null;
}

/** Both spellings of one address, so a caller may pass either. */
function keysOf(address: string): string[] {
  return [phoneKey(address), emailKey(address)].filter((key): key is string => key !== null);
}

/**
 * Resolve a set of addresses to the people behind them.
 *
 * Returns a map keyed by the SAME strings that were passed in, so a caller can
 * look up by the value it already holds without re-normalising.
 */
export async function identifyRecipients(
  addresses: string[],
  client?: SupabaseLike,
  /**
   * What each address was addressed AS, from `message_log.recipient_kind`
   * (0517). Optional throughout: a caller with no such row — or a row written
   * before the column existed — passes nothing and gets the old guess.
   */
  hints?: Map<string, RecipientIdentity['kind']>,
): Promise<Map<string, RecipientIdentity>> {
  const found = new Map<string, RecipientIdentity>();
  const wanted = [...new Set(addresses.filter(Boolean))];
  if (wanted.length === 0) return found;

  const supabase = client ?? (await createClient());
  const index = new Map<string, RecipientIdentity>();

  /**
   * Also indexed BY KIND — 0517.
   *
   * The merged index below answers "who owns this address", and for an address
   * only one person uses that is the whole question. It is the wrong question
   * whenever an address is shared: on this database `eduorbiqtech@gmail.com`
   * belongs to a staff member AND to two students, and because children are
   * read first the merged index answers "student" for every message — so a
   * circular sent to a member of staff was listed, in the delivery view, as
   * having gone to a child.
   *
   * `message_log.recipient_kind` now records which hat the SENDER addressed,
   * so the caller can ask for that kind specifically and only fall back to
   * guessing when the row does not say.
   */
  const byKind = new Map<string, RecipientIdentity>();
  const kindKey = (kind: RecipientIdentity['kind'], key: string) => `${kind}:${key}`;

  const add = (key: string | null, identity: RecipientIdentity) => {
    if (!key) return;
    // First writer wins: the tables are read in the order a school would
    // expect an address to be claimed — the child's own record, then the
    // guardian who shares the number, then staff.
    if (!index.has(key)) index.set(key, identity);
    const scoped = kindKey(identity.kind, key);
    if (!byKind.has(scoped)) byKind.set(scoped, identity);
  };

  /* ── Children ─────────────────────────────────────────────────────────── */
  const { data: students } = await supabase
    .from('students')
    .select('first_name, last_name, phone, guardian_phone, email, class_name, section, admission_no')
    .eq('status', 'active')
    .limit(5000);

  for (const row of students ?? []) {
    const identity: RecipientIdentity = {
      name: [row.first_name, row.last_name].filter(Boolean).join(' '),
      kind: 'student',
      detail: [row.class_name, row.section].filter(Boolean).join(' ') || null,
      reference: row.admission_no,
    };
    add(phoneKey(row.phone), identity);
    add(emailKey(row.email), identity);
    /*
     * `guardian_phone` is indexed as a PARENT, not as the child.
     *
     * It is the number a school dials to reach the family, and a delivery row
     * reading "Nitya Agarwal · LKG" against it would say a five-year-old
     * received an SMS. The name shown is still the child's, because that is
     * who the message is about and who the office is looking for — the `kind`
     * is what stops the sentence being untrue.
     */
    add(phoneKey(row.guardian_phone), {
      ...identity,
      kind: 'parent',
      name: `Parent of ${identity.name}`,
    });
  }

  /* ── The guardians proper ─────────────────────────────────────────────── */
  const { data: guardians } = await supabase
    .from('guardians')
    .select('id, full_name, phone, email, relation')
    .eq('is_active', true)
    .limit(5000);

  const guardianIds = (guardians ?? []).map((row) => row.id);

  /**
   * The child each guardian is being addressed on behalf of.
   *
   * `is_primary` first, the same rule the composer's personalisation uses — a
   * guardian with two children is placed by the one the school treats as
   * primary rather than by whichever row came back first.
   */
  const { data: links } = guardianIds.length
    ? await supabase
        .from('guardian_students')
        .select('guardian_id, student_id, is_primary')
        .in('guardian_id', guardianIds)
        .order('is_primary', { ascending: false })
    : { data: [] };

  const childOf = new Map<string, string>();
  for (const link of links ?? []) {
    if (!childOf.has(link.guardian_id)) childOf.set(link.guardian_id, link.student_id);
  }

  const childIds = [...new Set(childOf.values())];
  const { data: children } = childIds.length
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, class_name, section')
        .in('id', childIds)
    : { data: [] };

  const childFacts = new Map(
    (children ?? []).map((row) => [
      row.id,
      {
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        klass: [row.class_name, row.section].filter(Boolean).join(' '),
      },
    ]),
  );

  for (const row of guardians ?? []) {
    const child = childFacts.get(childOf.get(row.id) ?? '');
    const identity: RecipientIdentity = {
      name: row.full_name,
      kind: 'parent',
      // "Father of Nitya Agarwal · LKG A" — the relation, the child and the
      // class, which is exactly how an office asks about a parent.
      detail:
        [
          row.relation ? String(row.relation).replace(/_/g, ' ') : null,
          child ? `of ${child.name}` : null,
          child?.klass || null,
        ]
          .filter(Boolean)
          .join(' · ') || null,
      reference: null,
    };
    add(phoneKey(row.phone), identity);
    add(emailKey(row.email), identity);
  }

  /* ── Employees ────────────────────────────────────────────────────────── */
  const { data: staff } = await supabase
    .from('staff')
    .select('first_name, last_name, phone, email, employee_no, department, department_id')
    .eq('status', 'active')
    .limit(5000);

  const departmentIds = [
    ...new Set((staff ?? []).map((row) => row.department_id).filter(Boolean)),
  ] as string[];

  const { data: departments } = departmentIds.length
    ? await supabase.from('departments').select('id, name').in('id', departmentIds)
    : { data: [] };

  const departmentName = new Map((departments ?? []).map((row) => [row.id, row.name]));

  for (const row of staff ?? []) {
    const identity: RecipientIdentity = {
      name: [row.first_name, row.last_name].filter(Boolean).join(' '),
      kind: 'staff',
      // The joined department first, the free-text column as the fallback it
      // has always been for records imported before departments existed.
      detail:
        (row.department_id ? departmentName.get(row.department_id) : null) ?? row.department ?? null,
      reference: row.employee_no,
    };
    add(phoneKey(row.phone), identity);
    add(emailKey(row.email), identity);
  }

  /* ── Answer in the caller's own spelling ──────────────────────────────── */
  for (const address of wanted) {
    const want = hints?.get(address) ?? null;
    let answer: RecipientIdentity | undefined;

    for (const key of keysOf(address)) {
      /*
       * The recorded hat first. If the row says this went to staff, a staff
       * record holding the address IS the answer, whatever the children's
       * table also says.
       */
      if (want) answer = byKind.get(kindKey(want, key));
      /*
       * Then the guess, and deliberately even when a hat was named: a kind
       * that nothing holds this address under means the record was edited or
       * deleted since, and "somebody we can still name" beats "nobody". The
       * address is printed beside the name either way, so a wrong guess is
       * visible rather than authoritative.
       */
      answer ??= index.get(key);
      if (answer) break;
    }

    if (answer) found.set(address, answer);
  }

  return found;
}

/**
 * A guardian as the school knows them — by the child (0656).
 *
 * "Nitya Agarwal · Father (Rajesh Agarwal)", with the class and the phone as
 * the detail line. The composer's people picker and the chips a handed-over
 * selection becomes both name a parent this way, the same words the delivery
 * history (`identifyRecipients`) and chat use. A guardian with no linked
 * child keeps their own name.
 */
export async function describeGuardians(
  supabase: SupabaseLike,
  guardians: { id: string; full_name: string; relation?: string | null; phone?: string | null }[],
): Promise<Map<string, { name: string; detail: string | null }>> {
  const ids = guardians.map((row) => row.id);
  const { data: links } = ids.length
    ? await supabase
        .from('guardian_students')
        .select('guardian_id, student_id, is_primary')
        .in('guardian_id', ids)
        .order('is_primary', { ascending: false })
    : { data: [] };

  const childrenOf = new Map<string, string[]>();
  for (const link of links ?? []) {
    const held = childrenOf.get(link.guardian_id) ?? [];
    if (held.length < 3 && !held.includes(link.student_id)) held.push(link.student_id);
    childrenOf.set(link.guardian_id, held);
  }

  const childIds = [...new Set([...childrenOf.values()].flat())];
  const { data: children } = childIds.length
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, class_name, section, status')
        .in('id', childIds)
    : { data: [] };
  const childById = new Map(
    (children ?? [])
      .filter((row) => row.status === 'active')
      .map((row) => [
        row.id,
        {
          name: [row.first_name, row.last_name].filter(Boolean).join(' '),
          klass: [row.class_name, row.section].filter(Boolean).join(' '),
        },
      ]),
  );

  const described = new Map<string, { name: string; detail: string | null }>();
  for (const row of guardians) {
    const kids = (childrenOf.get(row.id) ?? [])
      .map((id) => childById.get(id))
      .filter((child): child is { name: string; klass: string } => child !== undefined);
    const relation = row.relation ? String(row.relation).replace(/_/g, ' ') : 'parent';
    const relationTitle = relation.charAt(0).toUpperCase() + relation.slice(1);
    described.set(row.id, {
      name: kids.length
        ? `${kids.map((child) => child.name).join(' & ')} · ${relationTitle} (${row.full_name})`
        : row.full_name,
      detail:
        [[...new Set(kids.map((child) => child.klass).filter(Boolean))].join(', '), row.phone]
          .filter(Boolean)
          .join(' · ') || null,
    });
  }
  return described;
}
