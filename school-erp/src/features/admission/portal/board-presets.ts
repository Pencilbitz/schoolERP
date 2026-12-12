import type { FieldType, PortalStage, Stakeholder } from '@/types/database';

/**
 * What each board's admission paperwork actually asks for, as a starting point
 * a school can then edit.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * A school opening the online form for the first time is shown ten questions
 * and a "add a custom field" button, and is expected to know from memory that
 * CBSE wants an APAAR number, that the RTE quota needs a category, and that the
 * transfer certificate is the thing that will hold the admission up in March.
 * They find out in March.
 *
 * So the board a school is already affiliated to — `schools.boards`, set on the
 * profile — proposes the set. Applying a preset writes real, ordinary custom
 * fields and an ordinary arrangement: there is no such thing as a "CBSE field"
 * afterwards, only fields, and every one of them can be renamed, reordered,
 * made optional, moved to the second step or hidden outright on the same screen
 * as everything else.
 *
 * ── What a preset never does ───────────────────────────────────────────────
 * It never removes anything. A school that has already arranged its form and
 * then applies a preset gets the preset's questions ADDED to what it has, in
 * the sections named below, with its own renames and its own ordering left
 * alone. A settings action that quietly discards a term's work in order to be
 * tidy is not a helpful one.
 *
 * Client-safe: data and pure functions only. The picker is a client component.
 */

export interface PresetSection {
  /** Matched against existing sections by title, case-insensitively. */
  title: string;
  /** Which step of the public form this section is asked at (0248). */
  stage: PortalStage;
}

export interface PresetField {
  /** The custom field key. Stable — re-applying a preset updates rather than duplicates. */
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  help?: string;
  stakeholders: Stakeholder[];
  /** Whether the parent must answer before the step it sits in can be submitted. */
  required: boolean;
  /** The section title this lands in. Must be one of `sections`. */
  section: string;
}

export interface BoardPreset {
  /** Matched against `schools.boards` case-insensitively. */
  board: string;
  headline: string;
  blurb: string;
  sections: PresetSection[];
  /**
   * Built-in fields this board's paperwork depends on, shown and required.
   * Named by column key — the registry already knows their labels and types.
   */
  builtins: { key: string; required: boolean; section: string }[];
  fields: PresetField[];
}

/* -------------------------------------------------------------------------- */
/* The sections every preset is built out of                                   */
/*                                                                             */
/* Kept as constants rather than spelled out per board, because the difference  */
/* between two boards is which QUESTIONS they ask, not what a form looks like.  */
/* Three of the four sit behind the approval gate: a stranger deciding whether  */
/* to apply should not be asked for a transfer certificate number.             */
/* -------------------------------------------------------------------------- */

const ABOUT = 'About the student';
const CONTACT = 'How the school can reach you';
const IDENTITY = 'Identity & category';
const FAMILY = 'Parents & family';
const PREVIOUS = 'Previous school';

const COMMON_SECTIONS: PresetSection[] = [
  { title: ABOUT, stage: 'enquiry' },
  { title: CONTACT, stage: 'enquiry' },
  { title: IDENTITY, stage: 'application' },
  { title: FAMILY, stage: 'application' },
  { title: PREVIOUS, stage: 'application' },
];

/** The built-ins every Indian board's form leans on, wherever they sit. */
const COMMON_BUILTINS: BoardPreset['builtins'] = [
  { key: 'student_name', required: true, section: ABOUT },
  { key: 'class_applied', required: true, section: ABOUT },
  { key: 'dob', required: true, section: ABOUT },
  { key: 'gender', required: true, section: ABOUT },
  { key: 'phone', required: true, section: CONTACT },
  { key: 'parent_name', required: true, section: CONTACT },
  { key: 'email', required: false, section: CONTACT },
  { key: 'address', required: true, section: FAMILY },
  { key: 'previous_school', required: false, section: PREVIOUS },
  { key: 'notes', required: false, section: PREVIOUS },
];

/**
 * The questions that are not really about the board at all.
 *
 * Aadhaar, category, mother tongue and blood group are asked by every school in
 * the country, for reasons that have nothing to do with which council sets the
 * exam: the RTE quota, the government returns, and the fact that somebody has
 * to know what to do if the child is hurt in the playground.
 */
