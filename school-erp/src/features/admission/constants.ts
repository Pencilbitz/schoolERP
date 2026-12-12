import type {
  AdmissionEvaluationVerdict,
  AdmissionOutcome,
  AdmissionStage,
  DocumentStatus,
  SiblingMatchSignal,
} from '@/types/database';

/**
 * Admission domain constants, ported from `enquiry.dart`.
 *
 * The pipeline is one-directional: a record only ever moves forward, and a
 * confirmed admission is final. Both rules are also enforced by database
 * triggers — these constants keep the UI honest about them.
 *
 * Four steps since 0234. Registration was the fifth, between application and
 * evaluation, and it went because every record passed through it and none
 * stopped in it: the schools running this take the fee against the application.
 * The order here mirrors `admission_stages()`, which is the enforcing copy —
 * position in that array is what "forward" means.
 */
export const ADMISSION_STAGES = [
  'enquiry',
  'application',
  'evaluation',
  'confirmation',
] as const satisfies readonly AdmissionStage[];

export const ADMISSION_STAGE_LABELS: Record<AdmissionStage, string> = {
  enquiry: 'Enquiry',
  application: 'Application',
  // The step is named for what happens in it. "Evaluation" is a word the
  // product used and the office did not: a school running this step sits a
  // child down with a question paper, and the filters, the dashboard panel and
  // the setup screen all already said "entrance test" around a stage chip that
  // said something else.
  evaluation: 'Entrance exam',
  confirmation: 'Confirmation',
};

export const ADMISSION_STAGE_DESCRIPTIONS: Record<AdmissionStage, string> = {
  enquiry: 'First contact captured — name, class of interest and how they reached you.',
  application: 'Full application form, documents and the application fee.',
  evaluation: 'Entrance exam marks against the class exam setup.',
  confirmation: 'Final decision, then conversion into a student record.',
};

export const ADMISSION_OUTCOMES = [
  'shortlist',
  'waitlist',
  'confirmed',
  'rejected',
] as const satisfies readonly AdmissionOutcome[];

export const ADMISSION_OUTCOME_LABELS: Record<AdmissionOutcome, string> = {
  shortlist: 'Shortlisted',
  waitlist: 'Waitlisted',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
};

/** Outcomes a user may set directly. `confirmed` only ever comes from the
 *  conversion flow, which also creates the student record. */
export const SELECTABLE_OUTCOMES = ['shortlist', 'waitlist', 'rejected'] as const;

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  pending: 'Pending',
  soft_copy: 'Soft copy',
  collected: 'Collected',
};

export const ENQUIRY_SOURCES = [
  'walk-in',
  'referral',
  'website',
  'phone',
  'advertisement',
  'social-media',
  'other',
] as const;

/**
 * How a source is written wherever a person reads one.
 *
 * The column stores the machine spelling — `walk-in`, `social-media` — and the
 * pipeline has always put it through `titleCase` before drawing it, so the desk
 * says "Walk In" and "Social Media". The reports did not: they printed the
 * stored value in a Source column sitting between a Stage and an Outcome that
 * were both taken from label tables, so one screen said "Walk In" and the
 * spreadsheet the same office exported said "walk-in".
 *
 * Here rather than at either call site, because a third reader of this column
 * will otherwise pick whichever of the two it happens to meet first.
 */
