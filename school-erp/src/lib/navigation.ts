import {
  AlarmClock,
  ArrowLeftRight,
  BadgeCheck,
  BadgePercent,
  Ban,
  Banknote,
  BarChart3,
  BellRing,
  Bookmark,
  BookMarked,
  BookOpen,
  BookOpenCheck,
  Briefcase,
  Building2,
  Bus,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  CalendarRange,
  ChartLine,
  CircleAlert,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Coins,
  CreditCard,
  FileBadge,
  FileCheck,
  FileEdit,
  FileMinus2,
  FileSignature,
  FileText,
  FileWarning,
  Fingerprint,
  Fuel,
  Gauge,
  Gavel,
  Globe,
  GraduationCap,
  HandCoins,
  Hash,
  Headset,
  HeartHandshake,
  HeartPulse,
  History,
  IdCard,
  IndianRupee,
  KeyRound,
  Landmark,
  Languages,
  Laptop,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LayoutTemplate,
  Library,
  List,
  ListChecks,
  ListTree,
  LogOut,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquare,
  MessageSquareText,
  Monitor,
  Network,
  Package,
  PackageCheck,
  Palette,
  Palmtree,
  PenLine,
  Percent,
  Plus,
  Printer,
  QrCode,
  Receipt,
  ReceiptText,
  Repeat,
  Route,
  Scale,
  ScanFace,
  ScanLine,
  School,
  ScrollText,
  Send,
  Settings,
  Shapes,
  ShieldBan,
  ShieldCheck,
  ShoppingCart,
  Sliders,
  SquarePen,
  Stamp,
  Stethoscope,
  Table2,
  Tag,
  Tags,
  Ticket,
  TrendingUp,
  Trophy,
  Truck,
  Undo2,
  UploadCloud,
  UserCheck,
  UserCog,
  UserPlus,
  UserRoundCheck,
  Users,
  UsersRound,
  Variable,
  Wallet,
  Wand2,
  Warehouse,
  Wrench,
  type AppIcon,
} from '@/components/icons';

import { APPROVAL_ACTIONS, type ApprovalAction } from '@/features/access/approvals';
import { COMMUNICATION_SETTINGS } from '@/features/communication/settings-catalogue';
import type { PageKey } from '@/lib/auth/permissions';

/**
 * `tone` is the module's colour, not decoration for its own sake. Eight
 * identical grey rows make people read the label every time; a colour that stays
 * put is recognised at a glance, and it is the only thing that still identifies
 * a module once the sidebar collapses to icons.
 */
export type NavTone = 'primary' | 'success' | 'warning' | 'info' | 'destructive' | 'neutral';

/**
 * The bucket a module falls into when the menu is shown as groups rather than
 * as one flat list.
 *
 * Six, and deliberately not one per module: a grid of eighteen equal tiles is
 * the same undifferentiated wall the rail's colours exist to break up, and a
 * grid of eighteen groups of one is worse. These are the questions somebody
 * actually arrives with — "who is in the building today", "who are these
 * people", "what did we teach", "what did it cost", "what did we run", "how is
 * this set up" — and every module answers exactly one of them.
 *
 * A person who disagrees moves the module: `NavPrefs.groups` overrides this per
 * user, which is the whole point of a default. It is a starting arrangement,
 * not a claim about where things belong.
 */
export const NAV_GROUP_IDS = [
  'daily',
  'people',
  'academics',
  'money',
  'operations',
  'setup',
] as const;

export type NavGroupId = (typeof NAV_GROUP_IDS)[number];

export interface NavGroup {
  id: NavGroupId;
  title: string;
  /** One line under the heading in the grid, where there is room to say it. */
  blurb: string;
}

/** In the order the grid stacks them — the day's work first, the setup last. */
export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'daily', title: 'Daily', blurb: 'The screens today runs on.' },
  { id: 'people', title: 'People', blurb: 'Everybody on the roll, and getting them on it.' },
  { id: 'academics', title: 'Academics', blurb: 'What is taught, and what it came to.' },
  { id: 'money', title: 'Money', blurb: 'In, out, and what is owed.' },
  { id: 'operations', title: 'Operations', blurb: 'The things the school runs and holds.' },
  { id: 'setup', title: 'Setup', blurb: 'How this school is configured.' },
];

export const NAV_GROUP_TITLES: Record<NavGroupId, string> = Object.fromEntries(
  NAV_GROUPS.map((group) => [group.id, group.title]),
) as Record<NavGroupId, string>;

export interface NavItem {
  href: string;
  label: string;
  icon: AppIcon;
  /** Permission that gates this destination. */
  page: PageKey;
  /**
   * Which heading this module sits under when the menu is drawn as groups.
   * A user's own arrangement overrides it — see `NavPrefs.groups`.
   */
  group: NavGroupId;
  /** Match child routes too (e.g. /students/new highlights Students). */
  exact?: boolean;
  /**
   * Extra URL prefixes this row owns, for a module that absorbed another one.
   *
   * The Inventory Store is one row over three URL trees — /inventory, /purchases and
   * /transactions were three modules and are now three sections of one. Without
   * this, opening a purchase order would light nothing in the menu and collapse
   * the branch the reader is standing in, because every surface decides "am I
   * here" from `href` alone.
   */
  covers?: readonly string[];
  tone?: NavTone;
  /**
   * The module's records belong to an academic year, so what it shows follows
   * the year selected in the sidebar. Mirrors `isYearLockedPage`, and is what
   * lets the sidebar mark which destinations a closed year makes read-only.
   */
  yearScoped?: boolean;
}

/**
 * Primary sidebar destinations, in the order the school's day runs in.
 *
 * Not the reference ERP's order any more. That order was the vendor's catalogue
 * — modules listed as they were built — and it put Front Office above Chat and
 * left Purchases, Inventory and Transactions as three separate rows for what a
 * storekeeper experiences as one job. This order is the working day instead:
 * who is arriving (Admission), who is here (Students, Staff, Attendance), what
 * they are being taught and marked on (Examinations), what it costs (Fees), how
 * they get in (Transport), how the school talks to them (Chat, Communication),
 * and then what the office itself runs on.
 *
 * Most rows are named after the PLACE IN A SCHOOL where that work happens —
 * Fee Counter, Staff Room, Front Desk, Transport Yard — and no two share a
 * suffix. Two things go wrong without that. A menu of bare nouns (Fees, Staff,
 * Transport) reads as a list of TABLES, so people arrive expecting a table
 * rather than a desk with a dashboard, work queues and a dozen screens under
 * it. And one repeated suffix is no better: fifteen rows all ending in the same
 * word is fifteen rows whose distinguishing part the eye has to hunt for, which
 * is the same undifferentiated wall the tones exist to break up.
 *
 * ── Where the metaphor is dropped ─────────────────────────────────────────
 * Five rows are named for the job instead, because the place name was not one
 * a clerk could resolve: a school has no room called a Command Centre, a
 * Broadcast Desk or a Control Panel, and Store Room and Exam Cell name rooms
 * that exist but not the work — a storekeeper looking for stock, and a teacher
 * looking for marks, were reading past them. Dashboard, SMS & Notices,
 * Settings, Inventory Store and Examinations say what is behind the row. The
 * rule the paragraph above protects still holds: no two of the sixteen share a
 * suffix, and none collides with a screen inside another module.
 *
 * The names are also what keep the modules apart from screens INSIDE other
 * modules that share their noun. Admission has its own fee screens, and
 * "Admission Fee Receipts" sitting under a module called "Fees" reads as the
 * same thing twice; under "Fee Counter" it does not. Same for Communication's
 * chat and the Chat Room, and for Staff's payroll link and the Payroll Office.
 *
 * It gives the second level something to be, too: the row is the place, the
 * submenu is the work done there.
 */
export const PRIMARY_NAV: NavItem[] = [
  {
    href: '/dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    page: 'dashboard',
    group: 'daily',
    exact: true,
    tone: 'primary',
    yearScoped: true,
  },
  {
    href: '/admission',
    label: 'Admission Desk',
    icon: BookOpenCheck,
    page: 'admissions',
    group: 'people',
    tone: 'info',
    yearScoped: true,
  },
  {
    href: '/students',
    label: 'Student Hub',
    icon: Users,
    page: 'students',
    group: 'people',
    tone: 'success',
    yearScoped: true,
  },
  {
    href: '/staff',
    label: 'Staff Room',
    icon: BadgeCheck,
    page: 'staff',
    group: 'people',
    tone: 'warning',
  },
  /*
   * Health & Medical has no module row of its own.
   *
   * The menu listed it twice: once here, and once as the single link under
   * Students > Health, which is where somebody looking for a child's health
   * record actually goes. The nested entry is the one that survives — health
   * facts are written about a named child, so the module is reached through
   * the child. MODULE_SECTIONS['/health'] is kept below: it is keyed on this
   * href, so it lies dormant unless the row comes back.
   */
  {
    href: '/attendance',
    label: 'Attendance Register',
    icon: ClipboardList,
    page: 'attendance',
    group: 'daily',
    tone: 'info',
    yearScoped: true,
  },
  {
    href: '/exams',
    label: 'Examinations',
    icon: GraduationCap,
    page: 'exams',
    group: 'academics',
    tone: 'info',
    yearScoped: true,
  },
  {
    /*
     * The year on the wall.
     *
     * The screen has existed since 0322 and had no way in except the Academics
     * tile in the Control Panel, which is where a school looks for things it
     * sets up once — and this is the opposite of that: the office adds to it
     * all year, and a declared closure is what stops the attendance register
     * counting a day. A destination consulted weekly and filed under the setup
     * hub is a destination nobody finds twice.
     *
     * No MODULE_SECTIONS entry, so the rail opens the calendar itself rather
     * than a panel holding one row repeating this row's name — the same
     * treatment the Chat Room gets.
     *
     * `tone: 'primary'` rather than the tile's green-lit 'success': there is no
     * render for a calendar in NAV_GLYPH_3D yet, so `navTile` falls back to the
     * tone bucket, and 'primary' is the one bucket whose hue IS the module
     * chip's. The row keeps the Lucide stroke and still wears the same green
     * square as the fifteen beside it. A render, when it is drawn, is one line
     * in that map.
     *
     * Not `yearScoped`. The list is every row in the school, not the selected
     * year's, and an event's own session is picked in the dialog — so the
     * sidebar's "· read only" on a historical year would be a claim the screen
     * does not honour.
     */
    href: '/academics/calendar',
    label: 'School Calendar',
    icon: CalendarDays,
    page: 'timetable',
    group: 'academics',
    tone: 'primary',
  },
  {
    href: '/fees',
    label: 'Fee Counter',
    icon: Banknote,
    page: 'fees',
    group: 'money',
    tone: 'success',
    yearScoped: true,
  },
  {
    href: '/transport',
    label: 'Transport Yard',
    icon: Bus,
    page: 'transport',
    group: 'operations',
    tone: 'warning',
  },
  {
    href: '/chat',
    label: 'Chat Room',
    icon: MessageCircle,
    page: 'communication_chat',
    group: 'daily',
    tone: 'info',
  },
  {
    href: '/communication',
    label: 'SMS & Notices',
    icon: Megaphone,
    page: 'communication',
    group: 'daily',
    tone: 'destructive',
  },
  {
    // MODULE_SECTIONS['/payroll'] has existed since the payroll module landed
    // and had no tile to open it: the panel is keyed on a PRIMARY_NAV href, so
    // without this entry those five destinations were reachable only through a
    // single link buried in Staff.
    href: '/payroll',
    label: 'Payroll Office',
    // Wallet, not Banknote: Fee Counter already wears the banknote, and with
    // the 3D renders gone the glyph is the only thing telling the two apart.
    icon: Wallet,
    page: 'payroll',
    group: 'money',
    tone: 'success',
  },
  {
    href: '/front-office',
    label: 'Front Desk',
    icon: IdCard,
    page: 'front_office',
    group: 'daily',
    tone: 'info',
  },
  {
    /*
     * One row for what used to be three: Inventory, Purchases and Transactions.
     *
     * They were never three jobs. The same storekeeper raises a request, turns
     * it into an order, receives the goods against it, books the bill and then
     * issues the stock — one errand that crossed three top-level rows and made
     * the reader guess which of them owned the step they were on. Worse, the
     * rows lied about the split: Transactions redirected into /inventory, and
     * Purchases' own submenu pointed at two screens that do not exist.
     *
     * `covers` is what makes the merge real rather than cosmetic — /purchases
     * and /transactions keep their URLs and now light this row.
     */
    href: '/inventory',
    label: 'Inventory Store',
    icon: Package,
    page: 'inventory',
    covers: ['/purchases', '/transactions'],
    group: 'operations',
    tone: 'warning',
  },
  {
    href: '/library',
    label: 'Library',
    icon: BookMarked,
    page: 'library',
    group: 'academics',
    tone: 'primary',
  },

  {
    /*
     * The Help Desk, in `daily` rather than `operations`.
     *
     * It belongs beside the Attendance Register and the Front Desk because it is
     * the same kind of screen: something a clerk opens in the morning to see what
     * is waiting, not something configured once. Filing it under Operations —
     * with the fleet and the store — is where a queue of unanswered parent
     * complaints goes quiet.
     *
     * NOT `yearScoped`. A ticket raised in March is still open in June, and the
     * sidebar marking it "read only" on a historical year would be a claim the
     * screen does not honour — the desk shows every open ticket regardless of
     * which year is selected, because an open ticket does not stop being open
     * when the session rolls over.
     */
    href: '/helpdesk',
    label: 'Help Desk',
    icon: Headset,
    page: 'helpdesk',
    group: 'daily',
    tone: 'primary',
  },
  {
    /*
     * Work staff hand to each other (0644). "Board" because no other row ends
     * in it, and because that is what a staffroom calls the place work is
     * pinned up. Every staff role holds the key from the start, so this row is
     * on everybody's rail, which is the point: a module for handing a colleague
     * work is no use if the colleague cannot find it.
     */
    href: '/tasks',
    label: 'Task Board',
    icon: ListChecks,
    page: 'tasks',
    group: 'daily',
    tone: 'success',
  },

  {
    href: '/settings',
    label: 'Settings',
    icon: Settings,
    page: 'settings',
    group: 'setup',
    tone: 'neutral',
  },
];

