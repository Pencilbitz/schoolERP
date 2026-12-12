import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show PostgrestFilterBuilder;

import 'theme.dart';

/// The filters beside the search on the Students and Staff lists, and the
/// sheets they open.
///
/// ── Why these filters and these values ──────────────────────────────────────
/// They are the web's, so a list on the phone and a list in the browser,
/// narrowed the same way, are the same list:
///
///  * Students: `features/students/student-filters.tsx` — class (several at
///    once), section, gender, status and admission type. Its year picker is
///    not repeated here: the app's year chip already sets the year for every
///    screen, the Students list included.
///  * Staff: `app/(dashboard)/staff/staff-table.tsx` — department and status,
///    plus gender, which the staff room asked for on the phone.
///
/// The filters run in the database, never over the rows already fetched: the
/// lists are capped (60 students, 80 staff), so filtering on the phone would
/// only ever search the first page and call the rest "nobody".

const kGenders = ['Male', 'Female', 'Other'];

/// What the Students list is narrowed to. The default is the web's: active
/// children, every class.
@immutable
class StudentFilter {
  const StudentFilter({
    this.classes = const [],
    this.section,
    this.gender,
    this.status = 'active',
    this.needs,
  });

  /// `students.class_name` values. Text, as the column is.
  final List<String> classes;

  /// `students.section`, by name. Picking "A" with two classes chosen means
  /// both classes' A, which is what one `section = 'A'` does.
  final String? section;
  final String? gender;

  /// `active`, `inactive` or `all`.
  final String status;

  /// `'1'` with special needs, `'0'` regular admissions, null either.
  final String? needs;

  static const none = StudentFilter();

  bool get isDefault =>
      classes.isEmpty && section == null && gender == null && status == 'active' && needs == null;

  int get count =>
      (classes.isEmpty ? 0 : 1) +
      (section == null ? 0 : 1) +
      (gender == null ? 0 : 1) +
      (status == 'active' ? 0 : 1) +
      (needs == null ? 0 : 1);

  /// A new class choice clears the section, as the web's class dropdown does:
  /// a section is only meaningful among the classes it belongs to.
  StudentFilter withClasses(List<String> v) =>
      StudentFilter(classes: v, gender: gender, status: status, needs: needs);
  StudentFilter withSection(String? v) =>
      StudentFilter(classes: classes, section: v, gender: gender, status: status, needs: needs);
  StudentFilter withGender(String? v) =>
      StudentFilter(classes: classes, section: section, gender: v, status: status, needs: needs);
  StudentFilter withStatus(String v) =>
      StudentFilter(classes: classes, section: section, gender: gender, status: v, needs: needs);
  StudentFilter withNeeds(String? v) =>
      StudentFilter(classes: classes, section: section, gender: gender, status: status, needs: v);

  /// The same predicates `students/page.tsx` adds, on any select or count.
  PostgrestFilterBuilder<T> applyTo<T>(PostgrestFilterBuilder<T> q) {
    var out = q;
    if (status != 'all') out = out.eq('status', status);
    if (classes.length == 1) {
      out = out.eq('class_name', classes.first);
    } else if (classes.length > 1) {
      out = out.inFilter('class_name', classes);
    }
    if (section != null) out = out.eq('section', section!);
    if (gender != null) out = out.eq('gender', gender!);
    // A `details` key, not a column. Its opposite is not `neq.yes`: a child
    // nobody has answered the question for has no key at all, and `neq`
    // drops nulls — most of a school would vanish. The web's own reasoning.
    if (needs == '1') {
      out = out.eq('details->>special_needs', 'yes');
    } else if (needs == '0') {
      out = out.or('details->>special_needs.is.null,details->>special_needs.neq.yes');
    }
    return out;
  }
}

/// What the Staff list is narrowed to. The default is the web's roster:
/// everybody, active or not.
@immutable
class StaffFilter {
  const StaffFilter({this.department, this.gender, this.status = 'all'});

  /// A `departments.id`, or [noDepartment] for the people with none.
  final String? department;
  final String? gender;

  /// `all`, `active` or `inactive`.
  final String status;

  static const noDepartment = '__none__';
  static const none = StaffFilter();

  bool get isDefault => department == null && gender == null && status == 'all';

  int get count => (department == null ? 0 : 1) + (gender == null ? 0 : 1) + (status == 'all' ? 0 : 1);

  StaffFilter withDepartment(String? v) => StaffFilter(department: v, gender: gender, status: status);
  StaffFilter withGender(String? v) => StaffFilter(department: department, gender: v, status: status);
  StaffFilter withStatus(String v) => StaffFilter(department: department, gender: gender, status: v);

