import { STAFF_DETAIL_SECTIONS } from '@/features/staff/schema';

/**
 * The fields the staff custom report can put in a column.
 *
 * ── Why this file was rewritten ────────────────────────────────────────────
 * Almost every entry pointed somewhere the data is not. `date_of_birth` was
 * declared as `details->>date_of_birth` where the table has a real `dob`
 * column; `date_of_joining` and `email` were declared against `details` where
 * both are real columns too; `qualification`, `account_number`, `present_city`,
 * `mobile` and `job_type` named `details` keys the staff form has never written
 * — the form writes `highest_qualification`, `bank_account_number`, `city`, and
 * the phone is a column. Twelve father/mother/spouse contact fields named keys
 * that exist nowhere in the schema at all.
 *
 * The visible result was a report of em dashes: a clerk ticked 'Date of
 * Joining', pressed Generate and got a column of nothing for every employee,
 * with no error to explain it.
 *
 * The fix is to stop retyping the storage paths. Everything in `details` is
 * generated from `STAFF_DETAIL_SECTIONS` — the same list the staff form renders
 * — so a field can only be offered here if the form can actually fill it in.
 * The real columns are listed by hand because they are columns, and there are
 * only a dozen of them.
 */

export type FieldCategory =
  | 'Personal'
  | 'Employment'
  | 'Contact'
  | 'Address'
  | 'Emergency'
  | 'Banking'
  | 'Education'
  | 'Family'
  | 'Portal';

export interface ReportField {
  /** The internal key, and the column key in the generated table. */
  id: string;
  label: string;
  category: FieldCategory;
  /**
   * Where the value lives: a `staff` column name, a `details->>key` path, or
   * the synthetic `groups`. Resolved server-side — never interpolated into a
   * select list.
   */
  databaseColumn: string;
  dataType: 'text' | 'date' | 'number' | 'boolean' | 'enum';
  sortable: boolean;
  filterable: boolean;
  options?: { label: string; value: string }[];
}

/** The real columns on `staff`, which is the short half of the list. */
const COLUMN_FIELDS: ReportField[] = [
  { id: 'employee_no', label: 'Employee No', category: 'Employment', databaseColumn: 'employee_no', dataType: 'text', sortable: true, filterable: true },
  { id: 'first_name', label: 'First Name', category: 'Personal', databaseColumn: 'first_name', dataType: 'text', sortable: true, filterable: true },
  { id: 'last_name', label: 'Last Name', category: 'Personal', databaseColumn: 'last_name', dataType: 'text', sortable: true, filterable: true },
  {
    id: 'gender',
    label: 'Gender',
    category: 'Personal',
    databaseColumn: 'gender',
    dataType: 'enum',
    sortable: true,
    filterable: true,
    // The stored value is 'M' / 'F'; the report renders the word. The values
    // here are the initials because that is what the filter sends.
    options: [
      { label: 'Male', value: 'M' },
      { label: 'Female', value: 'F' },
      { label: 'Other', value: 'O' },
    ],
  },
  { id: 'dob', label: 'Date of Birth', category: 'Personal', databaseColumn: 'dob', dataType: 'date', sortable: true, filterable: true },
  { id: 'phone', label: 'Phone', category: 'Contact', databaseColumn: 'phone', dataType: 'text', sortable: false, filterable: true },
  { id: 'email', label: 'Email', category: 'Contact', databaseColumn: 'email', dataType: 'text', sortable: true, filterable: true },
  { id: 'department', label: 'Department', category: 'Employment', databaseColumn: 'department', dataType: 'text', sortable: true, filterable: true },
  { id: 'designation', label: 'Designation', category: 'Employment', databaseColumn: 'designation', dataType: 'text', sortable: true, filterable: true },
  { id: 'date_of_joining', label: 'Date of Joining', category: 'Employment', databaseColumn: 'date_of_joining', dataType: 'date', sortable: true, filterable: true },
  {
    id: 'status',
    label: 'Status',
    category: 'Employment',
    databaseColumn: 'status',
    dataType: 'enum',
    sortable: true,
    filterable: true,
    options: [
      { label: 'Active', value: 'active' },
      { label: 'Inactive', value: 'inactive' },
    ],
  },
  { id: 'username', label: 'Username', category: 'Portal', databaseColumn: 'username', dataType: 'text', sortable: true, filterable: false },
  { id: 'login_enabled', label: 'Portal Login', category: 'Portal', databaseColumn: 'login_enabled', dataType: 'boolean', sortable: true, filterable: true },
  /** Not a column: joined from `staff_group_members` by the query. */
  { id: 'groups', label: 'Staff Groups', category: 'Employment', databaseColumn: 'groups', dataType: 'text', sortable: false, filterable: true },
];

/** Which report category each detail section belongs under. */
const SECTION_CATEGORY: Record<string, FieldCategory> = {
  personal: 'Personal',
  contact: 'Contact',
  employment: 'Employment',
  qualifications: 'Education',
  payroll: 'Banking',
};

/**
 * The `details` fields, generated from the staff form.
 *
 * The key, the label and the type all come from the form's own declaration, so
 * a field renamed there is renamed here and a field removed there stops being
 * offered — rather than quietly becoming a column of dashes.
 */
const DETAIL_FIELDS: ReportField[] = STAFF_DETAIL_SECTIONS.flatMap((section) =>
  section.fields.map((field) => ({
    id: field.key,
    label: field.label,
    category: SECTION_CATEGORY[section.id] ?? 'Personal',
    databaseColumn: `details->>${field.key}`,
    dataType:
      field.type === 'date'
        ? ('date' as const)
        : field.type === 'number'
          ? ('number' as const)
          : field.type === 'select'
            ? ('enum' as const)
            : ('text' as const),
    sortable: false,
    filterable: true,
    options: field.options?.map((option) => ({ label: option.label, value: option.value })),
  })),
);

export const STAFF_REPORT_FIELDS: ReportField[] = [...COLUMN_FIELDS, ...DETAIL_FIELDS];

/** The catalogue grouped for the picker, in the order it should be read. */
export const STAFF_REPORT_FIELD_CATEGORIES: { key: FieldCategory; fields: ReportField[] }[] = (
  ['Employment', 'Personal', 'Contact', 'Education', 'Banking', 'Portal', 'Address', 'Emergency', 'Family'] as FieldCategory[]
)
  .map((key) => ({ key, fields: STAFF_REPORT_FIELDS.filter((field) => field.category === key) }))
  .filter((group) => group.fields.length > 0);
