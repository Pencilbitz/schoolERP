import { Eye, PencilLine } from '@/components/icon-set';
import Link from 'next/link';

import { STAFF_ACCESS_ROUTE } from '@/lib/auth/internal-staff';
import { currentStaffMode } from '@/lib/auth/staff-mode';

/**
 * Says, on every page, that a SchoolRadar employee is looking at this school
 * and whether they may change anything (0707). Renders nothing for anyone else.
 */
export async function StaffAccessBanner({ schoolName }: { schoolName: string }) {
  const mode = await currentStaffMode();
  if (!mode) return null;

  const write = mode === 'write';
  return (
    <div
      role="status"
      className={
        write
          ? 'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200'
          : 'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-sm text-sky-900 dark:text-sky-200'
      }
    >
      {write ? <PencilLine className="size-4 shrink-0" aria-hidden /> : <Eye className="size-4 shrink-0" aria-hidden />}
      <span className="min-w-0 flex-1">
        <strong className="font-medium">SchoolRadar team:</strong>{' '}
        {write
          ? `you can view and edit ${schoolName}. Changes are saved under your name.`
          : `you are viewing ${schoolName} in read-only mode. Changes will not be saved.`}
      </span>
      <Link href={STAFF_ACCESS_ROUTE} className="font-medium underline underline-offset-4">
        Switch school
      </Link>
    </div>
  );
}
