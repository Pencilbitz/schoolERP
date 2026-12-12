import 'server-only';

import { fullName } from '@/lib/format';
import type { createClient } from '@/lib/supabase/server';
import type { FrontOfficeGatePassType } from '@/types/database';

type Supabase = Awaited<ReturnType<typeof createClient>>;

export function personKey(type: string, id: string): string {
  return `${type}:${id}`;
}

/**
 * A gate pass names a student, a staff member or a front-office visitor —
 * three different tables behind one `person_id`. Batches the lookups by type
 * and returns one map so a list/detail page needs a single call rather than
 * three inline queries repeated at every call site.
 */
export async function resolvePersonNames(
  supabase: Supabase,
  people: { person_type: FrontOfficeGatePassType; person_id: string }[],
): Promise<Map<string, string>> {
  const studentIds = new Set<string>();
  const staffIds = new Set<string>();
  const visitorIds = new Set<string>();

  for (const person of people) {
    if (person.person_type === 'student') studentIds.add(person.person_id);
    else if (person.person_type === 'staff') staffIds.add(person.person_id);
    else visitorIds.add(person.person_id);
  }

  const [{ data: students }, { data: staff }, { data: visitors }] = await Promise.all([
    studentIds.size > 0
      ? supabase.from('students').select('id, first_name, last_name').in('id', [...studentIds])
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string | null }[] }),
    staffIds.size > 0
      ? supabase.from('staff').select('id, first_name, last_name').in('id', [...staffIds])
      : Promise.resolve({ data: [] as { id: string; first_name: string; last_name: string | null }[] }),
    visitorIds.size > 0
      ? supabase.from('front_office_visitors').select('id, name').in('id', [...visitorIds])
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  const map = new Map<string, string>();
  for (const student of students ?? []) {
    map.set(personKey('student', student.id), fullName(student.first_name, student.last_name));
  }
  for (const member of staff ?? []) {
    map.set(personKey('staff', member.id), fullName(member.first_name, member.last_name));
  }
  for (const visitor of visitors ?? []) {
    map.set(personKey('visitor', visitor.id), visitor.name);
  }
  return map;
}