  PostgrestFilterBuilder<T> applyTo<T>(PostgrestFilterBuilder<T> q) {
    var out = q;
    if (status != 'all') out = out.eq('status', status);
    if (department == noDepartment) {
      out = out.isFilter('department_id', null);
    } else if (department != null) {
      out = out.eq('department_id', department!);
    }
    if (gender != null) out = out.eq('gender', gender!);
    return out;
  }
}

/// One class the Students filter offers, with the sections it has.
@immutable
class ClassChoice {
  const ClassChoice(this.name, this.sections);
  final String name;
  final List<String> sections;
}

/// The sections offered once classes are chosen: every section of every
/// chosen class, each name once, in the school's numeric-aware order.
List<String> sectionsOf(List<ClassChoice> options, List<String> chosen) {
  final seen = <String>{};
  for (final klass in options) {
    if (!chosen.contains(klass.name)) continue;
    seen.addAll(klass.sections);
  }
  final list = seen.toList()..sort(_natural);
  return list;
}

int _natural(String a, String b) {
  final na = int.tryParse(a), nb = int.tryParse(b);
  if (na != null && nb != null) return na.compareTo(nb);
  return a.toLowerCase().compareTo(b.toLowerCase());
}

// ═══════════════════════════ The strip ═══════════════════════════

/// One filter in the strip: its name, and what it is set to (null = any).
class FilterSlot {
  const FilterSlot({required this.label, this.value, required this.onTap, this.enabled = true});
  final String label;
  final String? value;
  final VoidCallback onTap;
  final bool enabled;
}

/// A sideways row of filter chips under a search box. A chip that is set
/// reads its value ("Class: UKG") and is drawn in the brand colour; "Clear"
/// appears once anything is set.
class FilterStrip extends StatelessWidget {
  const FilterStrip({super.key, required this.slots, this.onClear});
  final List<FilterSlot> slots;
  final VoidCallback? onClear;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(children: [
        for (final s in slots) ...[
          _Chip(slot: s),
          const SizedBox(width: 7),
        ],
        if (onClear != null)
          TextButton(
            onPressed: onClear,
            // The chips' own height, so the row does not grow when Clear
            // appears (a TextButton pads itself to 48 by default).
            style: TextButton.styleFrom(
              foregroundColor: c.brandInk,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              minimumSize: const Size(0, 40),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: const Text('Clear', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
          ),
      ]),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.slot});
  final FilterSlot slot;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final set = slot.value != null;
    final fg = !slot.enabled ? c.faint : (set ? c.brandSolid : c.ink);
    return Semantics(
      button: true,
      label: set ? '${slot.label}: ${slot.value}' : 'Filter by ${slot.label.toLowerCase()}',
      child: GestureDetector(
        onTap: slot.enabled ? slot.onTap : null,
        child: Container(
          constraints: const BoxConstraints(minHeight: 40),
          padding: const EdgeInsets.fromLTRB(12, 7, 8, 7),
          decoration: BoxDecoration(
            color: set ? c.brandSolid.withValues(alpha: 0.10) : c.card,
            borderRadius: BorderRadius.circular(99),
            border: Border.all(color: set ? c.brandSolid : c.hairline),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 240),
              child: Text(
                set ? '${slot.label}: ${slot.value}' : slot.label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: fg),
              ),
            ),
            const SizedBox(width: 2),
            Icon(Icons.keyboard_arrow_down, size: 18, color: fg),
          ]),
        ),
      ),
    );
  }
}

// ═══════════════════════════ The sheets ═══════════════════════════

Future<T?> _sheet<T>(
  BuildContext context, {
  required String title,
  String? sub,
  required Widget Function(BuildContext, StateSetter) body,
  Widget Function(BuildContext, StateSetter)? footer,
}) =>
    showModalBottomSheet<T>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setState) {
        final c = ctx.sr;
        return Container(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.8),
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          ),
          padding: EdgeInsets.fromLTRB(20, 14, 20, 16 + MediaQuery.of(ctx).padding.bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Center(
              child: Container(
                width: 38,
                height: 4,
                decoration: BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            const SizedBox(height: 14),
            Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            if (sub != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(sub, style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted)),
              ),
            const SizedBox(height: 10),
            Flexible(child: SingleChildScrollView(child: body(ctx, setState))),
            if (footer != null) ...[const SizedBox(height: 12), footer(ctx, setState)],
          ]),
        );
      }),
    );

/// The answer from a one-choice sheet: [value] is null for "any".
class Picked<T> {
  const Picked(this.value);
  final T? value;
}

