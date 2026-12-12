import 'package:flutter/material.dart';

import 'directory_filters.dart' show askEnrolDoor;
import 'record_data.dart';
import 'theme.dart';
import 'widgets.dart';

/// Add a student or a member of staff, or change their record — the school's
/// own form, as the web draws it.
///
/// Nothing about the form is decided here. The groups, the order, the labels,
/// which fields are asked and which are required all come from the school's
/// layout through `/api/mobile/{students,staff}/form`, and saving goes back
/// through the web's own actions — see [RecordApi]. This screen draws inputs
/// and reports what the server said.
///
/// Pops with the record's id when something was saved, so the screen that
/// opened it can reload.
class RecordFormScreen extends StatefulWidget {
  const RecordFormScreen({
    super.key,
    required this.kind,
    this.id,
    this.name = '',
    this.preloaded,
    this.stage,
    this.quick = false,
    this.onQuickAdd,
  });

  final RecordKind kind;

  /// A new admission record taken the short way — the web's Quick add: the
  /// year, the class, the name and the fields the school ticked for it.
  final bool quick;

  /// Offered on the full new-admission form: swaps it for Quick add.
  final VoidCallback? onQuickAdd;

  /// For a new admission record: the stage it starts at, which decides the
  /// form (an application asks more than an enquiry).
  final String? stage;

  /// A form to draw instead of asking the server — tests only.
  @visibleForTesting
  final RecordForm? preloaded;

  /// Null to add a new record.
  final String? id;
  final String name;

  @override
  State<RecordFormScreen> createState() => _RecordFormScreenState();
}

class _RecordFormScreenState extends State<RecordFormScreen> {
  RecordForm? _form;
  String? _loadError;
  bool _loading = true;
  bool _saving = false;
  String? _saveError;

  /// What was loaded, and what is on screen now.
  Map<String, Object?> _before = {};
  final Map<String, Object?> _values = {};
  Map<String, String> _errors = {};

  final Map<String, TextEditingController> _text = {};
  final Map<String, GlobalKey> _keys = {};