const COMMON_FIELDS: PresetField[] = [
  {
    key: 'aadhaar_no',
    label: 'Aadhaar number',
    type: 'text',
    help: 'Twelve digits. Needed for government returns and the RTE quota.',
    stakeholders: ['student'],
    required: false,
    section: IDENTITY,
  },
  {
    key: 'category',
    label: 'Category',
    type: 'dropdown',
    options: ['General', 'OBC', 'SC', 'ST', 'EWS'],
    help: 'As on the certificate, if the family holds one.',
    stakeholders: ['student'],
    required: true,
    section: IDENTITY,
  },
  {
    key: 'religion',
    label: 'Religion',
    type: 'text',
    stakeholders: ['student'],
    required: false,
    section: IDENTITY,
  },
  {
    key: 'nationality',
    label: 'Nationality',
    type: 'text',
    stakeholders: ['student'],
    required: false,
    section: IDENTITY,
  },
  {
    key: 'mother_tongue',
    label: 'Mother tongue',
    type: 'text',
    stakeholders: ['student'],
    required: false,
    section: IDENTITY,
  },
  {
    key: 'blood_group',
    label: 'Blood group',
    type: 'dropdown',
    options: ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'],
    help: 'Kept for the school nurse, not for the file.',
    stakeholders: ['student'],
    required: false,
    section: IDENTITY,
  },
  {
    key: 'father_name',
    label: "Father's name",
    type: 'text',
    stakeholders: ['guardian'],
    required: true,
    section: FAMILY,
  },
  {
    key: 'father_occupation',
    label: "Father's occupation",
    type: 'text',
    stakeholders: ['guardian'],
    required: false,
    section: FAMILY,
  },
  {
    key: 'mother_name',
    label: "Mother's name",
    type: 'text',
    stakeholders: ['guardian'],
    required: true,
    section: FAMILY,
  },
  {
    key: 'mother_occupation',
    label: "Mother's occupation",
    type: 'text',
    stakeholders: ['guardian'],
    required: false,
    section: FAMILY,
  },
  {
    key: 'annual_income',
    label: 'Annual family income',
    type: 'number',
    help: 'Asked where fee concessions or the EWS quota depend on it.',
    stakeholders: ['guardian'],
    required: false,
    section: FAMILY,
  },
  {
    key: 'sibling_in_school',
    label: 'A brother or sister already studies here',
    type: 'boolean',
    stakeholders: ['student'],
    required: false,
    section: FAMILY,
  },
  {
    key: 'last_class_passed',
    label: 'Last class passed',
    type: 'text',
    stakeholders: ['student'],
    required: false,
    section: PREVIOUS,
  },
  {
    key: 'tc_number',
    label: 'Transfer certificate number',
    type: 'text',
    help: 'If the child is coming from another school. The original is collected at the office.',
    stakeholders: ['student'],
    required: false,
    section: PREVIOUS,
  },
];

/** Board-specific questions, added on top of the common set. */
function preset(
  board: string,
  headline: string,
  blurb: string,
  extra: PresetField[],
): BoardPreset {
  return {
    board,
    headline,
    blurb,
    sections: COMMON_SECTIONS,
    builtins: COMMON_BUILTINS,
    fields: [...COMMON_FIELDS, ...extra],
  };
}

