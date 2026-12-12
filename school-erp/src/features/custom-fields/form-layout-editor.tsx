'use client';

import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  GripVertical,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Zap,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { notifyActionFailure } from '@/components/feedback/notice';

import { saveQuickAddFields } from '@/features/admission/settings-actions';
import {
  deleteCustomField,
  renameCustomField,
  saveFormLayout,
} from '@/features/custom-fields/actions';
import { FORM_KEYS, placementChain } from '@/features/custom-fields/constants';
import { FieldDialog } from '@/features/custom-fields/field-dialog';
import type { ResolvedGroup } from '@/features/custom-fields/layout';
import {
  BUILTIN_FIELDS,
  SYSTEM_GROUPS,
  isAlwaysRequired,
  isLocked,
} from '@/features/custom-fields/registry';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type {
  CustomFieldCatalogRow,
  FormKey,
  FormLayout,
  PortalStage,
} from '@/types/database';

/**
 * Arranges one form.
 *
 * Built-in and custom fields are one list here, because to the registrar there
 * is no such distinction: "Aadhaar number" sits between "Date of birth" and
 * "Blood group", and which of the three is a JSONB key is an implementation
 * detail they should never have to hold. The badge says which is which for the
 * one case where it matters — a custom field can be deleted and a built-in one
 * cannot.
 *
 * Order is array position, not a number in a box. The previous screen made you
 * type 30 to move something between 20 and 40, which is arithmetic, not
 * arranging — and it silently did nothing when two fields shared a number. The
 * number beside each row is therefore a readout, not an input: it is the
 * position the form will ask in, counted straight down the page.
 */

const FORM_TITLES: Record<FormKey, { title: string; blurb: string }> = {
  enquiry: {
    title: 'Enquiry form',
    blurb: 'First contact, asked of everyone who walks in. Keep it short.',
  },
  application: {
    title: 'Admission application',
    blurb:
      'The full application, from the application stage onwards. A field marked compulsory here becomes compulsory exactly when an enquiry becomes an application. This is also the form a parent is shown online once their enquiry is accepted.',
  },
  student: { title: 'Student record', blurb: 'The enrolled student’s record.' },
  staff: { title: 'Staff record', blurb: 'The employee record.' },
  portal: {
    title: 'Online admission form',
    // Step 1 only. What Step 2 is depends on whether the school has arranged
    // its Admission application, so the rest of this sentence is `PORTAL_STEP_TWO`.
    blurb:
      'The public form a parent fills in from the link you post. This page arranges the FIRST step, the enquiry, which is asked before anything is submitted.',
  },
};

/**
 * The second half of the online form's description, which is not a constant.
 *
 * It used to be, and it asserted the wrong one: "What the same family is asked
 * afterwards is your Admission application form, arranged on its own page."
 * That is true only for a school that has arranged that form. For every school
 * that has not — which is most of them, and was every school before the
 * sections below could ever be reached — Step 2 is arranged HERE, on this page,
 * out of the sections marked Step 2. So the page header told a school to go and
 * edit a form that has no effect on its parents, four lines above a card
 * correctly saying "Arranged on this page".
 */
const PORTAL_STEP_TWO = {
  here: 'What the same family is asked afterwards is arranged here too — the sections you mark Step 2 below.',
  elsewhere:
    'What the same family is asked afterwards is your Admission application form, arranged on its own page.',
};

/**
 * The forms a field added from this screen starts out placed on.
 *
 * The online form is the case that matters. A question a parent answers online
 * is answered into an enquiry record, and unless the office's own forms ask it
 * too, nobody in the school ever sees the answer — the field is filled in by
 * every family and read by no one. So adding a question here places it on the
 * counter's forms as well, visibly and removably, rather than leaving the
 * connection to be remembered.
 *
 * The chain now runs all the way to the student record, which is where it
 * always should have stopped: the enquiry's answers are copied onto the student
 * row at admission, so a question left off the student form is one the school
 * asked, stored, and then could not read back. `CARRIES_ANSWER_TO` is the one
 * copy of that rule; the field dialog applies the same one when a form is
 * ticked by hand.
 */
const ADD_PLACEMENTS: Record<FormKey, FormKey[]> = Object.fromEntries(
  FORM_KEYS.map((key) => [key, placementChain(key)]),
) as Record<FormKey, FormKey[]>;

/** How the two steps of the public form are described to the school. */
const STAGE_COPY: Record<PortalStage, { label: string; blurb: string }> = {
  enquiry: {
    label: 'Step 1 · First enquiry',
    blurb:
      'Asked on the link itself, before anything is submitted. Every extra question makes it more likely a parent will give up on a phone, so ask only what you need to call them back.',
  },
  application: {
    label: 'Step 2 · Full application',
    blurb:
      'Asked afterwards, from the same link, once the family may go on. Nothing here is demanded when the enquiry is submitted, so this is where the long answers belong.',
  },
};

const UNGROUPED = '__ungrouped__';

interface Row {
  /** Stable identity within the form. */
  uid: string;
  source: 'column' | 'detail' | 'custom';
  key: string;
  /** Custom fields only — what `form_layout_save` updates the placement by. */
  fieldId?: string;
  label: string;
  shippedLabel: string;
  type: string;
  visible: boolean;
  required: boolean;
  /**
   * On the counter's short form (0246). Enquiry form only — every other form
   * ignores it, and the switch is not drawn there.
   */
  quickAdd: boolean;
  locked: boolean;
  /**
   * Requiredness is not this school's to choose — see `ALWAYS_REQUIRED_FIELDS`.
   * Always implies `locked`: a field that must be answered must be asked.
   */
  mustAnswer: boolean;
  groupKey: string;
}

