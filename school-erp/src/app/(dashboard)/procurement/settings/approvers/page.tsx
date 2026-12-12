import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ApproversWorkspace } from '@/features/procurement/components/ApproversWorkspace';

export const metadata = {
  title: 'Approver Settings | SchoolRadar',
};

export default async function ApproversPage() {
  const session = await requirePage('inventory');
  const supabase = await createClient();

  const { data: approverRows } = await supabase
    .from('procurement_approvers')
    .select('*')
    .eq('school_id', session.schoolId);

  // procurement_approvers.user_id references auth.users(id), the same id
  // space as profiles.id — but there is no direct foreign key between
  // procurement_approvers and profiles for PostgREST to embed through, so
  // names are resolved with a second, explicit lookup instead.
  const userIds = [...new Set((approverRows ?? []).map((a) => a.user_id))];
  const { data: users } =
    userIds.length > 0
      ? await supabase.from('profiles').select('id, full_name, email').in('id', userIds)
      : { data: [] };
  const usersById = new Map((users ?? []).map((u) => [u.id, u]));

  const approvers = (approverRows ?? []).map((a) => ({
    ...a,
    user: usersById.get(a.user_id) ?? null,
  }));

  return (
    <div className="flex-1 p-6 space-y-6 max-w-[1200px] mx-auto w-full">
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Approver Settings</h1>
      </div>
      
      <div className="bg-white rounded-lg border shadow-sm">
        <ApproversWorkspace initialData={approvers || []} />
      </div>
    </div>
  );
}
