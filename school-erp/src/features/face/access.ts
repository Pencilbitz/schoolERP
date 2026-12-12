import 'server-only';

import { cache } from 'react';

import { createClient } from '@/lib/supabase/server';
import { faceCards, parseFaceStatus, type FaceStatus } from '@/features/face/status';

/**
 * Whether the dashboard draws the face panel for this reader, and which card.
 *
 * ── Why this is asked on the server ────────────────────────────────────────
 * So that a school with face attendance off — every school until somebody
 * switches it on — pays one small definer call and draws nothing, rather than
 * shipping the panel to the browser to discover there is nothing to show. The
 * panel itself reads the status again in the browser after a registration or a
 * punch; the two reads are the same function, so they cannot disagree.
 *
 * ── Closed on failure ──────────────────────────────────────────────────────
 * A read that failed is not a read that said "switched on". The server still
 * refuses every punch it does not like (0646's `face_punch` re-checks the same
 * switches), so the worst this copy can do is hide a card for one page load —
 * never offer a punch the school did not allow.
 */
export interface MyFaceAccess {
  status: FaceStatus;
  enrolment: boolean;
  punch: boolean;
}

export const getMyFaceAccess = cache(async (): Promise<MyFaceAccess | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('my_face_status');
  if (error) {
    console.error('[face] my_face_status failed:', error.message);
    return null;
  }

  const status = parseFaceStatus(data);
  const cards = faceCards(status);
  if (!status || (!cards.enrolment && !cards.punch)) return null;

  return { status, ...cards };
});