interface GroupRow {
  /** `system_key` for a shipped section, the database id for a stored one, or a
   *  `new:n` handle for one created in this session and not yet saved. */
  key: string;
  id?: string;
  systemKey?: string;
  title: string;
  /**
   * Which step of the public form this section is asked at (0248).
   *
   * Carried for every form because this editor is one component, and written
   * back for every form because the payload is one shape. Only `portal` does
   * anything with it, which is why the control below is drawn only there — a
   * "step" switch on the staff's own student record would be a promise about
   * behaviour that does not exist.
   */
  stage: PortalStage;
  /**
   * Where this section sits, read from the school's own arrangement.
   *
   * Only `buildState` uses it — once the list is sorted, POSITION is the order
   * and every move is a splice. It is carried on the row rather than kept in a
   * side map so that a section added on this screen cannot be given a position
   * in one place and sorted by another.
   */
  order: number;
}

function buildState(form: FormKey, layout: FormLayout | null, quickAddKeys: string[]) {
  const stored = layout?.groups ?? [];
  const overrides = new Map(
    (layout?.builtins ?? []).map((b) => [`${b.source}:${b.field_key}`, b]),
  );

  const bySystemKey = new Map(
    stored.filter((g) => g.system_key).map((g) => [g.system_key!, g]),
  );

  /**
   * The sections, IN THE ORDER THE SCHOOL PUT THEM.
   *
   * The `.sort` is the whole point and used to be missing. This list was built
   * shipped-sections-first and rendered in that order, while `resolveLayout` —
   * which is what the public form, the office's screens and every other reader
   * use — sorts by the stored `sort_order`. So a school that dragged "How the
   * school can reach you" above "About the student" saw it save, came back, and
   * found the screen showing the shipped order again.
   *
   * Worse than confusing: the save writes `sort_order` back from this array's
   * positions, so the next save on this page silently pushed the shipped order
   * over the school's arrangement — and the field numbering is walked group by
   * group, so the questions were renumbered into an order nobody chose. A
   * school that had arranged its public form found the form asking for the
   * class under "How the school can reach you" and the child's name three
   * screens later under "Anything else".
   *
   * Sorted exactly as `resolveLayout` sorts, so the two cannot drift: the
   * school's stored position where there is one, the shipped position where
   * there is not.
   */
  const groups: GroupRow[] = [
    ...SYSTEM_GROUPS[form].map((g, index) => {
      const override = bySystemKey.get(g.key);
      return {
        key: g.key,
        id: override?.id,
        systemKey: g.key,
        title: override?.title ?? g.title,
        order: override?.sort_order ?? (index + 1) * 10,
        // The shipped stage when the school has never saved one — otherwise
        // this screen would show "Step 1" against a section the public form is
        // actually asking at step two.
        stage: override?.portal_stage ?? g.stage ?? ('enquiry' as PortalStage),
      };
    }),
    ...stored
      .filter((g) => !g.system_key)
      .map((g) => ({
        key: g.id,
        id: g.id,
        title: g.title,
        order: g.sort_order,
        stage: g.portal_stage ?? ('enquiry' as PortalStage),
      })),
  ].sort((a, b) => a.order - b.order);

  const groupKeyOf = (groupId: string | null, fallback: string) => {
    if (!groupId) return fallback;
    const g = stored.find((candidate) => candidate.id === groupId);
    if (!g) return fallback;
    return g.system_key ?? g.id;
  };

  const rows: Row[] = [];
  const quick = new Set(quickAddKeys);

  for (const field of BUILTIN_FIELDS[form]) {
    const override = overrides.get(`${field.source}:${field.key}`);
    const locked = isLocked(form, field.source, field.key);
    const mustAnswer = isAlwaysRequired(form, field.source, field.key);
    rows.push({
      uid: `${field.source}:${field.key}`,
      source: field.source,
      key: field.key,
      label: override?.label_override ?? field.label,
      shippedLabel: field.label,
      type: field.type,
      // Both fall back to the SHIPPED answer for this form — see
      // `FORM_DEFAULTS`. The settings screen has to open showing what the form
      // actually does, or a school's first save would silently switch a hundred
      // shipped-off fields back on.
      visible: locked ? true : (override?.is_visible ?? !field.hidden),
      // On, whatever the stored row says, for the same reason `visible` is on
      // for a locked field: `resolveLayout` overrules it on every render and a
      // switch showing off for a question the form refuses to skip is a
      // settings screen telling a lie.
      required: mustAnswer || (override?.is_required ?? field.required ?? false),
      // A locked field is on the short form too, whatever the stored list says
      // — `QUICK_ADD_ALWAYS` puts it there, and a switch showing off for a
      // question the form asks anyway is a settings screen telling a lie.
      quickAdd: locked ? true : quick.has(`${field.source}:${field.key}`),
      locked,
      mustAnswer,
      groupKey: groupKeyOf(override?.group_id ?? null, field.systemGroup),
    });
  }

  for (const custom of layout?.custom ?? []) {
    rows.push({
      uid: `custom:${custom.field_key}`,
      source: 'custom',
      key: custom.field_key,
      fieldId: custom.id,
      label: custom.label,
      shippedLabel: custom.label,
      type: custom.field_type,
      visible: custom.is_visible,
      required: custom.is_required,
      quickAdd: quick.has(`custom:${custom.field_key}`),
      locked: false,
      // A school's own field is entirely a school's own decision, requiredness
      // included. Only the shipped columns the product cannot work without are
      // taken out of their hands.
      mustAnswer: false,
      groupKey: groupKeyOf(custom.group_id, groups[0]?.key ?? UNGROUPED),
    });
  }

  // The stored order, resolved once into array position so every later move is
  // a splice rather than arithmetic.
  const position = new Map<string, number>();
  for (const field of BUILTIN_FIELDS[form]) {
    const override = overrides.get(`${field.source}:${field.key}`);
    position.set(`${field.source}:${field.key}`, override?.sort_order ?? field.order);
  }
  for (const custom of layout?.custom ?? []) {
    position.set(`custom:${custom.field_key}`, custom.sort_order);
  }
  rows.sort((a, b) => (position.get(a.uid) ?? 0) - (position.get(b.uid) ?? 0));

  return { groups, rows };
}

