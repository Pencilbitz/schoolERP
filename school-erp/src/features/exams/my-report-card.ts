'use server';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { signStored } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import {
  assessmentCell,
  attachTermTotals,
  makeGrader,
  reportCardValues,
  reportCardsHtml,
  templateWantsAssessments,
  templateWantsAttendance,
  templateWantsTerms,
  type ReportCard,
  type ReportLine,
  type ReportTemplate,
} from '@/features/exams/report-card-print';
import { loadGroupColumnsForExam } from '@/features/exams/group-data';
import { fullName } from '@/lib/format';

/**
 * One family's own report card, on the design the school released it on.
 *
 * ── Why there is no ownership check in this file ──────────────────────────
 * Every read below goes through a definer function that applies the same three
 * gates as `my_child_results` — this child is mine, my role may open Results,
 * and the school has released this exam (0140, 0141). A check here would be a
 * second opinion about a question already answered, and second opinions are
 * what get forgotten on the next screen somebody adds. Ask for another family's
 * child and every one of these calls returns nothing; the action then has no
 * card to render and says so.
 *
 * ── Why it works for both portals ─────────────────────────────────────────
 * `iam.guardian_student_ids()` unions the guardian links with 0093's direct
 * `students.profile_id` link, so a parent login and the child's own login are
 * the same question with the same answer. One action serves `/parent/results`
 * and `/my/results` rather than two that drift.
 *
 * ── Why this reads six more functions than it used to ─────────────────────
 * Because the card a family keeps and the card in the school's file are
 * supposed to be the same document, and for five of the engine's axes they
 * were not: the components a subject is marked out of, the rubrics under them,
 * the year term by term, every assessment of the year, the register, and the
 * class average each line's bar is drawn against. `loadReportCards` fills all
 * of them for every staff path; this one filled none, and `reportCardValues`
 * cannot tell a field nobody loaded from a field the child has nothing in — so
 * a school whose design prints a components column got it filled at the
 * counter and ruled, headed and empty in the portal, on the same afternoon.
 *
 * The engine itself is out of reach: its loaders ask `can_access('exams')`,
 * which a guardian never holds, so the portal cannot simply call it — and the
 * service role cannot either, because no JWT means no school and every engine
 * then answers nothing. 0567's doors are the way in. Each applies the same
 * three gates as the lines above, and each serves the office as well, so the
 * two copies of the card are answered by one function rather than two.
 *
 * The three that cost a round trip are asked only when the DESIGN mentions
 * them — the same `templateWants…` tests every staff path gates on.
 *
 * ── Why the design is not resolved here ───────────────────────────────────
 * `my_child_report_design` returns the template STAMPED on the publication.
 * Re-resolving would mean a card a parent saw in April could quietly become a
 * different document in May because somebody mapped a new template to the
 * class — see 0140.
 */
