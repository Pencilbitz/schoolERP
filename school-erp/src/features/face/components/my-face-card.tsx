import { ScanFace } from '@/components/icons';
import { GlassPanel } from '@/components/dashboard/glass';
import type { MyFaceAccess } from '@/features/face/access';
import { MyFacePanel } from '@/features/face/components/my-face-panel';

/**
 * The face panel as the dashboard draws it — a glass pane around the client
 * panel, so it sits among the other personal panels in the same dress.
 *
 * Rendered only when `getMyFaceAccess` found something to offer: a school with
 * face attendance off, or a login with no staff record, never reaches here.
 */
export function MyFaceCard({
  access,
  schoolId,
  className,
}: {
  access: MyFaceAccess;
  schoolId: string;
  className?: string;
}) {
  return (
    <GlassPanel
      icon={ScanFace}
      title={access.punch ? 'Punch in or out' : 'Face attendance'}
      description={
        access.punch
          ? 'Mark your attendance from this browser with a quick face check.'
          : 'Register your face once. After the office approves it, you can mark your attendance with it.'
      }
      className={className}
    >
      <MyFacePanel schoolId={schoolId} initial={access.status} />
    </GlassPanel>
  );
}