export function FormLayoutEditor({
  form,
  layout,
  quickAddKeys = [],
  catalog = [],
  applicationPreview = [],
  applicationArranged = false,
  canEdit,
}: {
  form: FormKey;
  layout: FormLayout | null;
  /**
   * Fields already on the counter's short form, as `source:key` (0246).
   * Enquiry form only; every other form passes nothing and draws no switch.
   */
  quickAddKeys?: string[];
  /**
   * Every custom field defined in the school, so a row on this form can be
   * edited and deleted where it is arranged rather than on another page.
   */
  catalog?: CustomFieldCatalogRow[];
  /**
   * What the public form's SECOND step actually asks (portal only).
   *
   * This is the school's own Admission application form, resolved exactly as
   * the parent will be served it. It is shown read-only because it is not
   * arranged here — and it is shown at all because it was otherwise invisible:
   * the step control on this page implied the second step was configured here,
   * and it is not.
   */
  applicationPreview?: ResolvedGroup[];
  /**
   * Whether the school has ARRANGED its Admission application form (0498).
   *
   * Not "does it have fields" — an untouched form resolves to every field the
   * product ships, so that was true everywhere. This is what decides which of
   * the two forms a parent is actually served after the enquiry, and therefore
   * whether the sections marked Step 2 on THIS page are ever asked.
   */
  applicationArranged?: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const initial = useMemo(
    () => buildState(form, layout, quickAddKeys),
    [form, layout, quickAddKeys],
  );

  const [source, setSource] = useState(initial);
  const [groups, setGroups] = useState<GroupRow[]>(initial.groups);
  const [rows, setRows] = useState<Row[]>(initial.rows);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<{ record: CustomFieldCatalogRow | null } | null>(null);

  /**
   * Where a field created from a section's own "Add field" should land.
   *
   * The dialog defines the field; it does not arrange it, and the row arrives
   * from the server with no section, which drops it into the first one. Holding
   * the intent across the refresh is what makes "add a field to Contact" put
   * the field in Contact. State rather than a ref because it is read while
   * re-seeding below, which happens during render.
   */
  const [placeInto, setPlaceInto] = useState<string | null>(null);

  /**
   * Re-seed from the server after a save or a refresh.
   *
   * The state was previously seeded once and never again, so a field created
   * from this screen appeared in the database and not on the page. Adjusting
   * during render rather than in an effect avoids painting the stale list
   * first. Unsaved edits are not at risk: every path that refreshes saves the
   * layout first.
   */
  if (source !== initial) {
    setSource(initial);
    setPlaceInto(null);

    const known = new Set(source.rows.map((row) => row.uid));
    const arrived = new Set(
      initial.rows.filter((row) => !known.has(row.uid)).map((row) => row.uid),
    );
    const target =
      placeInto && arrived.size > 0 && initial.groups.some((g) => g.key === placeInto)
        ? placeInto
        : null;

    setGroups(initial.groups);
    setRows(
      target
        ? initial.rows.map((row) =>
            arrived.has(row.uid) ? { ...row, groupKey: target } : row,
          )
        : initial.rows,
    );
    // Placing it is an edit like any other, so it is saved the same way — with
    // the button that says so, rather than behind the user's back.
    setDirty(target !== null);
  }

  const meta = FORM_TITLES[form];

  /**
   * Only the public form has steps. Drawing the control anywhere else would be
   * a promise about behaviour that does not exist — the student record is one
   * screen and always was.
   */
  const portal = form === 'portal';

  /**
   * Only the enquiry form has a short version. Quick add takes an ENQUIRY —
   * `createEnquiry`, at the stage this school starts records — so a Quick add
   * switch on the staff record or the student record would be a promise about
   * a form that does not exist.
   */
  const quickAddable = form === 'enquiry';

  /**
   * Whether the public form's second step is the Admission application.
   *
   * The same test `journey.tsx` applies, and it has to stay the same test: this
   * page tells a school whether the sections it has marked Step 2 are ever
   * asked, and a wrong answer here sends somebody to rearrange a form that was
   * working.
   *
   * It used to read `applicationPreview.length > 0` — "does that form have
   * fields on it" — which an untouched form satisfies with the entire shipped
   * registry. So every school was told its Step 2 was dead, including the
   * schools whose Step 2 is the only thing their parents are shown (0498).
   */
  const applicationIsStepTwo = portal && applicationArranged && applicationPreview.length > 0;

  const byCustomKey = useMemo(
    () => new Map(catalog.map((entry) => [entry.field_key, entry])),
    [catalog],
  );

  const stageOf = (groupKey: string) =>
    groups.find((g) => g.key === groupKey)?.stage ?? 'enquiry';

  // Counted off `rows` rather than off the sections, because "Step 2 has one
  // section" is not what a school wants to know. "Step 2 asks four questions"
  // is: an empty second step means no second step at all, and the public form
  // renders as the single screen it has always been.
  const perStage = (stage: PortalStage) =>
    rows.filter((row) => row.visible && stageOf(row.groupKey) === stage).length;

  const applicationQuestions = applicationPreview.reduce(
    (total, group) => total + group.fields.length,
    0,
  );

  /**
   * The rows this form will really ask.
   *
   * On the public form that is the first step only: a question sitting in a
   * section marked Step 2 is not asked here, and — when the Admission
   * application has fields — is not asked anywhere on this page's form. Counting
   * it as "asked" is how a school ends up believing it collects twenty answers
   * it has never once received.
   */
  const shown = rows.filter(
    (row) => row.visible && (!portal || stageOf(row.groupKey) === 'enquiry'),
  );
  const mandatory = shown.filter((row) => row.required);
  const stranded = applicationIsStepTwo
    ? rows.filter((row) => row.visible && stageOf(row.groupKey) === 'application').length
    : 0;

  function edit(next: () => void) {
    next();
    setDirty(true);
  }

  function patch(uid: string, changes: Partial<Row>) {
    edit(() => setRows((rs) => rs.map((r) => (r.uid === uid ? { ...r, ...changes } : r))));
  }

  /** Moves a field past its neighbour *within its own section*. */
  function move(uid: string, direction: -1 | 1) {
    edit(() =>
      setRows((rs) => {
        const row = rs.find((r) => r.uid === uid);
        if (!row) return rs;
        const siblings = rs.filter((r) => r.groupKey === row.groupKey);
        const at = siblings.indexOf(row);
        const swap = siblings[at + direction];
        if (!swap) return rs;

        const next = [...rs];
        const i = next.indexOf(row);
        const j = next.indexOf(swap);
        [next[i], next[j]] = [next[j], next[i]];
        return next;
      }),
    );
  }

  function moveGroup(key: string, direction: -1 | 1) {
    edit(() =>
      setGroups((gs) => {
        const at = gs.findIndex((g) => g.key === key);
        const to = at + direction;
        if (at < 0 || to < 0 || to >= gs.length) return gs;
        const next = [...gs];
        [next[at], next[to]] = [next[to], next[at]];
        return next;
      }),
    );
  }

  function addGroup() {
    edit(() =>
      setGroups((gs) => [
        ...gs,
        {
          key: `new:${gs.length}:${Date.now()}`,
          title: 'New section',
          stage: 'enquiry',
          // Last, which is where it is being appended. `order` is only read to
          // sort the list out of the database; from here on position is the
          // order and the save renumbers from it.
          order: (gs[gs.length - 1]?.order ?? 0) + 10,
        },
      ]),
    );
  }

  function removeGroup(key: string) {
    edit(() => {
      // The fields do not go with it — they fall back to the first section, the
      // same fallback the database applies through `on delete set null`.
      const fallback = groups.find((g) => g.key !== key)?.key ?? UNGROUPED;
      setRows((rs) => rs.map((r) => (r.groupKey === key ? { ...r, groupKey: fallback } : r)));
      setGroups((gs) => gs.filter((g) => g.key !== key));
    });
  }

  function reset() {
    setGroups(initial.groups);
    setRows(initial.rows);
    setDirty(false);
  }

  /**
   * Writes the arrangement. Returns whether it landed, so the callers that have
   * something to do afterwards — opening the field dialog, deleting a field —
   * can wait for it rather than race it.
   */
  async function persist(): Promise<boolean> {
    // One running counter across the whole form: a field's position is its
    // place in the list, and the list is read top to bottom regardless of
    // which section a row happens to sit in.
    let order = 0;
    const orderOf = new Map<string, number>();
    for (const group of groups) {
      for (const row of rows.filter((r) => r.groupKey === group.key)) {
        orderOf.set(row.uid, (order += 10));
      }
    }
    // Anything whose section was deleted out from under it still needs a
    // number, or it would save as 0 and jump to the top of the form.
    for (const row of rows) if (!orderOf.has(row.uid)) orderOf.set(row.uid, (order += 10));

    const groupRef = (key: string) => {
      const group = groups.find((g) => g.key === key);
      if (!group) return {};
      return group.id ? { group_id: group.id } : { group_ref: group.key };
    };

    const result = await saveFormLayout({
      form_key: form,
      groups: groups.map((group, index) => ({
        ...(group.id ? { id: group.id } : { ref: group.key }),
        title: group.title.trim(),
        ...(group.systemKey ? { system_key: group.systemKey } : {}),
        portal_stage: group.stage,
        sort_order: (index + 1) * 10,
      })),
      builtins: rows
        .filter((row) => row.source !== 'custom')
        .map((row) => ({
          source: row.source as 'column' | 'detail',
          field_key: row.key,
          is_visible: row.visible,
          is_required: row.required,
          ...(row.label.trim() && row.label.trim() !== row.shippedLabel
            ? { label_override: row.label.trim() }
            : {}),
          sort_order: orderOf.get(row.uid) ?? 0,
          ...groupRef(row.groupKey),
        })),
      custom: rows
        .filter((row) => row.source === 'custom' && row.fieldId)
        .map((row) => ({
          field_id: row.fieldId!,
          is_visible: row.visible,
          is_required: row.required,
          sort_order: orderOf.get(row.uid) ?? 0,
          ...groupRef(row.groupKey),
        })),
    });

    if (!toastResult(result, 'Form saved.')) return false;

    /**
     * A renamed custom field, written after the layout and one at a time.
     *
     * `form_layout_save` stores a per-form `label_override` for built-in
     * fields; a custom field has no such column, because its label IS its
     * definition. So this renames it everywhere it is asked — the same thing
     * the field dialog has always done, reached from the row instead.
     */
    // An emptied box is not a rename, exactly as it is not for a built-in
    // field above: the name it was given stands until another one replaces it.
    const renamed = rows.filter(
      (row) =>
        row.source === 'custom' &&
        row.fieldId &&
        row.label.trim() &&
        row.label.trim() !== row.shippedLabel,
    );
    for (const row of renamed) {
      const renameResult = await renameCustomField(row.fieldId!, row.label.trim());
      if (!renameResult.ok) {
        notifyActionFailure(renameResult);
        return false;
      }
    }
    // The saved name becomes the name to compare against, so renaming a field
    // back to what it was does not silently leave the database on the name in
    // between.
    if (renamed.length > 0) {
      const done = new Set(renamed.map((row) => row.uid));
      setRows((rs) =>
        rs.map((row) =>
          done.has(row.uid) ? { ...row, label: row.label.trim(), shippedLabel: row.label.trim() } : row,
        ),
      );
    }

    /**
     * Saved after the layout and through its own action, not folded into
     * `form_layout_save`.
     *
     * That function is the contract for what a form ASKS; which of those
     * questions the counter's short form repeats is a fact about admissions,
     * and it lives on `admission_settings` with the rest of them. Sequencing
     * them keeps one Save button honest — the layout is written first, so a
     * short form can never name a field the layout has just stopped having.
     */
    if (quickAddable) {
      const quick = await saveQuickAddFields({
        fields: rows.filter((row) => row.quickAdd).map((row) => `${row.source}:${row.key}`),
      });
      if (!quick.ok) {
        notifyActionFailure(quick);
        return false;
      }
    }

    setDirty(false);
    return true;
  }

  function save() {
    start(async () => {
      await persist();
    });
  }

  /**
   * Opens the field dialog, banking any unsaved arrangement first.
   *
   * Defining a field refreshes this page, and a refresh re-seeds the editor
   * from the server. Saving first is what stops "add a field" from quietly
   * discarding the five minutes of reordering that preceded it.
   */
  function openDialog(record: CustomFieldCatalogRow | null, into?: string) {
    start(async () => {
      if (dirty && !(await persist())) return;
      setPlaceInto(into ?? null);
      setDialog({ record });
    });
  }

  function removeField(row: Row) {
    if (!row.fieldId) return;
    start(async () => {
      // The layout goes first for the same reason as above: what is on screen
      // is what the school arranged, and losing it as a side effect of deleting
      // one field is not something they asked for.
      if (dirty && !(await persist())) return;
      if (!toastResult(await deleteCustomField(row.fieldId!), 'Field deleted.')) return;
      router.refresh();
    });
  }

  const orphans = rows.filter((row) => !groups.some((g) => g.key === row.groupKey));

  /**
   * The position each row will be asked in, counted down the whole form.
   *
   * The screen's answer to "and in which order" — read off the same walk that
   * `persist` numbers the fields by, so what is printed is what is stored.
   *
   * A row that will not be asked gets no number rather than a wrong one: a
   * hidden field, and — on the public form served by the Admission application —
   * anything sitting in a section marked Step 2. Numbering those anyway is what
   * made twenty unreachable questions read as questions 8 to 27.
   */
  const ordinals = useMemo(() => {
    const map = new Map<string, number>();
    let n = 0;
    for (const group of groups) {
      if (applicationIsStepTwo && group.stage === 'application') continue;
      for (const row of rows.filter((r) => r.groupKey === group.key)) {
        if (row.visible) map.set(row.uid, (n += 1));
      }
    }
    return map;
  }, [applicationIsStepTwo, groups, rows]);

  return (
    <div className="space-y-4">
      {/* ---------------------------------------------------------------- */}
      {/* What this page is, and the buttons that act on the whole of it.   */}
      {/* ---------------------------------------------------------------- */}
      <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-2">
            <p className="text-sm font-semibold tracking-tight">{meta.title}</p>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {meta.blurb}
              {portal &&
                ` ${applicationIsStepTwo ? PORTAL_STEP_TWO.elsewhere : PORTAL_STEP_TWO.here}`}
            </p>
            <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-0.5 text-xs text-muted-foreground">
              <Stat label={portal ? 'asked at step 1' : 'asked'} value={shown.length} />
              {/* Counted off `shown`, which on the public form is step 1 only —
                  so it has to SAY step 1. "6 must be answered" under a form
                  with ten compulsory questions is a number a school will plan
                  around and be wrong about. */}
              <Stat
                label={portal ? 'must be answered at step 1' : 'must be answered'}
                value={mandatory.length}
              />
              <Stat label="hidden" value={rows.filter((row) => !row.visible).length} />
              {stranded > 0 && <Stat label="marked step 2, never asked" value={stranded} warn />}
              <Stat label={groups.length === 1 ? 'section' : 'sections'} value={groups.length} />
            </dl>
          </div>

          {canEdit && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => openDialog(null)} disabled={pending}>
                <Plus className="size-4" aria-hidden />
                Add field
              </Button>
              <Button variant="outline" size="sm" onClick={addGroup} disabled={pending}>
                <Plus className="size-4" aria-hidden />
                Add section
              </Button>
              <Button variant="ghost" size="sm" onClick={reset} disabled={!dirty || pending}>
                <RotateCcw className="size-4" aria-hidden />
                Undo changes
              </Button>
              <Button size="sm" onClick={save} disabled={!dirty || pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save form
              </Button>
            </div>
          )}
        </div>

        {dirty && (
          <p className="border-t border-warning/30 bg-warning-subtle/50 px-4 py-2 text-xs text-warning-foreground">
            Unsaved changes. Nothing on the form has moved for anyone else until you save.
          </p>
        )}
      </div>

      {/* ---------------------------------------------------------------- */}
      {/* The public form's two steps, and which page arranges each.        */}
      {/* ---------------------------------------------------------------- */}
      {portal && (
        <div className="grid gap-3 lg:grid-cols-2">
          <StepCard
            tone="primary"
            label={STAGE_COPY.enquiry.label}
            count={perStage('enquiry')}
            where="Arranged on this page"
            blurb={STAGE_COPY.enquiry.blurb}
          />

          <StepCard
            tone="info"
            label={STAGE_COPY.application.label}
            count={applicationIsStepTwo ? applicationQuestions : perStage('application')}
            where={
              applicationIsStepTwo ? 'Arranged on the Admission application' : 'Arranged on this page'
            }
            blurb={
              applicationIsStepTwo
                ? 'A family that is let through fills in your Admission application — the very form the office fills in at the counter. One form, two doors: change it once and both change.'
                : 'You have not arranged your Admission application, so the second step is the sections you mark Step 2 below — and those are what a family is asked. Arrange that form and it takes over here.'
            }
          >
            {applicationIsStepTwo ? (
              <div className="mt-3 space-y-2">
                <p className="text-xs font-medium text-foreground">
                  {applicationPreview.length} section
                  {applicationPreview.length === 1 ? '' : 's'}, asked in this order:
                </p>
                {/* Every question, in order — but boxed, so a 109-question
                    application form does not push the rest of the page off
                    the screen on the way to being informative. */}
                <ul className="max-h-56 space-y-1.5 overflow-y-auto rounded-none border border-info/20 bg-card/60 p-2.5">
                  {applicationPreview.map((group, index) => (
                    <li key={group.key} className="text-xs leading-relaxed">
                      <span className="font-medium text-foreground">
                        {index + 1}. {group.title}
                      </span>{' '}
                      <span className="text-muted-foreground/70">({group.fields.length})</span>
                      <span className="text-muted-foreground">
                        {' '}
                        — {group.fields.map((field) => field.label).join(', ')}
                      </span>
                    </li>
                  ))}
                </ul>
                <Link
                  href="/settings/form-fields/application"
                  className="inline-flex text-xs font-medium text-primary-strong underline-offset-4 hover:underline"
                >
                  Arrange the Admission application →
                </Link>
              </div>
            ) : (
              perStage('application') === 0 && (
                <p className="mt-2 text-xs font-medium text-foreground">
                  Nothing here yet, so the form is one screen. Move a section to Step 2 below, or
                  put something on the Admission application.
                </p>
              )
            )}
          </StepCard>
        </div>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* The sections, in the order the form asks them.                    */}
      {/* ---------------------------------------------------------------- */}
      {groups.map((group, index) => {
        const members = rows.filter((row) => row.groupKey === group.key);
        const stranded = portal && applicationIsStepTwo && group.stage === 'application';

        return (
          <section
            key={group.key}
            className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]"
          >
            <header className="flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-border bg-surface px-3 py-2">
              <div className="flex shrink-0 flex-col">
                <IconButton
                  label="Move section up"
                  icon={ChevronUp}
                  disabled={!canEdit || index === 0}
                  onClick={() => moveGroup(group.key, -1)}
                />
                <IconButton
                  label="Move section down"
                  icon={ChevronDown}
                  disabled={!canEdit || index === groups.length - 1}
                  onClick={() => moveGroup(group.key, 1)}
                />
              </div>

              <Input
                value={group.title}
                onChange={(event) =>
                  edit(() =>
                    setGroups((gs) =>
                      gs.map((g) => (g.key === group.key ? { ...g, title: event.target.value } : g)),
                    ),
                  )
                }
                disabled={!canEdit}
                aria-label="Section name"
                className="h-8 w-full min-w-0 border-transparent bg-transparent font-semibold shadow-none hover:border-input sm:w-64 sm:flex-none lg:w-72"
              />

              <span className="shrink-0 text-xs text-muted-foreground">
                {members.filter((row) => row.visible).length} of {members.length} asked
              </span>

              <div className="hidden flex-1 sm:block" />

              {portal && (
                <Select
                  value={group.stage}
                  onValueChange={(value) =>
                    edit(() =>
                      setGroups((gs) =>
                        gs.map((g) =>
                          g.key === group.key ? { ...g, stage: value as PortalStage } : g,
                        ),
                      ),
                    )
                  }
                  disabled={!canEdit}
                >
                  <SelectTrigger size="sm" className="w-48 shrink-0" aria-label="Asked at">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="enquiry">Step 1 · First enquiry</SelectItem>
                    <SelectItem value="application">Step 2 · Full application</SelectItem>
                  </SelectContent>
                </Select>
              )}

              {canEdit && (
                <IconButton
                  label={`Add a field to ${group.title}`}
                  icon={Plus}
                  disabled={pending}
                  onClick={() => openDialog(null, group.key)}
                />
              )}

              {canEdit && groups.length > 1 && (
                <IconButton
                  label="Remove section"
                  icon={Trash2}
                  destructive
                  onClick={() => removeGroup(group.key)}
                />
              )}
            </header>

            {/*
              A section marked Step 2 while the Admission application has fields
              is never reached: the journey serves that form instead. Saying so
              here is the whole point — the setting looked like it was working.
            */}
            {stranded && (
              <p className="border-b border-warning/30 bg-warning-subtle/50 px-3 py-2 text-xs text-warning-foreground">
                Marked Step 2, but not asked. Parents are shown the Admission application at that
                point instead. Move these questions onto that form, or mark this section Step 1.
              </p>
            )}

            {members.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                Nothing in this section. Move a field here with its section menu, or add one with
                the <span className="font-medium">+</span> above.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {members.map((row, position) => (
                  <FieldRow
                    key={row.uid}
                    row={row}
                    ordinal={ordinals.get(row.uid)}
                    groups={groups}
                    canEdit={canEdit}
                    quickAddable={quickAddable}
                    first={position === 0}
                    last={position === members.length - 1}
                    definition={row.source === 'custom' ? byCustomKey.get(row.key) : undefined}
                    busy={pending}
                    onMove={(direction) => move(row.uid, direction)}
                    onPatch={(changes) => patch(row.uid, changes)}
                    onEdit={(record) => openDialog(record)}
                    onRemove={() => removeField(row)}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {orphans.length > 0 && (
        <EmptyState
          title={`${orphans.length} field${orphans.length === 1 ? '' : 's'} outside every section`}
          description="They will be saved into the first section. Give them a section to place them deliberately."
        />
      )}

      {dialog && (
        <FieldDialog
          key={dialog.record?.id ?? 'new'}
          open
          record={dialog.record}
          defaultPlacements={dialog.record ? [] : ADD_PLACEMENTS[form]}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className={cn('flex items-baseline gap-1', warn && 'text-warning-foreground')}>
      <dt className="order-2">{label}</dt>
      <dd className={cn('order-1 text-sm font-semibold', !warn && 'text-foreground')}>{value}</dd>
    </div>
  );
}

function StepCard({
  tone,
  label,
  count,
  where,
  blurb,
  children,
}: {
  tone: 'primary' | 'info';
  label: string;
  count: number;
  /** Which settings page decides this step — the thing that was not obvious. */
  where: string;
  blurb: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border p-4',
        tone === 'primary'
          ? 'border-primary/30 bg-primary-subtle/40'
          : 'border-info/30 bg-info-subtle/40',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-tight">{label}</p>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">{where}</p>
        </div>
        <Badge variant="secondary" className="shrink-0">
          {count} question{count === 1 ? '' : 's'}
        </Badge>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{blurb}</p>
      {children}
    </div>
  );
}

function FieldRow({
  row,
  ordinal,
  groups,
  canEdit,
  quickAddable,
  first,
  last,
  definition,
  busy,
  onMove,
  onPatch,
  onEdit,
  onRemove,
}: {
  row: Row;
  /** Position on the finished form, or undefined when it is not asked. */
  ordinal?: number;
  groups: GroupRow[];
  canEdit: boolean;
  /** Whether this form has a short version at all — enquiry only. */
  quickAddable: boolean;
  first: boolean;
  last: boolean;
  /** The custom field's own definition, when this row is one. */
  definition?: CustomFieldCatalogRow;
  busy: boolean;
  onMove: (direction: -1 | 1) => void;
  onPatch: (changes: Partial<Row>) => void;
  onEdit: (record: CustomFieldCatalogRow) => void;
  onRemove: () => void;
}) {
  const custom = row.source === 'custom';

  return (
    <li
      className={cn(
        'flex flex-col gap-2 px-3 py-2.5 transition-colors sm:flex-row sm:items-center sm:gap-3',
        !row.visible && 'bg-surface/60',
      )}
    >
      {/* Identity: position, reorder, name, what kind of thing it is. */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cn(
            'w-6 shrink-0 text-right font-mono text-xs tabular-nums',
            row.visible ? 'text-muted-foreground' : 'text-muted-foreground/40',
          )}
          aria-hidden
        >
          {ordinal ?? '—'}
        </span>

        <div className="flex shrink-0 flex-col text-muted-foreground">
          <IconButton
            label="Move up"
            icon={ChevronUp}
            disabled={!canEdit || first}
            onClick={() => onMove(-1)}
          />
          <IconButton
            label="Move down"
            icon={ChevronDown}
            disabled={!canEdit || last}
            onClick={() => onMove(1)}
          />
        </div>

        <GripVertical className="hidden size-4 shrink-0 text-muted-foreground/40 sm:block" aria-hidden />

        <div className="flex min-w-0 flex-1 items-center gap-2">
          {/*
            Both kinds are renamed in place. What differs is the reach: a
            built-in field's name is an override belonging to THIS form, while a
            custom field's name is its definition and changes on every form it
            is asked on. The badge beside it says which.
          */}
          <Input
            value={row.label}
            onChange={(event) => onPatch({ label: event.target.value })}
            disabled={!canEdit}
            aria-label={`Name for ${row.shippedLabel}`}
            className="h-8 border-transparent bg-transparent shadow-none hover:border-input"
          />

          {row.locked && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Always shown" />
              </TooltipTrigger>
              <TooltipContent>
                The record cannot be found or used without this field, so it is always shown.
              </TooltipContent>
            </Tooltip>
          )}

          <Tooltip>
            <TooltipTrigger asChild>
              <Badge variant={custom ? 'default' : 'secondary'} className="shrink-0 font-normal">
                {custom ? 'Custom' : 'Default'}
              </Badge>
            </TooltipTrigger>
            <TooltipContent>
              {custom
                ? 'Your own field. Renaming it renames it on every form it is asked on.'
                : 'A field the application ships with. Renaming it changes this form only.'}
            </TooltipContent>
          </Tooltip>
          <span className="hidden shrink-0 text-xs text-muted-foreground xl:inline">{row.type}</span>
        </div>
      </div>

      {/* Placement and behaviour. Its own line on a phone, right-aligned above. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-8 sm:shrink-0 sm:justify-end sm:pl-0">
        <Select
          value={row.groupKey}
          onValueChange={(value) => onPatch({ groupKey: value })}
          disabled={!canEdit}
        >
          <SelectTrigger size="sm" className="w-44 shrink-0" aria-label="Section">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {groups.map((group) => (
              <SelectItem key={group.key} value={group.key}>
                {group.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex items-center gap-4">
          <Toggle
            label="Asked"
            icon={row.visible ? Eye : EyeOff}
            checked={row.visible}
            disabled={!canEdit || row.locked}
            onChange={(next) =>
              // Hiding a field drops its requirement with it. The database refuses
              // hidden-and-required, and silently sending a payload it will reject
              // is worse than making the consequence visible as you click.
              // Hiding takes it off the short form as well. A field the enquiry
              // form does not ask cannot be one the quick version asks.
              onPatch({
                visible: next,
                required: next ? row.required : false,
                quickAdd: next ? row.quickAdd : false,
              })
            }
          />
          {/*
            Greyed on, not hidden, for the fields whose requiredness is not a
            choice — the class and section a child is taught in, the department
            and access role an employee belongs to. Hiding the switch would leave
            a red asterisk on the form with nothing on this screen to explain it;
            showing it off would be a setting that does nothing. See
            `ALWAYS_REQUIRED_FIELDS`, and `form_field_always_required()` for the
            copy that enforces it.
          */}
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <Toggle
                  label="Mandatory"
                  checked={row.required}
                  disabled={!canEdit || !row.visible || row.mustAnswer}
                  onChange={(next) => onPatch({ required: next })}
                />
              </span>
            </TooltipTrigger>
            {row.mustAnswer && (
              <TooltipContent>
                The record cannot be worked without this answer, so it is always
                required.
              </TooltipContent>
            )}
          </Tooltip>
          {/*
            Drawn only on the enquiry form, and only for a field that is on it.
            A hidden field cannot be on the short version of a form it is not on,
            and offering the switch anyway would be a setting with no effect.

            Mandatory is deliberately NOT repeated here: this is the enquiry form
            in miniature, so a field the school insists on is insisted on in both.
            One requirement, one switch, no way for the two to disagree.

            Locked and on, for the three the form cannot do without — the year,
            the class and the name. Shown rather than hidden so the screen reads
            as the whole short form, with the part that is not a choice visibly
            not a choice.
          */}
          {quickAddable && (
            <Toggle
              label="Quick add"
              icon={Zap}
              checked={row.quickAdd}
              disabled={!canEdit || !row.visible || row.locked}
              onChange={(next) => onPatch({ quickAdd: next })}
            />
          )}
        </div>

        {/*
          Only a custom field can be edited or removed. A built-in one is taken
          off a form with the Asked switch above — there is no "delete" for a
          column the rest of the application reads.
        */}
        <div className="flex w-14 shrink-0 items-center justify-end gap-0.5">
          {canEdit && custom && definition && (
            <>
              <IconButton
                label={`Edit ${row.label}`}
                icon={Pencil}
                disabled={busy}
                onClick={() => onEdit(definition)}
              />
              <ConfirmDialog
                trigger={
                  <button
                    type="button"
                    aria-label={`Remove ${row.label}`}
                    disabled={busy}
                    className={cn(
                      'flex size-5 items-center justify-center rounded-sm transition-colors',
                      'text-muted-foreground hover:bg-destructive-subtle hover:text-destructive',
                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      'disabled:pointer-events-none disabled:opacity-30',
                    )}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                }
                title={`Remove “${row.label}”?`}
                description="This deletes the question from every form that asks it, not only this one. Answers already given stay on each record but are no longer shown. To remove it from this form only, switch Asked off instead."
                confirmLabel="Delete everywhere"
                destructive
                onConfirm={onRemove}
              />
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * A word and the switch it names.
 *
 * The word is a sibling `<label>` pointing at the switch rather than a
 * `<label>` wrapped around it: Radix renders the switch as a button, a
 * wrapping label forwards activation to the control it contains, and the two
 * re-fire at each other until the tab stops answering. `useId` because three of
 * these render on every row of the list and an id has to be unique on the page.
 */
function Toggle({
  label,
  icon: Icon,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  icon?: typeof Eye;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className={cn('flex items-center gap-1.5', disabled && 'opacity-55')}>
      {Icon && <Icon className="size-3.5 text-muted-foreground" aria-hidden />}
      <label htmlFor={id} className="hidden text-xs text-muted-foreground lg:inline">
        {label}
      </label>
      <Switch id={id} size="sm" checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}

function IconButton({
  label,
  icon: Icon,
  disabled,
  destructive,
  onClick,
}: {
  label: string;
  icon: typeof ChevronUp;
  disabled?: boolean;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'flex size-5 items-center justify-center rounded-sm transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        'disabled:pointer-events-none disabled:opacity-30',
        destructive
          ? 'text-muted-foreground hover:bg-destructive-subtle hover:text-destructive'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <Icon className="size-3.5" aria-hidden />
    </button>
  );
}
