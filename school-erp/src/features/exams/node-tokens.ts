import { HIERARCHY_LEVEL_SINGULAR } from '@/features/exams/hierarchy-schema';
import type { HierarchyNode, HierarchyTree } from '@/features/exams/hierarchy-tree';

/**
 * The print engine's slot ceilings.
 *
 * Duplicated rather than imported because `report-card-print.ts` is
 * `server-only` and this runs in the panel — the same trade
 * `features/templates/sample.ts` already makes, and for the same reason.
 * `ASSESSMENT_SLOTS` (8) and `COMPONENT_SLOTS` (6) are exported from that
 * file; `SUBJECT_SLOTS` (20) is local to `buildCardValues`; four combined
 * columns is the hard filter in `group-data.ts`.
 */
const SLOTS = { subjects: 20, components: 6, assessments: 8, groupColumns: 4 } as const;

/**
 * What a report card calls THIS node.
 *
 * ── The thing this exists to answer ───────────────────────────────────────
 * A school sets its examinations up on /exams/hierarchy and designs its report
 * card on /settings/report-card, and the two screens never said a word to each
 * other. The designer offers a palette of ~186 tokens named by SHAPE —
 * `{{subject_3_marks}}`, `$!gp1_es1_s2_om` — and every number in them is a
 * position in the school's own configuration. So "which one is Mathematics?"
 * was a question the product posed and did not answer: the only way to find
 * out was to design a card, run it, and read the printed page.
 *
 * Here the node is already known. The term, the assessment, the subject, the
 * component and the statement are all on screen with their places in them, so
 * the codes can simply be written out.
 *
 * ── Why the numbers do not all come from the same place ───────────────────
 * This is the whole difficulty, and it is not a tidy rule:
 *
 *   gp<n>  TERM        `terms.sort_order` — the STORED column, verbatim.
 *   es<n>  ASSESSMENT  `exams.sort_order` — likewise.
 *   s<n>   SUBJECT     the POSITION in the card's subject list.
 *   c<n>   COMPONENT   the POSITION under its subject.
 *   b<n>   STATEMENT   the POSITION under its component.
 *
 * `card-codes.ts` builds the first two from `termOrder`/`examOrder`, which are
 * read straight off the rows; it builds the last three from `.entries()` over
 * arrays that were already sorted. A term numbered 1, 2, 5 therefore has codes
 * gp1, gp2, gp5 — while its fifth subject is `s5` whatever its `sort_order`
 * says. Writing one rule for both would be wrong half the time, so the node
 * carries both numbers (`sequence` and `position`) and each token takes the
 * one it is owed.
 *
 * ── What is deliberately NOT offered ──────────────────────────────────────
 * `{{exam_N_*}}` — the braced per-assessment family — indexes
 * `card.assessments`, which holds the assessments THE CHILD SAT, across the
 * whole year, filtered and capped at `ASSESSMENT_SLOTS`. Two children in one
 * class can therefore disagree about which assessment is `exam_2`. Nothing on
 * this screen can know that number, and a guess would be a token that prints
 * the wrong paper's marks — so the assessment's panel offers the `$!gp_es`
 * family, which is stable, and says why.
 */

/* -------------------------------------------------------------------------- */
/* What a row of the tab is                                                   */
/* -------------------------------------------------------------------------- */

export interface NodeToken {
  /** What it prints, in the school's words. */
  prints: string;
  /** The `{{…}}` spelling, where the engine has one. */
  braced?: string;
  /** The `$!` Card Code. */
  code?: string;
  /** Said under the row when the token has a condition on it. */
  caveat?: string;
}

export interface TokenGroup {
  title: string;
  hint?: string;
  tokens: NodeToken[];
}

export interface NodeTokens {
  groups: TokenGroup[];
  /** Why there is nothing to show, when there is nothing to show. */
  silence?: string;
}

/* -------------------------------------------------------------------------- */
/* Who a node hangs under                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The node's ancestors.
 *
 * Read from `tree` — the flat, complete lists — and never from the lanes the
 * canvas drew. A lane is built by `pick()`, whose `feeding` card deliberately
 * diverges from the selected one when a group is open, and a lane is not built
 * at all below the first level that has no cards. Both are right for drawing
 * and wrong for answering "what is this node's address": the answer has to
 * follow `parentId` through rows that are all present.
 */
