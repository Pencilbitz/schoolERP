/**
 * Who, at a school, is the person filling in the demo form.
 *
 * ── Why this is its own file and not a constant inside `enquiries.ts` ──────
 * `enquiries.ts` opens with `import 'server-only'` — it holds the service-role
 * Storage writes — and the dialog that renders this list is a client
 * component. Importing the list from there would drag the whole server module
 * into the browser bundle and fail the build. The options are plain data with
 * no dependencies, so they live where both halves can reach them.
 *
 * ── Why a fixed list at all ───────────────────────────────────────────────
 * A free-text "designation" field on a lead form produces "Principal", "The
 * principal", "principal sir", "HM" and "Correspondent/Principal" for the same
 * role, and the moment the spreadsheet is sorted by it that column is noise. A
 * closed list is the difference between a column you can filter and a column
 * you read one row at a time. The cost is that no list covers every school, so
 * `OTHER` exists and opens a free-text box beside it — a chosen "Other" with
 * the real words after it is still better data than a box everybody types into.
 *
 * ── Why these groups ──────────────────────────────────────────────────────
 * The person who books a demo is almost never a single job title: it is
 * somebody from the management, somebody from the academic side, or somebody
 * from the office. Grouping the options is what keeps a fifteen-item select
 * from reading as a wall — the reader finds their half of the school first and
 * their title second. `<optgroup>` is native, so this costs no JavaScript.
 */

/** The escape hatch. Selecting it reveals a free-text box in the dialog. */
export const OTHER_DESIGNATION = 'Other';

/** The options, in the groups the dialog renders them under. */
export const DESIGNATION_GROUPS = [
  {
    label: 'Management',
    options: ['Correspondent', 'Chairman / Trustee', 'Director', 'Secretary'],
  },
  {
    label: 'Academic',
    options: [
      'Principal',
      'Vice Principal',
      'Headmaster / Headmistress',
      'Academic Coordinator',
      'Teacher',
    ],
  },
  {
    label: 'Administration',
    options: ['Administrator', 'Office Manager', 'Accountant', 'IT / Systems Coordinator'],
  },
  {
    label: 'Someone else',
    options: ['Consultant / Partner', 'Parent', OTHER_DESIGNATION],
  },
] as const;

/** The same options, flat — for anything that only needs to know the set. */
export const DESIGNATIONS = DESIGNATION_GROUPS.flatMap((group) => group.options as readonly string[]);

/**
 * The roles that can say yes to buying the software.
 *
 * Used by the console to count how many leads came from somebody who decides
 * rather than from somebody who reports. It is a reading of the list, not a
 * judgement about anybody: a teacher's enquiry is worth exactly as much, it
 * just takes one more conversation to close.
 */
export const DECISION_MAKERS: readonly string[] = [
  'Correspondent',
  'Chairman / Trustee',
  'Director',
  'Secretary',
  'Principal',
  'Vice Principal',
  'Headmaster / Headmistress',
];
