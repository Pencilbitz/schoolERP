import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  listChatMonitors,
  listDepartmentScopeOptions,
  listSectionScopeOptions,
  listStaffCandidates,
} from '@/features/chat/moderation-queries';
import { ChatMonitorsWorkspace } from './chat-monitors-workspace';

export const metadata: Metadata = { title: 'Chat monitors' };

export default async function ChatMonitorsPage() {
  const session = await requirePage('audit_logs');

  const [monitors, sections, departments, staff] = await Promise.all([
    listChatMonitors(),
    listSectionScopeOptions(),
    listDepartmentScopeOptions(),
    listStaffCandidates(),
  ]);

  return (
    <>
      <PageHeader
        title="Chat monitors"
        description="Staff who may read conversations they are not part of — a class, a department, or the whole school — and write into them if you allow it. Adding someone here does not add them to the group. The access is granted directly by the database, and every read is recorded."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Chat monitors' }]}
      />

      <ChatMonitorsWorkspace
        monitors={monitors}
        sections={sections}
        departments={departments}
        staff={staff}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'audit_logs')}
      />
    </>
  );
}
