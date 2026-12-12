'use client';

import { Badge } from '@/components/ui/badge';
import { SUBJECT_KIND_LABELS, subjectKind } from '@/features/academic-setup/subject-fields';
import type { SubjectType } from '@/types/database';

/**
 * The one atom that is about subjects rather than about boards.
 *
 * Everything else this screen draws with — the figure tiles, the row actions,
 * the footer band, the chip strip, the tick — moved to
 * `components/shared/board-atoms.tsx` when Subject Teacher Mapping wanted them
 * verbatim. They are re-exported here so the tab files that already import them
 * from `./shared` keep working and there is still one definition.
 */
export {
  CHIP_LIMIT,
  ChipStrip,
  Figure,
  IconButton,
  ROWS_PER_PAGE,
  TablePager,
  Tickable,
} from '@/components/shared/board-atoms';

/**
 * Scholastic or co-scholastic, said in a chip.
 *
 * Two tones, not five. The finer type — Core, Language, Elective — rides in the
 * line underneath where there is room to read it, because the column is scanned
 * down forty rows and five colours in one column is a legend nobody learns.
 */
export function KindBadge({ type, className }: { type: SubjectType; className?: string }) {
  const kind = subjectKind(type);
  return (
    <Badge variant={kind === 'scholastic' ? 'info' : 'warning'} className={className}>
      {SUBJECT_KIND_LABELS[kind]}
    </Badge>
  );
}