/// One choice from a list, the first row being "any". Null when dismissed.
Future<Picked<T>?> pickOne<T>(
  BuildContext context, {
  required String title,
  required String anyLabel,
  required List<(T, String)> options,
  required T? current,
  bool allowAny = true,
}) =>
    _sheet<Picked<T>>(
      context,
      title: title,
      body: (ctx, _) => Column(children: [
        if (allowAny) _OptionRow(label: anyLabel, selected: current == null, onTap: () => Navigator.of(ctx).pop(Picked<T>(null))),
        for (final (value, label) in options)
          _OptionRow(label: label, selected: current == value, onTap: () => Navigator.of(ctx).pop(Picked<T>(value))),
      ]),
    );

/// Several choices at once (the web's class filter). Null when dismissed;
/// an empty list means "every class".
Future<List<String>?> pickMany(
  BuildContext context, {
  required String title,
  String? sub,
  required List<String> options,
  required List<String> current,
}) {
  final chosen = {...current};
  return _sheet<List<String>>(
    context,
    title: title,
    sub: sub,
    body: (ctx, setState) => Column(children: [
      for (final o in options)
        _OptionRow(
          label: o,
          multi: true,
          selected: chosen.contains(o),
          onTap: () => setState(() => chosen.contains(o) ? chosen.remove(o) : chosen.add(o)),
        ),
    ]),
    footer: (ctx, setState) => Row(children: [
      Expanded(
        child: OutlinedButton(
          onPressed: () => Navigator.of(ctx).pop(const <String>[]),
          child: const Text('All classes'),
        ),
      ),
      const SizedBox(width: 10),
      Expanded(
        child: FilledButton(
          // In the order the school lists its classes, not the order tapped.
          onPressed: () => Navigator.of(ctx).pop([for (final o in options) if (chosen.contains(o)) o]),
          child: Text(chosen.isEmpty ? 'Show all' : 'Show ${chosen.length}'),
        ),
      ),
    ]),
  );
}

class _OptionRow extends StatelessWidget {
  const _OptionRow({required this.label, required this.selected, required this.onTap, this.multi = false});
  final String label;
  final bool selected, multi;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        constraints: const BoxConstraints(minHeight: 48),
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
        child: Row(children: [
          Icon(
            multi
                ? (selected ? Icons.check_box : Icons.check_box_outline_blank)
                : (selected ? Icons.radio_button_checked : Icons.radio_button_unchecked),
            size: 22,
            color: selected ? c.brandSolid : c.faint,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(label,
                style: TextStyle(fontSize: 14.5, fontWeight: selected ? FontWeight.w600 : FontWeight.w400)),
          ),
        ]),
      ),
    );
  }
}

// ═══════════════════════════ Which door ═══════════════════════════

/// The web's "This school admits through the Admission Desk" question
/// (`features/students/direct-enrol-dialog.tsx`), asked before a blank
/// student form opens. True = enrol here anyway, false = go to Admission,
/// null = neither (the sheet was dismissed).
Future<bool?> askEnrolDoor(BuildContext context, {required int openRecords}) => _sheet<bool>(
      context,
      title: 'This school admits through the Admission Desk',
      sub: 'Confirming an admission creates the student record for you — with the admission number '
          'from the register, the seat counted against the class, the fee category decided at '
          'evaluation, and the enquiry linked to the child.',
      body: (ctx, _) {
        final c = ctx.sr;
        const skipped = [
          'No admission record exists, so the child appears in no intake count and no admission report.',
          'The admission number is typed here rather than issued by the register, and the class seat plan is not touched.',
          'Nothing owed at the counter is collected — an admission fee has to be charged through Fees afterwards.',
        ];
        return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Enrolling here instead:', style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          for (final line in skipped)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('•  ', style: TextStyle(fontSize: 13, color: c.faint)),
                Expanded(child: Text(line, style: TextStyle(fontSize: 13, height: 1.4, color: c.muted))),
              ]),
            ),
          if (openRecords > 0) ...[
            const SizedBox(height: 6),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: c.hairline.withValues(alpha: 0.35),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                '${openRecords == 1 ? 'One record is' : '$openRecords records are'} still open in this '
                'year\'s pipeline — this child may already be one of them.',
                style: const TextStyle(fontSize: 13, height: 1.4),
              ),
            ),
          ],
        ]);
      },
      footer: (ctx, _) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        FilledButton.icon(
          onPressed: () => Navigator.of(ctx).pop(false),
          icon: const Icon(Icons.arrow_forward, size: 18),
          label: const Text('Go to Admission'),
        ),
        const SizedBox(height: 6),
        // The direct answer is the quiet one, as on the web: offered, but not
        // the button a hurried tap lands on.
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(true),
          child: const Text('Enrol directly anyway'),
        ),
      ]),
    );
