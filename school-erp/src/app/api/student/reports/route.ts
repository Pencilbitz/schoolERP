import { NextRequest, NextResponse } from 'next/server';
import { can } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { getDatabaseReportCategoriesAndReports } from '@/features/students/reports/queries';

export async function GET(request: NextRequest) {
  const session = await getSession();

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  /*
   * Authorisation, not just authentication. Checked by hand rather than through
   * `requirePage` for the same reason `/api/attendance/reports/[report]` does:
   * `requirePage` redirects on denial, and a redirect is the wrong answer to a
   * `fetch`. The page key is the one the screen that renders this report opens
   * under, so a role that cannot open the report cannot pull it as JSON either.
   */
  if (!can({ role: session.role, permissions: session.permissions }, 'students')) {
    return NextResponse.json({ error: 'You do not have permission to do that.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get('page') || '1', 10);
  const limit = parseInt(searchParams.get('limit') || '50', 10);
  const search = searchParams.get('search') || '';

  const offset = (page - 1) * limit;

  try {
    const { categories, total, hasNextPage } = await getDatabaseReportCategoriesAndReports(
      search,
      limit,
      offset,
    );

    return NextResponse.json({
      success: true,
      data: categories,
      pagination: {
        page,
        limit,
        total,
        hasNextPage,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
