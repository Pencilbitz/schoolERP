import { CalendarRange } from '@/components/icon-set';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PromotionWorkspace } from './promotion-workspace';

export const metadata: Metadata = { title: 'Student promotion' };

export default async function PromotionPage() {
  const session = await requirePage('promotion');
  const supabase = await createClient();

  const [{ data: sessions }, { data: classes }, { data: runs }] = await Promise.all([
    supabase
      .from('academic_sessions')
      .select('id, name, is_active')
      .order('start_date', { ascending: false, nullsFirst: false }),
    supabase
      .from('classes')
      .select('id, name, academic_session_id, sort_order')
      .order('sort_order')
      .order('name'),
    supabase
      .from('promotion_runs')
      .select('id, action, kind, from_class_name, to_class_name, student_count, note, created_at')
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  if ((sessions ?? []).length < 2) {
    return (
      <>
        <PageHeader
          title="Student promotion"
          breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Promotion' }]}
        />
        <EmptyState
          title="You need at least two academic sessions"
          description="Promotion moves students from one session into the next, so create the new academic year first."
          action={
            <Button asChild>
              <Link href="/settings/academic-sessions">Go to academic sessions</Link>
            </Button>
          }
        />
      </>
    );
  }

  /*
   * The registers open on the year students are promoted INTO, which is the
   * active one — that is where a provisional promotion is carried and where an
   * undo has to be taken from.
   */
  const registerSessionId =
    (sessions ?? []).find((s) => s.is_active)?.id ?? (sessions ?? [])[0]!.id;

  /*
   * Head only, all four: the tiles and the tab badge need counts, not rows, and
   * a register nobody may open should not be fetched to print a number. They go
   * out together because they are four independent round trips to the same
   * table — run in sequence they would be the page's slowest part.
   */
  const countIn = (sessionId: string) =>
    supabase
      .from('students')
      .select('id', { count: 'exact', head: true })
      .eq('academic_session_id', sessionId);

  const [awaiting, promotedOut, arrived, provisional] = await Promise.all([
    countIn(registerSessionId).eq('status', 'active').eq('promoted', false),
    countIn(registerSessionId).eq('promoted', true),
    countIn(registerSessionId).not('promoted_from_id', 'is', null),
    countIn(registerSessionId)
      .eq('promotion_kind', 'provisional')
      .is('provisional_cleared_at', null),
  ]);

  const activeSession = (sessions ?? []).find((s) => s.id === registerSessionId);

  return (
    <>
      <PageHeader
        title="Student promotion"
        description="Move students into the next academic year, either finally or on a condition. The previous year's record is kept as read-only history, so both years can still be reported on."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Promotion' }]}
        badge={
          activeSession && (
            <Badge variant="outline" className="gap-1.5">
              <CalendarRange className="size-3" aria-hidden />
              {activeSession.name}
            </Badge>
          )
        }
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href="/settings/academic-sessions">Academic sessions</Link>
          </Button>
        }
      />

      <PromotionWorkspace
        sessions={sessions ?? []}
        classes={classes ?? []}
        recentRuns={runs ?? []}
        counts={{
          awaiting: awaiting.count ?? 0,
          promotedOut: promotedOut.count ?? 0,
          arrived: arrived.count ?? 0,
          provisional: provisional.count ?? 0,
        }}
        defaultRegisterSessionId={registerSessionId}
        canEdit={await canEditNow(session, 'promotion')}
      />
    </>
  );
}