/**
 * What the second level of the sidebar shows.
 *
 * The rail names the module; this names the work done inside it — and only the
 * work. Every module used to carry a "Configure" group whose links pointed off
 * into /settings, so the same twenty screens were filed in two places at once
 * and neither list could be trusted to be complete. Configuration now lives in
 * Settings and nowhere else; a module's submenu is its day-to-day desk. Where a
 * module names its setup at all it is one last row pointing at the Settings
 * group that owns it — a signpost, not a second copy of the list.
 *
 * A module whose only destination is its own index (Communication) is absent
 * from this map entirely, so the tree gives it no chevron to open onto a single
 * row repeating the module's own name.
 */
export interface NavLink {
  href: string;
  label: string;
  page: PageKey;
  /**
   * The row's glyph.
   *
   * Optional, and deliberately so: a menu where every row wears a mark reads as
   * a wall of ornament, and a module that has not been given icons should show
   * plain rows rather than a fallback dot standing in for a decision nobody
   * made. Where a section does carry them, the whole section must — half-marked
   * rows look broken, not selective.
   */
  icon?: AppIcon;
  /**
   * What colour the row's glyph is drawn in — the same six buckets the module
   * tiles use, read through `TONE_INK`.
   *
   * Omitted on most rows, and that is the point: a row with no tone of its own
   * inherits the MODULE's, so a submenu is one colour with a handful of
   * exceptions rather than a paint chart. Set it only where the colour says
   * something the label cannot say as fast — `destructive` on the rows that
   * take money back or take somebody off a roll, `warning` on the queues that
   * are waiting for a person, `info` on what is only ever read.
   */
  tone?: NavTone;
  /** Highlight only on an exact match — for a section index like /fees. */
  exact?: boolean;
  /**
   * Further destinations that count as being inside this link. A Settings
   * group row is one link standing for a page full of them, and without this
   * the menu would go blank the moment you opened one of them.
   */
  match?: string[];
  /**
   * The ROUTE decides who may be here, so the menu draws the row for anybody
   * in the tenant rather than asking for `page`.
   *
   * ── Why any row needs this ────────────────────────────────────────────────
   * A handful of destinations authorise on the ROW IN FRONT OF THEM instead of
   * on a page grant: your own payslip (`payroll_items_select` admits
   * `staff_id = iam.current_staff_id()`), and the leave queue your own name is
   * on (`leave_queue_staff()` and `decide_leave_approval` both authorise on
   * the chain row, which 0262 lets be a reporting head holding no HR key).
   * Those people hold NO relevant page key at all, so no `page` value can
   * describe them and `canView` will always hide the row — which is how the
   * browser came to have a leave queue that was reachable and unlinked while
   * the phone showed it happily.
   *
   * ── The trade, stated ─────────────────────────────────────────────────────
   * The menu is a client component with nothing but the session's grants, so
   * it cannot ask "is a request waiting on me" without a round trip per
   * render. The row is therefore drawn for everybody and the PAGE answers
   * honestly — "Nothing waiting for a decision" — which is the smaller of the
   * two wrongs: an empty queue costs a reader one click, an invisible one
   * stalls somebody else's leave indefinitely. Use it only where the route
   * itself refuses nobody in the tenant AND renders a real empty state.
   *
   * `page` stays set and must not be dropped: `screens.generated.ts` takes
   * this route's key from this row now that the page no longer declares one,
   * and the quick-links permission check maps href → page through it.
   */
  self?: true;
}

export interface NavSection {
  title: string;
  links: NavLink[];
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}