function ancestorsOf(node: HierarchyNode, tree: HierarchyTree) {
  const find = (list: HierarchyNode[], id: string | null | undefined) =>
    id ? (list.find((card) => card.id === id) ?? null) : null;

  const activity =
    node.level === 'activity'
      ? node
      : node.level === 'rubric'
        ? find(tree.activities, node.parentId)
        : null;

  const subject =
    node.level === 'subject'
      ? node
      : node.level === 'activity'
        ? find(tree.subjects, node.parentId)
        : node.level === 'rubric'
          ? find(tree.subjects, activity?.parentId)
          : null;

  const assessment =
    node.level === 'assessment' ? node : find(tree.assessments, subject?.parentId);

  const term = node.level === 'term' ? node : find(tree.terms, assessment?.parentId);

  return { term, assessment, subject, activity };
}

/**
 * A subject keyed as a letter and nothing else.
 *
 * Decided by `entry_mode` and NOT by `scholastic`: the second is
 * `subjects.subject_type`, a different question entirely, and a co-scholastic
 * subject marked out of 50 fills every numeric token perfectly well.
 */
const isGradeOnly = (subject: HierarchyNode | null | undefined) =>
  subject?.detail.entryMode === 'grade' || subject?.detail.entryMode === 'rating';

/* -------------------------------------------------------------------------- */
/* The tokens                                                                 */
/* -------------------------------------------------------------------------- */

/** Marks, maximum, grade, percentage — the four every total carries. */
const OVERALL = [
  /* `over` is written out rather than built from `prints` — "Out of for the
     whole term" is what a sentence made by appending comes to. */
  { suffix: 'om', prints: 'Marks obtained', over: 'Marks obtained over' },
  { suffix: 'mm', prints: 'Out of', over: 'The maximum across' },
  { suffix: 'pc', prints: 'Percentage', over: 'Percentage across' },
  { suffix: 'gd', prints: 'Grade', over: 'The grade for' },
] as const;

