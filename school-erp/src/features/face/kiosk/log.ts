/** The scan log's words, shared by the office's page and its filters. No server-only imports. */

import {
  pictureProblem,
  type KioskScanResult,
  type KioskScanRow,
} from '@/features/face/kiosk/types';

export const SCAN_LABEL: Record<KioskScanResult, string> = {
  punched: 'Punched',
  recent: 'Already done',
  asked_out: 'Asked before OUT',
  no_match: 'Not recognised',
  unsure: 'Unsure',
  duplicate: 'Same face twice',
  no_face: 'No face',
};

/** The badge variant for each result, in the ERP's own tones. */
export const SCAN_TONE: Record<
  KioskScanResult,
  'success' | 'info' | 'default' | 'destructive' | 'warning' | 'secondary'
> = {
  punched: 'success',
  recent: 'info',
  asked_out: 'default',
  no_match: 'destructive',
  unsure: 'warning',
  duplicate: 'warning',
  no_face: 'secondary',
};

export const PUNCH_LABEL: Record<string, string> = {
  in: 'In',
  out: 'Out',
};

export const SCAN_RANGES = [
  { key: 'today', label: 'Today', days: 1 },
  { key: '7', label: '7 days', days: 7 },
  { key: '30', label: '30 days', days: 30 },
  { key: 'all', label: 'All', days: null },
] as const;

export type ScanRange = (typeof SCAN_RANGES)[number]['key'];

/**
 * What the kiosk needs before it names somebody (0646 §20): 72% at least —
 * or the school's own match bar, when that is higher — and 8 points clear of
 * the next person.
 */
const NEEDED = 72;

/**
 * Why a scan ended as it did, in one line for the office. Null when the result
 * already says it all. The picture's own problem comes first, when the screen
 * sent one; otherwise the score is all there is to go on.
 */
export function scanReason(row: KioskScanRow): string | null {
  switch (row.result) {
    case 'no_match': {
      const picture = {
        dark: 'The face was too dark — put a light in front of the person.',
        bright: 'The light was too strong on the face.',
        turned: 'The head was turned away from the camera.',
        far: 'The person was too far from the screen.',
      } as const;
      const problem = pictureProblem(row.detail);
      if (problem) return picture[problem];
      if (row.match === null) return 'Nobody has an approved face yet.';
      if (row.match >= NEEDED - 6) {
        return 'Close, but not enough — registering again, or adding a look with glasses, may help.';
      }
      if (row.match >= 55) return 'A poor picture, or somebody who has not registered.';
      return 'Nobody registered looks like this, or the face was moving.';
    }
    case 'unsure':
      return 'Two people scored too close together, so nobody was marked.';
    case 'duplicate':
      return 'The same face is approved for both, so neither was marked.';
    case 'asked_out':
      return 'Before the shift ended, so the screen asked. Nothing was saved by this look.';
    case 'recent':
      return 'Looked again straight after the last punch. Nothing new was saved.';
    default:
      return null;
  }
}