export async function myReportCard(input: {
  examId: string;
  studentId: string;
}): Promise<ActionResult<{ html: string; title: string; count: number }>> {
  try {
    const supabase = await createClient();
    const { examId, studentId } = input;

    const [
      { data: design },
      { data: lines },
      { data: summary },
      { data: remarks },
      { data: bands },
      groupColumns,
    ] = await Promise.all([
      supabase.rpc('my_child_report_design', { p_student_id: studentId, p_exam_id: examId }),
      supabase.rpc('my_child_result_lines', { p_student_id: studentId, p_exam_id: examId }),
      supabase.rpc('my_child_result_summary', { p_student_id: studentId, p_exam_id: examId }),
      supabase.rpc('my_child_remarks', { p_student_id: studentId }),
      supabase.rpc('my_grade_bands'),
      /*
        The term's combined columns. In this batch rather than awaited later
        beside the card: it depends only on the two arguments, so anywhere else
        adds a serial chain of round trips to an interactive portal render for
        no reason. `exam_group_subject_lines_for_roll` gates the family itself
        (0354, 0357), and this asks only about the child the definer reads
        above have already established as the caller's own.
      */
      loadGroupColumnsForExam(examId, [studentId]),
    ]);

    if (!lines || lines.length === 0) {
      return fail('This report card is not available yet.');
    }

    const template = design?.[0];
    if (!template) {
      return fail(
        'The school has not designed a report card for this result yet. The marks are listed above.',
      );
    }

    /*
      What this particular design actually prints. Each of the three costs a
      round trip on an interactive portal render — the register is a grouped
      aggregate over the whole year, the matrix is one `exam_results` per
      assessment — so a card reporting a single paper pays for none of them.
      The same tests, on the same stamped HTML, that the counter's print gates
      on: a card cannot be charted there and flat here.
    */
    const wantsTerms = templateWantsTerms(template.html);
    const wantsAssessments = templateWantsAssessments(template.html);
    const wantsAttendance = templateWantsAttendance(template.html);

    /* Not asked for. The shape the destructuring expects, so an axis this
       design does not print reads as an empty answer rather than a null. */
    const notAsked = Promise.resolve({ data: [] as never[] });

    const [
      { data: student },
      { data: school },
      { data: exam },
      { data: componentRows },
      { data: subjectStats },
      { data: termRows },
      { data: assessmentRows },
      { data: assessmentLines },
      { data: register },
    ] = await Promise.all([
      supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, roll_no, class_name, section, photo_url, dob')
        .eq('id', studentId)
        .maybeSingle(),
      supabase
        .from('schools')
        .select('name, address, phone, email, board, logo_url, website')
        .limit(1)
        .maybeSingle(),
      supabase.rpc('my_child_results', { p_student_id: studentId }),
      /*
        Unconditional, like `loadReportCards`'s own components: one indexed
        read, and leaving it to a flag is what produced the gap this batch
        exists to close. The class average beside it is a single grouped read
        over marks this family has already been shown.
      */
      supabase.rpc('my_child_card_components', { p_student_id: studentId, p_exam_id: examId }),
      supabase.rpc('my_child_card_subject_stats', { p_student_id: studentId, p_exam_id: examId }),
      wantsTerms
        ? supabase.rpc('my_child_card_terms', { p_student_id: studentId, p_exam_id: examId })
        : notAsked,
      wantsAssessments
        ? supabase.rpc('my_child_card_assessments', { p_student_id: studentId, p_exam_id: examId })
        : notAsked,
      wantsAssessments
        ? supabase.rpc('my_child_card_assessment_lines', {
            p_student_id: studentId,
            p_exam_id: examId,
          })
        : notAsked,
      wantsAttendance
        ? supabase.rpc('my_child_card_attendance', { p_student_id: studentId, p_exam_id: examId })
        : notAsked,
    ]);

    if (!student) return fail('That student record is not available to this login.');

    const examName =
      (exam ?? []).find((row) => row.exam_id === examId)?.exam_name ?? 'Examination';

    /* ---- The letters, from the same lookup the printed card uses --------- */
    const scales = [
      ...new Map(
        (bands ?? []).map((row) => [row.scale_id, { id: row.scale_id, is_default: row.is_default }]),
      ).values(),
    ];
    const gradeOn = makeGrader(scales, bands ?? []);

    /*
      The components a subject is marked out of, and the rubrics judged under
      them — one row per component per rubric, pivoted here.

      Keyed by SUBJECT NAME because that is what the family's lines carry: the
      portal reads them through `my_child_result_lines`, which resolves the name
      and does not hand back the subject map. Within a subject the order is the
      school's own (`serial_no`), which is what the design's `col_N` positions
      address.
    */
    type CardComponent = NonNullable<ReportLine['components']>[number];
    const componentsOf = new Map<string, CardComponent[]>();
    const componentAt = new Map<string, CardComponent>();

    for (const row of componentRows ?? []) {
      const key = `${row.subject}\u0000${row.component_id}`;
      let component = componentAt.get(key);

      if (!component) {
        component = {
          name: row.component_name,
          max: Number(row.max_marks),
          /* Null, not nought, where nothing has been keyed: the component
             prints its heading and an empty cell, which is a different
             statement from a child scoring zero in it. */
          obtained: row.marks_obtained === null ? null : Number(row.marks_obtained),
          grade: row.grade,
          absent: row.presence !== 'present',
          rubrics: [],
        };
        componentAt.set(key, component);
        const bucket = componentsOf.get(row.subject) ?? [];
        bucket.push(component);
        componentsOf.set(row.subject, bucket);
      }

      /* A component with no rubrics arrives as one row with none of them set.
         `rubrics` stays empty, which is every marks card. */
      if (row.rubric_id && row.rubric_name) {
        component.rubrics?.push({ name: row.rubric_name, grade: row.rubric_grade });
      }
    }

    /* What the class averaged and the best mark in it, per subject — 0349's bar
       is drawn against the first and most marks cards print the second. */
    const statsOf = new Map(
      (subjectStats ?? []).map((row) => [
        row.subject,
        {
          classPercent: row.class_percent === null ? null : Number(row.class_percent),
          highestMark: row.highest_mark === null ? null : Number(row.highest_mark),
        },
      ]),
    );

    const cardLines: ReportLine[] = lines.map((line) => {
      const max = Number(line.max_marks);
      const obtained = line.marks_obtained === null ? null : Number(line.marks_obtained);
      const linePercent =
        line.is_absent || obtained === null || max <= 0 ? null : (obtained / max) * 100;
      const gradeOnly = max <= 0 && obtained === null;

      return {
        subject: line.subject,
        max,
        obtained,
        absent: line.is_absent,
        pass: line.pass_marks === null ? null : Number(line.pass_marks),
        graded: line.graded,
        /**
         * A co-scholastic subject, which 0358 hands over with `max_marks`
         * nought and no mark because it has neither. The flag makes the card
         * leave Max, Marks, % and Result empty rather than printing an em dash,
         * which would say "nobody has keyed this yet" about a row whose grade
         * beside it IS the answer.
         */
        gradeOnly,
        /**
         * The same precedence the printed card uses (0192/0193): a grade a
         * person chose wins over one worked out from a percentage. Without
         * this, a grade-only subject would print "Excellent" on the paper card
         * and blank in the portal on the same afternoon.
         */
        grade: line.grade ?? gradeOn(line.scale_id, linePercent),
        /*
          The pieces this total is made of, and the statements under them. Empty
          where the subject was keyed as one whole paper — it genuinely has
          none, which is what the counter's card prints too.

          Withheld from a CO-SCHOLASTIC row, which is what `loadReportCards`
          does by construction: its graded lines are built from the subject map
          and never carry components or a class average. Attaching them here
          because the name matches printed "Grade —/100" against Art & Craft on
          the family's copy and nothing on the office's — the same disagreement
          this file exists to remove, pointing the other way.
        */
        components: gradeOnly ? [] : (componentsOf.get(line.subject) ?? []),
        classPercent: gradeOnly ? null : (statsOf.get(line.subject)?.classPercent ?? null),
        highestMark: gradeOnly ? null : (statsOf.get(line.subject)?.highestMark ?? null),
      };
    });

    /* ---- The totals, from `exam_results` and nowhere else ---------------- */
    const figures = summary?.[0];

    // Highest version first from the RPC, so the first of each kind is current.
    const remarkFor = new Map<string, string>();
    for (const remark of remarks ?? []) {
      if (remark.exam_id !== examId) continue;
      if (!remarkFor.has(remark.remark_type)) remarkFor.set(remark.remark_type, remark.text);
    }

    /*
      The school's own commentary kinds, which on a holistic card are most of
      what the page says. `remarkFor` already holds the current version of every
      kind this child has; the three named ones are read out below, and
      everything else is commentary (0367).
    */
    const comments: Record<string, string> = {};
    for (const [kind, text] of remarkFor) {
      if (kind === 'subject_teacher' || kind === 'class_teacher' || kind === 'principal') continue;
      comments[kind] = text;
    }

    /*
      The year, term by term. One row per term for THIS child, with the
      class-section's average beside it for a bar to be read against — the same
      two figures `loadReportCards` assembles from `exam_term_results`, from the
      same engine, through the door a family may open.
    */
    const terms = wantsTerms
      ? (termRows ?? []).map((row) => ({
          name: row.term_name,
          percent: row.percent === null ? null : Number(row.percent),
          grade: row.grade,
          resultStatus: row.result_status,
          rank: row.rank,
          rankOf: Number(row.rank_of ?? 0),
          classPercent: row.class_percent === null ? null : Number(row.class_percent),
        }))
      : null;

    /*
      Every assessment of the year, per subject — the consolidated card's
      matrix. The columns carry the child's official total for each assessment;
      the cells are built by `assessmentCell`, which is the staff loader's own
      arithmetic rather than a second copy of it, so a scaled mark here is the
      figure the combined column beside it prints.
    */
    const linesOfExam = new Map<string, typeof assessmentLines>();
    for (const row of assessmentLines ?? []) {
      const bucket = linesOfExam.get(row.exam_id) ?? [];
      bucket.push(row);
      linesOfExam.set(row.exam_id, bucket);
    }

    const assessments = wantsAssessments
      ? (assessmentRows ?? []).map((row) => {
          const scale = row.scale === null ? null : Number(row.scale);
          const bySubject: Record<string, { obtained: string; grade: string; scaled: string }> = {};

          for (const line of linesOfExam.get(row.exam_id) ?? []) {
            bySubject[line.subject] = assessmentCell(
              {
                obtained: line.marks_obtained === null ? null : Number(line.marks_obtained),
                outOf: Number(line.max_marks),
                absent: line.is_absent,
                grade: line.grade,
                scaleId: line.scale_id,
                cardScale: scale,
              },
              gradeOn,
            );
          }

          return {
            id: row.exam_id,
            name: row.exam_name,
            termName: row.term_name,
            termOrder: Number(row.term_order ?? 0),
            examOrder: Number(row.exam_order ?? 0),
            scale,
            total: row.total === null ? null : Number(row.total),
            outOf: row.out_of === null ? null : Number(row.out_of),
            percent: row.percent === null ? null : Number(row.percent),
            grade: row.grade,
            resultStatus: row.result_status,
            bySubject,
          };
        })
      : null;

    /*
      The register. `percent` is worked out here and not read: null where
      nothing has been marked, because 0% would tell a parent their child
      attended no days at all.
    */
    const attendanceRow = (register ?? [])[0];
    const workingDays = Number(attendanceRow?.working_days ?? 0);
    const presentDays = Number(attendanceRow?.present_days ?? 0);
    const attendance =
      wantsAttendance && attendanceRow
        ? {
            presentDays,
            absentDays: Number(attendanceRow.absent_days ?? 0),
            leaveDays: Number(attendanceRow.leave_days ?? 0),
            workingDays,
            percent: workingDays > 0 ? (presentDays / workingDays) * 100 : null,
          }
        : undefined;

    const card: ReportCard = {
      studentId: student.id,
      comments,
      studentName: fullName(student.first_name, student.last_name),
      /* The family's copy is the same design as the office's, so it needs the
         same values behind it — a card printing the birthday at the counter and
         a blank in the portal is the same card disagreeing with itself. */
      dob: student.dob,
      // A card designed with a photo block prints the child's own picture on
      // the family's copy too — the portal renders the same template.
      photoUrl: await signStored('student-docs', student.photo_url),
      admissionNo: student.admission_no,
      rollNo: student.roll_no,
      className: student.class_name,
      section: student.section,
      lines: cardLines,
      total: Number(figures?.total ?? 0),
      outOf: Number(figures?.out_of ?? 0),
      percent: figures?.percent === null || figures?.percent === undefined ? null : Number(figures.percent),
      grade: figures?.grade ?? null,
      graceMarks: Number(figures?.grace_marks ?? 0),
      resultStatus: figures?.result_status ?? null,
      remarkSubject: remarkFor.get('subject_teacher') ?? null,
      remarkClass: remarkFor.get('class_teacher') ?? null,
      remarkPrincipal: remarkFor.get('principal') ?? null,
      absentCount: cardLines.filter((line) => line.absent).length,
      failedSubjects: Number(figures?.subjects_failed ?? 0),
      rank: figures?.rank ?? null,
      rankOf: Number(figures?.rank_of ?? 0),
      /* Loaded in the batch at the top — without it every `{{line_group_N}}`
         resolves to an empty string, which `reportCardValues` cannot tell from
         a term with no groups, so the card prints them ruled and headed and
         empty. */
      groupColumns: groupColumns.get(studentId) ?? [],
      /* Charted when the design charts them, and null — "this path did not
         load it" — when it does not, which is the distinction `[]` would
         throw away. 0567's doors; see the header. */
      terms,
      assessments,
      attendance,
    };

    /* The scholastic totals and the Grand Total row, from the assessments just
       attached. `loadReportCards`'s own function, not a second copy: the Term I
       block of a CBSE card is the school's policy, and the parent checking the
       bottom line with a pencil is the only person who would find a
       disagreement. */
    if (assessments) attachTermTotals([card], gradeOn);

    /* ---- The legend, built from the same bands --------------------------- */
    const defaultScale = (bands ?? []).filter((row) => row.is_default);
    const legend = (defaultScale.length > 0 ? defaultScale : (bands ?? []))
      .map((row) => `${row.grade} ${Number(row.min_percent)}-${Number(row.max_percent)}`)
      .join('  ·  ');

    const asTemplate: ReportTemplate = {
      id: template.template_id,
      name: template.name,
      page_size: template.page_size,
      html: template.html,
      show_marks: template.show_marks,
      show_grade: template.show_grade,
      show_rank: template.show_rank,
      show_result: template.show_result,
    };

    const merged = reportCardValues(card, {
      schoolName: school?.name ?? 'School',
      schoolAddress: school?.address ?? '',
      schoolPhone: school?.phone ?? '',
      schoolEmail: school?.email ?? '',
      schoolBoard: school?.board ?? '',
      schoolLogo: school?.logo_url ?? '',
      schoolWebsite: school?.website ?? '',
      examName,
      examId,
      sessionName: '',
      // A family's copy carries no signature block: the signed document is the
      // one the school issues, and a portal print that looks signed is a
      // forgery waiting to be photocopied.
      signatoryName: '',
      signatoryRole: '',
      gradeKey: legend,
      showMarks: template.show_marks,
      showGrade: template.show_grade,
      showRank: template.show_rank,
      showResult: template.show_result,
    });

    return ok(reportCardsHtml([merged], asTemplate, `${examName} — ${card.studentName}`));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'myReportCard' });
  }
}