export function sourceLabel(source: string | null | undefined): string | null {
  if (!source) return null;
  return source.replace(/[_-]/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export const PAYMENT_MODES = ['cash', 'online', 'cheque', 'card'] as const;

export const GENDERS = ['Male', 'Female', 'Other'] as const;

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;

/**
 * What each starting point is called: on the button that offers it, and on the
 * screen that button opens.
 *
 * Written out per stage rather than composed from `ADMISSION_STAGE_LABELS`,
 * because "New entrance exam" is not what an office calls the thing it is typing
 * in. The record is always a child; the stage only says where the school met
 * them. Held here so the button and the page it leads to cannot end up
 * describing two different acts.
 */
export const ADMISSION_ENTRY_WORDS: Record<
  AdmissionStage,
  { button: string; title: string; description: string; action: string }
> = {
  enquiry: {
    button: 'New enquiry',
    title: 'New admission enquiry',
    description:
      'Enter what you know now. The record can be completed as it moves through the admission stages.',
    action: 'Create enquiry',
  },
  application: {
    button: 'New application',
    title: 'New admission application',
    description:
      'For a completed application handed in at the counter. The record is created at the application stage with its application number, and the application form questions are asked here instead of later.',
    action: 'Create application',
  },
  evaluation: {
    button: 'New candidate',
    title: 'New candidate for the entrance exam',
    description:
      'For a candidate who arrives to sit the entrance exam directly. The record is created at the entrance exam stage, and marks can be entered immediately.',
    action: 'Create candidate',
  },
  confirmation: {
    button: 'Direct admission',
    title: 'New direct admission',
    description:
      'For a child admitted directly, without going through the usual stages. The record is created at the confirmation stage, where the decision is recorded and the student record is created.',
    action: 'Create record',
  },
};

/**
 * Where a record may be created when the school has said nothing.
 *
 * The enquiry, which is where every record began before 0082. Held here rather
 * than written `['enquiry']` at each reader, because "the default starting
 * point" is one decision and three copies of it are three chances to disagree
 * with the database, which holds the same default on the column.
 */
export const DEFAULT_ENTRY_STAGES = ['enquiry'] as const satisfies readonly AdmissionStage[];

/**
 * The stages this school may create a record at, in pipeline order.
 *
 * Mirrors `admission_entry_stages()` from 0082 and 0227: the school's chosen
 * list, intersected with the stages it actually runs — unless direct entry is
 * switched off, in which case the list is not consulted at all and everything
 * starts as an enquiry. A stage that was chosen and later switched off, by
 * either route, is not offered and is not forgotten either, so switching it
 * back on brings the starting point back with it.
 *
 * The absent flag reads as ON: a caller that selected its columns before 0227
 * asks a narrower question than it thinks it does, and answering it with
 * "enquiry only" would be a restriction no school had asked for. The database
 * is the enforcing copy either way; this one exists so the screens can offer
 * the right buttons rather than offer one the server then refuses.
 */
export function entryStagesFor(settings: {
  entry_stages?: AdmissionStage[] | null;
  skipped_stages?: AdmissionStage[] | null;
  direct_entry_enabled?: boolean | null;
} | null | undefined): AdmissionStage[] {
  if (settings?.direct_entry_enabled === false) return [...DEFAULT_ENTRY_STAGES];
  const chosen = settings?.entry_stages?.length
    ? settings.entry_stages
    : [...DEFAULT_ENTRY_STAGES];
  const skipped = settings?.skipped_stages ?? [];
  return ADMISSION_STAGES.filter(
    (stage) => chosen.includes(stage) && !skipped.includes(stage),
  );
}

/**
 * What the matcher recognised, in the words a registrar would use (0228).
 *
 * Read on the pipeline and in the workspace, so the reason a claim is being
 * made is written once. "Same father's name" and "same mobile number" are
 * different kinds of evidence, and a school looking at a wrong match needs to
 * see which one to go and correct.
 */
export const SIBLING_SIGNAL_LABELS: Record<SiblingMatchSignal, string> = {
  mobile: 'same mobile number',
  email: 'same email',
  father: "same father's name",
  mother: "same mother's name",
  parent: "same parent's name",
};

/** "Same mobile number and father's name", from the signals that matched. */
export function describeSiblingMatch(signals: SiblingMatchSignal[]): string {
  const words = signals.map((signal) => SIBLING_SIGNAL_LABELS[signal]).filter(Boolean);
  if (words.length === 0) return 'matched on this family\'s details';
  if (words.length === 1) return words[0];
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * The entrance-test verdict, in words and in a tone (0232).
 *
 * One table, read by the Entrance exam tab and by the admission list, because the
 * whole value of the badge is that the same candidate reads the same way in
 * both places. `not_started` and `in_progress` are muted on purpose: a red
 * badge that turns out to mean "not typed in yet" is a badge nobody reads
 * twice.
 */
export const EVALUATION_VERDICT: Record<
  AdmissionEvaluationVerdict,
  { label: string; short: string; tone: string }
> = {
  not_started: {
    label: 'No marks entered',
    short: 'Not marked',
    tone: 'bg-muted text-muted-foreground',
  },
  in_progress: {
    label: 'Part marked',
    short: 'Part marked',
    tone: 'bg-warning-subtle text-warning-strong',
  },
  pass: { label: 'Passed', short: 'Pass', tone: 'bg-success-subtle text-success-strong' },
  fail: { label: 'Below the bar', short: 'Below bar', tone: 'bg-destructive/10 text-destructive' },
};

/**
 * The class's pass rule, said in one sentence.
 *
 * The rule is two knobs whose COMBINATION is what people misread, so it is
 * always read back joined up rather than as two facts side by side.
 */
export function describePassRule(rule: {
  pass_percent: number | null;
  require_each_subject: boolean;
  total_marks?: number;
}): string {
  const parts: string[] = [];
  if (rule.pass_percent != null) {
    const needed =
      rule.total_marks && rule.total_marks > 0
        ? ` (${Math.ceil((Number(rule.pass_percent) / 100) * rule.total_marks)} of ${rule.total_marks})`
        : '';
    parts.push(`${Number(rule.pass_percent)}% overall${needed}`);
  }
  if (rule.require_each_subject) parts.push("each paper's own pass mark");
  if (parts.length === 0) return 'This class has no pass rule set, so every candidate passes.';
  return `Needs ${parts.join(' and ')}.`;
}

/** Zero-based index of a stage, used to compare pipeline positions. */
export function stageIndex(stage: AdmissionStage): number {
  return ADMISSION_STAGES.indexOf(stage);
}

/** Documents are collected from the application stage onward. */
export function stageCollectsDocuments(stage: AdmissionStage): boolean {
  return stageIndex(stage) >= stageIndex('application');
}

/** The next stage, or null when already at confirmation. */
export function nextStage(stage: AdmissionStage): AdmissionStage | null {
  const index = stageIndex(stage);
  return index >= 0 && index < ADMISSION_STAGES.length - 1 ? ADMISSION_STAGES[index + 1] : null;
}

/**
 * The next stage THIS SCHOOL runs, or null when there is nothing ahead.
 *
 * `nextStage` above answers from the shipped pipeline, which is the wrong
 * answer on a school that has switched a middle stage off: the record screen
 * offered "Move to Entrance exam" to a school running three stages, and
 * `guard_enquiry_transitions` refused every press of it with "This school does
 * not use the evaluation stage". The desk has drawn only the active stages
 * since 0078; this is the same question asked for one record.
 *
 * The search starts from the record's own position in the FULL order, not in
 * the active list, because a record can be sitting in a stage that was switched
 * off underneath it — 0078 is explicit that those must still be movable, and
 * they have no position in the active list to count from.
 */
export function nextActiveStage(
  stage: AdmissionStage,
  active: readonly AdmissionStage[],
): AdmissionStage | null {
  const index = stageIndex(stage);
  if (index < 0) return null;
  return ADMISSION_STAGES.slice(index + 1).find((candidate) => active.includes(candidate)) ?? null;
}

/** A confirmed admission (or one already linked to a student) is immutable. */
export function isEnquiryLocked(enquiry: {
  outcome: AdmissionOutcome | null;
  student_id: string | null;
}): boolean {
  return enquiry.outcome === 'confirmed' || enquiry.student_id !== null;
}

/**
 * Which template stage a record is at.
 *
 * §14.2's rule is `appliesToStage(status) = stage === 'both' || stage === status`,
 * written when a record was either an enquiry or an application. This pipeline
 * has four stages and templates still have three, so everything from
 * `application` onward prints application-stage forms — a record at evaluation
 * has all the fields an application form needs and then some.
 *
 * Shared rather than duplicated: the detail page filters the menu with it and
 * the print action enforces it, and if those two ever disagreed the menu would
 * offer a form the server then refuses.
 */
export function templateStageFor(status: AdmissionStage | null | undefined): 'enquiry' | 'application' {
  return status === 'enquiry' || !status ? 'enquiry' : 'application';
}
