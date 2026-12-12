/* TEMPORARY layout preview — deleted after screenshotting. Not linked anywhere. */
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';

import { PromotionWorkspace } from '../promotion-workspace';

const REAL_SESSION = '2c88a1c0-4980-4170-bbe2-11e939aa935f';
const NEXT_SESSION = '00000000-0000-4000-8000-000000000001';

const CLASS_NAMES = [
  'Nursery',
  'LKG',
  'UKG',
  'Grade 1',
  'Grade 2',
  'Grade 3',
  'Grade 4',
  'Grade 5',
];

export default async function PromotionPreviewPage() {
  await requirePage('promotion');

  const sessions = [
    { id: NEXT_SESSION, name: '2027-2028', is_active: false },
    { id: REAL_SESSION, name: '2026-2027', is_active: true },
  ];

  const classes = CLASS_NAMES.flatMap((name, index) => [
    { id: `a-${index}`, name, academic_session_id: REAL_SESSION, sort_order: index },
    { id: `b-${index}`, name, academic_session_id: NEXT_SESSION, sort_order: index },
  ]);

  return (
    <>
      <PageHeader title="Student promotion (preview)" />
      <p id="ws-probe">alpha <strong>beta</strong> gamma</p>
      <p id="ws-probe2">
        alpha <strong>beta</strong> gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi
        omicron pi rho sigma tau.
      </p>
      <PromotionWorkspace
        sessions={sessions}
        classes={classes}
        recentRuns={[
          {
            id: '1',
            action: 'promote',
            kind: 'permanent',
            from_class_name: 'Grade 4',
            to_class_name: 'Grade 5',
            student_count: 38,
            note: null,
            created_at: new Date().toISOString(),
          },
          {
            id: '2',
            action: 'promote',
            kind: 'provisional',
            from_class_name: 'Grade 5',
            to_class_name: 'Grade 6',
            student_count: 3,
            note: 'Pending re-evaluation of Mathematics',
            created_at: new Date().toISOString(),
          },
          {
            id: '3',
            action: 'revert',
            kind: 'permanent',
            from_class_name: 'Grade 6',
            to_class_name: 'Grade 5',
            student_count: 1,
            note: null,
            created_at: new Date().toISOString(),
          },
        ]}
        counts={{ awaiting: 138, promotedOut: 42, arrived: 96, provisional: 3 }}
        defaultRegisterSessionId={REAL_SESSION}
        canEdit
      />
    </>
  );
}
