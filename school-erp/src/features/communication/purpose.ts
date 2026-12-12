/**
 * What an automated message was for, in words a person would use.
 *
 * ── Why this is its own module ────────────────────────────────────────────
 * It began inside the mailbox, which is a client component. The reading page
 * is a server component and needs exactly the same sentence — a subject line
 * that read 'fee.reminder' on one screen and 'Fee due reminder' on the other
 * would be two names for one message, and the school would reasonably conclude
 * they were looking at two. Neither side may import the other, so the shared
 * fact moved here.
 */

const PURPOSE_LABELS: Record<string, string> = {
  'admission.login': 'Admission portal credentials',
  'admission.credentials': 'Admission portal credentials',
  'fee.reminder': 'Fee due reminder',
  'fee.receipt': 'Fee receipt',
  'parent.login': 'Parent portal credentials',
  'student.login': 'Student portal credentials',
  'exam.result': 'Exam result published',
  exam_result_published: 'Exam result published',
  'communication.send': 'Campaign',
  'admission.message': 'Admission message',
  /*
   * The codes and logins (0633). These fell through to the tidier below and
   * read "Auth — sign in code", which is the machine's word for the one message
   * a school is most often asked about: "I never got the OTP".
   */
  'auth.sign_in_code': 'Login OTP',
  'auth.password_reset_code': 'Password OTP (reset or new login)',
  'staff.login': 'Staff login details',
  'staff.password_reset': 'Staff password reset',
  'parent.password_reset': 'Parent password reset',
  'school.sender_verification': 'Sender address check',
  'chat.message': 'Chat message',
};

/**
 * Unknown keys fall through to a tidied version of themselves rather than to
 * "Other", so a purpose added later is legible before anybody remembers to
 * update this list — including every `alert.*` key the dispatcher writes.
 */
export function describePurpose(purpose: string): string {
  if (PURPOSE_LABELS[purpose]) return PURPOSE_LABELS[purpose];

  // `alert.attendance.student_absent` → 'Attendance — student absent'. The
  // prefix is the dispatcher's own and says nothing a reader needs.
  const key = purpose.startsWith('alert.') ? purpose.slice(6) : purpose;

  return key
    .split('.')
    .map((part) => part.replace(/[_-]/g, ' '))
    .join(' — ')
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * Which part of the school a message came from — Fees, Attendance, Logins.
 *
 * ── Why this is derived and not stored ────────────────────────────────────
 * Every purpose already says it, in one of three spellings: the alert
 * dispatcher writes `alert.<module>.<event>` (`alert.fee.due_reminder`), the
 * older senders write `<module>.<thing>` (`fee.reminder`, `parent.login`), and
 * a few write one word with underscores (`library_due_reminder`). So the module
 * is read off the key, and a purpose added tomorrow lands in a module without
 * anybody remembering to list it.
 *
 * Logins and codes are pulled out first, whatever surface sent them: "did the
 * parent get their login" is asked of the school as one question, not as
 * "parent portal" versus "admissions".
 */
const MODULE_LABELS: Record<string, string> = {
  logins: 'Logins & OTP',
  fee: 'Fees',
  attendance: 'Attendance',
  exam: 'Exams & results',
  admission: 'Admission',
  academics: 'Academics',
  library: 'Library',
  health: 'Health',
  transport: 'Transport',
  staff: 'Staff',
  student: 'Students',
  payroll: 'Payroll',
  discipline: 'Discipline',
  frontoffice: 'Front office',
  visitor: 'Visitors',
  helpdesk: 'Help desk',
  inventory: 'Inventory',
  purchase: 'Purchases',
  portal: 'Parent portal',
  chat: 'Chat',
  communication: 'Campaigns',
  school: 'School settings',
};

/** Purpose words that name a module by another word. */
const MODULE_ALIASES: Record<string, string> = {
  fees: 'fee',
  exams: 'exam',
  incident: 'health',
  immunization: 'health',
  parent: 'portal',
  campaign: 'communication',
};

export function purposeModule(purpose: string | null | undefined): { key: string; label: string } {
  const key = (purpose ?? '').trim();
  if (!key) return { key: 'communication', label: MODULE_LABELS.communication };

  if (
    key.startsWith('auth.') ||
    /(^|\.)(login|credentials|password_reset)$/.test(key) ||
    key === 'admission.login'
  ) {
    return { key: 'logins', label: MODULE_LABELS.logins };
  }

  const rest = key.startsWith('alert.') ? key.slice(6) : key;
  const first = rest.split('.')[0].split('_')[0].toLowerCase();
  const area = MODULE_ALIASES[first] ?? first;

  return {
    key: area,
    label: MODULE_LABELS[area] ?? area.charAt(0).toUpperCase() + area.slice(1),
  };
}

/**
 * Why a message did not go, said plainly.
 *
 * The column holds whatever the provider or the sender said — sometimes a
 * sentence, often a code like `no_phone`. The known ones are translated;
 * everything else is tidied rather than replaced, because an unrecognised
 * error is the one most worth reading verbatim.
 */
const REASON_LABELS: Record<string, string> = {
  no_phone: 'No phone number on file',
  no_email: 'No email address on file',
  no_number: 'No phone number on file',
  no_device: 'No app installed',
  invalid_phone: 'The number cannot be dialled',
  invalid_email: 'The email address is not valid',
  dnd: 'The number is on the Do Not Disturb list',
  disabled: 'This channel is switched off in Settings',
  not_configured: 'This channel has no provider set up yet',
  no_template: 'No approved template for this message',
  quota: 'The message quota for this month is used up',
};

export function describeReason(reason: string): string {
  const key = reason.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (REASON_LABELS[key]) return REASON_LABELS[key];
  const tidy = reason.trim().replace(/_/g, ' ');
  return tidy.charAt(0).toUpperCase() + tidy.slice(1);
}