export const MODULE_SECTIONS: Record<string, NavSection[]> = {
  /**
   * One group, in the order a day runs: read the numbers, take an enquiry, work
   * the pipeline, read what it produced — and, last, the season's setup: the
   * guided walkthrough, then the settings group behind it.
   *
   * Seat Matrix and Merit List moved to Settings → Admission. Both are things a
   * school arranges before a season and then leaves alone — capacity per class,
   * and the cut that ranks a list — whereas everything above them is opened
   * daily. They are still one click away, because the last row lands on the
   * group that holds them: the desk names the setup it depends on rather than
   * making the clerk go hunting through Settings for the word 'admission'.
   */
  '/admission': [
    {
      title: 'Admission',
      links: [
        // First row, above the day's work.
        //
        // It used to be a tile in the settings hub and a row at the foot of this
        // menu, which put the one screen written for somebody who does not yet
        // know the vocabulary behind two things they would have to already know
        // the vocabulary to look for. A person meeting a module opens the
        // module, and the first thing in it now offers to walk them through it.
        //
        // Gated on 'admissions', which is what the guide's own route requires,
        // rather than on 'settings' like the group row at the foot.
        { href: '/settings/admission-setup/guide', label: 'Guided Setup', page: 'admissions', icon: Wand2, tone: 'neutral' },
        { href: '/admission/dashboard', label: 'Admission Dashboard', page: 'admissions', icon: LayoutDashboard },
        // Not "Add New Student". This route creates an ADMISSION record — an
        // enquiry, or whichever later step the school starts records at — and a
        // student row is only written at Confirmation, which is a different
        // screen. A clerk who followed the old label to type in a child who is
        // already on the roll landed on an applicant form and had to back out.
        { href: '/admission/new', label: 'New Admission Entry', page: 'admissions', icon: UserPlus },
        { href: '/admission', label: 'Admission Desk', page: 'admissions', icon: ClipboardList, exact: true },
        // Beside the hub rather than under Settings: it is a season's worklist
        // the office clears, not a preference it sets once.
        { href: '/admission/family', label: 'Siblings & Staff Children', page: 'admissions', icon: UsersRound },
        // Plural: the row opens a gallery of eighteen reports, not one report.
        { href: '/admission/reports', label: 'Admission Reports', page: 'admissions', icon: BarChart3, tone: 'info' },
        // The Settings group page, not one setting inside it, and gated on
        // 'settings' because that is what SettingsGroupView actually requires —
        // a row shown to somebody the route will turn away is worse than no row.
        { href: '/settings/admission', label: 'Admission Settings', page: 'settings', icon: Settings, tone: 'neutral' },
      ],
    },
  ],

  /**
   * The order a student's record is worked, not the order the screens were
   * built: find them, read the numbers, move them in bulk, then the four
   * documents an office issues about a student — transfer certificate, ID
   * card, letter, promotion — and last the register a clerk keeps open,
   * leave.
   *
   * Promotion is the odd row: the screen lives under Settings because it
   * rewrites a whole session's enrolment and is opened once a year, but the
   * person looking for it is looking at a student, so it is named here too.
   * Same page, gated on 'promotion' exactly as the route is — a row shown to
   * somebody the route will turn away is worse than no row.
   */
  '/students': [
    {
      title: 'Students',
      links: [
        // First row, for the reason the Admission menu gives: somebody who has
        // never enrolled a child through this system opens THIS menu, not the
        // settings hub, and "Student Settings" is precisely the phrase that
        // reads as "not yet, I am still learning this". Gated on 'students',
        // which is what the guide's own route requires.
        { href: '/settings/student-setup/guide', label: 'Guided Setup', page: 'students', icon: Wand2, tone: 'neutral' },
        { href: '/students/dashboard', label: 'Student Dashboard', page: 'students', icon: LayoutDashboard },
        { href: '/students', label: 'All Students', page: 'students', icon: Users, exact: true },
        // Reached from both modules, because it is the same screen with a
        // different noun and nobody looks for it under a third heading.
        { href: '/students/reports', label: 'Student Reports', page: 'students', icon: BarChart3, tone: 'info' },
        // One screen, both directions: the workbench imports a sheet and
        // exports the register it would write into, so the label says so
        // rather than sending people hunting for a separate download page.
        { href: '/bulk-upload?entity=student', label: 'Bulk Upload & Download', page: 'students', icon: UploadCloud },
        // The roll's own family board (0260). Beside the list rather than under
        // Admission, because the children it answers about are the ones that
        // never went through the admission desk.
        { href: '/students/family', label: 'Siblings & Staff Children', page: 'students', icon: UsersRound },
        { href: '/students/exits', label: 'Exits & Transfer Certificate', page: 'students', icon: LogOut, tone: 'destructive' },
        { href: '/students/id-cards', label: 'Identity Cards', page: 'students', icon: IdCard },
        { href: '/students/letters', label: 'Letters & Certificates', page: 'student_letters', icon: FileSignature },
        { href: '/settings/promotion', label: 'Promote to Next Class', page: 'promotion', icon: GraduationCap },
        { href: '/students/leave', label: 'Student Leave', page: 'student_leave', icon: CalendarOff, exact: true },
        // `self`, the student twin of `/staff/leave/approvals`, and for the
        // identical reason: `student_leave_requests_select` routes a request to
        // the CLASS TEACHER named on it (`class_teacher_id =
        // iam.current_staff_id()`), the route stopped requiring the key on
        // 2026-11-24 and takes `requireTenant()`, and `starting_role_grants()`
        // (0482) gives the Teacher role no `student_leave` row — verified on
        // DEMO, where Farida Qureshi is the class teacher on her section's
        // requests and holds no student grant of any kind. Gating the row on
        // the key hid the queue from the one person it was waiting on, so a
        // certificate a family attached sat unread behind a URL she had no way
        // to reach. The page answers honestly for everybody else: "Nothing
        // waiting for a decision". The key stays for the screen manifest and
        // the quick-links map, and it still decides whether the school-wide
        // "Everyone else" section is on the page at all.
        { href: '/students/leave/approvals', label: 'Leave Approvals', page: 'student_leave', icon: ListChecks, tone: 'warning', self: true },
        // The Settings group page, not one setting inside it, and still gated
        // on 'settings' — which is what that route requires, even though it is
        // the student setup workspace now rather than a tile grid. The student
        // grant decides what the readiness list can READ and what any of it can
        // save; `settings` decides who is offered a Control Panel screen at
        // all, and widening that would put this row in every teacher's sidebar.
        // Same signpost the Admission desk carries, for the same reason: the
        // desk names the setup it depends on rather than making the clerk go
        // hunting through Settings for the word 'student'.
        { href: '/settings/students', label: 'Student Settings', page: 'settings', icon: Settings, tone: 'neutral' },
      ],
    },
    {
      title: 'Discipline',
      collapsible: true,
      defaultCollapsed: true,
      links: [
        /*
          One entry, not seven. The register, the review queue, the
          repeat-offender list and the three reports are now tabs of
          `/discipline` — and a sidebar that still listed them would light all
          seven at once, since `isLeafActive` compares paths and every tab
          shares one. `match` covers the two routes that are genuinely their own
          page: the report form and an incident's detail view.
        */
        {
          href: '/discipline',
          label: 'Discipline',
          page: 'discipline',
          icon: Gavel,
          tone: 'destructive',
          exact: true,
          match: ['/discipline/incidents'],
        },
        /*
          Counselling (/discipline/counseling) is hidden from the platform: no
          row here and no link from the Discipline overview. The route, its
          `discipline_counseling` grant and its data are untouched, so bringing
          it back is a matter of restoring this row (git history has it).
        */
      ],
    },
    {
      /*
       * A student's health details, not the whole Health module: the nurse's
       * medicine stock is a store to be counted, and it stays with Health where
       * somebody counting it will look. Everything here is something written
       * about a named child.
       */
      title: 'Health',
      collapsible: true,
      defaultCollapsed: true,
      links: [
        /*
          One entry, not five. The nurse-visit log, the immunization tracker,
          the incident list and the reports are now tabs of `/health` — and a
          sidebar that still listed them would light all five at once, since
          `isLeafActive` compares paths and every tab shares one. `match` covers
          the one route that is genuinely its own page: an incident's detail
          view.
        */
        {
          href: '/health',
          label: 'Health & Medical',
          page: 'health',
          icon: HeartPulse,
          exact: true,
          match: ['/health/incidents'],
        },
      ],
    },
  ],

  /**
   * The examination year, in the order it happens.
   *
   * ── Why the order is the order ────────────────────────────────────────────
   * The list was ordered by nothing in particular: Dashboard, Exams & Marks,
   * Set Up, Masters, Reports, Grade Scale. Nothing in it said what to do first,
   * so every school met "Masters" before it had an assessment and "Grade Scale"
   * after publishing. Below the two that say where you are — the dashboard and
   * the list of assessments — it is now the actual sequence: set one up, key
   * it, release it, read it back. That order is the only instruction most
   * people will ever get.
   *
   * ── Why the setup entries are not here at all ─────────────────────────────
   * Five entries used to sit in this menu that are not steps in that sequence:
   * Exam Structure, Grading Scales, Result Rules, Report Card Mapping and
   * Result Graphs — three of them folded into a "Grading setup" section at the
   * bottom, which is a section nobody opens and therefore nobody finds. Each is
   * answered once a year and then left alone, which is the definition of a
   * setting. They are one group on the settings hub now, Settings →
   * Examinations, beside every other decision a school makes once.
   *
   * Nothing moved address: the hub points at the same `/exams/hierarchy`,
   * `/exams/masters`, `/settings/exams`, `/settings/report-card/mapping` and
   * `/exams/graphs`, and `ownedBySettings` in the sidebar keeps the Settings
   * branch open while you stand on one of them — including the pages beneath
   * them, so `/exams/graphs/new` does not throw you back into this module.
   *
   * What is left here is the examination year in the order it happens, and
   * nothing else.
   */
  '/exams': [
    {
      title: 'Examinations',
      links: [
        { href: '/exams/dashboard', label: 'Exam Dashboard', page: 'exams', icon: LayoutDashboard },
        {
          href: '/exams',
          label: 'All Assessments',
          page: 'exams',
          icon: ClipboardList,
          /*
            "Exams & Marks" until marks got their own door. It is the LIST now —
            every assessment of the session with how much of each is keyed — and
            a name that still promised marks sent people here looking for the
            entry grid.

            ── Why there is no `match` for an assessment's own pages ─────────
            `/exams/<id>`, `/exams/<id>/edit` and the rest are reached from this
            list and appear nowhere else in the sidebar, so lighting this row
            for them would be right. There is no pattern that says it:
            `isUnder` tests `startsWith(href + '/')`, so the only prefix that
            catches `/exams/<id>` is `/exams` — which catches `/exams/marks` and
            `/exams/publish` too and would light three rows at once. `exact`
            stays, and a detail page lights nothing, exactly as before.
          */
          exact: true,
        },
        { href: '/exams/new', label: 'Set Up an Assessment', page: 'exams', icon: SquarePen },
        { href: '/exams/timetable', label: 'Exam Timetable', page: 'exams', icon: CalendarRange },
        { href: '/exams/marks', label: 'Enter Marks', page: 'exams', icon: PenLine },
        /*
          The sentences that print beside the marks (§5.4), and the school's own
          commentary fields with them (0367).

          Its own row because it had none: remarks were reachable only from
          inside an assessment, so a class teacher who had not been shown that
          path could not find the screen at all — and it is the one screen in
          this module a class teacher uses more often than the exam cell does.
          `/exams/remarks` asks class first for the same reason `/exams/marks`
          does, and both lead to the same editor as the exam-first door.
        */
        { href: '/exams/remarks', label: 'Student Remarks', page: 'exams', icon: MessageSquareText },
        /*
          Where submitted marks are actually seen — §4.3's reviewer half.

          Its own row because it had none. "Submit for approval" changed a
          column and told nobody, and `exam_mark_batches` was read in exactly
          one place in the product: the entry grid a reviewer would have to
          already be standing on. A queue reachable only by guessing the class,
          section, assessment and subject is not a queue.
        */
        { href: '/exams/approvals', label: 'Mark Approvals', page: 'exams', icon: ShieldCheck },
        { href: '/exams/publish', label: 'Publish Results', page: 'exams', icon: Send },
        { href: '/exams/reports', label: 'Exam Reports', page: 'exams', icon: BarChart3, tone: 'info' },
      ],
    },
  ],

  '/transport': [
    {
      title: 'Transport',
      links: [
        { href: '/transport/dashboard', label: 'Transport Dashboard', page: 'transport', icon: LayoutDashboard },
        { href: '/transport/assign', label: 'Assign Student Transport', page: 'transport', icon: UserCheck },
        { href: '/transport', label: 'Routes & Stops', page: 'transport', icon: Route, exact: true },
        { href: '/transport/attendance', label: 'Bus Attendance', page: 'transport', icon: ClipboardCheck },
        { href: '/transport/fuel-log', label: 'Fuel Log', page: 'transport', icon: Fuel },
        { href: '/transport/fees', label: 'Transport Fee', page: 'transport', icon: Banknote },
        { href: '/transport/vehicles', label: 'Vehicles', page: 'transport', icon: Bus },
        { href: '/transport/reports', label: 'Transport Reports', page: 'transport', icon: BarChart3, tone: 'info' },
        { href: '/transport/logs', label: 'Vehicle Service Log', page: 'transport', icon: Wrench },
      ],
    },
  ],

  /**
   * Courier/Parcel has no row of its own — it is a filtered view of Enquiries
   * (`?type=courier`), matching the source document's own final recommendation
   * against a separate nav item for something that is, underneath, one more
   * enquiry type.
   */
  /*
   * Four destinations, and the split between them is the point.
   *
   * `/helpdesk` is the working list — what is open, what is late, what nobody has
   * picked up — and its tabs live in the URL, so every one of them is a link
   * somebody can bookmark or paste into an email. The dashboard is a separate
   * row because it answers a different question ("how is the desk doing") and is
   * read by a different person.
   *
   * `match` covers the two routes that are genuinely their own page rather than a
   * tab: raising a ticket, and one ticket's detail view. Without it, opening a
   * ticket would light nothing in the menu and collapse the branch the reader is
   * standing in.
   */
  '/helpdesk': [
    {
      title: 'Help Desk',
      links: [
        {
          href: '/helpdesk',
          label: 'Ticket Queue',
          page: 'helpdesk',
          icon: Headset,
          exact: true,
          match: ['/helpdesk/new'],
        },
        { href: '/helpdesk?tab=dashboard', label: 'Desk Dashboard', page: 'helpdesk', icon: LayoutDashboard, tone: 'info' },
        { href: '/helpdesk/new', label: 'Raise a Ticket', page: 'helpdesk', icon: Plus },
        { href: '/settings/helpdesk', label: 'Help Desk Settings', page: 'helpdesk', icon: Settings, tone: 'neutral' },
      ],
    },
  ],

  /*
   * The tabs of /tasks, as rows. Projects & Statuses is gated on `tasks` and
   * not on `settings`: a project's coordinator — very often a teacher with no
   * Settings key — manages their own project's team there.
   */
  '/tasks': [
    {
      title: 'Task Board',
      links: [
        { href: '/tasks', label: 'Task Dashboard', page: 'tasks', icon: LayoutDashboard, exact: true },
        { href: '/tasks?tab=mine', label: 'My Tasks', page: 'tasks', icon: UserCheck },
        { href: '/tasks?tab=assigned', label: 'Assigned by Me', page: 'tasks', icon: Send },
        { href: '/tasks?tab=all', label: 'All Tasks', page: 'tasks', icon: ListTree },
        { href: '/tasks/new', label: 'New Task', page: 'tasks', icon: Plus },
        { href: '/settings/tasks', label: 'Projects & Statuses', page: 'tasks', icon: Settings, tone: 'neutral' },
      ],
    },
  ],

  '/front-office': [
    {
      title: 'Front Office',
      links: [
        { href: '/front-office', label: 'Front Office Dashboard', page: 'front_office', icon: LayoutDashboard, exact: true },
        { href: '/front-office/visitors', label: 'Visitor Entry', page: 'front_office', icon: Users },
        { href: '/front-office/gate-pass', label: 'Gate Pass', page: 'front_office', icon: Ticket },
        { href: '/front-office/enquiries', label: 'Walk-in Enquiries', page: 'front_office', icon: MessageCircle },
        { href: '/front-office/blacklist', label: 'Blacklist', page: 'front_office', icon: ShieldBan, tone: 'destructive' },
        { href: '/front-office/reports', label: 'Front Office Reports', page: 'front_office', icon: BarChart3, tone: 'info' },
      ],
    },
  ],

  '/library': [
    {
      title: 'Library',
      links: [
        { href: '/library/dashboard', label: 'Library Dashboard', page: 'library', icon: LayoutDashboard, exact: true },
        { href: '/library/books', label: 'Book Catalogue', page: 'library', icon: BookOpen },
        { href: '/library/books/new', label: 'Add Book', page: 'library', icon: Plus },
        { href: '/library/members', label: 'Members', page: 'library', icon: Users },
        { href: '/library/members/new', label: 'Add Member', page: 'library', icon: UserPlus },
        { href: '/library/circulation', label: 'Issue & Return Desk', page: 'library', icon: ArrowLeftRight },
        { href: '/library/circulation/issue', label: 'Issue Book', page: 'library', icon: BookOpenCheck },
        { href: '/library/circulation/return', label: 'Return Book', page: 'library', icon: Undo2 },
        { href: '/library/reservations', label: 'Reservations', page: 'library', icon: Bookmark },
        { href: '/library/overdue', label: 'Overdue Books', page: 'library', icon: AlarmClock, tone: 'warning' },
        { href: '/library/fines', label: 'Fine Collection', page: 'library', icon: Coins, tone: 'warning' },
        { href: '/library/lost-damaged', label: 'Lost / Damaged Books', page: 'library', icon: FileWarning, tone: 'destructive' },
        { href: '/library/transfers', label: 'Transfer Book Copies', page: 'library', icon: Repeat },
        { href: '/library/stock', label: 'Book Stock', page: 'library', icon: Warehouse },
        { href: '/library/stock-verification', label: 'Stock Verification', page: 'library', icon: ClipboardCheck },
        { href: '/library/transactions', label: 'Transaction History', page: 'library', icon: History, tone: 'info' },
        { href: '/library/reports', label: 'Library Reports', page: 'library', icon: BarChart3, tone: 'info' },
        { href: '/library/analytics', label: 'Analytics', page: 'library', icon: TrendingUp, tone: 'info' },
        { href: '/library/barcodes', label: 'Barcode / QR Labels', page: 'library', icon: QrCode },
        { href: '/library/digital', label: 'E-Books & Digital', page: 'library', icon: Laptop },
        { href: '/library/purchase-requests', label: 'Purchase Requests', page: 'library', icon: ClipboardList },
        { href: '/library/purchase-orders', label: 'Purchase Orders', page: 'library', icon: FileText },
        { href: '/settings/library', label: 'Library Settings', page: 'library', icon: Settings, tone: 'neutral' },
      ],
    },
  ],

  /*
    Attendance, in the order the work happens.

    The group used to be five headings of one or two rows each — Overview,
    Daily marking, Students, Staff, Setup & reports — which is a table of
    contents for a module, not a menu. Every heading a reader passes is a
    decision they have to make before they can look for the row they came for,
    and with one row underneath it the heading has told them nothing they could
    not see. So: two headings. The five things a person opens this module to do,
    and underneath, the things they read or set up afterwards.

    The order is the day: look at it, mark it, check what the terminals
    recorded, mark the ones the terminals missed by face, and load a month that
    was taken on paper.
  */
  '/attendance': [
    {
      title: 'Attendance',
      links: [
        { href: '/attendance/dashboard', label: 'Attendance Dashboard', page: 'attendance', icon: LayoutDashboard },
        // One screen, two registers — it marks the staffroom as well as the
        // classroom, and the person doing both is very often the same person on
        // the same morning. The staff tab inside it is gated on `staff`, so a
        // class teacher sees only the children's half.
        { href: '/attendance', label: 'Mark Attendance', page: 'attendance', icon: CalendarCheck, exact: true },
        // Gated on `staff`, not `attendance`: when a teacher arrived is a staff
        // record, and the class teacher who marks the children's register has
        // no business reading the staffroom's arrival times. This is the
        // record — punches, spans and the month — where /attendance is the act.
        { href: '/attendance/staff', label: 'Staff Punch Report', page: 'staff', icon: Fingerprint },
        // Gated on `staff` like the report it explains: the shift is what turns
        // a punch into "on time" or "40 minutes late", so somebody reading the
        // one wants a door to the other.
        { href: '/settings/staff-shifts', label: 'Staff Shifts', page: 'staff', icon: Clock },
        { href: '/attendance/faces', label: 'Face Attendance', page: 'attendance', icon: ScanFace },
        { href: '/attendance/bulk-upload', label: 'Bulk Upload Attendance', page: 'attendance', icon: UploadCloud },
      ],
    },
    {
      // What is read afterwards and what is set up once. The children's monthly
      // register belongs here rather than beside the daily marking: it is the
      // sheet a school files and a board asks for, which is the same act as
      // running a report and not the same act as marking a morning.
      title: 'Reports & setup',
      links: [
        { href: '/attendance/reports/register', label: 'Monthly Register', page: 'attendance', icon: Table2, tone: 'info' },
        { href: '/attendance/reports', label: 'Attendance Reports', page: 'attendance', icon: BarChart3, tone: 'info' },
        { href: '/attendance/devices', label: 'Biometric Platforms', page: 'attendance', icon: ScanLine },
        // The face kiosk (0646): set up once per gate, like the terminals above
        // it, and read afterwards — its scan log is a record, not an act.
        { href: '/attendance/faces/kiosks', label: 'Face Kiosks', page: 'attendance', icon: Monitor },
      ],
    },
  ],

  '/payroll': [
    {
      title: 'Payroll',
      links: [
        { href: '/payroll/dashboard', label: 'Payroll Dashboard', page: 'payroll', icon: LayoutDashboard },
        { href: '/payroll', label: 'Monthly Payroll Runs', page: 'payroll', icon: Banknote, exact: true },
        { href: '/payroll/structures', label: 'Salary Structures', page: 'payroll', icon: IndianRupee },
        { href: '/payroll/loans', label: 'Loans & Advances', page: 'payroll', icon: HandCoins },
        { href: '/payroll/settlements', label: 'Full & Final Settlement', page: 'payroll', icon: FileCheck, tone: 'warning' },
        // `self`, because `my_payslips()` is the authorisation: no staff
        // argument exists, so the page can only ever show the reader their own
        // months. The clerk reading this menu has payslips too, and the row
        // means they are not hunting through the register for their own.
        // The key stays for the screen manifest; it is not what opens the page.
        { href: '/payroll/my', label: 'My Payslips', page: 'payroll', icon: Banknote, self: true, exact: true },
        { href: '/settings/payroll/components', label: 'Salary Components', page: 'payroll', icon: Sliders, tone: 'neutral' },
      ],
    },
  ],

  /**
   * The module's own rail is two rows, because the module is one page.
   *
   * The six screens this used to list are the tab strip on that page, which is
   * where a reader can see all six at once and where the class scope survives a
   * move between them. Repeating them here would be a second, worse copy of a
   * control the page already carries — and one that silently dropped the scope
   * every time it was used.
   */
  '/health': [
    {
      title: 'Health & Medical',
      links: [
        {
          href: '/health',
          label: 'Health Workspace',
          page: 'health',
          exact: true,
          match: ['/health/incidents'],
        },
        // The one row the workspace does not answer: the health facts live on
        // the child's own file, and that is where they are edited.
        { href: '/students?from=health', label: 'Student Health Files', page: 'health', icon: Stethoscope },
      ],
    },
  ],

  '/staff': [
    {
      title: 'Staff',
      links: [
        // First row, as in the Admission and Students menus — see the note
        // there. Gated on 'staff', which is what the guide's own route requires.
        { href: '/settings/staff-setup/guide', label: 'Guided Setup', page: 'staff', icon: Wand2, tone: 'neutral' },
        { href: '/staff/dashboard', label: 'Staff Dashboard', page: 'staff', icon: LayoutDashboard },
        // Adding somebody is an action the directory owns — it has the button
        // in its header and another in its empty state — not a place of its
        // own. `/staff/new` still answers; it is reached from the list you were
        // going to land on anyway.
        { href: '/staff', label: 'Staff Directory', page: 'staff', icon: Users, exact: true },
        { href: '/staff/remarks', label: 'Staff Remarks', page: 'staff', icon: MessageSquareText },
        { href: '/staff/reports', label: 'Staff Reports', page: 'staff', icon: BarChart3, tone: 'info' },
        { href: '/staff/letters', label: 'Letters & Certificates', page: 'staff', icon: FileSignature },
        { href: '/staff/id-cards', label: 'Identity Cards', page: 'staff', icon: IdCard },
        { href: '/staff/exits', label: 'Exits & Relieving', page: 'staff', icon: LogOut, tone: 'destructive' },
        // Applying, and reading a balance, are tabs of the leave workspace
        // rather than addresses of their own — three rail entries for one
        // sitting's work is a menu the reader has to learn first. Approvals
        // keeps its entry: it is a different person's job, not a third view of
        // the same request.
        // `exact`, because the tabs are query parameters and the pathname never
        // changes: without it `/staff/leave/approvals` would light both rows.
        // `self`, for the same reason Approvals below has it, one step earlier
        // in the story: the route stopped requiring the key on 2026-11-23 and
        // takes `requireTenant()` now, because APPLYING for your own leave and
        // reading your own balance are not the HR module. Without the key the
        // page draws `OWN_LEAVE_TABS` and nothing else — see the long note on
        // `/staff/leave/page.tsx` — and `starting_role_grants()` (0482) gives
        // the Teacher role no `leave_management` row, so gating the menu on it
        // left every teacher in every school built from the template with a
        // leave form she could reach only by typing the URL. The key stays: it
        // is what the screen manifest and the quick-links map read, and it is
        // still what decides whether the staffroom's Overview and the whole
        // school's ledger are on the page.
        { href: '/staff/leave', label: 'Staff Leave', page: 'leave_management', icon: CalendarOff, exact: true, self: true },
        // `self`, because the chain decides. A reporting head, a department
        // head or a named `staff` approver (0262) is routed requests while
        // holding no `leave_management` row — `starting_role_grants()` gives
        // the Teacher role none — so gating this row on the key hid the queue
        // from exactly the person it was waiting on, on the one surface that
        // still refused her the route. `/staff/leave` draws its own Approvals
        // button on the real test ("is a step open with my name on it"); the
        // rail cannot ask that, so it draws the row and the page answers.
        // The key stays for the screen manifest and the quick-links map.
        { href: '/staff/leave/approvals', label: 'Leave Approvals', page: 'leave_management', icon: ListChecks, tone: 'warning', self: true },
        { href: '/bulk-upload?entity=staff', label: 'Bulk Upload', page: 'staff', icon: UploadCloud },
        // The Settings group page, not one setting inside it, and gated on
        // 'staff' because that is what the route now requires: it stopped
        // being a tile grid and is the setup workspace itself, whose readiness
        // reads the staff tables RLS scopes to that resource. The same
        // signpost the Student Hub and the Admission desk carry, for the same
        // reason — the desk names the setup it depends on rather than making
        // somebody hunt through Settings for the word 'staff'.
        { href: '/settings/staff', label: 'Staff Settings', page: 'settings', icon: Settings, tone: 'neutral' },
      ],
    },
  ],

  /**
   * ── Why the Fee menu is one flat list of daily work ────────────────────
   * It used to be three groups — Collection, Registers & reports, Allocation —
   * and the third was the problem. Assigning a category, granting a concession
   * and approving a waiver are not things a clerk does at the counter; they are
   * set up once and then argued about in a meeting. Filed beside "Collect Fee"
   * they made a ten-item menu read as sixteen, and the one screen somebody
   * opens forty times a day sat halfway down it.
   *
   * So allocation moved to Settings → Fees, where configuration is looked for,
   * and what is left is a single list in the order the counter works: take the
   * money, read the day, correct the mistakes, chase who has not paid, then the
   * challan round and the day book that closes the till.
   *
   * Two entries the reference product has are absent because the features are
   * not built: RTE Collection and Tally Sync. They are listed as gaps in the
   * delivery document rather than as menu items that lead nowhere.
   */
  '/fees': [
    {
      /*
       * "Fees" under a module already called Fees named nothing. The heading
       * now says which half of the module this is: the work a counter clerk
       * does every day, as opposed to the countersigning below it.
       */
      title: 'Daily Fee Work',
      links: [
        /*
         * First row, above the day's work — the same place admission's,
         * students' and staff's guides sit.
         *
         * It matters more here than on any of those. This module fails
         * SILENTLY when half-configured: break any link in the chain from head
         * to price to category to child and every screen reports ₹0, which is
         * indistinguishable from a school that has collected everything. The
         * one screen written for somebody who does not yet know that chain
         * should not be reachable only through a settings hub of nineteen
         * tiles, which is a place you have to already know the vocabulary to
         * search.
         *
         * Gated on 'fees', which is what the guide's own route requires,
         * rather than on 'settings' like the group row at the foot.
         */
        { href: '/settings/fees/guide', label: 'Guided Setup', page: 'fees', icon: Wand2, tone: 'neutral' },
        { href: '/fees', label: 'Fee Dashboard', page: 'fees', exact: true, icon: LayoutDashboard },
        // "Collect Fees" used to point at /fees/collection, which is the receipt
        // ledger: a list of money already taken. The label promised the one
        // thing the module could not do from here — take a payment from a named
        // child — so the counter now owns the name and the ledger is called
        // what it is.
        { href: '/fees/collect', label: 'Collect Fees', page: 'fees', icon: HandCoins },
        { href: '/fees/reports', label: 'Fee Reports', page: 'fees', icon: BarChart3, tone: 'info' },
        // "Cancel Fee" read as though a fee itself could be called off. What
        // the screen actually works on is one receipt — find it, then either
        // cancel it (the money was never properly received) or refund it.
        { href: '/fees/cancel', label: 'Cancel a Receipt', page: 'fees', icon: Ban, tone: 'destructive' },
        // "Fee Refund Process" named a procedure rather than an errand. The
        // errand is giving money back to a family.
        { href: '/fees/refunds', label: 'Refund to Parent', page: 'fees', icon: Undo2, tone: 'destructive' },
        // Money the school is holding rather than has earned — advances, parked
        // change, and the residue owed to a family who left mid-year (0281).
        // "Fee Wallets" is our word for it; "Advance" is the word a clerk uses
        // when a parent hands over more than the bill.
        { href: '/fees/wallets', label: 'Advance Balance', page: 'fees', icon: Wallet },
        // Not a report — a report is read and closed. This is the screen a
        // clerk works FROM: it lists who has not paid and it sends them the
        // demand, which is why the label names the sending too.
        { href: '/fees/dues', label: 'Unpaid Fees & Reminders', page: 'fees', icon: CircleAlert, tone: 'warning' },
        { href: '/fees/collection', label: 'Fee Receipts', page: 'fees', icon: ReceiptText },
        { href: '/fees/challans/generate', label: 'Create Fee Challan', page: 'fees', icon: Printer },
        // A challan is paid at a bank and the slip comes back; this is where
        // that return is keyed. Hence the bank glyph, and a label that says
        // which direction the paper is travelling.
        { href: '/fees/challans', label: 'Challan Payment Entry', page: 'fees', icon: Landmark },
        { href: '/fees/daybook', label: 'Day Book (Daily Collection)', page: 'fees', icon: ScrollText, tone: 'info' },
        // Paid-fee and fee-due certificates. Both could already be issued from
        // a child's fee card, which is the right place when you are already
        // looking at a family and the wrong place to be sent when the errand IS
        // the certificate — a clerk handed eleven scholarship forms was opening
        // eleven cards. Listed with the counter's work because that is when a
        // parent asks for one.
        { href: '/fees/certificates', label: 'Fee Certificates', page: 'fees', icon: Stamp },
        /*
         * Online money, and whether it reached the bank.
         *
         * Listed with the counter's work rather than with configuration,
         * because reconciling a settlement report is a daily errand for whoever
         * runs the desk — not a thing that is set up once. The sub-pages are
         * reached from the module's own tabs; only the way in is listed here,
         * or the fee menu grows six rows for one job.
         *
         * "Payment Gateway" is the vendor's word. What the clerk is looking for
         * is the money parents paid on their phones.
         */
        { href: '/fees/gateway', label: 'Online Payments', page: 'fees', icon: CreditCard },
      ],
    },
    /**
     * ── Why the approval queues are a section of their own ─────────────────
     * They came back out of Settings, where the concession and waiver queues
     * had been filed with the screens that CREATE a concession or a waiver.
     * That grouping is right for setup and wrong for a decision: an approver is
     * not configuring anything, they are answering "is anybody waiting on me",
     * and the answer was four levels down a settings hub.
     *
     * They are not mixed into the list above either. Everything there is work a
     * clerk does; everything here is work somebody else has to countersign, and
     * a queue sitting between "Collect Fee" and "Day Book" is one a counter
     * clerk opens by mistake and an approver never finds.
     *
     * The hub leads, because the commonest case is that three of the four are
     * empty and the useful screen is the one that says which.
     */
    {
      title: 'Approvals',
      links: [
        // "Fee Approvals" sat above four rows that all said Approve, and read
        // as their heading rather than as a destination. It is the inbox: the
        // one screen that answers "is anything waiting on me at all".
        { href: '/fees/approvals', label: 'Approval Inbox', page: 'fees', icon: ListChecks, tone: 'warning' },
        { href: '/fees/concessions/approve', label: 'Approve Concessions', page: 'fees', icon: Percent, tone: 'warning' },
        { href: '/fees/waivers/approve', label: 'Approve Waivers', page: 'fees', icon: HeartHandshake, tone: 'warning' },
        // The cancellation queue is a panel on the cancel register rather than
        // a screen of its own, so this lands on it by id.
        { href: '/fees/cancel#cancellation-queue', label: 'Approve Cancellations', page: 'fees', icon: Ban, tone: 'destructive' },
        { href: '/fees/refunds?status=pending', label: 'Approve Refunds', page: 'fees', icon: Undo2, tone: 'destructive' },
      ],
    },
  ],

  /**
   * Communication was absent from this map until it had somewhere to go besides
   * its own index — a chevron opening onto one row repeating the module's name
   * is worse than no chevron. The overview is that second destination.
   */
  '/communication': [
    {
      title: 'Communication',
      links: [
        { href: '/communication/dashboard', label: 'Communication Dashboard', page: 'communication', icon: LayoutDashboard },
        { href: '/communication', label: 'Compose & Send', page: 'communication', icon: Send, exact: true },
        { href: '/communication/compose', label: 'New Message', page: 'communication', icon: SquarePen },
        { href: '/communication/templates', label: 'Message Templates', page: 'communication', icon: LayoutTemplate },
        { href: '/communication/whatsapp', label: 'WhatsApp Conversations', page: 'communication', icon: MessageCircle },
        { href: '/communication/alerts', label: 'Automatic Alerts', page: 'communication', icon: BellRing },
        { href: '/communication/forms', label: 'Forms & Surveys', page: 'communication', icon: ClipboardList },
        { href: '/communication/approvals', label: 'Message Approvals', page: 'communication', icon: ListChecks, tone: 'warning' },
        { href: '/communication/reports', label: 'Communication Reports', page: 'communication', icon: BarChart3, tone: 'info' },
        { href: '/settings/communication', label: 'Communication Settings', page: 'settings', icon: Settings, tone: 'neutral' },
      ],
    },
  ],

  /*
   * The Store Room's three desks, over three URL trees.
   *
   * Inventory, Purchases and Transactions were three top-level rows and are
   * three sections here — the same screens, filed under the step of the errand
   * they belong to rather than under the module that happens to serve them. A
   * storekeeper reads down: ask for it, buy it, receive it, pay for it, then
   * count it and issue it.
   *
   * Two rows changed address rather than being carried over. Purchases' menu
   * named /purchases/suppliers and /purchases/invoices, neither of which is a
   * route this app serves — supplier and bill records live under /inventory —
   * so those rows 404'd every time somebody clicked them.
   *
   * Masters (Categories, Items, Stores, Kit Master, …) still have no row here.
   * They live at their old URLs and are reachable from the Inventory
   * dashboard's quick links and from Settings → Inventory.
   */
  '/inventory': [
    {
      title: 'Purchasing',
      links: [
        { href: '/purchases', label: 'Purchase Desk', page: 'inventory', icon: ShoppingCart, exact: true },
        { href: '/inventory/purchase-request', label: 'Purchase Request', page: 'inventory', icon: ClipboardList },
        { href: '/purchases/orders', label: 'Purchase Orders', page: 'inventory', icon: FileText },
        { href: '/purchases/grn', label: 'Goods Received (GRN)', page: 'inventory', icon: PackageCheck },
        { href: '/inventory/bills', label: 'Purchase Invoices', page: 'inventory', icon: ReceiptText },
        { href: '/purchases/payments', label: 'Purchase Payments', page: 'inventory', icon: Banknote },
        { href: '/inventory/suppliers', label: 'Suppliers', page: 'inventory', icon: Truck },
      ],
    },
    {
      title: 'Stock',
      links: [
        { href: '/inventory/dashboard', label: 'Stock Dashboard', page: 'inventory', icon: LayoutDashboard },
        { href: '/inventory/transactions', label: 'Stock Transactions', page: 'inventory', icon: ArrowLeftRight },
        { href: '/inventory/item-transfer', label: 'Item Transfer', page: 'inventory', icon: Repeat },
        { href: '/inventory/adjustments', label: 'Inventory Adjustments', page: 'inventory', icon: Sliders },
        {
          href: '/inventory/fixed-asset-verification',
          label: 'Fixed Asset Verification',
          page: 'inventory',
          icon: ClipboardCheck,
        },
        { href: '/inventory/generate-barcode', label: 'Generate Barcode', page: 'inventory', icon: QrCode },
        { href: '/inventory/reports', label: 'Inventory Reports', page: 'inventory', icon: BarChart3, tone: 'info' },
      ],
    },
    {
      title: 'Issues & Sales',
      links: [
        { href: '/inventory/my-transactions', label: 'My Transactions', page: 'inventory', icon: History, tone: 'info' },
        { href: '/transactions/issue/new', label: 'Issue an Item', page: 'inventory', icon: Package },
        { href: '/transactions/sales-order/new', label: 'New Sales Order', page: 'inventory', icon: Tag },
      ],
    },
  ],
};

