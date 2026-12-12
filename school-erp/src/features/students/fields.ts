import type { Option } from '@/components/shared/form-fields';
import { BLOOD_GROUPS, GENDERS } from '@/features/admission/constants';

/**
 * Declarative description of the long-tail student record.
 *
 * These map to keys inside `students.details` (JSONB). Keeping them as data
 * rather than 60 hand-written JSX inputs means a new field is one line, the
 * admission form and the student form stay in sync, and letter merge tokens can
 * be resolved from the same key list.
 */
export type DetailFieldType = 'text' | 'multiline' | 'number' | 'date' | 'select' | 'tel' | 'email';

export interface DetailField {
  key: string;
  label: string;
  type?: DetailFieldType;
  options?: Option[];
  placeholder?: string;
  /** Span the full row — used for addresses and notes. */
  wide?: boolean;
}

export interface DetailSection {
  id: string;
  title: string;
  description?: string;
  fields: DetailField[];
}

/** A fixed list where the stored value is the words themselves. Exported so
 *  the staff sections build their dropdowns from the same helper, and so a
 *  list shared by two records cannot be spelt two ways. */
export const toOptions = (values: readonly string[]): Option[] =>
  values.map((value) => ({ label: value, value }));

export const YES_NO: Option[] = [
  { label: 'Yes', value: 'yes' },
  { label: 'No', value: 'no' },
];

export const RELATION_OPTIONS = toOptions([
  'Father',
  'Mother',
  'Grandfather',
  'Grandmother',
  'Uncle',
  'Aunt',
  'Brother',
  'Sister',
  'Other',
]);

