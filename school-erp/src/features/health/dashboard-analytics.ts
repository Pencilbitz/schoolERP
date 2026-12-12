import { inScope, type HealthScope } from '@/features/health/scope';
import { createClient } from '@/lib/supabase/server';

/**
 * What the health overview knows beyond today's counts.
 *
 * The tab already answers *how many* — visits today, alerts on file, medicines
 * low. What it could not answer is *is this normal*, and that is the question a
 * nurse-room actually raises: eleven visits on a Tuesday means nothing until you
 * know that eleven is double the usual. So this adds the shape of the term — a
 * daily visit line, the severity mix, and the children coming back too often.
 *
 * ── Everything honours the class-scope filter ──────────────────────────────
 * The workspace's scope filter narrows to a class or a section, and each figure
 * here is filtered through the same `inScope` predicate the panel uses. A screen
 * where half the numbers ignore the filter is worse than one with no filter.
 *
 * ── A repeat visitor is a signal, not a statistic ──────────────────────────
 * A child in the nurse's room five times in a month is either unwell or unhappy,
 * and either way somebody should know. That list is the point of this file.
 */

/** How far back the visit trend and the repeat list look. */
export const WINDOW_DAYS = 30;

const DAY = 86_400_000;

export interface RepeatVisitor {
  studentId: string;
  name: string;
  className: string | null;
  visits: number;
  lastVisit: string;
}

export interface HealthOverviewAnalytics {
  /** Nurse-room visits per day across the window, oldest first. */
  visitTrend: { label: string; value: number }[];
  /** Visits in the window by the severity they were logged at. */
  bySeverity: Partial<Record<'minor' | 'moderate' | 'major', number>>;
  /** The commonest symptoms recorded, where one was. */
  symptoms: { name: string; value: number }[];
  /** Children in the nurse's room more than twice in the window. */
  repeats: RepeatVisitor[];
  /** Total visits in the window. */
  visits: number;
  /** Children sent home rather than back to class. */
  sentHome: number;
  /** Every active medicine at or below its reorder level, shortest first. */
  lowStock: { name: string; value: number; level: number }[];
}

const EMPTY: HealthOverviewAnalytics = {
  visitTrend: [],
  bySeverity: {},
  symptoms: [],
  repeats: [],
  visits: 0,
  sentHome: 0,
  lowStock: [],
};

export async function loadHealthOverviewAnalytics(
  schoolId: string,
  scope: HealthScope,
): Promise<HealthOverviewAnalytics> {
  const supabase = await createClient();
  const since = new Date(Date.now() - WINDOW_DAYS * DAY).toISOString();

  const [visits, medicines] = await Promise.all([
    supabase
      .from('nurse_visits')
      .select('id, student_id, visited_at, severity, symptoms, sent_back_to_class')
      .eq('school_id', schoolId)
      .gte('visited_at', since)
      .order('visited_at', { ascending: false })
      .limit(2000),
    supabase
      .from('health_medicines')
      .select('name, stock_qty, reorder_level, unit')
      .eq('school_id', schoolId)
      .eq('is_active', true),
  ]);

  const lowStock = (medicines.data ?? [])
    .filter((row) => row.stock_qty <= row.reorder_level)
    .map((row) => ({
      name: row.unit ? `${row.name} (${row.unit})` : row.name,
      value: row.stock_qty,
      level: row.reorder_level,
    }))
    // Furthest below its level first — "how short" rather than "how small the
    // number looks", which is the same distinction the inventory page draws.
    .sort((a, b) => b.level - b.value - (a.level - a.value));

  const rows = visits.data ?? [];
  if (rows.length === 0) return { ...EMPTY, lowStock };

  // The scope filter needs a class, and `nurse_visits` carries a class_id rather
  // than the class name the filter compares — so the students are read once and
  // both the filter and the repeat list use the same map.
  const studentIds = [...new Set(rows.map((row) => row.student_id))];
  const { data: students } = await supabase
    .from('students')
    .select('id, first_name, last_name, class_name, section')
    .in('id', studentIds.slice(0, 1000));

  const studentById = new Map((students ?? []).map((student) => [student.id, student]));
  const scoped = rows.filter((row) => inScope(studentById.get(row.student_id), scope));

  /* ---- The trend ---------------------------------------------------------- */

  const days = new Map<string, number>();
  for (let i = WINDOW_DAYS - 1; i >= 0; i -= 1) {
    days.set(new Date(Date.now() - i * DAY).toISOString().slice(0, 10), 0);
  }
  for (const row of scoped) {
    const key = row.visited_at.slice(0, 10);
    if (days.has(key)) days.set(key, (days.get(key) ?? 0) + 1);
  }

  const visitTrend = [...days.entries()].map(([day, value]) => ({
    label: new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    }),
    value,
  }));

  /* ---- Severity, symptoms, repeats ---------------------------------------- */

  const bySeverity: Partial<Record<'minor' | 'moderate' | 'major', number>> = {};
  const symptomCounts = new Map<string, number>();
  const perStudent = new Map<string, { visits: number; lastVisit: string }>();
  let sentHome = 0;

  for (const row of scoped) {
    const severity = row.severity as 'minor' | 'moderate' | 'major';
    bySeverity[severity] = (bySeverity[severity] ?? 0) + 1;
    if (!row.sent_back_to_class) sentHome += 1;

    // Free text, so it is normalised only by case and trimmed. Anything cleverer
    // would merge symptoms a nurse deliberately wrote differently.
    const symptom = row.symptoms?.trim();
    if (symptom) {
      const key = symptom.charAt(0).toUpperCase() + symptom.slice(1).toLowerCase();
      symptomCounts.set(key, (symptomCounts.get(key) ?? 0) + 1);
    }

    const current = perStudent.get(row.student_id) ?? { visits: 0, lastVisit: row.visited_at };
    current.visits += 1;
    if (row.visited_at > current.lastVisit) current.lastVisit = row.visited_at;
    perStudent.set(row.student_id, current);
  }

  const repeats: RepeatVisitor[] = [...perStudent.entries()]
    .filter(([, row]) => row.visits > 2)
    .sort((a, b) => b[1].visits - a[1].visits)
    .slice(0, 8)
    .map(([id, row]) => {
      const student = studentById.get(id);
      return {
        studentId: id,
        name: student
          ? [student.first_name, student.last_name].filter(Boolean).join(' ')
          : 'Student record removed',
        className: student
          ? [student.class_name, student.section].filter(Boolean).join(' ')
          : null,
        visits: row.visits,
        lastVisit: row.lastVisit,
      };
    });

  return {
    visitTrend,
    bySeverity,
    symptoms: [...symptomCounts.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8),
    repeats,
    visits: scoped.length,
    sentHome,
    lowStock,
  };
}