export interface SettingsEntry {
  href: string;
  title: string;
  description: string;
  icon: AppIcon;
  page: PageKey;
  tone?: 'primary' | 'success' | 'warning' | 'info' | 'destructive' | 'neutral';
}

export interface SettingsGroup {
  title: string;
  description: string;
  icon: AppIcon;
  /**
   * The colour this section wears on the hub — its header band, its dot in the
   * jump bar, and the tint behind its icon.
   *
   * Set per group rather than cycled by position, so a section keeps its colour
   * when another is added above it. Somebody who has learned that Fees is the
   * amber block should not have to relearn it because Discipline was inserted.
   */
  tone?: SettingsEntry['tone'];
  entries: SettingsEntry[];
  /**
   * The group's own page, at `/settings/<slug>`. The menu carries the module
   * name and this is what it opens; the settings themselves are listed on the
   * page rather than as thirty-four more rows in the sidebar.
   *
   * Slugs may not collide with an existing `/settings/*` route, which is why
   * "Users & Access" is `access` and not `users` — `/settings/users` is a real
   * screen, and a static segment would win the match and shadow this page.
   */
  slug: string;
}

/**
 * A tile's face for each act the school can route to a named approver.
 *
 * Keyed by the act rather than defaulted: adding one to the catalogue should
 * ask which icon it wears, and a fallback shield would answer that question
 * silently and wrongly for every act that is not a student's. The compiler asks
 * instead, at the one moment somebody is already thinking about the new act.
 */