/** Sections rendered as tabs on the student form. */
export const STUDENT_DETAIL_SECTIONS: DetailSection[] = [
  {
    id: 'personal',
    title: 'Personal',
    description: 'Identity details printed on transfer certificates and bonafide letters.',
    fields: [
      { key: 'middle_name', label: 'Middle name' },
      {
        key: 'uid',
        label: 'UID',
        // The government's own identifier for the child, printed on the
        // dashboard beside the admission number. Not the admission number and
        // not this system's id — a school is asked for it by name.
      },
      { key: 'birth_place', label: 'Place of birth' },
      { key: 'nationality', label: 'Nationality' },
      { key: 'mother_tongue', label: 'Mother tongue' },
      { key: 'caste', label: 'Caste' },
      { key: 'sub_caste', label: 'Sub caste' },
      { key: 'category', label: 'Category', placeholder: 'General / OBC / SC / ST' },
      { key: 'identification_marks', label: 'Identification marks', wide: true },
      { key: 'house', label: 'House' },
      { key: 'student_reg_no', label: 'Registration no' },
      { key: 'rfid_number', label: 'RFID number' },
      { key: 'serial_number', label: 'Serial number' },
      { key: 'attendance_code', label: 'Attendance code' },
      { key: 'transport_attendance_code', label: 'Transport attendance code' },
    ],
  },
  {
    id: 'contact',
    title: 'Contact & address',
    fields: [
      { key: 'addr_line1', label: 'Address line 1', wide: true },
      { key: 'addr_line2', label: 'Address line 2', wide: true },
      { key: 'city', label: 'City' },
      { key: 'state', label: 'State' },
      { key: 'country', label: 'Country' },
      { key: 'pincode', label: 'PIN code' },
      { key: 'landline', label: 'Landline', type: 'tel' },
      { key: 'alt_mobile', label: 'Secondary mobile', type: 'tel' },
      {
        key: 'primary_contact',
        label: 'Primary contact',
        type: 'select',
        options: toOptions(['Father', 'Mother', 'Guardian']),
      },
    ],
  },
  {
    id: 'parents',
    title: 'Parents',
    description: 'Father and mother details as captured on the admission form.',
    fields: [
      { key: 'father_salutation', label: "Father's salutation", placeholder: 'Mr' },
      { key: 'father_name', label: "Father's name" },
      { key: 'father_mobile', label: "Father's mobile", type: 'tel' },
      { key: 'father_mobile_alt', label: "Father's second number", type: 'tel' },
      { key: 'father_email', label: "Father's email", type: 'email' },
      { key: 'father_dob', label: "Father's date of birth", type: 'date' },
      { key: 'father_qualification', label: "Father's education" },
      { key: 'father_occupation', label: "Father's occupation" },
      { key: 'father_organization', label: "Father's organisation" },
      { key: 'father_designation', label: "Father's designation" },
      { key: 'father_income', label: "Father's annual income", type: 'number' },
      { key: 'father_addr_line1', label: "Father's address line 1", wide: true },
      { key: 'father_addr_line2', label: "Father's address line 2", wide: true },
      { key: 'father_city', label: "Father's city" },
      { key: 'father_state', label: "Father's state" },
      { key: 'father_country', label: "Father's country" },
      { key: 'father_pincode', label: "Father's PIN code" },
      // Spelt as it appears on the birth certificate, which is not always how
      // the school spells it — and it is the certificate that gets copied onto
      // a transfer certificate.
      { key: 'father_cert_name', label: "Father's name as per certificate" },
      { key: 'father_national_id', label: "Father's national ID" },
      { key: 'father_is_staff', label: 'Father is an employee of this school', type: 'select',
        options: YES_NO },

      { key: 'mother_salutation', label: "Mother's salutation", placeholder: 'Mrs' },
      { key: 'mother_name', label: "Mother's name" },
      { key: 'mother_mobile', label: "Mother's mobile", type: 'tel' },
      { key: 'mother_mobile_alt', label: "Mother's second number", type: 'tel' },
      { key: 'mother_email', label: "Mother's email", type: 'email' },
      { key: 'mother_dob', label: "Mother's date of birth", type: 'date' },
      { key: 'mother_qualification', label: "Mother's education" },
      { key: 'mother_occupation', label: "Mother's occupation" },
      { key: 'mother_organization', label: "Mother's organisation" },
      { key: 'mother_designation', label: "Mother's designation" },
      { key: 'mother_income', label: "Mother's annual income", type: 'number' },
      { key: 'mother_addr_line1', label: "Mother's address line 1", wide: true },
      { key: 'mother_addr_line2', label: "Mother's address line 2", wide: true },
      { key: 'mother_city', label: "Mother's city" },
      { key: 'mother_state', label: "Mother's state" },
      { key: 'mother_country', label: "Mother's country" },
      { key: 'mother_pincode', label: "Mother's PIN code" },
      { key: 'mother_cert_name', label: "Mother's name as per certificate" },
      { key: 'mother_national_id', label: "Mother's national ID" },
      { key: 'mother_is_staff', label: 'Mother is an employee of this school', type: 'select',
        options: YES_NO },
    ],
  },
  {
    id: 'guardian',
    title: 'Guardian',
    /**
     * One person, not two.
     *
     * This was a LOCAL guardian and a LEGAL guardian side by side — who the
     * school rings when a child is ill, and who may sign for the child — on the
     * grounds that they are frequently different people. In practice the
     * schools running this fill in one of the two and leave twelve boxes empty,
     * and a form that asks twenty-five questions to collect thirteen answers is
     * a form people stop finishing.
     *
     * The `legal_guardian_*` keys are not deleted from anything. They live in
     * the `details` bag, which is a permissive record and is carried through a
     * save untouched, so a record that already holds them keeps them — they are
     * simply no longer asked for.
     */
    description: 'The person the school calls when the parents cannot be reached.',
    fields: [
      { key: 'guardian_salutation', label: 'Salutation' },
      { key: 'guardian_name', label: 'Guardian name' },
      { key: 'guardian_relation', label: 'Relationship', type: 'select', options: RELATION_OPTIONS },
      { key: 'guardian_mobile', label: 'Mobile', type: 'tel' },
      { key: 'guardian_mobile_alt', label: 'Second number', type: 'tel' },
      { key: 'guardian_email', label: 'Email', type: 'email' },
      { key: 'guardian_occupation', label: 'Occupation' },
      { key: 'guardian_addr_line1', label: 'Address line 1', wide: true },
      { key: 'guardian_addr_line2', label: 'Address line 2', wide: true },
      { key: 'guardian_city', label: 'City' },
      { key: 'guardian_state', label: 'State' },
      { key: 'guardian_country', label: 'Country' },
      { key: 'guardian_pincode', label: 'PIN code' },
    ],
  },
  {
    id: 'medical',
    title: 'Medical',
    fields: [
      /*
       * Height and weight are NOT here.
       *
       * They live in the health register (`student_health_checkups`), because
       * a height is true on a date and this bag has nowhere to put one. Two
       * homes for one fact meant whichever screen somebody happened to be on
       * won, and nothing could say which figure was current. Migration 0116
       * moved the existing values across and removed these keys.
       *
       * What stays below is the standing facts — the ones somebody needs at
       * once in an emergency, without reading a history.
       */
      { key: 'allergies', label: 'Allergies', wide: true },
      { key: 'medical_conditions', label: 'Medical conditions', type: 'multiline', wide: true },
      { key: 'current_medication', label: 'Current medication', wide: true },
      { key: 'doctor_name', label: 'Family doctor' },
      { key: 'doctor_phone', label: 'Doctor phone', type: 'tel' },
      { key: 'preferred_hospital', label: 'Preferred hospital' },
      { key: 'insurance_provider', label: 'Insurance provider' },
      { key: 'insurance_policy_no', label: 'Insurance policy number' },
      /**
       * Four yes/no facts the reference product keeps under "Miscellaneous".
       *
       * Stored as text rather than booleans because a `details` bag has no
       * schema to enforce one, and because the honest third value is "not
       * asked" — which an unset field says and `false` does not.
       */
      { key: 'learning_disability', label: 'Evidence of learning disability', type: 'select', options: YES_NO },
      { key: 'serious_disease', label: 'Any serious disease or incident', type: 'select', options: YES_NO },
      { key: 'disciplinary_issues', label: 'Any previous disciplinary issues', type: 'select', options: YES_NO },
      { key: 'special_needs', label: 'Person with special needs', type: 'select', options: YES_NO },
    ],
  },
  {
    id: 'previous',
    title: 'Previous school',
    fields: [
      { key: 'prev_school_name', label: 'School name', wide: true },
      { key: 'prev_board', label: 'Board' },
      { key: 'prev_passing_class', label: 'Class passed' },
      { key: 'prev_percentage', label: 'Percentage', type: 'number' },
      { key: 'prev_year', label: 'Year of passing' },
      // Named against the school it is about. This and `withdrawal_reason`
      // below both read "Reason for withdrawal", one section apart, and they
      // are opposite facts: why the child left the last school, and why they
      // are leaving this one.
      { key: 'prev_withdrawal_reason', label: 'Reason for leaving that school', type: 'multiline', wide: true },
    ],
  },
  {
    id: 'admission',
    title: 'Admission & exit',
    fields: [
      { key: 'admission_class', label: 'Class at admission' },
      { key: 'fee_due_from', label: 'Fee due from', type: 'date' },
      { key: 'withdrawal_reason', label: 'Reason for leaving this school', type: 'multiline', wide: true },
    ],
  },
];

