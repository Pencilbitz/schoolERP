/**
 * The social set: one post per module, plus a launch card and a "what is
 * different" card.
 *
 * Every headline and every point is lifted from `docs/sales/source/deck.py`,
 * trimmed to three points — the deck is where the words are argued over, and a
 * post that says something the deck does not is a promise nobody agreed to.
 *
 *   icon    a file in public/nav-3d, the same icon the app's navigation uses
 *   shot    a dressed capture in docs/sales/source/img (win- desktop, ph- phone)
 *   kind    'launch' and 'phone' lay out differently; everything else is 'win'
 */

export const POSTS = [
  {
    key: 'launch',
    kind: 'launch',
    module: 'Now live',
    title: 'Your whole school.\nOne platform.',
    points: [
      'Your data stays yours',
      'Parent app included',
      'Set up in days, not months',
    ],
  },
  {
    key: 'different',
    kind: 'win',
    icon: 'dashboard',
    module: 'Why schools choose us',
    title: 'What is different\nabout SchoolRadar',
    points: [
      'The modules connect — a stop fare lands on the fee bill',
      'Nothing is deleted quietly; receipts are cancelled',
      'Built for Indian schools, with data stored in India',
    ],
    shot: 'win-overview.png',
  },
  {
    key: 'admission',
    kind: 'win',
    icon: 'admission',
    module: 'Admission Desk',
    title: 'From the first enquiry\nto a joined student',
    points: [
      'Enquiry, application, test, confirmed — each counted',
      'An online admission form on your own web address',
      'Flags an applicant whose sibling is already here',
    ],
    shot: 'win-admission.png',
  },
  {
    key: 'students',
    kind: 'win',
    icon: 'students',
    module: 'Student Hub',
    title: 'Every student, and\neverything kept about them',
    points: [
      'Family, documents, ID cards and TCs on one record',
      'Upload many at once; promote the school in one go',
      'A student who leaves drops out of the registers',
    ],
    shot: 'win-students.png',
  },
  {
    key: 'attendance',
    kind: 'win',
    icon: 'attendance',
    module: 'Attendance Register',
    title: 'A register a teacher can\nfinish before the bell',
    points: [
      'Everyone starts present — tap only who is away',
      'Those parents are told the same morning',
      'Staff and fingerprint machines on one register',
    ],
    shot: 'win-attendance.png',
  },
  {
    key: 'fees',
    kind: 'win',
    icon: 'fees',
    module: 'Fee Counter',
    title: 'Find the student, take\nthe money, print a receipt',
    points: [
      'Part payments, discounts, waivers and old dues',
      'One receipt takes cash, card and cheque together',
      'Parents pay online, onto the same fee account',
    ],
    shot: 'win-collect.png',
  },
  {
    key: 'exams',
    kind: 'win',
    icon: 'exams',
    module: 'Examinations',
    title: 'From setting an exam to\nhanding out report cards',
    points: [
      'Marks subject by subject, approved before final',
      'Your own grades, rank rules and pass rules',
      'Publish to the parent app in one click',
    ],
    shot: 'win-exams.png',
  },
  {
    key: 'report-cards',
    kind: 'win',
    icon: 'exams',
    module: 'Report card designer',
    title: 'The report card your\nschool already uses',
    points: [
      'Drag blocks onto a live card and watch it build',
      'Design once; say which classes and exam use it',
      'No more “Grade 1 RC Final Final.docx”',
    ],
    shot: 'win-rc-designer.png',
  },
  {
    key: 'transport',
    kind: 'win',
    icon: 'transport',
    module: 'Transport Yard',
    title: 'Buses, stops and drivers —\nwith the fare on the fee bill',
    points: [
      'Put a child on a stop; the fare joins the fee bill',
      'Change the stop and only future instalments move',
      'A fare a family has paid cannot change quietly',
    ],
    shot: 'win-transport.png',
  },
  {
    key: 'notices',
    kind: 'win',
    icon: 'communication',
    module: 'SMS & Notices',
    title: 'What the school sent,\nand whether it arrived',
    points: [
      'SMS, email, the app or WhatsApp, per message',
      'Delivered, read, or failed with the reason',
      'Email leaves from your school’s own address',
    ],
    shot: 'win-notices.png',
  },
  {
    key: 'library',
    kind: 'win',
    icon: 'library',
    module: 'Library',
    title: 'Books out, fines, and what\nis overdue right now',
    points: [
      'Overdue books and their fines sit at the top',
      'Issues and returns, day by day for thirty days',
      'Every copy accounted for, by where it is',
    ],
    shot: 'win-library.png',
  },
  {
    key: 'payroll',
    kind: 'win',
    icon: 'payroll',
    module: 'Payroll Office',
    title: 'Monthly runs, salary\nstructures and payslips',
    points: [
      'Attendance and unpaid leave feed the day count',
      'Re-run a draft freely; locking freezes the figures',
      'Payslips reach staff in the app they already use',
    ],
    shot: 'win-payroll.png',
  },
  {
    key: 'front-desk',
    kind: 'win',
    icon: 'front-office',
    module: 'Front Desk',
    title: 'Who is on campus,\nright now',
    points: [
      'Visitors, gate passes, calls and enquiries',
      'Who is past the time they said they would leave',
      'And who was refused entry before',
    ],
    shot: 'win-frontdesk.png',
  },
  {
    key: 'parent-app',
    kind: 'phone',
    icon: 'chat',
    module: 'The parent app',
    title: 'The answer, before they\nring the office',
    points: [
      'This month’s attendance, as the teacher marked it',
      'Fees due and paid, with receipts that print',
      'Results the minute the school publishes them',
    ],
    shot: 'ph-parent-home.png',
    note: 'Free on Android. The school issues the login — nobody signs themselves up.',
  },
];
