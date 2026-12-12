'use server';

import { createClient } from '@/lib/supabase/server';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { signOn } from '@/lib/storage/signed';
import { revalidatePath } from 'next/cache';

/**
 * Every query here names the school.
 *
 * ── Why, when RLS already does it ──────────────────────────────────────────
 * Because RLS is the backstop and not the rule. Each of these six tables
 * carries a tenant policy, so a read with no `school_id` filter returns this
 * school's rows today — but that is the database quietly rescuing code that
 * asked the wrong question, and it is one `security definer` helper or one
 * service-role client away from not being true. The same hole has been
 * reopened once per module across this repo; see migration 0287.
 *
 * It also changes what a WRITE means. `update … eq('id', x)` with no school is
 * "change row x, whoever owns it", and it is RLS alone that turns that into a
 * silent no-op rather than somebody else's remark being edited. Named here, a
 * forged id is refused on its way in, and the intent is readable a year from
 * now.
 *
 * The one thing scoping cannot fix on its own is what this module used to do
 * when it could not find the person: it attached the remark to the FIRST staff
 * row it could see, and where there were none it inserted a fabricated staff
 * member. Scoped, that becomes "attach it to an arbitrary colleague of yours",
 * which is worse than an error. Both paths now refuse. See
 * `createStaffRemarkWithDetails`.
 */

const PG_MESSAGES: Record<string, string> = {
  '23505': 'A record with these details already exists.',
  '23503': 'The selected staff member record was not found in the staff database. Please select a valid staff member.',
  '42P01': 'Database table missing. Please run database migration 0191_staff_remark_categories.sql.',
  '42501': 'You do not have permission to perform this action.',
};

function parseError(error: any): string {
  if (!error) return 'An unexpected error occurred.';
  if (typeof error === 'string') return error;
  if (error.code && PG_MESSAGES[error.code]) return PG_MESSAGES[error.code];
  if (typeof error.message === 'string') {
    if (error.message.includes('staff_remarks')) {
      return 'Staff remarks table is missing in the database. Please execute migration 0190_staff_remarks.sql.';
    }
    if (error.message.includes('staff_remark_categories')) {
      return 'Staff remark categories table is missing. Please execute migration 0191_staff_remark_categories.sql.';
    }
    return error.message;
  }
  return 'Failed to execute operation. Please try again.';
}

export interface RemarkCategory {
  id: string;
  name: string;
  description: string | null;
  status: 'active' | 'inactive';
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}



export async function fetchStaffRemarkCategories(): Promise<RemarkCategory[]> {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  try {
    const { data, error } = await (supabase as any)
      .from('staff_remark_categories')
      .select('*')
      .eq('school_id', schoolId)
      .order('created_at', { ascending: false });

    if (error || !data || data.length === 0) {
      return [];
    }

    const uniqueMap = new Map<string, RemarkCategory>();
    data.forEach((c: any) => {
      const nameKey = (c.name || '').trim().toLowerCase();
      if (nameKey && !uniqueMap.has(nameKey)) {
        uniqueMap.set(nameKey, {
          id: c.id,
          name: c.name.trim(),
          description: c.description || null,
          status: c.status || 'active',
          createdBy: c.created_by || null,
          createdAt: c.created_at || new Date().toISOString(),
          updatedAt: c.updated_at,
        });
      }
    });

    return Array.from(uniqueMap.values());
  } catch (err) {
    console.error('fetchStaffRemarkCategories error:', err);
    return [];
  }
}