export const GENDER_OPTIONS = toOptions(GENDERS);
export const BLOOD_GROUP_OPTIONS = toOptions(BLOOD_GROUPS);

/**
 * The four answers `confirm_admission()` reads out of the enquiry's `details`
 * bag to fill columns the student record has and the enquiry does not.
 *
 * `admission_enquiries` holds one free-text `student_name`; `students` holds
 * `first_name` and `last_name`, plus `religion` and `blood_group`. Migration
 * 0251 reads all four from `details` — preferring the structured name and
 * falling back to splitting `student_name` on the first space.
 *
 * They belong to the **application** form and not the enquiry. A first contact
 * at the front desk is a name and a number; asking a family to spell their
 * child's name into two boxes, and to state a blood group, before anyone has
 * decided to apply is how a short form stops being short. From the application
 * onward the record is being completed, and that is where the fallback is meant
 * to stop being used.
 *
 * Until this was placed on a form, nothing anywhere asked for them: every
 * conversion split the free-text name, and every student created from an
 * admission had a null religion and a null blood group. Exactly the failure
 * `custom-fields/registry.ts` warns about in its header — a field the database
 * reads and no form writes.
 */
/** Asked first — the name is the top of a form, not the middle of one. */
export const APPLICATION_NAME_FIELDS: DetailField[] = [
  { key: 'first_name', label: 'First name' },
  { key: 'last_name', label: 'Last name' },
];

/** Asked with the rest of the identity details, after caste and category. */
export const APPLICATION_IDENTITY_FIELDS: DetailField[] = [
  { key: 'religion', label: 'Religion' },
  { key: 'blood_group', label: 'Blood group', type: 'select', options: BLOOD_GROUP_OPTIONS },
];

export const APPLICATION_DETAIL_FIELDS: DetailField[] = [
  ...APPLICATION_NAME_FIELDS,
  ...APPLICATION_IDENTITY_FIELDS,
];