export const BOARD_PRESETS: BoardPreset[] = [
  preset(
    'CBSE',
    'CBSE admission set',
    'Adds the APAAR/PEN identifier and the previous school’s UDISE code alongside the usual Aadhaar, category and family details.',
    [
      {
        key: 'apaar_id',
        label: 'APAAR / PEN number',
        type: 'text',
        help: 'The permanent student identifier, if the child already has one from a previous school.',
        stakeholders: ['student'],
        required: false,
        section: IDENTITY,
      },
      {
        key: 'previous_udise',
        label: 'UDISE code of the previous school',
        type: 'text',
        help: 'Eleven digits, printed on the transfer certificate.',
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
      {
        key: 'previous_board',
        label: 'Board of the previous school',
        type: 'dropdown',
        options: ['CBSE', 'ICSE / CISCE', 'State Board', 'IB', 'IGCSE', 'NIOS', 'Other'],
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
    ],
  ),
  preset(
    'ICSE',
    'ICSE / CISCE admission set',
    'Adds the Council’s UID and the second-language choice that the CISCE registration needs.',
    [
      {
        key: 'cisce_uid',
        label: 'CISCE unique ID',
        type: 'text',
        help: 'If the child is already registered with the Council.',
        stakeholders: ['student'],
        required: false,
        section: IDENTITY,
      },
      {
        key: 'second_language',
        label: 'Second language',
        type: 'text',
        help: 'The language the child will offer besides English.',
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
      {
        key: 'previous_board',
        label: 'Board of the previous school',
        type: 'dropdown',
        options: ['ICSE / CISCE', 'CBSE', 'State Board', 'IB', 'IGCSE', 'NIOS', 'Other'],
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
    ],
  ),
  preset(
    'State Board',
    'State board admission set',
    'Adds the domicile and caste-certificate questions that state quotas and scholarships are decided on.',
    [
      {
        key: 'domicile_state',
        label: 'State of domicile',
        type: 'text',
        stakeholders: ['student'],
        required: false,
        section: IDENTITY,
      },
      {
        key: 'caste_certificate_no',
        label: 'Caste certificate number',
        type: 'text',
        help: 'Only where the family is claiming a reserved seat or a scholarship.',
        stakeholders: ['student'],
        required: false,
        section: IDENTITY,
      },
      {
        key: 'previous_board',
        label: 'Board of the previous school',
        type: 'dropdown',
        options: ['State Board', 'CBSE', 'ICSE / CISCE', 'NIOS', 'Other'],
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
    ],
  ),
  preset(
    'IB',
    'IB admission set',
    'Adds the language profile and the previous curriculum, which the programme placement is decided from.',
    [
      {
        key: 'first_language',
        label: 'First language',
        type: 'text',
        stakeholders: ['student'],
        required: true,
        section: IDENTITY,
      },
      {
        key: 'languages_spoken',
        label: 'Languages spoken at home',
        type: 'text',
        stakeholders: ['student'],
        required: false,
        section: IDENTITY,
      },
      {
        key: 'previous_curriculum',
        label: 'Previous curriculum',
        type: 'dropdown',
        options: ['IB PYP', 'IB MYP', 'IB DP', 'IGCSE', 'CBSE', 'ICSE / CISCE', 'Other'],
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
      {
        key: 'learning_support',
        label: 'Does the child receive any learning support?',
        type: 'boolean',
        help: 'So the school can plan for it, not so that it counts against the application.',
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
    ],
  ),
  preset(
    'IGCSE',
    'Cambridge (IGCSE) admission set',
    'Adds the Cambridge candidate number and the first-language choice used at registration.',
    [
      {
        key: 'cambridge_candidate_no',
        label: 'Cambridge candidate number',
        type: 'text',
        help: 'If the child has already been entered for a Cambridge examination.',
        stakeholders: ['student'],
        required: false,
        section: IDENTITY,
      },
      {
        key: 'first_language',
        label: 'First language',
        type: 'text',
        stakeholders: ['student'],
        required: true,
        section: IDENTITY,
      },
      {
        key: 'previous_curriculum',
        label: 'Previous curriculum',
        type: 'dropdown',
        options: ['IGCSE', 'IB', 'CBSE', 'ICSE / CISCE', 'State Board', 'Other'],
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
    ],
  ),
  preset(
    'NIOS',
    'NIOS admission set',
    'Adds the NIOS enrolment number and the subject choice that open schooling admission turns on.',
    [
      {
        key: 'nios_enrolment_no',
        label: 'NIOS enrolment number',
        type: 'text',
        stakeholders: ['student'],
        required: false,
        section: IDENTITY,
      },
      {
        key: 'subjects_offered',
        label: 'Subjects the student wants to offer',
        type: 'multiline',
        stakeholders: ['student'],
        required: false,
        section: PREVIOUS,
      },
    ],
  ),
];

/**
 * The preset for a board name, matched loosely.
 *
 * A school may hold "CISCE" or "ISC" rather than "ICSE" — they are one council
 * and one set of paperwork — so the names are folded together here rather than
 * three near-identical presets being maintained side by side.
 */
export function presetFor(board: string): BoardPreset | null {
  const name = board.trim().toLowerCase();
  if (!name) return null;

  const alias = name
    .replace(/^cisce$|^isc$/, 'icse')
    .replace(/^cambridge$/, 'igcse')
    .replace(/board$/, 'board')
    .trim();

  return (
    BOARD_PRESETS.find((entry) => entry.board.toLowerCase() === alias) ??
    BOARD_PRESETS.find((entry) => alias.includes(entry.board.toLowerCase())) ??
    // Anything a school typed itself — a state madrasa board, a minority board —
    // gets the state-board set, which is the common Indian paperwork without any
    // council-specific identifier attached to it.
    (alias.includes('board') ? BOARD_PRESETS.find((entry) => entry.board === 'State Board') ?? null : null)
  );
}