  bool get _adding => widget.id == null;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _text.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    final res = widget.preloaded != null
        ? LoadedForm(form: widget.preloaded)
        : await RecordApi.form(widget.kind, widget.id, stage: widget.stage, quick: widget.quick);
    if (!mounted) return;
    final form = res.form;
    setState(() {
      _loading = false;
      _loadError = res.error;
      _form = form;
      if (form != null) {
        _before = Map.of(form.values);
        _values
          ..clear()
          ..addAll(form.values);
        for (final f in form.fields) {
          _keys[f.id] = GlobalKey();
          if (!f.isSelect && !f.isBool && !f.isDate) {
            final c = _text.putIfAbsent(f.id, TextEditingController.new);
            c.text = _values[f.id]?.toString() ?? '';
          }
        }
      }
    });
    final open = res.enrolOpenRecords;
    if (form != null && widget.id == null && open != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _askDoor(open));
    }
  }

  /// The web asks before the blank form opens; the phone asks over it, since
  /// the answer arrives with the form. "Go to Admission" swaps this screen for
  /// the Admission Desk; dismissing the question closes the form, as closing
  /// the web's dialog leaves the student list where it was.
  Future<void> _askDoor(int openRecords) async {
    if (!mounted) return;
    final direct = await askEnrolDoor(context, openRecords: openRecords);
    if (!mounted || direct == true) return;
    if (direct == false) {
      await Navigator.of(context).pushReplacementNamed('/staff/admission');
    } else {
      Navigator.of(context).pop();
    }
  }

  void _set(RecordField field, Object? value) {
    setState(() {
      _values[field.id] = value;
      _errors.remove(field.id);
      _clearOrphans();
    });
  }

  /// A dependent choice that the new parent no longer offers is cleared, so a
  /// child moved to Class 6 is not saved into Class 5's section B.
  void _clearOrphans() {
    final form = _form;
    if (form == null) return;
    var changed = true;
    while (changed) {
      changed = false;
      for (final f in form.fields) {
        if (f.dependsOn == null) continue;
        final v = _values[f.id]?.toString() ?? '';
        if (v.isEmpty) continue;
        final key = f.dependsOn!.map((d) => _values[d]?.toString() ?? '').join('|');
        final offered = f.optionsBy?[key] ?? const <FieldOption>[];
        if (!offered.any((o) => o.value == v)) {
          _values[f.id] = null;
          changed = true;
        }
      }
    }
  }

  Future<void> _save() async {
    final form = _form;
    if (form == null || _saving) return;
    FocusScope.of(context).unfocus();

    final missing = form.missing(_values);
    if (missing.isNotEmpty) {
      setState(() {
        _errors = missing;
        _saveError = 'Please fill in the fields marked below.';
      });
      _scrollToFirstError();
      return;
    }

    final changes = RecordForm.changes(_before, _values);
    if (!_adding && changes.isEmpty) {
      Navigator.of(context).pop();
      return;
    }

    setState(() {
      _saving = true;
      _saveError = null;
    });
    final res = await RecordApi.save(widget.kind, widget.id, _adding ? _values : changes, stage: widget.stage);
    if (!mounted) return;
    setState(() => _saving = false);

    if (res.ok) {
      final what = switch (widget.kind) {
        RecordKind.student => 'Student',
        RecordKind.staff => 'Staff member',
        RecordKind.admission => 'Admission record',
      };
      final number = res.number;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(_adding
            ? '$what added${number != null && number.isNotEmpty ? ' · $number' : ''}'
            : 'Changes saved'),
      ));
      Navigator.of(context).pop(res.id ?? widget.id);
      return;
    }
    setState(() {
      _errors = res.fieldErrors;
      _saveError = res.message ?? 'The record could not be saved.';
    });
    _scrollToFirstError();
  }

  void _scrollToFirstError() {
    final form = _form;
    if (form == null) return;
    for (final f in form.fields) {
      if (_errors.containsKey(f.id)) {
        final ctx = _keys[f.id]?.currentContext;
        if (ctx != null) {
          Scrollable.ensureVisible(ctx, duration: const Duration(milliseconds: 300), alignment: 0.2);
        }
        return;
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final title = _adding
        ? switch (widget.kind) {
            RecordKind.student => 'Add student',
            RecordKind.staff => 'Add staff member',
            RecordKind.admission => widget.quick ? 'Quick add' : 'New admission',
          }
        : (widget.name.isEmpty ? 'Edit record' : 'Edit ${widget.name}');
    final form = _form;

    return SRScaffold(
      header: PageHead(
        title: title,
        sub: _adding
            ? (widget.quick ? 'Just the essentials — the rest can wait' : 'The school\'s own form, as on the web')
            : 'Change what the school holds on file',
        glyph: switch (widget.kind) {
          RecordKind.student => 'students',
          RecordKind.staff => 'staff',
          RecordKind.admission => 'admission',
        },
      ),
      bottom: form != null && form.canEdit
          ? Center(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Row(children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: _saving ? null : () => Navigator.of(context).maybePop(),
                      child: const Text('Cancel'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    flex: 2,
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(backgroundColor: c.brandSolid),
                      onPressed: _saving ? null : _save,
                      icon: _saving
                          ? const SizedBox(
                              width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                          : Icon(_adding ? Icons.person_add_alt_1 : Icons.check, size: 18),
                      label: Text(_saving ? 'Saving…' : (_adding ? 'Add' : 'Save changes')),
                    ),
                  ),
                ]),
              ),
            )
          : null,
      children: [
        if (_loading)
          SRCard(
            child: Row(children: [
              SizedBox(
                  width: 15, height: 15, child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid)),
              const SizedBox(width: 11),
              Text('Opening the form…', style: TextStyle(fontSize: 13, color: c.muted)),
            ]),
          )
        else if (form == null)
          _Problem(message: _loadError ?? 'Could not open the form.', onRetry: _load)
        else
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (!form.canEdit)
              _Banner(
                  text: form.readOnlyReason ?? 'You can read this record but not change it.', tone: Tone.warning),
            if (_saveError != null) _Banner(text: _saveError!, tone: Tone.destructive),
            if (_adding && widget.onQuickAdd != null && form.canEdit) ...[
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: _saving ? null : widget.onQuickAdd,
                  icon: const Icon(Icons.bolt, size: 18),
                  label: const Text('Quick add'),
                ),
              ),
              const SizedBox(height: 14),
            ],
            for (final g in form.groups) ...[
              _GroupHead(title: g.title, description: g.description),
              SRCard(
                padding: const EdgeInsets.fromLTRB(14, 14, 14, 4),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  for (final f in g.fields)
                    KeyedSubtree(
                      key: _keys[f.id],
                      child: Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: _input(context, f, enabled: form.canEdit && !f.readOnly && !_saving),
                      ),
                    ),
                ]),
              ),
              const SizedBox(height: 16),
            ],
            if (_adding)
              Text(
                'Everything you leave out can be filled in later from the record.',
                style: TextStyle(fontSize: 11.5, color: c.faint),
              ),
          ]),
      ],
    );
  }

  InputDecoration _decoration(BuildContext context, RecordField f) {
    final c = context.sr;
    OutlineInputBorder border(Color color, [double w = 1]) => OutlineInputBorder(
        borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: color, width: w));
    return InputDecoration(
      labelText: f.required ? '${f.label} *' : f.label,
      hintText: f.placeholder,
      helperText: f.hint,
      helperMaxLines: 3,
      errorText: _errors[f.id],
      errorMaxLines: 3,
      isDense: true,
      filled: true,
      fillColor: c.page,
      border: border(c.hairline),
      enabledBorder: border(c.hairline),
      focusedBorder: border(c.brandSolid, 1.5),
      labelStyle: TextStyle(fontSize: 13, color: c.muted),
    );
  }

  Widget _input(BuildContext context, RecordField f, {required bool enabled}) {
    if (f.isBool) {
      final v = _values[f.id];
      final on = v == true || v == 'true' || v == 'yes';
      return InputDecorator(
        decoration: _decoration(context, f).copyWith(labelText: null, hintText: null),
        child: Row(children: [
          Expanded(child: Text(f.required ? '${f.label} *' : f.label, style: const TextStyle(fontSize: 13.5))),
          Switch(value: on, onChanged: enabled ? (x) => _set(f, x) : null),
        ]),
      );
    }

    if (f.isSelect) {
      final choices = f.choices(_values);
      final current = _values[f.id]?.toString() ?? '';
      final waiting = f.dependsOn != null && choices.isEmpty;
      return DropdownButtonFormField<String>(
        key: ValueKey('${f.id}:${choices.length}:$current'),
        initialValue: current.isEmpty ? null : current,
        isExpanded: true,
        decoration: _decoration(context, f).copyWith(
          helperText: waiting
              ? (f.dependsOn!.length > 1 || f.key == 'section'
                  ? 'Choose the class first — or this class has no sections set up.'
                  : 'Nothing to choose from for the selection above yet.')
              : f.hint,
        ),
        items: [
          if (!f.required) const DropdownMenuItem(value: '', child: Text('Not set')),
          for (final o in choices)
            DropdownMenuItem(value: o.value, child: Text(o.label, overflow: TextOverflow.ellipsis)),
        ],
        onChanged: enabled ? (v) => _set(f, (v ?? '').isEmpty ? null : v) : null,
      );
    }

    if (f.isDate) {
      final raw = _values[f.id]?.toString() ?? '';
      final parsed = DateTime.tryParse(raw);
      return InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: !enabled
            ? null
            : () async {
                final now = DateTime.now();
                final picked = await showDatePicker(
                  context: context,
                  initialDate: parsed ?? now,
                  firstDate: DateTime(1940),
                  lastDate: DateTime(now.year + 5, 12, 31),
                );
                if (picked != null) {
                  _set(
                      f,
                      '${picked.year.toString().padLeft(4, '0')}-'
                      '${picked.month.toString().padLeft(2, '0')}-'
                      '${picked.day.toString().padLeft(2, '0')}');
                }
              },
        child: InputDecorator(
          decoration: _decoration(context, f).copyWith(
            suffixIcon: raw.isNotEmpty && enabled && !f.required
                ? IconButton(
                    icon: const Icon(Icons.close, size: 18),
                    tooltip: 'Clear',
                    onPressed: () => _set(f, null),
                  )
                : const Icon(Icons.calendar_today_outlined, size: 18),
          ),
          isEmpty: raw.isEmpty,
          child: Text(parsed == null ? raw : _longDate(parsed), style: const TextStyle(fontSize: 14)),
        ),
      );
    }

    final controller = _text[f.id]!;
    return TextField(
      controller: controller,
      enabled: enabled,
      minLines: f.type == 'multiline' ? 2 : 1,
      maxLines: f.type == 'multiline' || f.wide ? 4 : 1,
      keyboardType: switch (f.type) {
        'number' => const TextInputType.numberWithOptions(decimal: true),
        'tel' => TextInputType.phone,
        'email' => TextInputType.emailAddress,
        'multiline' => TextInputType.multiline,
        _ => TextInputType.text,
      },
      textCapitalization:
          f.type == 'text' || f.type == 'multiline' ? TextCapitalization.words : TextCapitalization.none,
      decoration: _decoration(context, f),
      onChanged: (v) {
        _values[f.id] = v;
        if (_errors.containsKey(f.id)) setState(() => _errors.remove(f.id));
      },
    );
  }
}

String _longDate(DateTime t) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return '${t.day.toString().padLeft(2, '0')} ${months[t.month - 1]} ${t.year}';
}

class _GroupHead extends StatelessWidget {
  const _GroupHead({required this.title, this.description});
  final String title;
  final String? description;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8, left: 2),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title.toUpperCase(),
            style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, letterSpacing: 0.9, color: c.muted)),
        if ((description ?? '').isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(description!, style: TextStyle(fontSize: 11.5, color: c.faint)),
          ),
      ]),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.text, required this.tone});
  final String text;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.tone[tone]!.withValues(alpha: 0.35)),
      ),
      child: Text(text, style: TextStyle(fontSize: 13, color: c.tone[tone], height: 1.35)),
    );
  }
}

class _Problem extends StatelessWidget {
  const _Problem({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(message, style: TextStyle(fontSize: 13, color: c.muted, height: 1.4)),
        const SizedBox(height: 10),
        TextButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh, size: 16), label: const Text('Try again')),
      ]),
    );
  }
}