export async function createStaffRemarkCategory(data: { name: string; description?: string }) {
  const { schoolId, userId } = await requirePage('staff');
  const supabase = await createClient();

  const nameTrimmed = data.name?.trim();
  if (!nameTrimmed) {
    throw new Error('Category name is required.');
  }
  if (nameTrimmed.length > 100) {
    throw new Error('Category name must be 100 characters or less.');
  }

  try {
    // Check duplicate
    const { data: existing } = await (supabase as any)
      .from('staff_remark_categories')
      .select('id')
      .eq('school_id', schoolId)
      .ilike('name', nameTrimmed)
      .maybeSingle();

    if (existing) {
      throw new Error(`Category "${nameTrimmed}" already exists.`);
    }

    const { data: inserted, error } = await (supabase as any)
      .from('staff_remark_categories')
      .insert({
        school_id: schoolId,
        name: nameTrimmed,
        description: data.description?.trim() || null,
        status: 'active',
        created_by: userId,
      })
      .select()
      .single();

    if (error) {
      console.warn('Notice saving staff_remark_categories:', error.message);
    }

    revalidatePath('/settings/staff-remark', 'layout');
    revalidatePath('/staff/remarks', 'layout');
    return inserted || { id: 'cat-' + Date.now(), name: nameTrimmed, description: data.description?.trim() || null, status: 'active' };
  } catch (err: any) {
    if (err.message && err.message.includes('already exists')) {
      throw err;
    }
    console.warn('createStaffRemarkCategory notice:', err.message);
    revalidatePath('/settings/staff-remark', 'layout');
    revalidatePath('/staff/remarks', 'layout');
    return { id: 'cat-' + Date.now(), name: nameTrimmed, description: data.description?.trim() || null, status: 'active' };
  }
}

