import {
  BookOpenCheck,
  Bus,
  CalendarCheck,
  ClipboardCheck,
  Gavel,
  GraduationCap,
  HeartPulse,
  IdCard,
  IndianRupee,
  Library,
  Megaphone,
  Package,
  Banknote,
  type AppIcon,
} from '@/components/icon-set';

import type { PageKey } from '@/lib/auth/permissions';
import type { SchoolFeatures } from '@/types/database';

/**
 * The modules a school may switch off, and the destinations each one owns.
 *
 * ── Why the catalogue carries `pages` ──────────────────────────────────────
 * The switches on `/settings/localisation` said "switching a module off hides
 * it from the sidebar for everyone", and nothing read the column they wrote to.
 * Seven switches, saved, audited, and inert — a school could turn Transport off
 * and watch the Transport menu stay exactly where it was.
 *
 * The missing piece was never the write; it was that a module key and a menu
 * entry had no relationship. `pages` is that relationship, stated once, and it
 * is what `hiddenPages()` below hands to the shell. Every navigation surface —
 * the rail, the dock, the header's grid, the module flyouts, the settings
 * index — resolves what it may draw through `canView`, so one list covers all
 * of them rather than five filters that drift.
 *
 * ── Why some modules are not here ──────────────────────────────────────────
 * Dashboard, Students, Staff, Academics and Settings have no switch. A school
 * with no student list is not a configuration, and a school that can switch
 * Settings off cannot switch it back on.
 *
 * ── Adding one ─────────────────────────────────────────────────────────────
 * Add the entry. Absent from `school_settings.features` means enabled, so a new
 * module arrives switched on for every existing tenant rather than silently
 * disappearing from their menus on deploy day.
 *
 * `hostel` used to be on this list and has been dropped: the product has no
 * hostel module, so the switch offered a school control over a thing that did
 * not exist. A stored `hostel: false` is now simply ignored.
 */
export interface ModuleDef {
  /** Stable key in `school_settings.features`. Never rename — tenants store it. */
  key: string;
  label: string;
  description: string;
  icon: AppIcon;
  /** The nav hue this module wears on the settings screen. See `lib/hue.ts`. */
  hue: number;
  /** Every permission page this module owns, including its sub-screens. */
  pages: readonly PageKey[];
}

export const MODULE_CATALOGUE: readonly ModuleDef[] = [
  {
    key: 'admissions',
    label: 'Admissions',
    description: 'Enquiries, applications, the public form and admission fees.',
    icon: BookOpenCheck,
    hue: 255,
    pages: ['admissions', 'admission_fees', 'admission_forms'],
  },
  {
    key: 'fees',
    label: 'Fees',
    description: 'Fee heads, structures, collection, receipts and reports.',
    icon: IndianRupee,
    hue: 78,
    pages: ['fees'],
  },
  {
    key: 'attendance',
    label: 'Attendance',
    description: 'Daily and period registers, and the reports built on them.',
    icon: CalendarCheck,
    hue: 163,
    pages: ['attendance'],
  },
  {
    key: 'exams',
    label: 'Exams & results',
    description: 'Assessments, marks entry, report cards and promotion.',
    icon: GraduationCap,
    hue: 300,
    pages: ['exams', 'promotion'],
  },
  {
    key: 'timetable',
    label: 'Timetable',
    description: 'Periods, the weekly grid and substitutions.',
    icon: ClipboardCheck,
    hue: 200,
    pages: ['timetable'],
  },
  {
    key: 'communication',
    label: 'Communication',
    description: 'Notices, campaigns, alerts and staff–parent chat.',
    icon: Megaphone,
    hue: 25,
    pages: ['communication', 'communication_chat'],
  },
  {
    key: 'transport',
    label: 'Transport',
    description: 'Routes, stops, vehicles, riders and transport fees.',
    icon: Bus,
    hue: 42,
    pages: ['transport'],
  },
  {
    key: 'library',
    label: 'Library',
    description: 'Catalogue, memberships, issue and return.',
    icon: Library,
    hue: 140,
    pages: ['library'],
  },
  {
    key: 'inventory',
    label: 'Inventory & purchases',
    description: 'Stock, indents, purchase orders and vendor transactions.',
    icon: Package,
    hue: 120,
    pages: ['inventory'],
  },
  {
    key: 'payroll',
    label: 'Payroll',
    description: 'Salary structures, pay runs and payslips.',
    icon: Banknote,
    hue: 95,
    pages: ['payroll'],
  },
  {
    key: 'front_office',
    label: 'Front desk',
    description: 'Visitors, calls, enquiries and gate passes.',
    icon: IdCard,
    hue: 230,
    pages: ['front_office'],
  },
  {
    key: 'discipline',
    label: 'Discipline',
    description: 'Incidents, actions and the conduct record.',
    icon: Gavel,
    hue: 15,
    /*
     * Both pages. `discipline_counseling` is a sibling resource (0176 §6), not
     * a child of `discipline`, so it has to be named here too — a school that
     * switches Discipline off would otherwise keep the counselling screen,
     * which is the one screen in the module nobody expects to find open.
     */
    pages: ['discipline', 'discipline_counseling'],
  },
  {
    key: 'health',
    label: 'Health & medical',
    description: 'Clinic visits, medical records and immunisation.',
    icon: HeartPulse,
    hue: 350,
    pages: ['health'],
  },
];

/**
 * Whether the school bought a module (0662). A school set up from the EduOrbiq
 * CRM has `licensed_modules`, the modules on its purchase order; the rest are
 * locked off, and the database holds them off whatever the switches send.
 * NULL — every other school — means every module.
 */
export function isModuleLicensed(licensed: readonly string[] | null | undefined, key: string): boolean {
  return !licensed || licensed.includes(key);
}

/** Whether one module is switched on. Absent from the map means enabled. */
export function isModuleEnabled(features: SchoolFeatures | undefined, key: string): boolean {
  return features?.[key] !== false;
}

/**
 * Every page belonging to a switched-off module.
 *
 * Handed to the shell as a plain array rather than a `Set` because it crosses
 * the server/client boundary into the rail and the dock — and it is a dozen
 * short strings, so membership by scan costs nothing worth naming.
 */
export function hiddenPages(features: SchoolFeatures | undefined): PageKey[] {
  if (!features) return [];
  return MODULE_CATALOGUE.filter((module) => !isModuleEnabled(features, module.key)).flatMap(
    (module) => [...module.pages],
  );
}