const APPROVAL_TILES: Record<
  ApprovalAction['key'],
  { icon: AppIcon; tone: SettingsEntry['tone'] }
> = {
  student_exit: { icon: Users, tone: 'warning' },
  staff_exit: { icon: BadgeCheck, tone: 'warning' },
  message_send: { icon: Megaphone, tone: 'warning' },
};

/**
 * The settings hub. Mirrors the module → setting card structure of the
 * reference ERP so the mental model carries over for existing users.
 */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    slug: 'school-setup',
    title: 'School Setup',
    description: 'School details, numbering, forms and shared placeholders',
    icon: Building2,
    tone: 'primary',
    entries: [
      {
        href: '/settings/school-profile',
        title: 'School Details',
        description: 'Logo, name, board, address, phone and email',
        icon: School,
        page: 'settings',
        tone: 'primary',
      },
      // One entry, not the three it replaced. Student Fields, Staff Fields and
      // Admission Fields were the same screen listed in three places, which is
      // what made a field asked at enquiry and kept on the student record look
      // like two unrelated questions.
      // Numbering sits in School Setup rather than under the module that issues
      // each number, because the numbers are a property of the school's
      // registers, not of nine unrelated features — and because the day a
      // school opens it sets all of them at once. The four screens that used to
      // hold a piece of this each now point here.
      {
        href: '/settings/numbering',
        title: 'Auto Numbering',
        description: 'Admission, receipt, certificate and every other number this school issues',
        icon: Hash,
        page: 'settings',
        tone: 'info',
      },
      {
        href: '/settings/custom-fields',
        title: 'Extra Fields',
        description: 'Questions the built-in forms do not ask, and which forms ask them',
        icon: Sliders,
        page: 'settings',
        tone: 'neutral',
      },
      // Separate from Custom Fields on purpose. That screen decides what a
      // question *is*; this one decides how a form asks it — which fields
      // appear, under which heading, in what order, and which are mandatory.
      // Built-in fields have no definition to edit, so they only appear here.
      {
        href: '/settings/form-fields',
        title: 'Form Layout',
        description: 'Arrange each form: show, hide, reorder, rename and make fields mandatory',
        icon: LayoutTemplate,
        page: 'settings',
        tone: 'primary',
      },
      /*
        Moved out of Admission, where it had sat since it was built for the
        admission form designer. It never belonged there: a merge variable is
        offered to EVERY design this school prints — letters, receipts,
        certificates, staff letters — and a school looking for "why does the
        address not print on our letterhead" had to think of admissions first.

        0238 made the same correction to the data underneath: the school's own
        tokens were regrouped as School-Setup because they are the fields set up
        once here and reused everywhere. The page now sits where its contents
        say it belongs.

        0242 finished the move: the page, its save path and the table's own
        row-level rules are all governed by `settings` now, so a school-setup
        role can open it and an admissions role has lost nothing.
      */
      {
        href: '/settings/template-variables',
        title: 'Print Placeholders',
        description: 'The placeholders every design can print — school name, address, session',
        icon: Variable,
        page: 'settings',
        tone: 'info',
      },
    ],
  },
  {
    slug: 'academics',
    title: 'Academics',
    description: 'Academic years, classes, terms, subjects and teaching assignments',
    icon: CalendarDays,
    tone: 'info',
    entries: [
      {
        href: '/settings/academic-sessions',
        title: 'Academic Years',
        description: 'Define academic years and pick the active one',
        icon: CalendarDays,
        page: 'academics',
        tone: 'info',
      },
      {
        href: '/settings/classes',
        title: 'Classes & Sections',
        description: 'Classes and sections under the active session',
        icon: LayoutGrid,
        page: 'academics',
        tone: 'warning',
      },
      {
        href: '/settings/terms',
        title: 'Terms & Semesters',
        description: 'Reporting periods, their codes and the classes they cover',
        icon: CalendarRange,
        page: 'academics',
        tone: 'success',
      },
      {
        href: '/settings/subjects',
        title: 'Subjects & Subject Groups',
        description: 'Every subject the school teaches, and the bundles students choose',
        icon: BookOpen,
        page: 'subjects',
        tone: 'info',
      },
      {
        // The mapping tab of the merged Subjects screen. The old
        // `/settings/class-subjects` address still resolves — it redirects
        // here — but the menu points at the real one.
        href: '/settings/subjects?tab=mapping',
        title: 'Subjects per Class',
        description: 'Which class studies what, in what order, and the marks each subject carries',
        icon: ListTree,
        page: 'subjects',
        tone: 'warning',
      },
      {
        href: '/academics/subject-teacher-mapping/class-section',
        title: 'Subject Teachers',
        description: 'Who teaches each subject, and who the class teachers are',
        icon: UserCheck,
        page: 'subjects',
        tone: 'info',
      },
      {
        // The Electives tab of the merged Subjects screen. `/settings/electives`
        // still resolves — it redirects here.
        href: '/settings/subjects?tab=electives',
        title: 'Optional (Elective) Subjects',
        description: 'Which children take each optional subject',
        icon: Shapes,
        page: 'subjects',
        tone: 'info',
      },
    ],
  },
  /*
   * 0627. The statuses a register offers beyond the built-in ones — On Duty,
   * Permission, Medical. Two lists because the two registers answer to two
   * grants: the children's to `attendance`, the staffroom's to `staff`.
   */
  {
    slug: 'attendance',
    title: 'Attendance',
    description: 'The statuses the student and staff registers offer, beyond present and absent',
    icon: ClipboardCheck,
    tone: 'success',
    entries: [
      {
        href: '/settings/attendance/student-statuses',
        title: 'Student Attendance Statuses',
        description: 'Your own statuses for the class register — On Duty, Medical — and what each counts as',
        icon: UserRoundCheck,
        page: 'attendance',
        tone: 'success',
      },
      {
        href: '/settings/attendance/staff-statuses',
        title: 'Staff Attendance Statuses',
        description: 'Your own statuses for the staff register — On Duty, Permission — and what each counts as',
        icon: BadgeCheck,
        page: 'staff',
        tone: 'warning',
      },
    ],
  },
  {
    slug: 'examinations',
    title: 'Examinations',
    description:
      'The shape of the examination year, how marks become grades, and how a result is printed and drawn',
    icon: GraduationCap,
    tone: 'warning',
    /*
     * The five decisions the examination year rests on, in the order a school
     * answers them: shape the year, name the grade bands, state the pass and
     * rank policy, say which design each assessment prints on, and define the
     * pictures its results are read as.
     *
     * Three of them were a folded "Grading setup" section at the bottom of the
     * Examinations menu, which is the wrong place twice over: a collapsed
     * section is invisible, and the two that already lived at `/settings/*`
     * were reachable from two menus under two different headings. The other two
     * were plain rows in that menu, sitting among the steps of the examination
     * year without being steps in it — Exam Structure above "Set Up an
     * Assessment", Result Graphs below the reports. One group on the hub now,
     * named for the module that owns them.
     *
     * `slug` is `examinations`, not `exams`: `/settings/exams` is a real screen
     * — Result Rules, the second tile below — and a static segment would win
     * the route match and shadow this page entirely.
     */
    entries: [
      {
        /*
          The session drawn as a tree rather than as the list at `/exams`: how
          the year is divided, what each node is worth, and what the report card
          calls it. A view, strictly — but one answered once when the year is
          set up and then left alone, which is why it reads as a setting and not
          as a step beside Enter Marks.
        */
        href: '/exams/hierarchy',
        title: 'Exam Structure',
        description: 'How the examination year is divided, and what each part is worth',
        icon: Network,
        page: 'exams',
        tone: 'info',
      },
      {
        /*
          A scale's bands are not on this tile: each scale has its own page
          under `/exams/masters/<id>`, reached from the list, and creating one
          is a button there. The tile names the place, not the act.
        */
        href: '/exams/masters',
        title: 'Grading Scales',
        description: 'The grade bands a mark is read against — A1, B2, Distinction',
        icon: Scale,
        page: 'exams',
        tone: 'warning',
      },
      {
        href: '/settings/exams',
        title: 'Result Rules',
        description: 'Pass marks, rounding and how rank is counted, per class and assessment',
        icon: Sliders,
        page: 'exams',
        tone: 'info',
      },
      {
        /*
          First tile, because it is the one a school needs on day one: every
          other tile says what CAN be configured and only this says what IS,
          and in what order. The module is nine screens and the order is not
          guessable — miss one and the failure arrives weeks later as a blank
          card or a result nobody can release.
        */
        href: '/settings/exam-setup/guide',
        title: 'Setup Guide',
        description: 'Nine steps in order — what is done, what is left, and where each one lives',
        icon: ListChecks,
        page: 'exams',
        tone: 'success',
      },
      {
        /*
          Its own page, not a tab of Result Rules.

          Neither this nor approval is a result rule — one is the sentences a
          teacher picks from, the other is who may touch a mark — and burying
          both behind a tile named for pass marks and rounding is why nobody
          could find either.
        */
        href: '/settings/remark-phrases',
        title: 'Remark Phrases',
        description: 'The sentences teachers pick from, for the whole school or one class',
        icon: MessageSquare,
        page: 'exams',
        tone: 'info',
      },
      {
        href: '/settings/exam-approval',
        title: 'Who Keys and Who Signs',
        description: 'Which teachers may enter marks, and whether a second person approves them',
        icon: ShieldCheck,
        page: 'exams',
        tone: 'success',
      },
      {
        href: '/settings/report-card',
        title: 'Report Card Design',
        description: 'One line per subject, with totals, grade and rank',
        icon: ScrollText,
        page: 'admission_forms',
        tone: 'info',
      },
      {
        /*
          Beside the card it prints on, not inside the designer: what a school
          asks every teacher about a child is a decision it makes once a year,
          and tying it to one design would leave a school printing a holistic
          card for the primary years and a marks card for the seniors unable to
          ask the same questions on both.
        */
        href: '/settings/report-card-comments',
        title: 'Report Card Remarks',
        description: 'The questions teachers answer about a child — “Things I like”',
        icon: MessageSquareText,
        page: 'settings',
        tone: 'info',
      },
      {
        // Per-assessment, where the gallery is per-design. The gap it exists to
        // show — an assessment with no card mapped to it — is invisible on the
        // gallery, which is why this is its own door rather than a tab there.
        href: '/settings/report-card/mapping',
        title: 'Report Card Mapping',
        description: 'Which report card design each assessment prints on',
        icon: LayoutTemplate,
        page: 'exams',
        tone: 'primary',
      },
      {
        /*
          Defined here, READ from Exam Reports (0349) — which is the whole
          reason it is a setting: a graph is configured once and then looked at
          for the rest of the year, so the row it had in the Examinations menu
          was a door almost nobody needed open.
        */
        href: '/exams/graphs',
        title: 'Result Graphs',
        description: 'The charts a result is drawn as, and the classes each one covers',
        icon: ChartLine,
        page: 'exams',
        tone: 'success',
      },
    ],
  },
  {
    slug: 'admission',
    title: 'Admission',
    description: 'How new students apply, what you ask them for, and how they are assessed',
    icon: BookOpenCheck,
    tone: 'success',
    /*
     * Four tiles, in the order a school works through them: configure the
     * process, price the form, then design the two pieces of paper it prints.
     *
     * Guided Setup is not among them. It was the first tile here, and a tile is
     * the wrong shape for it: the one screen written for somebody who does not
     * yet know the vocabulary was reachable only from a hub they would have to
     * already know the vocabulary to search. It is the FIRST ROW of the
     * Admission menu now — where a person meeting the module actually is.
     *
     * There were seven. Age criteria, Admission documents and Evaluation setup
     * are tabs of Admission setup now — three screens that could not tell you
     * whether you were finished because none of them could see the other two.
     * Their routes still resolve and redirect onto the tab that replaced them,
     * so nothing that links to them broke; they are simply not four separate
     * errands any more.
     */
    entries: [
      {
        href: '/settings/admission-setup',
        title: 'Admission Setup',
        description:
          'Steps, open classes, age criteria, documents, entrance exam and the online form',
        icon: ListChecks,
        page: 'admissions',
        tone: 'info',
      },
      {
        href: '/settings/application-fees',
        title: 'Application Form Fee',
        description: 'What a class costs to apply for, session by session',
        icon: IndianRupee,
        page: 'admission_fees',
        tone: 'success',
      },
      {
        href: '/settings/admission-forms',
        title: 'Application Form Design',
        description: 'Design the printable application form and map it class-wise',
        icon: FileEdit,
        page: 'admission_forms',
        tone: 'primary',
      },
      {
        href: '/settings/admission-receipts',
        title: 'Application Fee Receipt',
        description: 'Design the receipt the counter prints when a form fee is paid',
        icon: Receipt,
        page: 'admission_fees',
        tone: 'warning',
      },
    ],
  },
  {
    slug: 'students',
    title: 'Students',
    description:
      'Where a child is filed, what the record asks, the paperwork you keep and what you print',
    icon: Users,
    tone: 'info',
    entries: [
      {
        // First, and the only tile here that is not one setting: it is the
        // seven of them in the order a school answers them, with a line each
        // saying where this school stands. The same relationship Admission
        // Setup has to the Admission group.
        href: '/settings/student-setup',
        title: 'Student Setup',
        description:
          'Where a child is filed, what the record asks, what you print, and how a child leaves',
        icon: ListChecks,
        page: 'students',
        tone: 'info',
      },
      {
        // Beside the admission checklist in spirit, filed here in fact: this
        // one is maintained under `students` by the clerk who chases the
        // paperwork, which is the whole reason 0253 gave it its own list.
        href: '/settings/student-documents',
        title: 'Required Documents',
        description: 'The paperwork a child’s file must hold once they are on the roll',
        icon: FileCheck,
        page: 'students',
        tone: 'warning',
      },
      {
        href: '/settings/id-card',
        title: 'Student ID Card',
        description: 'One card at 54×86mm; printing lays a sheet of them',
        icon: IdCard,
        page: 'admission_forms',
        tone: 'info',
      },
      {
        href: '/settings/letter-templates',
        title: 'Student Letters',
        description: 'Design bonafide and other student letters',
        icon: FileBadge,
        page: 'student_letters',
        tone: 'primary',
      },
      {
        // Its own card rather than one of the letters. A TC carries a number,
        // takes a child off the roll and states whether the fees were cleared —
        // it is a process with a document, not a document.
        href: '/settings/transfer-certificate',
        title: 'Transfer Certificate (TC)',
        description: 'The document a child cannot enrol elsewhere without',
        icon: FileSignature,
        page: 'admission_forms',
        tone: 'warning',
      },
      {
        href: '/settings/student-exits',
        title: 'Student Exit Approval',
        description: 'Whether an exit needs approving before a TC can be issued',
        icon: LogOut,
        page: 'students',
        tone: 'warning',
      },
      {
        href: '/settings/houses',
        title: 'Student Houses',
        description: 'The houses students are sorted into for sports and competition',
        icon: Trophy,
        page: 'academics',
        tone: 'primary',
      },
    ],
  },
  {
    slug: 'discipline',
    title: 'Discipline',
    description: 'Incident categories, escalation rules and notifications',
    icon: Gavel,
    tone: 'destructive',
    entries: [
      {
        href: '/settings/discipline',
        title: 'Discipline Rules',
        description: 'Auto-escalation rules and the default Principal-review role',
        icon: Gavel,
        page: 'discipline',
        tone: 'destructive',
      },
      {
        href: '/settings/discipline/incident-types',
        title: 'Incident Categories',
        description: 'The category list incident reports choose from',
        icon: ClipboardList,
        page: 'discipline',
        tone: 'warning',
      },
    ],
  },
  {
    slug: 'staff',
    title: 'Staff',
    description:
      'How the staffroom is divided, who signs off whose leave, and what an employee is handed on paper',
    icon: BadgeCheck,
    tone: 'warning',
    entries: [
      {
        // First, and the only tile here that is not one setting: it is the
        // eight of them in the order a school answers them, with a line each
        // saying where this school stands — see the note on the Students group.
        href: '/settings/staff-setup',
        title: 'Staff Setup',
        description:
          'How the staffroom is divided, who signs off whose leave, and what an employee is handed',
        icon: ListChecks,
        page: 'staff',
        tone: 'info',
      },
      {
        href: '/settings/departments',
        title: 'Departments & Job Titles',
        description: 'Manage departments and their designations',
        icon: Briefcase,
        page: 'departments',
        tone: 'info',
      },
      // Both of these were reachable only from a hand-written card block
      // bolted under the Staff group's grid — outside `entries`, so outside the
      // permission filter every other tile goes through, and invisible to
      // anything that reads this array to find out what a group contains.
      {
        href: '/settings/staff-group',
        title: 'Staff Groups',
        description: 'Named sets of employees, and who is in each',
        icon: UsersRound,
        page: 'staff',
        tone: 'warning',
      },
      // `staff.reporting_head_id` has been written by exactly one screen since
      // 0092 — the employee's own edit form, one person and one full-form save
      // at a time — while leave approval routes to it first whenever a policy
      // asks for the reporting head. A school that has never filled it in has
      // an approval chain starting nowhere, so the mapping gets an address of
      // its own, next to the departments the bulk routes lean on.
      {
        href: '/settings/staff-reporting-manager',
        title: 'Reporting Managers',
        description: 'Who reports to whom — a department, a selection, or one person at a time',
        icon: Network,
        page: 'staff',
        tone: 'info',
      },
      // The leave engine's configuration (0160-0162, 0262-0263). One ADDRESS
      // rather than four, with the tab in the URL: a school sets the whole of
      // it up in one sitting and the pieces only make sense together — a quota
      // belongs to a type under a policy, and none of the three is legible on
      // its own — but the assignment roster and the calendar's year of
      // requests are too expensive to render for somebody editing a type, so
      // each tab is a separate server render behind the same link.
      {
        href: '/settings/leave',
        title: 'Leave Rules & Policies',
        description:
          'Leave types and their rules, policies and approval chains, who is on which policy, and the leave calendar',
        icon: Palmtree,
        page: 'leave_management',
        tone: 'primary',
      },
      // Both of these existed and neither was listed: the only way to reach
      // them was from inside the staff module, which is the one place a person
      // looking for a *setting* does not go. A school that has not yet printed
      // a staff letter has no link to follow, and the design screen behind it
      // may as well not exist. Filed here, beside the children's equivalents in
      // the Students group.
      {
        href: '/settings/staff-id-card',
        title: 'Staff ID Card',
        description: 'One card at 54×86mm; printing lays a sheet of them',
        icon: IdCard,
        page: 'staff',
        tone: 'info',
      },
      {
        href: '/settings/staff-letters',
        title: 'Staff Letters & Certificates',
        description: 'Experience, salary and relieving certificates',
        icon: FileBadge,
        page: 'staff',
        tone: 'primary',
      },
      {
        href: '/settings/staff-remark',
        title: 'Staff Remark Categories',
        description: 'Define categories for staff conduct remarks',
        icon: List,
        page: 'staff',
        tone: 'success',
      },
    ],
  },
  {
    slug: 'fees',
    title: 'Fees',
    description:
      'Fee heads, what each class pays, who is charged what, and the bank details',
    icon: Banknote,
    tone: 'warning',
    // A card per screen, not the one card that used to stand for all of them.
    // That card led to /fees, which is the collection desk — so the only way to
    // reach a fee *setting* was to land there and find the right tab. Settings
    // is where configuration is looked for, so this is where it is listed.
    entries: [
      {
        href: '/fees/types',
        title: 'Fee Heads',
        description: 'The heads a fee can be charged under',
        icon: Tags,
        page: 'fees',
        tone: 'success',
      },
      {
        href: '/fees/structures',
        title: 'Class Fee Structure',
        description: 'What each class pays, and when each instalment falls due',
        icon: IndianRupee,
        page: 'fees',
        tone: 'primary',
      },
      {
        href: '/fees/schedules',
        title: 'Instalment Plans',
        description: 'Instalment plans — when each part falls due, and what it covers',
        icon: CalendarClock,
        page: 'fees',
        tone: 'primary',
      },
      {
        href: '/fees/categories',
        title: 'Fee Categories',
        description: 'Groups a student belongs to for fee purposes',
        icon: Layers,
        page: 'fees',
        tone: 'info',
      },
      {
        href: '/fees/concessions',
        title: 'Concession Types',
        description: 'Waivers and discounts, and who qualifies for them',
        icon: BadgePercent,
        page: 'fees',
        tone: 'warning',
      },
      {
        href: '/fees/fines',
        title: 'Late Fee Fines',
        description: 'What a late payment costs, and after how long',
        icon: AlarmClock,
        page: 'fees',
        tone: 'destructive',
      },
      {
        href: '/fees/banking',
        title: 'Bank Accounts & Routing',
        description: 'Accounts collections are deposited into, and which fees reach each',
        icon: Landmark,
        page: 'fees',
        tone: 'neutral',
      },
      {
        href: '/settings/fee-tax',
        title: 'Tax on Fees',
        description: 'The rate charged on a fee, and the heads that are exempt from it',
        icon: Percent,
        page: 'fees',
        tone: 'warning',
      },
      // ── Allocation ───────────────────────────────────────────────────────
      // These five came out of the Fees menu, where they sat under a heading
      // called "Allocation" beside the counter's own screens. Deciding that a
      // family pays less is not counter work: it is done once, by somebody
      // else, and then approved by a third person. It belongs where the rest
      // of the fee setup is, which is here.
      //
      // The two "Assign" cards are deliberately named apart from the "Fee
      // Categories" and "Concessions" cards above them — those define what a
      // category or a concession IS, these put a named child on one.
      //
      // The approval queues came here with them and went back: deciding is not
      // configuring. They are under Fees → Approvals, with the refund and
      // cancellation queues they are actually worked alongside.
      {
        href: '/fees/categories/assign',
        title: 'Assign Fee Category to Students',
        description: 'Which category each student is charged under',
        icon: UserRoundCheck,
        page: 'fees',
        tone: 'info',
      },
      {
        href: '/fees/concessions/assign',
        title: 'Assign Concession to Students',
        description: 'Grant a discount to a named student, and on which heads',
        icon: HeartHandshake,
        page: 'fees',
        tone: 'warning',
      },
      {
        href: '/fees/waivers',
        title: 'Fee Write-offs',
        description: 'Amounts written off against a bill, and the reason each was',
        icon: FileMinus2,
        page: 'fees',
        tone: 'primary',
      },
    ],
  },
  /**
   * Approvals stands on its own, next to Users & Access rather than inside a
   * module.
   *
   * It used to be a tile under Students, which is where it was written and not
   * where it belongs: the same screen already routes a member of staff leaving,
   * and the next act to be guarded — a refund, a written-off concession — will
   * not be a student's either. A cross-module question filed under one module
   * is how somebody ends up hunting for "who approves a resignation" under
   * Students, and giving up before they reach it.
   *
   * It sits beside Users & Access because they answer the two halves of the
   * same question: that one says who MAY act, this one says who is EXPECTED to.
   *
   * ── The slug collides with a real route, deliberately ─────────────────────
   * Every other group's slug must avoid `/settings/*`, because a static segment
   * would shadow the group view. Here the collision IS the page:
   * `/settings/approvals` is the screen itself, so there is no group view to
   * shadow, and the menu row, the hub heading and every tile lead to the one
   * place the question is answered.
   */
  {
    slug: 'communication',
    title: 'Communication',
    description: 'Sender settings, channel policy and chat moderation',
    icon: Megaphone,
    tone: 'warning',
    entries: COMMUNICATION_SETTINGS.flatMap((section) =>
      section.entries.flatMap((entry) => entry.href ? [{ ...entry, href: entry.href }] : []),
    ),
  },
  {
    slug: 'approvals',
    title: 'Approvals',
    description: 'Who signs off what, across every part of the school',
    icon: Stamp,
    tone: 'destructive',
    // The tiles are the acts, not one tile named after the group. Somebody
    // arrives asking "who approves a resignation", not "where are approvals" —
    // so the hub's search finds it under the act's own name, and the tile opens
    // the screen at that act's card. Built from the catalogue, so an act that
    // the database starts enforcing appears here without a second edit.
    entries: [
      ...APPROVAL_ACTIONS.map((action): SettingsEntry => ({
        href: `/settings/approvals#${action.key}`,
        title: action.title,
        description: action.summary,
        icon: APPROVAL_TILES[action.key].icon,
        // The grant that opens the screen, not the grant that may approve the
        // act. A tile gated on `staff` would offer a page that then refuses.
        page: 'settings',
        tone: APPROVAL_TILES[action.key].tone,
      })),
      /*
        The three module areas the hub gathered.

        Tiles rather than one row named "Approvals", for exactly the reason the
        acts are tiles: somebody arrives asking "who approves a refund", and the
        hub's search matches the words in front of them. Before this, those
        words appeared on a tile called Fee Collection Settings, which is not a
        screen anybody opens looking for an approval rule.

        Gated on `settings` like the acts above — that is the grant that opens
        the screen. The TAB then checks the module's own grant, which is the
        honest place for it: a reader without it is shown three tabs, not a
        fourth that refuses to save.
      */
      {
        href: '/settings/approvals?tab=fees',
        title: 'Money Approvals',
        description: 'Who countersigns a discount, a write-off, a refund or a cancelled receipt',
        icon: IndianRupee,
        page: 'settings',
        tone: 'warning',
      },
      {
        href: '/settings/approvals?tab=messages',
        title: 'Message Approval',
        description: 'Whether a campaign is read before it leaves the building',
        icon: Megaphone,
        page: 'settings',
        tone: 'warning',
      },
      {
        href: '/settings/approvals?tab=leave',
        title: 'Leave Approvals',
        description: 'The chain a staff leave request climbs, per policy',
        icon: CalendarRange,
        page: 'settings',
        tone: 'warning',
      },
    ],
  },
  {
    slug: 'inventory',
    title: 'Inventory',
    description: 'Items, stores, kits, and how you buy and receive stock',
    icon: Package,
    tone: 'neutral',
    // One entry, pointing at the group's own page rather than at individual
    // master screens. Every other group's entries live at URLs the module
    // itself never uses, so `ownedBySettings` (app-sidebar.tsx) can claim them
    // for the Settings rail without a fight. Inventory's masters are the one
    // case where the settings shortcut and the module's day-to-day desk are
    // the *same* screen (/inventory/categories, /inventory/stores, …) — listing
    // them here too would make opening Categories from the Inventory sidebar
    // light up "Settings" instead. /settings/inventory itself has no such
    // double life, so it is the only entry.
    entries: [
      {
        href: '/settings/inventory',
        title: 'Store & Item Setup',
        description: 'Items, stores, how you buy stock, and what prints on the paperwork',
        icon: Warehouse,
        page: 'inventory',
        tone: 'primary',
      },
    ],
  },
  {
    slug: 'library',
    title: 'Library',
    description: 'Members, the catalogue, borrowing rules and fines',
    icon: BookMarked,
    tone: 'success',
    // Ten cards, one per master this increment ships (L1 of the delivery
    // plan — docs/architecture/20-library-module.md). Subjects is a link back
    // into the existing Academics screen rather than a card of its own: the
    // school's subject list already lives at /settings/subjects and a book's
    // subject mapping (L2) reads it directly, so duplicating it here would be
    // the same list filed in two places.
    entries: [
      {
        href: '/settings/library/libraries',
        title: 'Library Branches',
        description:
          'Every library this school runs — name, code, librarian, working days and hours',
        icon: Library,
        page: 'library',
        tone: 'primary',
      },
      {
        href: '/settings/library/membership-types',
        title: 'Member Types & Limits',
        description: 'Book limits, loan period and renewal rules per member category',
        icon: UsersRound,
        page: 'library',
        tone: 'success',
      },
      {
        href: '/settings/library/categories',
        title: 'Book Categories',
        description: 'Academic, Story, Reference, Fiction, Science and their subcategories',
        icon: Layers,
        page: 'library',
        tone: 'info',
      },
      {
        href: '/settings/library/book-types',
        title: 'Book Types',
        description: 'Textbook, Reference, Story, Magazine, Journal and the rest',
        icon: Bookmark,
        page: 'library',
        tone: 'warning',
      },
      {
        href: '/settings/library/authors',
        title: 'Book Authors',
        description: 'Author names, biography and nationality',
        icon: PenLine,
        page: 'library',
        tone: 'primary',
      },
      {
        href: '/settings/library/publishers',
        title: 'Book Publishers',
        description: 'Publisher contact details, city, state and country',
        icon: Building2,
        page: 'library',
        tone: 'neutral',
      },
      {
        href: '/settings/library/languages',
        title: 'Book Languages',
        description: 'The languages a book can be catalogued in',
        icon: Languages,
        page: 'library',
        tone: 'info',
      },
      {
        href: '/settings/library/locations',
        title: 'Shelf Locations',
        description: 'Building, floor, room, rack, shelf and bin, one tree per library',
        icon: MapPin,
        page: 'library',
        tone: 'warning',
      },
      {
        href: '/settings/library/fine-settings',
        title: 'Late Return Fines',
        description: 'Grace period, per-day rate, and lost/damaged book charges',
        icon: AlarmClock,
        page: 'library',
        tone: 'destructive',
      },
      {
        href: '/settings/library/issue-rules',
        title: 'Book Issue Rules',
        description: 'The school-wide defaults a membership type falls back to',
        icon: ClipboardList,
        page: 'library',
        tone: 'primary',
      },
      {
        href: '/settings/library/barcode-settings',
        title: 'Book Barcode Labels',
        description: 'Label format, size and what prints on each copy label',
        icon: ScanLine,
        page: 'library',
        tone: 'neutral',
      },
      {
        href: '/settings/library/notifications',
        title: 'Library Reminders',
        description: 'Which reminders the scheduled dispatch sends, and over which channels',
        icon: BellRing,
        page: 'library',
        tone: 'info',
      },
    ],
  },
  /*
   * Front Office is deliberately absent from this hub.
   *
   * It was six tiles — General, Gate Pass, Visitor Management, Blacklist,
   * Enquiries, Notifications — and none of the six screens was ever built:
   * every one of them opened /settings/front-office/*, which no route file
   * serves, so all six 404'd. The group's own heading linked to
   * /settings/front-office, which 404'd too, making it the only section on this
   * page where every single door was shut.
   *
   * A tile that leads nowhere is worse than a missing tile: it teaches somebody
   * that the setting exists and that they failed to find it. So the group is
   * gone until the screens exist, at which point it comes back as it was — the
   * six titles and descriptions are in the history of this file, one revert
   * away. The module's own desks (/front-office/*) are unaffected and are
   * reached from the sidebar, which is where they always were.
   */
  {
    slug: 'access',
    title: 'Users & Access',
    description: 'Roles, what each role may do, and who can sign in',
    icon: ShieldCheck,
    tone: 'destructive',
    entries: [
      {
        // First, because it is the tile for somebody who does not yet know that
        // roles come before logins, or that a family account is keyed on a
        // mobile number rather than on a child. Everything it walks can also be
        // reached directly below — this is the order, not another screen.
        href: '/settings/accounts/guide',
        title: 'Login Setup Wizard',
        description: 'Set signing in up step by step — roles, staff logins, then the families',
        icon: Wand2,
        page: 'accounts',
        tone: 'primary',
      },
      {
        href: '/settings/roles',
        title: 'Roles & Permissions',
        description: 'Create roles and set page-level view/edit access',
        icon: ShieldCheck,
        page: 'roles',
        tone: 'destructive',
      },
      {
        href: '/settings/role-assignment',
        title: 'Role Assignment',
        description: 'Give staff one or more roles, or custom access; parents keep the default role',
        icon: UserCog,
        page: 'roles',
        tone: 'destructive',
      },
      /*
        One tile for every login (2026-12-03). "Create Logins", "Parent App
        Logins" and "User Accounts" were three tiles onto two pages that a
        school had to learn apart; they are the Staff and Parents tabs of this
        one page now, and /settings/users redirects into it.
      */
      {
        href: '/settings/accounts',
        title: 'User Accounts',
        description:
          'Staff and parent logins, passwords, OTP and SMS/email/app sending, and login on/off',
        icon: KeyRound,
        page: 'accounts',
        tone: 'warning',
      },
      {
        href: '/settings/security',
        title: 'My Login Security',
        description: 'Your signed-in devices and recent sign-in attempts',
        icon: Fingerprint,
        // Everyone may review their own sessions; the page itself needs no grant.
        page: 'settings',
        tone: 'neutral',
      },
    ],
  },
  {
    slug: 'organisation',
    title: 'Organisation',
    description: 'School-wide preferences, connected services and record keeping',
    icon: Globe,
    tone: 'neutral',
    entries: [
      {
        href: '/settings/localisation',
        title: 'Language, Currency & Modules',
        description: 'Timezone, language, currency, week start and module switches',
        icon: Languages,
        page: 'settings',
        tone: 'info',
      },
      {
        href: '/settings/branding',
        title: 'Logo, Colours & Theme',
        description: 'Your crest, brand colours, corner shape and default appearance',
        icon: Palette,
        page: 'settings',
        tone: 'primary',
      },
      /*
       * Integrations and Payment Accounts used to sit here.
       *
       * Both moved to the master panel in 0146 — API credentials are the
       * platform's to hold, not each school's — and both are gone from the
       * tenant app entirely rather than left as pages RLS would refuse. What a
       * school still owns is where its money is POINTED: Fees → Payment
       * routing, under the `fees` grant, which names merchant accounts through
       * `payment_gateway_options` and never sees a secret.
       */
      {
        href: '/settings/audit',
        title: 'Activity Log',
        description: 'Every change, action and sign-in across the school',
        icon: History,
        page: 'audit_logs',
        tone: 'destructive',
      },
      {
        href: '/settings/subscription',
        title: 'Plan & Usage',
        description: 'Your plan, quotas and this month’s consumption',
        icon: Gauge,
        page: 'subscription',
        tone: 'success',
      },
    ],
  },
];

export const MODULE_ICONS = { GraduationCap };