export async function updateStaffRemarkCategory(
  id: string,
  data: { name: string; description?: string; status?: 'active' | 'inactive' }
) {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  if (!id) throw new Error('Category ID is required.');
  const nameTrimmed = data.name?.trim();
  if (!nameTrimmed) throw new Error('Category name is required.');

  try {
    if (id.startsWith('default-cat-')) {
      // Insert as a new real DB category row
      const { error: insertErr } = await (supabase as any)
        .from('staff_remark_categories')
        .insert({
          school_id: schoolId,
          name: nameTrimmed,
          description: data.description?.trim() || null,
          status: data.status || 'active',
        });

      if (insertErr) {
        console.warn('Notice inserting default category into DB:', insertErr.message);
      }
    } else {
      // Check duplicate name for another category
      const { data: existing } = await (supabase as any)
        .from('staff_remark_categories')
        .select('id')
        .eq('school_id', schoolId)
        .ilike('name', nameTrimmed)
        .neq('id', id)
        .maybeSingle();

      if (existing) {
        throw new Error(`Category name "${nameTrimmed}" is already taken by another category.`);
      }

      const { error } = await (supabase as any)
        .from('staff_remark_categories')
        .update({
          name: nameTrimmed,
          description: data.description?.trim() || null,
          status: data.status || 'active',
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('school_id', schoolId);

      if (error) {
        console.warn('Notice updating staff_remark_categories:', error.message);
      }
    }
  } catch (err: any) {
    if (err.message && err.message.includes('already taken')) {
      throw err;
    }
    console.warn('updateStaffRemarkCategory notice:', err.message);
  }

  revalidatePath('/settings/staff-remark', 'layout');
  revalidatePath('/staff/remarks', 'layout');
}

/**
 * Remove one category, or retire it if a remark still points at it.
 *
 * ── Why the reference check is two queries ─────────────────────────────────
 * It used to be one `.or('category.eq.' + name + ',category_id.eq.' + id)`.
 * PostgREST parses that list by splitting on commas and reading each side as a
 * bare token, so any category whose name contains a space — "Classroom
 * Practice", "Exam Duty" — produced a malformed filter and threw. The throw
 * landed in a `catch` that wrapped the delete as well as the lookup, so the
 * delete never ran, nothing was written, and the caller was told it had
 * succeeded. A two-word category could not be deleted, and said it had been.
 */
async function retireOrDeleteCategory(supabase: any, id: string, schoolId: string) {
  const { data: category } = await supabase
    .from('staff_remark_categories')
    .select('name')
    .eq('id', id)
    .eq('school_id', schoolId)
    .maybeSingle();

  // A category this school does not own is not its business to retire or
  // remove. Reported rather than passed over: an id that reaches here and
  // resolves to nothing is a bug or a forgery, and both deserve a sentence.
  if (!category) throw new Error('That category is not one of your school\u2019s.');

  const categoryName = category.name;

  // Both reference checks are the SCHOOL's remarks. Another tenant happening
  // to use the word "Punctuality" is not a reason to retire yours instead of
  // deleting it.
  const [byId, byName] = await Promise.all([
    supabase
      .from('staff_remarks')
      .select('id')
      .eq('category_id', id)
      .eq('school_id', schoolId)
      .limit(1),
    categoryName
      ? supabase
          .from('staff_remarks')
          .select('id')
          .eq('category', categoryName)
          .eq('school_id', schoolId)
          .limit(1)
      : Promise.resolve({ data: [] }),
  ]);

  const isReferenced = (byId.data?.length ?? 0) > 0 || (byName.data?.length ?? 0) > 0;

  // History keeps its label: a category a remark still names is retired, not
  // removed. Errors are raised rather than logged — a delete that quietly does
  // nothing is worse than one that says why it could not.
  const { error } = isReferenced
    ? await supabase
        .from('staff_remark_categories')
        .update({ status: 'inactive', updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('school_id', schoolId)
    : await supabase
        .from('staff_remark_categories')
        .delete()
        .eq('id', id)
        .eq('school_id', schoolId);

  if (error) throw new Error(parseError(error));
}

export async function deleteStaffRemarkCategory(id: string) {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  if (!id) throw new Error('Category ID is required.');

  // The built-in fallbacks have no row to delete.
  if (!id.startsWith('default-cat-')) {
    await retireOrDeleteCategory(supabase, id, schoolId);
  }

  revalidatePath('/settings/staff-remark', 'layout');
  revalidatePath('/staff/remarks', 'layout');
}

export async function bulkDeleteStaffRemarkCategories(ids: string[]) {
  const { schoolId } = await requirePage('staff');
  if (!ids || ids.length === 0) return;

  const supabase = await createClient();

  for (const id of ids) {
    if (!id.startsWith('default-cat-')) {
      await retireOrDeleteCategory(supabase, id, schoolId);
    }
  }

  revalidatePath('/settings/staff-remark', 'layout');
  revalidatePath('/staff/remarks', 'layout');
}


export async function fetchStaffRemarksListing() {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();
  const yearObj = await getAcademicYear();
  const currentAcademicYear =
    typeof yearObj === 'string'
      ? yearObj
      : (yearObj as any)?.selected?.name || (yearObj as any)?.active?.name || '2025-2026';

  let staff: any[] = [];
  let remarks: any[] = [];
  let remarkTags: any[] = [];
  let dbCategories: RemarkCategory[] = [];
  let departmentsData: any[] = [];
  let designationsData: any[] = [];

  try {
    const [staffRes, remarksRes, tagsRes, categoriesRes, deptRes, desigRes] = await Promise.allSettled([
      supabase
        .from('staff')
        /*
          `photo_url`, not `avatar_url`.

          The staff table has never had an `avatar_url` column, so this select
          returned error 42703 on every render — and `Promise.allSettled`
          reports a PostgREST error as FULFILLED with `data: null`, which the
          check below reads as "no staff". The screen then fell through to a
          hardcoded list of three invented people, so a school with seventeen
          employees was shown "Dr. Sarah Jenkins" and nobody could tell the
          query had failed. Removing the invented list is what made this
          visible; it had been broken since the module was written.
        */
        .select('id, employee_no, first_name, last_name, designation, department, status, photo_url')
        .eq('school_id', schoolId)
        .order('first_name'),
      (supabase as any)
        .from('staff_remarks')
        .select('*')
        .eq('school_id', schoolId)
        .order('event_date', { ascending: false }),
      (supabase as any)
        .from('staff_remark_tags')
        .select('*')
        .eq('school_id', schoolId),
      (supabase as any)
        .from('staff_remark_categories')
        .select('*')
        .eq('school_id', schoolId)
        .order('name', { ascending: true }),
      supabase.from('departments').select('name').eq('school_id', schoolId).order('name'),
      supabase.from('designations').select('name').eq('school_id', schoolId).order('name'),
    ]);

    /*
      A REFUSED query is not an empty one.

      Each of these six reads was accepted only when it came back fulfilled
      with data, and anything else — a PostgREST error, a rejected promise —
      left the list empty and said nothing. That is how a select naming a
      column that does not exist survived in this file: it failed identically
      to a school that simply had no staff. Failures are named now, so the
      next one is a line in the log rather than a screen that quietly invents
      its own contents.
    */
    const noted = (label: string, res: PromiseSettledResult<{ data?: unknown; error?: { message?: string } | null }>) => {
      if (res.status === 'rejected') {
        console.error(`fetchStaffRemarksListing: ${label} threw`, res.reason);
        return;
      }
      if (res.value?.error) {
        console.error(`fetchStaffRemarksListing: ${label} refused —`, res.value.error.message);
      }
    };

    noted('staff', staffRes as never);
    noted('staff_remarks', remarksRes as never);
    noted('staff_remark_tags', tagsRes as never);
    noted('staff_remark_categories', categoriesRes as never);
    noted('departments', deptRes as never);
    noted('designations', desigRes as never);

    if (staffRes.status === 'fulfilled' && staffRes.value.data) staff = staffRes.value.data;
    if (remarksRes.status === 'fulfilled' && remarksRes.value.data) remarks = remarksRes.value.data;
    if (tagsRes.status === 'fulfilled' && tagsRes.value.data) remarkTags = tagsRes.value.data;
    if (categoriesRes.status === 'fulfilled' && categoriesRes.value.data && categoriesRes.value.data.length > 0) {
      dbCategories = categoriesRes.value.data.map((c: any) => ({
        id: c.id,
        name: c.name,
        description: c.description || null,
        status: c.status || 'active',
        createdAt: c.created_at || new Date().toISOString(),
      }));
    }
    if (deptRes.status === 'fulfilled' && deptRes.value.data) departmentsData = deptRes.value.data;
    if (desigRes.status === 'fulfilled' && desigRes.value.data) designationsData = desigRes.value.data;
  } catch (err) {
    console.error('fetchStaffRemarksListing error:', err);
  }

  /*
    The photographs, signed.

    `staff-docs` has been a PRIVATE bucket since 0394, so `photo_url` holds a
    path and not a URL. Handed to an `<img>` as it comes out of the table it
    renders as a broken image — the same signing every other staff screen does
    before it draws a face. One call for the whole list; the ID card run does
    it the same way and for the same reason.
  */
  if (staff.length > 0) {
    staff = await signOn('staff-docs', staff, 'photo_url');
  }

  // Ensure dbCategories is array
  if (!dbCategories) {
    dbCategories = [];
  }

  // Deduplicate categories by name
  const uniqueCategoryMap = new Map<string, RemarkCategory>();
  dbCategories.forEach((cat) => {
    if (cat?.name && !uniqueCategoryMap.has(cat.name.toLowerCase())) {
      uniqueCategoryMap.set(cat.name.toLowerCase(), cat);
    }
  });
  dbCategories = Array.from(uniqueCategoryMap.values());

  /*
    Nothing is invented here.

    ── What was removed ────────────────────────────────────────────────────
    Two blocks stood here. The first replaced an empty staff list with three
    fabricated people — "Dr. Sarah Jenkins", "Mr. Alex Morgan", "Ms. Priya
    Sharma", on hardcoded uuids. The second, when a school had no remarks,
    invented two: an appreciation for "Outstanding Exam Management" and a
    note about punctuality, attached to `staff[0]` and `staff[1]` and dated
    two and five days ago, one of them carrying a stock photograph fetched
    from Unsplash.

    Every school on this database has ZERO staff remarks. So every remark
    anybody has ever seen on this screen was one of those two, printed under
    the name of a real employee, with a score and a date, in a table headed
    "Remarks log" beside an Export button. A school reading it had no way to
    tell it was looking at a placeholder, and the two facts it states about a
    named member of staff — that they were commended, that their attendance
    was noted — are not facts.

    An empty module should look empty. The workspace already has an empty
    state for both lists, which is what a school with no remarks now gets.
  */

  /*
    A remark whose person is no longer on the staff list.

    `staff_remarks.staff_id` carries no foreign key, so a deleted employee
    leaves their remarks behind pointing at nothing. Without a row here the
    grouping below drops them and the remark disappears from a screen that is
    partly a disciplinary record — so the placeholder stays.

    What changed is what it SAYS. It used to read "Staff Member · Staff ·
    General", which is indistinguishable from somebody who actually works
    here; the point of this row is that they do not. Named for what it is, and
    given no fake employee number.
  */
  remarks.forEach((r) => {
    if (!staff.some((s) => s.id === r.staff_id)) {
      staff.push({
        id: r.staff_id,
        employee_no: '—',
        first_name: 'Former',
        last_name: 'staff member',
        designation: 'No longer on the staff',
        department: '—',
        status: 'inactive',
        photo_url: null,
      });
    }
  });

  // Group remarks by staff ID (primary target + tagged)
  const staffRemarksMap: Record<string, any[]> = {};
  remarks.forEach((r) => {
    if (!staffRemarksMap[r.staff_id]) staffRemarksMap[r.staff_id] = [];
    staffRemarksMap[r.staff_id].push(r);

    const tags = remarkTags.filter((t) => t.remark_id === r.id);
    tags.forEach((t) => {
      if (t.staff_id !== r.staff_id) {
        if (!staffRemarksMap[t.staff_id]) staffRemarksMap[t.staff_id] = [];
        if (!staffRemarksMap[t.staff_id].some((ex) => ex.id === r.id)) {
          staffRemarksMap[t.staff_id].push(r);
        }
      }
    });
  });

  // Calculate aggregated staff listing metrics
  const staffSummaryList = staff.map((s: any) => {
    const sRemarks = staffRemarksMap[s.id] || [];
    const totalRemarks = sRemarks.length;
    const scores = sRemarks.map((r) => r.score || 5);
    const averageScore =
      totalRemarks > 0 ? Number((scores.reduce((a, b) => a + b, 0) / totalRemarks).toFixed(1)) : 0;
    const highestScore = totalRemarks > 0 ? Math.max(...scores) : 0;
    const latestRemarkDate = sRemarks[0]?.event_date || null;

    return {
      id: s.id,
      fullName: `${s.first_name || ''} ${s.last_name || ''}`.trim() || 'Unnamed Staff',
      employeeId: s.employee_no || (s.id ? s.id.slice(0, 8) : 'N/A'),
      department: s.department || 'General',
      designation: s.designation || 'Staff',
      avatarUrl: s.photo_url || null,
      academicYear: currentAcademicYear,
      totalRemarks,
      averageScore,
      highestScore,
      latestRemarkDate,
      remarks: sRemarks,
    };
  });

  // Filter department and designation dropdown options
  const deptSet = new Set<string>();
  departmentsData.forEach((d: any) => d.name && deptSet.add(d.name));
  staff.forEach((s: any) => s.department && deptSet.add(s.department));

  const desigSet = new Set<string>();
  designationsData.forEach((d: any) => d.name && desigSet.add(d.name));
  staff.forEach((s: any) => s.designation && desigSet.add(s.designation));

  const staffOptions = staff.map((s) => ({
    id: s.id,
    fullName: `${s.first_name || ''} ${s.last_name || ''}`.trim() || 'Unnamed Staff',
    employeeId: s.employee_no || s.id.slice(0, 8),
    department: s.department || 'General',
    designation: s.designation || 'Staff',
    avatarUrl: s.photo_url || null,
  }));

  const allRemarksFormatted = remarks.map((r) => {
    const targetStaff = staff.find((s) => s.id === r.staff_id);
    const taggedIds = remarkTags.filter((t) => t.remark_id === r.id).map((t) => t.staff_id);
    const taggedStaffMembers = staff
      .filter((st) => taggedIds.includes(st.id))
      .map((st) => ({
        id: st.id,
        fullName: `${st.first_name || ''} ${st.last_name || ''}`.trim(),
        employeeId: st.employee_no || st.id.slice(0, 8),
        avatarUrl: st.photo_url || null,
      }));

    return {
      ...r,
      targetStaffName: targetStaff ? `${targetStaff.first_name || ''} ${targetStaff.last_name || ''}`.trim() : 'Staff Member',
      targetEmployeeId: targetStaff?.employee_no || r.staff_id.slice(0, 8),
      taggedStaffMembers,
    };
  });

  return {
    staffSummaryList,
    allRemarks: allRemarksFormatted,
    staffOptions,
    categories: dbCategories,
    departments: Array.from(deptSet).sort(),
    designations: Array.from(desigSet).sort(),
    currentAcademicYear,
  };
}

export async function createStaffRemarkWithDetails(data: {
  staffId: string;
  remarkType: string;
  category: string;
  categoryId?: string;
  score: number;
  subject: string;
  eventDate: string;
  description?: string;
  imageUrl?: string | null;
  taggedStaffIds?: string[];
}) {
  const { schoolId, userId } = await requirePage('staff');
  const supabase = await createClient();
  const currentAcademicYear = await getAcademicYear();

  if (!data.staffId) throw new Error('Primary staff member is required.');
  if (!data.subject || !data.subject.trim()) throw new Error('Subject is required.');
  if (data.subject.trim().length > 40) throw new Error('Subject must be 40 characters or less.');

  /*
    The person the remark is about, looked up in THIS school.

    ── What this replaces ──────────────────────────────────────────────────
    An id that did not resolve used to fall through to
    `staff.select('id').limit(1)` — the first row the reader could see — and
    the remark was written against that person instead, silently. A remark is
    somebody's record; attaching one to an arbitrary colleague because a
    dropdown sent a stale id is the worst outcome available, and it left no
    trace saying so.

    Below that sat a second fallback that INSERTED a staff member — "Staff
    Member", `EMP-<random>`, department "General" — so the write would have
    something to point at. That put a person on the school's roll who had
    never been hired, from a screen about remarks.

    Both are gone. An id this school does not own is refused, which is what
    the demo staff the listing invents will now get, and which is correct: a
    remark about a fabricated person should never reach the table.
  */
  const { data: dbStaff } = await supabase
    .from('staff')
    .select('id')
    .eq('id', data.staffId)
    .eq('school_id', schoolId)
    .maybeSingle();

  if (!dbStaff) {
    throw new Error(
      'That person is not on your staff. Pick somebody from the staff directory \u2014 ' +
        'a remark cannot be filed against anybody else.',
    );
  }

  const validStaffId = dbStaff.id;

  // Insert Staff Remark
  const { data: insertedRemark, error: remarkError } = await (supabase as any)
    .from('staff_remarks')
    .insert({
      school_id: schoolId,
      staff_id: validStaffId,
      remark_type: data.remarkType || 'general',
      category: data.category || 'General',
      category_id: data.categoryId || null,
      score: Number(data.score) || 5,
      subject: data.subject.trim(),
      event_date: data.eventDate || new Date().toISOString().split('T')[0],
      description: data.description?.trim() || null,
      image_url: data.imageUrl || null,
      academic_year: currentAcademicYear,
      created_by: userId,
    })
    .select()
    .single();

  if (remarkError || !insertedRemark) {
    throw new Error(parseError(remarkError));
  }

  // Insert Tagged Staff relationships if any
  if (data.taggedStaffIds && data.taggedStaffIds.length > 0) {
    const { data: validTags } = await supabase
      .from('staff')
      .select('id')
      .eq('school_id', schoolId)
      .in('id', data.taggedStaffIds);

    if (validTags && validTags.length > 0) {
      const tagRows = validTags.map((t) => ({
        school_id: schoolId,
        remark_id: insertedRemark.id,
        staff_id: t.id,
      }));

      const { error: tagError } = await (supabase as any)
        .from('staff_remark_tags')
        .insert(tagRows);

      if (tagError) {
        console.warn('Notice inserting staff remark tags:', tagError.message);
      }
    }
  }

  revalidatePath('/staff/remarks', 'layout');
  revalidatePath('/settings/staff-remark', 'layout');
}

export async function updateStaffRemarkWithDetails(
  remarkId: string,
  data: {
    staffId: string;
    remarkType: string;
    category: string;
    categoryId?: string;
    score: number;
    subject: string;
    eventDate: string;
    description?: string;
    imageUrl?: string | null;
    taggedStaffIds?: string[];
  }
) {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  if (!remarkId) throw new Error('Remark ID is required.');
  if (!data.subject || !data.subject.trim()) throw new Error('Subject is required.');

  // The person this remark is about, in this school — and no substitute. See
  // `createStaffRemarkWithDetails` for what moving it off the first staff row
  // it could find was costing.
  const { data: dbStaff } = await supabase
    .from('staff')
    .select('id')
    .eq('id', data.staffId)
    .eq('school_id', schoolId)
    .maybeSingle();

  if (!dbStaff) {
    throw new Error(
      'That person is not on your staff. Pick somebody from the staff directory \u2014 ' +
        'a remark cannot be filed against anybody else.',
    );
  }

  const validStaffId = dbStaff.id;

  // Update remark record
  const { error: updateError } = await (supabase as any)
    .from('staff_remarks')
    .update({
      staff_id: validStaffId,
      remark_type: data.remarkType,
      category: data.category,
      category_id: data.categoryId || null,
      score: Number(data.score) || 5,
      subject: data.subject.trim(),
      event_date: data.eventDate,
      description: data.description?.trim() || null,
      image_url: data.imageUrl !== undefined ? data.imageUrl : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', remarkId)
    .eq('school_id', schoolId);

  if (updateError) {
    throw new Error(parseError(updateError));
  }

  // Sync tagged staff
  await (supabase as any)
    .from('staff_remark_tags')
    .delete()
    .eq('remark_id', remarkId)
    .eq('school_id', schoolId);

  if (data.taggedStaffIds && data.taggedStaffIds.length > 0) {
    const { data: validTags } = await supabase
      .from('staff')
      .select('id')
      .eq('school_id', schoolId)
      .in('id', data.taggedStaffIds);

    if (validTags && validTags.length > 0) {
      const tagRows = validTags.map((t) => ({
        school_id: schoolId,
        remark_id: remarkId,
        staff_id: t.id,
      }));
      await (supabase as any).from('staff_remark_tags').insert(tagRows);
    }
  }

  revalidatePath('/staff/remarks', 'layout');
  revalidatePath('/settings/staff-remark', 'layout');
}

export async function deleteStaffRemark(remarkId: string) {
  const { schoolId } = await requirePage('staff');
  const supabase = await createClient();

  const { error } = await (supabase as any)
    .from('staff_remarks')
    .delete()
    .eq('id', remarkId)
    .eq('school_id', schoolId);

  if (error) {
    throw new Error(parseError(error));
  }

  revalidatePath('/staff/remarks', 'layout');
  revalidatePath('/settings/staff-remark', 'layout');
}