export function tokensFor(node: HierarchyNode, tree: HierarchyTree): NodeTokens {
  const { term, assessment, subject, activity } = ancestorsOf(node, tree);

  /*
    A combined column is a READING of its siblings — it holds no marks and has
    no row in `exams`, `exam_subject_maps` or `exam_activities` for the print
    code to index. `report-card-print.ts` folds its figure into the members'
    own `line_group_N` cells, so what addresses it is the group's place among
    the term's groups, not the group itself.
  */
  if (node.isGroup) {
    if (node.level === 'term') {
      return {
        groups: [],
        silence:
          'A combined term is a reading of the terms under it. The card addresses those terms, not the combination, so there is no code for this card itself.',
      };
    }

    /*
      The number is the group's own `sort_order`, NOT its place among the
      groups — `loadGroupColumnsForExam` reads the stored column and nothing
      re-packs the survivors, so three groups numbered 1, 2 and 4 fill columns
      1, 2 and 4 with the third left empty. And it applies three gates before
      it ever looks at the number.
    */
    const column = node.sequence;
    const barred =
      !node.isActive
        ? 'This column is switched off, so the card prints nothing for it.'
        : node.memberIds.length === 0
          ? 'Nothing is combined yet, so this column has nothing to print.'
          : column < 1 || column > SLOTS.groupColumns
            ? `A card carries ${SLOTS.groupColumns} combined columns, numbered 1 to ${SLOTS.groupColumns}. This one is number ${column}, so it is not printed at all — renumber it on the Details tab.`
            : null;

    return {
      groups: barred
        ? []
        : [
            {
              title: `Combined column ${column}`,
              hint: 'A combined column prints inside each subject’s row, not as a node of its own. So the subject supplies the other half of the token.',
              tokens: [
                {
                  prints: `What a subject came to across ${node.name}`,
                  braced: `{{subject_N_group_${column}}}`,
                  caveat:
                    'Replace N with the subject’s own number — open a subject and this panel writes it out. The number here is the column’s sequence, not its place in the lane.',
                },
              ],
            },
          ],
      silence: barred ?? undefined,
    };
  }

  switch (node.level) {
    /* ------------------------------------------------------------- Term */
    case 'term': {
      const t = node.sequence;
      return {
        groups: [
          {
            title: 'The term itself',
            hint: `gp${t} is this term everywhere on the card — taken from its sequence number, not from its place in the list.`,
            tokens: [{ prints: 'The term’s name', code: `$!gp${t}` }],
          },
          {
            title: 'Every subject, added up over this term',
            hint: 'The “Marks Obtained” column of a scholastic block. Replace N with the subject’s number.',
            tokens: OVERALL.map((field) => ({
              prints: `${field.over} the term, for one subject`,
              code: `$!gp${t}_s{N}_scho_${field.suffix}`,
            })),
          },
          {
            title: 'The whole term, across every subject',
            hint: 'The bottom line of the block, giving one figure for the term.',
            tokens: OVERALL.map((field) => ({
              prints: `${field.over} the whole term`,
              code: `$!gp${t}_scho_${field.suffix}`,
            })),
          },
        ],
      };
    }

    /* ------------------------------------------------------- Assessment */
    case 'assessment': {
      const t = term?.sequence ?? 1;
      const e = node.sequence;
      const prefix = `gp${t}_es${e}`;

      return {
        groups: [
          {
            title: 'The assessment itself',
            hint: `Scoped to its term: ${prefix} is ${term?.name ?? 'this term'}’s number ${e}. The bare $!es${e} answers for the FIRST term only, so a card covering two terms must use the long form.`,
            tokens: [
              { prints: 'The assessment’s name — a column heading', code: `$!${prefix}` },
            ],
          },
          {
            title: 'What the child came to in it',
            tokens: [
              ...OVERALL.map((field) => ({
                prints: field.prints,
                code: `$!${prefix}_${field.suffix}`,
              })),
              { prints: 'Result — pass, fail, the school’s word', code: `$!${prefix}_rs` },
              {
                prints: 'What it is worth on the card',
                code: `$!${prefix}_wmm`,
                caveat: 'Also spelt $!' + prefix + '_smm. One figure, two names.',
              },
            ],
          },
          {
            title: 'One subject inside it',
            hint: 'Replace N with the subject\'s number. Open a subject below and this panel will write it out for you.',
            tokens: [
              { prints: 'The subject’s marks in this paper', code: `$!${prefix}_s{N}_om` },
              { prints: 'Its grade', code: `$!${prefix}_s{N}_gd` },
              {
                prints: 'Its marks on the card’s scale',
                code: `$!${prefix}_s{N}_wm`,
                caveat: 'What a column headed “Half Yearly (80)” wants, rather than the paper’s own 100.',
              },
            ],
          },
          {
            title: 'The braced spelling',
            hint: 'There is one, and this screen cannot work out its number.',
            tokens: [
              {
                prints: 'The assessment’s name, total, percentage and grade',
                braced: '{{exam_N_name}}',
                caveat:
                  'N counts only the assessments a CHILD SAT, across the whole year — so two children in one class can disagree about which is exam_2. Use the $! codes above for anything that must name this paper.',
              },
            ],
          },
        ],
      };
    }

    /* ---------------------------------------------------------- Subject */
    case 'subject': {
      const n = node.position;
      const t = term?.sequence ?? 1;
      const e = assessment?.sequence ?? 1;

      if (n > SLOTS.subjects) {
        return {
          groups: [],
          silence: `A card carries ${SLOTS.subjects} subjects and this one is number ${n}, so nothing on a design can address it. Reorder the subjects, or examine fewer in one assessment.`,
        };
      }

      /* A graded subject has a letter and no number, so every numeric token
         below resolves to empty for it. Said once rather than on nine rows. */
      const lettersOnly = isGradeOnly(node)
        ? 'This subject is keyed as a grade, so the marks, percentage and pass tokens below print nothing. The name, grade and result are the ones it fills.'
        : undefined;

      return {
        groups: [
          {
            title: `This subject is number ${n}`,
            hint: `Counted down the card, so ${node.name} is s${n} and {{subject_${n}_…}}. Reorder the subjects and this number moves with them.`,
            tokens: [
              {
                prints: 'The subject’s name',
                braced: `{{subject_${n}_name}}`,
                code: `$!s${n}`,
                caveat: lettersOnly,
              },
            ],
          },
          {
            title: 'On the card being printed',
            hint: 'The assessment this card is for, with no term or paper named, which is what a single-paper card needs.',
            tokens: [
              { prints: 'Marks obtained', braced: `{{subject_${n}_marks}}`, code: `$!s${n}_om` },
              { prints: 'Out of', braced: `{{subject_${n}_max}}`, code: `$!s${n}_mm` },
              { prints: 'Grade', braced: `{{subject_${n}_grade}}`, code: `$!s${n}_gd` },
              { prints: 'Percentage', braced: `{{subject_${n}_percent}}`, code: `$!s${n}_pc` },
              { prints: 'Pass mark', code: `$!s${n}_pm` },
              { prints: 'Pass or fail', braced: `{{subject_${n}_result}}` },
              { prints: 'Highest in the class', code: `$!s${n}_hm` },
              { prints: 'The class average', braced: `{{subject_${n}_class_percent}}` },
              { prints: 'Grade point', code: `$!s${n}_gpt` },
            ],
          },
          {
            title: `In ${assessment?.name ?? 'one named assessment'}`,
            hint: 'Needed by a report card that prints several papers side by side, because each column has to name its own.',
            tokens: [
              { prints: 'Marks in this paper', code: `$!gp${t}_es${e}_s${n}_om` },
              { prints: 'Grade in this paper', code: `$!gp${t}_es${e}_s${n}_gd` },
              { prints: 'Its marks on the card’s scale', code: `$!gp${t}_es${e}_s${n}_wm` },
            ],
          },
          {
            title: `Across ${term?.name ?? 'the term'}`,
            tokens: OVERALL.map((field) => ({
              prints: `${field.over} the whole term`,
              code: `$!gp${t}_s${n}_scho_${field.suffix}`,
            })),
          },
          {
            title: 'Drawing a bar for it',
            hint: 'Two numbers that add up to 100. A table cell cannot be a bar, but an <hr width> can.',
            tokens: [
              { prints: 'The filled part', braced: `{{subject_${n}_bar}}` },
              { prints: 'The rest', braced: `{{subject_${n}_bar_rest}}` },
            ],
          },
        ],
      };
    }

    /* --------------------------------------------------------- Activity */
    case 'activity': {
      const c = node.position;
      const s = subject?.position ?? 1;

      if (c > SLOTS.components) {
        return {
          groups: [],
          silence: `A card carries ${SLOTS.components} components per subject and this one is number ${c}, so no design can address it. Combine some, or move it under its own subject.`,
        };
      }

      return {
        groups: [
          {
            title: `Component ${c} of subject ${s}`,
            hint: `${node.name} under ${subject?.name ?? 'its subject'}. Both spellings mean the same row: c${c} is this product’s word, a${c} the one a migrated card uses.`,
            tokens: [
              {
                prints: 'The component’s name',
                braced: `{{subject_${s}_col_${c}_name}}`,
                code: `$!s${s}_c${c}_nm`,
              },
              {
                prints: 'Marks obtained',
                braced: `{{subject_${s}_col_${c}}}`,
                code: `$!s${s}_c${c}_om`,
              },
              {
                prints: 'Out of',
                braced: `{{subject_${s}_col_${c}_max}}`,
                code: `$!s${s}_c${c}_mm`,
              },
              { prints: 'Grade', braced: `{{subject_${s}_col_${c}_grade}}` },
            ],
          },
          {
            title: 'The heading above the column',
            hint: 'Written once at the top of a marks table, not per row.',
            tokens: [
              {
                prints: 'The heading',
                braced: `{{col_${c}_name}}`,
                caveat:
                  'Taken from the FIRST subject on the card that has components. A subject split differently still prints its own names through the row tokens above.',
              },
              { prints: 'What it is out of', braced: `{{col_${c}_max}}` },
            ],
          },
          {
            title: 'The same column for every subject',
            hint: 'Replace N to walk down the subjects.',
            tokens: [{ prints: `Each subject’s ${node.name}`, braced: `{{subject_N_col_${c}}}` }],
          },
        ],
      };
    }

    /* ----------------------------------------------------------- Rubric */
    default: {
      const b = node.position;
      const c = activity?.position ?? 1;
      const s = subject?.position ?? 1;

      return {
        groups: [
          {
            title: `Statement ${b}`,
            hint: `Under ${activity?.name ?? 'its component'} of ${subject?.name ?? 'its subject'}. A statement has no braced spelling — it is addressed only by Card Code.`,
            tokens: [
              { prints: 'The statement itself', code: `$!s${s}_a${c}_b${b}` },
              {
                prints: 'The child’s grade against it',
                code: `$!s${s}_a${c}_b${b}_gd`,
                caveat:
                  'This is the grade for the assessment the card is being printed for. A card covering several assessments has only this spelling — there is no honest way to name one of them.',
              },
            ],
          },
        ],
      };
    }
  }
}

/** A one-line answer for the panel's header. */
export function tokenSummary(node: HierarchyNode): string {
  if (node.isGroup) return 'A combined column';
  return `${HIERARCHY_LEVEL_SINGULAR[node.level]} ${node.level === 'term' || node.level === 'assessment' ? node.sequence : node.position}`;
}
