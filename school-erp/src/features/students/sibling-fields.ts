/**
 * The parent fields two siblings genuinely share.
 *
 * ── Why this is its own module ──────────────────────────────────────────────
 * It started life exported from the `'use client'` component that renders the
 * comparison table, and the server page imported it to decide which keys to
 * send. That builds and then fails at page-data collection: a client module's
 * exports become client *references* on the server, so `MERGE_ROWS.map` is not
 * a function there. Same failure class G2 exists for, through the one door G2
 * does not watch — a value, not a type, crossing the wrong way.
 *
 * Neither `'use client'` nor `server-only`, because both sides need it.
 */
export interface MergeRow {
  /** Suffix appended to `father_` / `mother_` to form the details key. */
  key: string;
  label: string;
}

export const MERGE_ROWS: MergeRow[] = [
  { key: 'salutation', label: 'Salutation' },
  { key: 'name', label: 'Full name' },
  { key: 'mobile', label: 'Contact number' },
  { key: 'mobile_alt', label: 'Second number' },
  { key: 'email', label: 'Email' },
  { key: 'qualification', label: 'Education' },
  { key: 'occupation', label: 'Occupation' },
  { key: 'organization', label: 'Organisation' },
  { key: 'designation', label: 'Designation' },
  { key: 'income', label: 'Annual income' },
  { key: 'addr_line1', label: 'Address 1' },
  { key: 'addr_line2', label: 'Address 2' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'pincode', label: 'Pincode' },
  { key: 'cert_name', label: 'Name as per certificate' },
  { key: 'national_id', label: 'National ID' },
];

/** Every `details` key the comparison table renders, both parents. */
export const MERGE_KEYS: string[] = ['father', 'mother'].flatMap((who) =>
  MERGE_ROWS.map((row) => `${who}_${row.key}`),
);
