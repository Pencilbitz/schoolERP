import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'admission_data.dart';
import 'admission_papers.dart';
import 'admission_print.dart';
import 'app_state.dart';
import 'chat_screens.dart' show toast, fieldDeco;
import 'directory_filters.dart';
import 'record_data.dart' show RecordKind;
import 'record_form.dart';
import 'parent_screens.dart' show Meter;
import 'theme.dart';
import 'widgets.dart';

/// The admission desk's working screens: the applications list with the web
/// pipeline's filters, the record form (add and edit), one record with its
/// stage moves, decision, follow-ups and Confirm admission, and the filtered
/// analytics the dashboard draws under its season figures.
///
/// Every write goes through `AdmissionDesk`, which makes the same calls the
/// web's server actions make. See `admission_data.dart`.

AdmissionDesk get _desk => AdmissionDesk.I;

const _months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

String _day(String? iso) {
  final t = DateTime.tryParse(iso ?? '');
  if (t == null) return '';
  return '${t.day} ${_months[t.month - 1]} ${t.year}';
}

String _shortDay(DateTime? t) =>
    t == null ? '' : '${t.day} ${_months[t.month - 1]}';

Tone admStageTone(String key) => switch (key) {
  'application' => Tone.info,
  'evaluation' => Tone.warning,
  'confirmation' => Tone.success,
  _ => Tone.neutral,
};

Tone admOutcomeTone(String key) => switch (key) {
  'shortlist' => Tone.info,
  'waitlist' => Tone.warning,
  'confirmed' => Tone.success,
  'rejected' => Tone.destructive,
  _ => Tone.neutral,
};

/// The decision when there is one, the stage otherwise — the web list's rule.
Widget admStatusPill(AdmRecord r) {
  final o = r.outcome;
  if (o != null && admOutcomeLabels.containsKey(o)) {
    return Pill(admOutcomeLabels[o]!, tone: admOutcomeTone(o));
  }
  return Pill(admStageLabel(r.status), tone: admStageTone(r.status));
}

Future<void> openAdmissionRecord(BuildContext context, String id) =>
    Navigator.of(context).push(
      MaterialPageRoute(
        settings: const RouteSettings(name: '/staff/admission'),
        builder: (_) => AdmissionRecordScreen(id: id),
      ),
    );

Future<void> openAdmissionList(
  BuildContext context, {
  AdmFilter filter = AdmFilter.none,
}) => Navigator.of(context).push(
  MaterialPageRoute(
    settings: const RouteSettings(name: '/staff/admission'),
    builder: (_) => AdmissionListScreen(initial: filter),
  ),
);

/// Opens the form; answers the new record's id when one was created.
/// Opens the school's own admission form — the web's layout, its custom
/// fields and its required list — for a new record or [record]. Answers the
/// record's id once saved.
///
/// A new record asks first which stage it starts at, when the school lets
/// records start at more than one: an application's form asks more than an
/// enquiry's.
///
/// [quick] opens the web's Quick add instead: the year, the class, the name
/// and the fields the school ticked for it, saved through the same action.
/// The full form offers Quick add too, as the web's "New enquiry" page does.
Future<String?> openAdmissionForm(BuildContext context, {AdmRecord? record, bool quick = false}) async {
  String? stage;
  if (record == null) {
    if (!_desk.loaded) await _desk.load();
    if (!context.mounted) return null;
    final stages = _desk.entryStages;
    if (stages.length > 1) {
      final pick = await pickOne<String>(
        context,
        title: 'Start this record at',
        anyLabel: '',
        allowAny: false,
        options: [for (final st in stages) (st, admStageLabel(st))],
        current: stages.first,
      );
      if (pick?.value == null || !context.mounted) return null;
      stage = pick!.value;
    } else {
      stage = stages.isEmpty ? 'enquiry' : stages.first;
    }
  }
  const toQuick = '\u0000quick';
  Future<String?> open(bool short) => Navigator.of(context).push<String>(
    MaterialPageRoute(
      settings: const RouteSettings(name: '/staff/admission'),
      builder: (ctx) => RecordFormScreen(
        kind: RecordKind.admission,
        id: record?.id,
        name: record?.name ?? '',
        stage: stage,
        quick: short && record == null,
        onQuickAdd: record == null && !short ? () => Navigator.of(ctx).pop(toQuick) : null,
      ),
    ),
  );
  var id = await open(quick);
  if (id == toQuick) {
    if (!context.mounted) return null;
    id = await open(true);
  }
  if (id != null) await _desk.load(force: true);
  return id;
}

Future<String?> _pickDate(
  BuildContext context,
  String? current, {
  DateTime? first,
  DateTime? last,
}) async {
  final now = DateTime.now();
  final d = await showDatePicker(
    context: context,
    initialDate: DateTime.tryParse(current ?? '') ?? now,
    firstDate: first ?? DateTime(now.year - 25),
    lastDate: last ?? DateTime(now.year + 3),
  );
  return d == null ? null : admIsoDay(d);
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 14, bottom: 6),
    child: Text(
      text,
      style: TextStyle(
        fontSize: 12.5,
        fontWeight: FontWeight.w600,
        color: context.sr.muted,
      ),
    ),
  );
}

/// A tappable box that reads like a text field: dates and choices.
class _PickBox extends StatelessWidget {
  const _PickBox({
    required this.value,
    required this.hint,
    required this.onTap,
    this.icon,
  });
  final String? value;
  final String hint;
  final VoidCallback? onTap;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final v = (value ?? '').trim();
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 13),
        decoration: BoxDecoration(
          color: c.canvas,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: c.hairline),
        ),
        child: Row(
          children: [
            Expanded(
              child: Text(
                v.isEmpty ? hint : v,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13.5,
                  color: v.isEmpty ? c.faint : c.ink,
                ),
              ),
            ),
            Icon(icon ?? Icons.keyboard_arrow_down, size: 18, color: c.muted),
          ],
        ),
      ),
    );
  }
}

class _Skel extends StatelessWidget {
  const _Skel({this.height = 14});
  final double height;
  @override
  Widget build(BuildContext context) => Container(
    height: height,
    margin: const EdgeInsets.symmetric(vertical: 5),
    decoration: BoxDecoration(
      color: context.sr.hairline.withValues(alpha: 0.7),
      borderRadius: BorderRadius.circular(6),
    ),
  );
}

// ═══════════════════════════ Filters (shared) ═══════════════════════════

/// The filter strip the list and the dashboard both carry. Classes and
/// sources are offered from the season itself, so nothing is offered that
/// would narrow to nobody.
class AdmFilterStrip extends StatelessWidget {
  const AdmFilterStrip({
    super.key,
    required this.filter,
    required this.onChanged,
    this.showOutcome = true,
  });
  final AdmFilter filter;
  final ValueChanged<AdmFilter> onChanged;
  final bool showOutcome;

  @override
  Widget build(BuildContext context) {
    final classes = <String>{
      for (final r in _desk.season)
        if (r.className != null) r.className!,
    }.toList()..sort();
    final sources = <String>{
      for (final r in _desk.season)
        if (r.source != null) r.source!,
    }.toList()..sort();
    String? many(List<String> v, String Function(String) label) => v.isEmpty
        ? null
        : (v.length == 1 ? label(v.first) : '${v.length} chosen');
    const followLabels = {
      'overdue': 'Overdue',
      'today': 'Due today',
      'week': 'Next 7 days',
      'none': 'None promised',
    };
    final range = filter.from == null && filter.to == null
        ? null
        : '${filter.from == null ? '…' : _shortDay(DateTime.parse(filter.from!))} – '
              '${filter.to == null ? '…' : _shortDay(DateTime.parse(filter.to!))}';

    return FilterStrip(
      onClear: filter.count == 0
          ? null
          : () =>
                onChanged(AdmFilter(stage: filter.stage, query: filter.query)),
      slots: [
        FilterSlot(
          label: 'Class',
          value: many(filter.classes, (s) => s),
          enabled: classes.isNotEmpty,
          onTap: () async {
            final v = await pickMany(
              context,
              title: 'Class applied for',
              options: classes,
              current: filter.classes,
            );
            if (v != null) onChanged(filter.copy(classes: v));
          },
        ),
        FilterSlot(
          label: 'Source',
          value: many(filter.sources, admSourceLabel),
          enabled: sources.isNotEmpty,
          onTap: () async {
            final v = await pickOne<String>(
              context,
              title: 'How they reached you',
              anyLabel: 'Every source',
              options: [for (final s in sources) (s, admSourceLabel(s))],
              current: filter.sources.length == 1 ? filter.sources.first : null,
            );
            if (v != null) {
              onChanged(
                filter.copy(sources: v.value == null ? const [] : [v.value!]),
              );
            }
          },
        ),
        if (showOutcome)
          FilterSlot(
            label: 'Decision',
            value: filter.outcome == null
                ? null
                : (filter.outcome == 'none'
                      ? 'Undecided'
                      : admOutcomeLabels[filter.outcome]),
            onTap: () async {
              final v = await pickOne<String>(
                context,
                title: 'Decision',
                anyLabel: 'Any decision',
                options: [
                  ('none', 'No decision yet'),
                  for (final e in admOutcomeLabels.entries) (e.key, e.value),
                ],
                current: filter.outcome,
              );
              if (v != null) onChanged(filter.copy(outcome: v.value));
            },
          ),
        FilterSlot(
          label: 'Channel',
          value: filter.channel == null
              ? null
              : (filter.channel == 'online' ? 'Portal' : 'Counter'),
          onTap: () async {
            final v = await pickOne<String>(
              context,
              title: 'How the record arrived',
              anyLabel: 'Both',
              options: const [
                ('online', 'Through the portal'),
                ('counter', 'Taken at the counter'),
              ],
              current: filter.channel,
            );
            if (v != null) onChanged(filter.copy(channel: v.value));
          },
        ),
        FilterSlot(
          label: 'Gender',
          value: filter.gender,
          onTap: () async {
            final v = await pickOne<String>(
              context,
              title: 'Gender',
              anyLabel: 'Any gender',
              options: [for (final g in admGenders) (g, g)],
              current: filter.gender,
            );
            if (v != null) onChanged(filter.copy(gender: v.value));
          },
        ),
        FilterSlot(
          label: 'Follow-up',
          value: followLabels[filter.followUp],
          onTap: () async {
            final v = await pickOne<String>(
              context,
              title: 'Follow-up',
              anyLabel: 'Any',
              options: [for (final e in followLabels.entries) (e.key, e.value)],
              current: filter.followUp,
            );
            if (v != null) onChanged(filter.copy(followUp: v.value));
          },
        ),
        FilterSlot(
          label: 'Taken',
          value: range,
          onTap: () async {
            final now = DateTime.now();
            final picked = await showDateRangePicker(
              context: context,
              firstDate: DateTime(now.year - 3),
              lastDate: DateTime(now.year + 1),
              initialDateRange: filter.from != null && filter.to != null
                  ? DateTimeRange(
                      start: DateTime.parse(filter.from!),
                      end: DateTime.parse(filter.to!),
                    )
                  : null,
            );
            if (picked != null) {
              onChanged(
                filter.copy(
                  from: admIsoDay(picked.start),
                  to: admIsoDay(picked.end),
                ),
              );
            }
          },
        ),
      ],
    );
  }
}

// ═══════════════════════════ The list ═══════════════════════════

class AdmissionListScreen extends StatefulWidget {
  const AdmissionListScreen({super.key, this.initial = AdmFilter.none});
  final AdmFilter initial;
  @override
  State<AdmissionListScreen> createState() => _AdmissionListScreenState();
}

class _AdmissionListScreenState extends State<AdmissionListScreen>
    with YearAware<AdmissionListScreen> {
  late AdmFilter _f = widget.initial;
  final _search = TextEditingController();

  @override
  void onYearChanged() => _desk.load(force: true);

  @override
  void initState() {
    super.initState();
    _search.text = _f.query;
    WidgetsBinding.instance.addPostFrameCallback((_) => _desk.load());
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _add() async {
    final id = await openAdmissionForm(context);
    if (id != null && mounted) await openAdmissionRecord(context, id);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _desk,
    builder: (context, _) => _build(context),
  );

  Widget _build(BuildContext context) {
    final c = context.sr;
    final today = admIsoDay(DateTime.now());
    final base = [
      for (final r in _desk.season)
        if (_f.withoutStage.matches(r, _desk.nextFollowup, today)) r,
    ];
    final rows = _f.stage == null
        ? base
        : [
            for (final r in base)
              if (r.status == _f.stage) r,
          ];
    final loading = _desk.loading && !_desk.loaded;

    return SRScaffold(
      header: PageHead(
        title: 'Applications',
        sub: loading
            ? 'Reading the season…'
            : '${rows.length} of ${_desk.season.length} records',
        glyph: 'admission',
        trailing: _desk.canEdit
            ? IconButton.filled(
                tooltip: 'New record',
                onPressed: _add,
                icon: const Icon(Icons.add),
              )
            : null,
      ),
      dock: staffDock,
      children: [
        TextField(
          controller: _search,
          onChanged: (v) => setState(() => _f = _f.copy(query: v)),
          decoration: fieldDeco(
            c,
            'Name, parent, phone or number',
            prefix: Icon(Icons.search, size: 19, color: c.muted),
          ),
        ),
        const SizedBox(height: 10),
        AdmFilterStrip(filter: _f, onChanged: (v) => setState(() => _f = v)),
        const SizedBox(height: 10),
        // The stage tabs, each counting over the other filters.
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              for (final st in [null, ...admStages]) ...[
                ChoiceChip(
                  label: Text(
                    '${st == null ? 'All' : admStageLabel(st)} · ${st == null ? base.length : base.where((r) => r.status == st).length}',
                  ),
                  selected: _f.stage == st,
                  onSelected: (_) => setState(() => _f = _f.copy(stage: st)),
                ),
                const SizedBox(width: 7),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        if (_desk.error != null)
          SRCard(
            child: Row(
              children: [
                Icon(
                  Icons.cloud_off_outlined,
                  size: 17,
                  color: c.tone[Tone.warning],
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    _desk.error!,
                    style: TextStyle(fontSize: 12.5, color: c.muted),
                  ),
                ),
                TextButton(
                  onPressed: () => _desk.load(force: true),
                  child: const Text('Retry'),
                ),
              ],
            ),
          ),
        if (loading)
          SRCard(
            child: Column(
              children: [for (var i = 0; i < 5; i++) const _Skel(height: 18)],
            ),
          )
        else if (rows.isEmpty)
          SRCard(
            child: Column(
              children: [
                Icon(Icons.inbox_outlined, size: 30, color: c.faint),
                const SizedBox(height: 8),
                Text(
                  _desk.season.isEmpty
                      ? 'Nobody has enquired for this year yet.'
                      : 'No record matches these filters.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 13, color: c.muted),
                ),
                if (_desk.season.isEmpty && _desk.canEdit) ...[
                  const SizedBox(height: 12),
                  BrandButton(
                    'Take the first enquiry',
                    icon: Icons.add,
                    onTap: _add,
                  ),
                ],
              ],
            ),
          )
        else
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            child: Column(
              children: [
                for (final (i, r) in rows.take(400).indexed) ...[
                  if (i > 0) Container(height: 1, color: c.hairline),
                  _RecordRow(
                    record: r,
                    index: i,
                    nextFollowup: _desk.nextFollowup[r.id],
                    today: today,
                  ),
                ],
              ],
            ),
          ),
        if (rows.length > 400)
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Text(
              'Showing the newest 400. Narrow the filters to find the rest.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: c.faint),
            ),
          ),
      ],
    );
  }
}

class _RecordRow extends StatelessWidget {
  const _RecordRow({
    required this.record,
    required this.index,
    this.nextFollowup,
    required this.today,
  });
  final AdmRecord record;
  final int index;
  final String? nextFollowup;
  final String today;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final r = record;
    final open = !r.locked && r.outcome != 'rejected';
    final late =
        open && nextFollowup != null && nextFollowup!.compareTo(today) < 0;
    return InkWell(
      onTap: () => openAdmissionRecord(context, r.id),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(
          children: [
            Avatar(AppState.initialsOf(r.name), size: 36, hueShift: index % 3),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    r.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    [
                      r.className ?? '',
                      r.number ?? '',
                      _shortDay(r.createdAt),
                      if (r.online) 'portal',
                    ].where((e) => e.isNotEmpty).join(' · '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12, color: c.muted),
                  ),
                  if (open && nextFollowup != null)
                    Text(
                      '${late ? 'Call overdue since' : 'Call on'} ${_day(nextFollowup)}',
                      style: TextStyle(
                        fontSize: 11.5,
                        color: late ? c.tone[Tone.destructive] : c.faint,
                        fontWeight: late ? FontWeight.w600 : FontWeight.w400,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            admStatusPill(r),
          ],
        ),
      ),
    );
  }
}

// ═══════════════════════════ One record ═══════════════════════════

class AdmissionRecordScreen extends StatefulWidget {
  const AdmissionRecordScreen({super.key, required this.id});
  final String id;
  @override
  State<AdmissionRecordScreen> createState() => _AdmissionRecordScreenState();
}

class _AdmissionRecordScreenState extends State<AdmissionRecordScreen> {
  AdmRecord? _r;
  List<AdmFollowup> _followups = const [];
  bool _loading = true;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _r = _desk.byId(widget.id);
    _reload();
  }

  Future<void> _reload() async {
    final r = await _desk.fetch(widget.id);
    final f = await _desk.followups(widget.id);
    if (!mounted) return;
    setState(() {
      _r = r ?? _r;
      _followups = f;
      _loading = false;
    });
  }

  Future<void> _run(
    Future<AdmResult<dynamic>> Function() act,
    String done,
  ) async {
    setState(() => _busy = true);
    final res = await act();
    if (!mounted) return;
    setState(() => _busy = false);
    if (res.ok) {
      toast(context, done);
      await _reload();
    } else {
      toast(context, res.error!, bad: true);
    }
  }

  Future<void> _move(AdmRecord r) async {
    final next = _desk.nextStagesFor(r);
    if (next.isEmpty) return;
    final to = next.length == 1
        ? next.first
        : (await pickOne<String>(
            context,
            title: 'Move ${r.name} to',
            anyLabel: '',
            allowAny: false,
            options: [for (final st in next) (st, admStageLabel(st))],
            current: null,
          ))?.value;
    if (to == null || !mounted) return;
    String? outcome;
    if (to == 'confirmation') {
      final o = await pickOne<String>(
        context,
        title: 'Where does ${r.name} stand?',
        anyLabel: '',
        allowAny: false,
        options: [
          for (final k in admSelectableOutcomes) (k, admOutcomeLabels[k]!),
        ],
        current: 'shortlist',
      );
      if (o?.value == null) return;
      outcome = o!.value;
    } else {
      final ok = await _confirmDialog(
        'Move to ${admStageLabel(to)}?',
        'The pipeline only moves forward — this cannot be undone.',
      );
      if (!ok) return;
    }
    await _run(
      () => _desk.advance(r, to, outcome: outcome),
      'Moved to ${admStageLabel(to)}.',
    );
  }

  Future<void> _decide(AdmRecord r) async {
    final o = await pickOne<String>(
      context,
      title: 'Decision for ${r.name}',
      anyLabel: '',
      allowAny: false,
      options: [
        for (final k in admSelectableOutcomes) (k, admOutcomeLabels[k]!),
      ],
      current: r.outcome,
    );
    final v = o?.value;
    if (v == null || v == r.outcome) return;
    if (v == 'rejected') {
      final ok = await _confirmDialog(
        'Decline ${r.name}?',
        'The family is told the application was not successful.',
      );
      if (!ok) return;
    }
    await _run(
      () => _desk.setOutcome(r, v),
      'Marked ${admOutcomeLabels[v]!.toLowerCase()}.',
    );
  }

  Future<bool> _confirmDialog(String title, String body) async =>
      await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(title),
          content: Text(body),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Continue'),
            ),
          ],
        ),
      ) ??
      false;

  Future<void> _addFollowup(AdmRecord r) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _FollowupSheet(record: r),
    );
    if (saved == true) await _reload();
  }

  Future<void> _confirm(AdmRecord r) async {
    final no = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _ConfirmSheet(record: r),
    );
    if (no != null && mounted) {
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          icon: Icon(
            Icons.verified,
            color: ctx.sr.tone[Tone.success],
            size: 36,
          ),
          title: Text('${r.name} is admitted'),
          content: Text(
            no.isEmpty
                ? 'The student record has been created.'
                : 'Admission number $no. The student record has been created.',
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Done'),
            ),
          ],
        ),
      );
      await _reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final r = _r;
    if (r == null) {
      return SRScaffold(
        header: const PageHead(
          title: 'Admission record',
          sub: '',
          glyph: 'admission',
        ),
        children: [
          SRCard(
            child: _loading
                ? Column(children: [for (var i = 0; i < 4; i++) const _Skel()])
                : Text(
                    'That record is no longer on file, or this login may not open it.',
                    style: TextStyle(fontSize: 13, color: c.muted),
                  ),
          ),
        ],
      );
    }
    final canEdit = _desk.canEdit && !r.locked;
    final next = _desk.nextStagesFor(r);
    final at = admStageIndex(r.status);
    final canConfirm =
        canEdit && r.status == 'confirmation' && r.outcome != 'rejected';

    return SRScaffold(
      header: PageHead(
        title: r.name,
        sub: [
          r.number ?? '',
          r.className ?? '',
        ].where((e) => e.isNotEmpty).join(' · '),
        glyph: 'admission',
        trailing: canEdit
            ? IconButton(
                tooltip: 'Edit',
                // White: the page head sits on the navy band.
                color: Colors.white,
                icon: const Icon(Icons.edit_outlined),
                onPressed: () async {
                  await openAdmissionForm(context, record: r);
                  await _reload();
                },
              )
            : null,
      ),
      children: [
        // The rail: four steps, the current one lit.
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Where this record stands',
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  admStatusPill(r),
                ],
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  for (final (i, st) in admStages.indexed) ...[
                    if (i > 0)
                      Expanded(
                        child: Container(
                          height: 2,
                          color: i <= at
                              ? c.tone[admStageTone(r.status)]
                              : c.hairline,
                        ),
                      ),
                    Column(
                      children: [
                        Container(
                          width: 26,
                          height: 26,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: i <= at
                                ? c.tone[admStageTone(st)]
                                : c.canvas,
                            border: Border.all(
                              color: i <= at ? Colors.transparent : c.hairline,
                            ),
                          ),
                          child: i < at
                              ? const Icon(
                                  Icons.check,
                                  size: 15,
                                  color: Colors.white,
                                )
                              : Text(
                                  '${i + 1}',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                    color: i <= at ? Colors.white : c.faint,
                                  ),
                                ),
                        ),
                      ],
                    ),
                  ],
                ],
              ),
              const SizedBox(height: 6),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  for (final st in admStages)
                    SizedBox(
                      width: 70,
                      child: Text(
                        admStageLabel(st),
                        textAlign: st == admStages.first
                            ? TextAlign.left
                            : (st == admStages.last
                                  ? TextAlign.right
                                  : TextAlign.center),
                        style: TextStyle(fontSize: 10.5, color: c.muted),
                      ),
                    ),
                ],
              ),
              if (r.locked) ...[
                const SizedBox(height: 12),
                Text(
                  'Admitted${r.admissionNo == null ? '' : ' as ${r.admissionNo}'}'
                  '${r.dateOfAdmission == null ? '' : ' on ${_day(r.dateOfAdmission)}'}. '
                  'A confirmed admission is final.',
                  style: TextStyle(fontSize: 12.5, color: c.tone[Tone.success]),
                ),
              ],
            ],
          ),
        ),
        if (canEdit) ...[
          const SizedBox(height: 12),
          if (canConfirm)
            BrandButton(
              'Confirm admission',
              icon: Icons.how_to_reg_outlined,
              onTap: _busy ? null : () => _confirm(r),
            ),
          if (canConfirm) const SizedBox(height: 10),
          Row(
            children: [
              if (next.isNotEmpty)
                Expanded(
                  child: BrandButton(
                    next.length == 1
                        ? 'Move to ${admStageLabel(next.first)}'
                        : 'Move forward',
                    icon: Icons.arrow_forward,
                    ghost: canConfirm,
                    onTap: _busy ? null : () => _move(r),
                  ),
                ),
              if (next.isNotEmpty && r.status == 'confirmation')
                const SizedBox(width: 10),
              if (r.status == 'confirmation')
                Expanded(
                  child: BrandButton(
                    'Decision',
                    icon: Icons.gavel_outlined,
                    ghost: true,
                    onTap: _busy ? null : () => _decide(r),
                  ),
                ),
            ],
          ),
        ],
        const SizedBox(height: 14),
        FactGroup(
          title: 'The child',
          facts: [
            Fact('Class applied', r.className),
            Fact('Section', r.section),
            Fact('Gender', r.gender),
            Fact('Date of birth', r.dob == null ? null : _day(r.dob)),
            Fact('Previous school', r.previousSchool),
            Fact('Admission no.', r.admissionNo),
          ],
        ),
        const SizedBox(height: 14),
        FactGroup(
          title: 'The family',
          facts: [
            Fact('Parent / guardian', r.parentName),
            Fact('Mobile', r.phone),
            Fact('Email', r.email),
            Fact('Address', r.address),
          ],
        ),
        const SizedBox(height: 14),
        FactGroup(
          title: 'The record',
          facts: [
            Fact('Enquiry no.', r.enquiryNo),
            Fact('Application no.', r.applicationNo),
            Fact('Source', admSourceLabel(r.source)),
            Fact('Arrived', r.online ? 'Through the portal' : 'At the counter'),
            Fact(
              'Taken on',
              r.createdAt == null ? null : _day(admIsoDay(r.createdAt!)),
            ),
            Fact('Notes', r.notes),
          ],
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Follow-ups',
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  if (_desk.canEdit && !r.locked)
                    TextButton.icon(
                      onPressed: () => _addFollowup(r),
                      icon: const Icon(Icons.add, size: 17),
                      label: const Text('Log a call'),
                    ),
                ],
              ),
              if (_loading)
                const _Skel()
              else if (_followups.isEmpty)
                Text(
                  'No call logged yet.',
                  style: TextStyle(fontSize: 12.5, color: c.muted),
                )
              else
                for (final (i, f) in _followups.indexed) ...[
                  if (i > 0) Container(height: 1, color: c.hairline),
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 9),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          f.remark ?? '—',
                          style: const TextStyle(fontSize: 13),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          [
                            _day(f.followedOn),
                            if (f.stage != null) admStageLabel(f.stage!),
                            if (f.nextDate != null)
                              'next call ${_day(f.nextDate)}',
                          ].join(' · '),
                          style: TextStyle(fontSize: 11.5, color: c.faint),
                        ),
                      ],
                    ),
                  ),
                ],
            ],
          ),
        ),
        const SizedBox(height: 14),
        AdmExamCard(record: r),
        const SizedBox(height: 14),
        AdmDocumentsCard(record: r),
        const SizedBox(height: 14),
        AdmFeesCard(record: r),
        const SizedBox(height: 14),
        AdmPrintCard(key: ValueKey('print-${r.id}'), record: r),
      ],
    );
  }
}

Widget _sheetShell(
  BuildContext context, {
  required String title,
  String? sub,
  required List<Widget> children,
}) {
  final c = context.sr;
  return Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
    child: Container(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.88,
      ),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: EdgeInsets.fromLTRB(
        20,
        14,
        20,
        16 + MediaQuery.of(context).padding.bottom,
      ),
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Center(
              child: Container(
                width: 38,
                height: 4,
                decoration: BoxDecoration(
                  color: c.hairline,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Text(
              title,
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
            ),
            if (sub != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  sub,
                  style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted),
                ),
              ),
            ...children,
          ],
        ),
      ),
    ),
  );
}

class _FollowupSheet extends StatefulWidget {
  const _FollowupSheet({required this.record});
  final AdmRecord record;
  @override
  State<_FollowupSheet> createState() => _FollowupSheetState();
}

class _FollowupSheetState extends State<_FollowupSheet> {
  final _remark = TextEditingController();
  String _on = admIsoDay(DateTime.now());
  String? _next;
  bool _saving = false;

  @override
  void dispose() {
    _remark.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return _sheetShell(
      context,
      title: 'Log a call',
      sub: widget.record.name,
      children: [
        const _Label('What was said *'),
        TextField(
          controller: _remark,
          minLines: 2,
          maxLines: 5,
          maxLength: 500,
          textCapitalization: TextCapitalization.sentences,
          decoration: fieldDeco(
            c,
            'e.g. Father will visit on Saturday with the documents',
          ),
        ),
        const _Label('Called on'),
        _PickBox(
          value: _day(_on),
          hint: '',
          icon: Icons.event_outlined,
          onTap: () async {
            final v = await _pickDate(context, _on, last: DateTime.now());
            if (v != null) setState(() => _on = v);
          },
        ),
        const _Label('Next call'),
        _PickBox(
          value: _next == null ? null : _day(_next),
          hint: 'None promised',
          icon: Icons.event_outlined,
          onTap: () async {
            final v = await _pickDate(
              context,
              _next,
              first: DateTime.now().subtract(const Duration(days: 1)),
            );
            if (v != null) setState(() => _next = v);
          },
        ),
        const SizedBox(height: 16),
        BrandButton(
          _saving ? 'Saving…' : 'Save',
          onTap: _saving
              ? null
              : () async {
                  setState(() => _saving = true);
                  final res = await _desk.addFollowup(
                    widget.record,
                    remark: _remark.text,
                    followedOn: _on,
                    nextDate: _next,
                  );
                  if (!context.mounted) return;
                  setState(() => _saving = false);
                  if (res.ok) {
                    Navigator.of(context).pop(true);
                  } else {
                    toast(context, res.error!, bad: true);
                  }
                },
        ),
      ],
    );
  }
}

/// The web's Confirm admission dialog, on a sheet: class, section, fee
/// category, admission number (from the register, or typed) and the date.
class _ConfirmSheet extends StatefulWidget {
  const _ConfirmSheet({required this.record});
  final AdmRecord record;
  @override
  State<_ConfirmSheet> createState() => _ConfirmSheetState();
}

class _ConfirmSheetState extends State<_ConfirmSheet> {
  AdmConfirmOptions? _opts;
  List<ClassChoice> _classes = const [];
  late String? _class = widget.record.className;
  late String? _section = widget.record.section;
  late String? _category = widget.record.feeCategoryId;
  String _date = admIsoDay(DateTime.now());
  bool _auto = true;
  final _no = TextEditingController();
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    AppState.I.studentClassChoices().then((v) {
      if (mounted) setState(() => _classes = v);
    });
    _loadOptions();
  }

  @override
  void dispose() {
    _no.dispose();
    super.dispose();
  }

  Future<void> _loadOptions() async {
    setState(() => _opts = null);
    final o = await _desk.confirmOptions(widget.record, _class);
    if (!mounted) return;
    setState(() {
      _opts = o;
      if (_section != null &&
          o.sections.isNotEmpty &&
          !o.sections.contains(_section)) {
        _section = null;
      }
      if (_category != null && !o.feeCategories.any((x) => x.$1 == _category)) {
        _category = null;
      }
      if (_category == null && o.feeCategories.length == 1) {
        _category = o.feeCategories.first.$1;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final o = _opts;
    final needsSection = (o?.sections.isNotEmpty ?? false) && _section == null;
    final needsCategory =
        (o?.feeCategories.isNotEmpty ?? false) && _category == null;
    final ready =
        o != null &&
        (_class ?? '').isNotEmpty &&
        !needsSection &&
        !needsCategory &&
        (_auto || _no.text.trim().isNotEmpty);

    return _sheetShell(
      context,
      title: 'Confirm admission',
      sub: 'Creates ${widget.record.name}\'s student record. This is final.',
      children: [
        if (_error != null) ...[
          const SizedBox(height: 10),
          Text(
            _error!,
            style: TextStyle(fontSize: 12.5, color: c.tone[Tone.destructive]),
          ),
        ],
        const _Label('Class joining *'),
        _PickBox(
          value: _class,
          hint: 'Choose a class',
          onTap: _classes.isEmpty
              ? null
              : () async {
                  final v = await pickOne<String>(
                    context,
                    title: 'Class joining',
                    anyLabel: '',
                    allowAny: false,
                    options: [for (final k in _classes) (k.name, k.name)],
                    current: _class,
                  );
                  if (v?.value != null && v!.value != _class) {
                    setState(() {
                      _class = v.value;
                      _section = null;
                    });
                    _loadOptions();
                  }
                },
        ),
        if (o == null) ...[
          const SizedBox(height: 12),
          const _Skel(height: 40),
          const _Skel(height: 40),
        ] else ...[
          if (o.sections.isNotEmpty) ...[
            const _Label('Section *'),
            Wrap(
              spacing: 7,
              children: [
                for (final s in o.sections)
                  ChoiceChip(
                    label: Text(s),
                    selected: _section == s,
                    onSelected: (_) => setState(() => _section = s),
                  ),
              ],
            ),
          ],
          if (o.feeCategories.isNotEmpty) ...[
            const _Label('Fee category *'),
            _PickBox(
              value: o.feeCategories
                  .where((x) => x.$1 == _category)
                  .map((x) => x.$2)
                  .firstOrNull,
              hint: 'Which price list the child joins',
              onTap: () async {
                final v = await pickOne<String>(
                  context,
                  title: 'Fee category',
                  anyLabel: '',
                  allowAny: false,
                  options: o.feeCategories,
                  current: _category,
                );
                if (v?.value != null) setState(() => _category = v!.value);
              },
            ),
          ],
          const _Label('Admission number'),
          Wrap(
            spacing: 7,
            children: [
              ChoiceChip(
                label: const Text('Automatic'),
                selected: _auto,
                onSelected: (_) => setState(() => _auto = true),
              ),
              ChoiceChip(
                label: const Text('Enter manually'),
                selected: !_auto,
                onSelected: (_) => setState(() => _auto = false),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (_auto)
            Text(
              o.previewNo.isEmpty
                  ? 'The register issues the next number when you confirm.'
                  : 'The register will issue the next number — currently ${o.previewNo}.',
              style: TextStyle(fontSize: 12, color: c.muted),
            )
          else
            TextField(
              controller: _no,
              onChanged: (_) => setState(() {}),
              textCapitalization: TextCapitalization.characters,
              decoration: fieldDeco(
                c,
                o.previewNo.isEmpty
                    ? 'Admission number'
                    : 'e.g. ${o.previewNo}',
              ),
            ),
          const _Label('Date of admission'),
          _PickBox(
            value: _day(_date),
            hint: '',
            icon: Icons.event_outlined,
            onTap: () async {
              final v = await _pickDate(context, _date);
              if (v != null) setState(() => _date = v);
            },
          ),
        ],
        const SizedBox(height: 18),
        BrandButton(
          _saving ? 'Confirming…' : 'Confirm admission',
          icon: Icons.how_to_reg_outlined,
          onTap: !ready || _saving
              ? null
              : () async {
                  setState(() {
                    _saving = true;
                    _error = null;
                  });
                  final res = await _desk.confirm(
                    widget.record,
                    autoNumber: _auto,
                    admissionNo: _no.text,
                    section: _section,
                    dateOfAdmission: _date,
                    feeCategoryId: _category,
                    className: _class,
                  );
                  if (!context.mounted) return;
                  setState(() => _saving = false);
                  if (res.ok) {
                    Navigator.of(context).pop(res.value ?? '');
                  } else {
                    setState(() => _error = res.error);
                  }
                },
        ),
        if (o != null &&
            (needsSection || needsCategory || (_class ?? '').isEmpty))
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
              (_class ?? '').isEmpty
                  ? 'Choose the class the child is joining.'
                  : needsSection
                  ? 'Choose a section — a child cannot join a roll without one.'
                  : 'Choose the fee category the child joins.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: c.faint),
            ),
          ),
      ],
    );
  }
}

// ═══════════════════════════ Dashboard analytics ═══════════════════════════

/// The web dashboard's derived panels, drawn under the phone's season board
/// and narrowed by the same filters as the list. Everything here is computed
/// from the season's records, so a filter changes every figure at once.
class AdmissionAnalyticsSection extends StatefulWidget {
  const AdmissionAnalyticsSection({super.key});
  @override
  State<AdmissionAnalyticsSection> createState() =>
      _AdmissionAnalyticsSectionState();
}

class _AdmissionAnalyticsSectionState extends State<AdmissionAnalyticsSection>
    with YearAware<AdmissionAnalyticsSection> {
  AdmFilter _f = AdmFilter.none;

  @override
  void onYearChanged() => _desk.load(force: true);

  @override
  void initState() {
    super.initState();
    if (!AppState.I.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => _desk.load(force: true),
      );
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _desk,
    builder: (context, _) => _build(context),
  );

  Widget _build(BuildContext context) {
    final c = context.sr;
    final now = DateTime.now();
    final today = admIsoDay(now);
    final rows = [
      for (final r in _desk.season)
        if (_f.matches(r, _desk.nextFollowup, today)) r,
    ];
    final a = AdmAnalytics.of(rows, _desk.nextFollowup, now);
    final loading = _desk.loading && !_desk.loaded;

    Widget head(String title, String sub) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 2),
        Text(sub, style: TextStyle(fontSize: 11.5, color: c.muted)),
        const SizedBox(height: 10),
      ],
    );

    final out = <Widget>[
      Row(
        children: [
          const Expanded(
            child: Text(
              'Analytics',
              style: TextStyle(
                fontSize: 17,
                fontWeight: FontWeight.w700,
                letterSpacing: -0.2,
              ),
            ),
          ),
          if (_f.count > 0)
            Text(
              '${rows.length} of ${_desk.season.length} records',
              style: TextStyle(fontSize: 11.5, color: c.faint),
            ),
        ],
      ),
      const SizedBox(height: 8),
      AdmFilterStrip(filter: _f, onChanged: (v) => setState(() => _f = v)),
      const SizedBox(height: 12),
    ];

    if (loading) {
      out.add(
        SRCard(
          child: Column(
            children: [for (var i = 0; i < 4; i++) const _Skel(height: 18)],
          ),
        ),
      );
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: out,
      );
    }
    if (rows.isEmpty) {
      out.add(
        SRCard(
          child: Text(
            _desk.season.isEmpty
                ? 'Analytics appear once the season has records.'
                : 'No record matches these filters.',
            style: TextStyle(fontSize: 12.5, color: c.muted),
          ),
        ),
      );
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: out,
      );
    }

    // KPI tiles.
    out.add(
      LayoutBuilder(
        builder: (context, box) {
          final w = (box.maxWidth - 10) / 2;
          Widget tile(
            String label,
            String value,
            String sub,
            Tone tone, {
            VoidCallback? onTap,
          }) => SizedBox(
            width: w,
            child: SRCard(
              onTap: onTap,
              padding: const EdgeInsets.all(13),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  KLabel(label),
                  const SizedBox(height: 4),
                  Text(
                    value,
                    style: TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      color: c.tone[tone],
                    ),
                  ),
                  Text(
                    sub,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11, color: c.muted),
                  ),
                ],
              ),
            ),
          );
          return Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              tile(
                'Records',
                '${a.total}',
                '${a.online} via portal',
                Tone.brand,
                onTap: () => openAdmissionList(context, filter: _f),
              ),
              tile(
                'Conversion',
                '${a.rate}%',
                '${a.converted} admitted',
                Tone.success,
                onTap: () => openAdmissionList(
                  context,
                  filter: _f.copy(outcome: 'confirmed'),
                ),
              ),
              tile(
                'Undecided',
                '${a.undecided}',
                'no decision recorded',
                Tone.info,
                onTap: () => openAdmissionList(
                  context,
                  filter: _f.copy(outcome: 'none'),
                ),
              ),
              tile(
                'Calls overdue',
                '${a.overdue}',
                '${a.dueToday} due today · ${a.dueWeek} this week',
                a.overdue > 0 ? Tone.destructive : Tone.success,
                onTap: () => openAdmissionList(
                  context,
                  filter: _f.copy(followUp: 'overdue'),
                ),
              ),
            ],
          );
        },
      ),
    );

    // Funnel against the first stage, like the web's.
    final reached = <String, int>{};
    for (final (i, st) in admStages.indexed) {
      reached[st] = rows.where((r) => admStageIndex(r.status) >= i).length;
    }
    out
      ..add(const SizedBox(height: 14))
      ..add(
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              head(
                'Funnel',
                'How many records reached each stage, against every record taken.',
              ),
              for (final st in admStages)
                _BarRow(
                  label: admStageLabel(st),
                  value: reached[st]!,
                  max: a.total,
                  tone: admStageTone(st),
                  trailing:
                      '${a.total == 0 ? 0 : (reached[st]! * 100 / a.total).round()}%',
                  onTap: () =>
                      openAdmissionList(context, filter: _f.copy(stage: st)),
                ),
              if (a.decisionMedian != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    'Median ${a.decisionMedian} days from first contact to admission.',
                    style: TextStyle(fontSize: 11.5, color: c.faint),
                  ),
                ),
            ],
          ),
        ),
      );

    // Decisions.
    out
      ..add(const SizedBox(height: 14))
      ..add(
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              head('Decisions', 'Where the candidates stand.'),
              _ShareBar(
                parts: [
                  for (final k in admOutcomeLabels.keys)
                    (
                      admOutcomeLabels[k]!,
                      a.byOutcome[k] ?? 0,
                      admOutcomeTone(k),
                    ),
                  ('Undecided', a.undecided, Tone.neutral),
                ],
              ),
            ],
          ),
        ),
      );

    // Source performance.
    out
      ..add(const SizedBox(height: 14))
      ..add(
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              head(
                'Source performance',
                'Records from each source, and how many of them were admitted.',
              ),
              for (final s in a.sources.take(8))
                _BarRow(
                  label: s.name,
                  value: s.total,
                  max: a.sources.first.total,
                  tone: Tone.info,
                  trailing: '${s.total} · ${s.rate}%',
                ),
            ],
          ),
        ),
      );

    // Class demand.
    out
      ..add(const SizedBox(height: 14))
      ..add(
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              head(
                'Demand by class',
                'Applicants per class, and how many were admitted.',
              ),
              for (final k in a.classes.take(14))
                _BarRow(
                  label: k.name,
                  value: k.total,
                  max: a.classes.first.total,
                  tone: Tone.brand,
                  trailing: '${k.total} · ${k.converted} in',
                  onTap: k.name == 'No class named'
                      ? null
                      : () => openAdmissionList(
                          context,
                          filter: _f.copy(classes: [k.name]),
                        ),
                ),
            ],
          ),
        ),
      );

    // Weekly intake.
    out
      ..add(const SizedBox(height: 14))
      ..add(
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              head(
                'Weekly intake',
                'New records in each of the last twelve weeks.',
              ),
              _Columns(points: a.weekly),
            ],
          ),
        ),
      );

    // Gender and channel.
    out
      ..add(const SizedBox(height: 14))
      ..add(
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              head(
                'Who is applying',
                'Gender, and how the record reached the school.',
              ),
              _ShareBar(
                parts: [
                  for (final (i, g) in a.gender.indexed)
                    (
                      g.$1,
                      g.$2,
                      [Tone.info, Tone.brand, Tone.warning, Tone.neutral][i %
                          4],
                    ),
                ],
              ),
              const SizedBox(height: 14),
              _ShareBar(
                parts: [
                  ('Portal', a.online, Tone.success),
                  ('Counter', a.total - a.online, Tone.neutral),
                ],
              ),
            ],
          ),
        ),
      );

    // Stage ageing and stalled.
    out
      ..add(const SizedBox(height: 14))
      ..add(
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              head(
                'Time in stage',
                'Open records, the median days since they last moved, and how many have stood ${AdmAnalytics.staleDays}+ days.',
              ),
              for (final s in a.stageAges)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 5),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          admStageLabel(s.stage),
                          style: const TextStyle(fontSize: 12.5),
                        ),
                      ),
                      SizedBox(
                        width: 60,
                        child: Text(
                          '${s.open} open',
                          textAlign: TextAlign.right,
                          style: TextStyle(fontSize: 12, color: c.muted),
                        ),
                      ),
                      SizedBox(
                        width: 64,
                        child: Text(
                          s.medianDays == null ? '—' : '${s.medianDays}d',
                          textAlign: TextAlign.right,
                          style: const TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      SizedBox(
                        width: 64,
                        child: Text(
                          '${s.stale} stale',
                          textAlign: TextAlign.right,
                          style: TextStyle(
                            fontSize: 12,
                            color: s.stale > 0 ? c.tone[Tone.warning] : c.faint,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              if (a.stalled.isNotEmpty) ...[
                const SizedBox(height: 10),
                const KLabel('Longest without a move'),
                for (final (r, days) in a.stalled)
                  InkWell(
                    onTap: () => openAdmissionRecord(context, r.id),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 7),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${r.name}${r.className == null ? '' : ' · ${r.className}'}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 13),
                            ),
                          ),
                          Pill(
                            admStageLabel(r.status),
                            tone: admStageTone(r.status),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            '${days}d',
                            style: TextStyle(
                              fontSize: 12,
                              color: c.tone[Tone.warning],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
              ],
            ],
          ),
        ),
      );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: out,
    );
  }
}

class _BarRow extends StatelessWidget {
  const _BarRow({
    required this.label,
    required this.value,
    required this.max,
    required this.tone,
    required this.trailing,
    this.onTap,
  });
  final String label;
  final int value, max;
  final Tone tone;
  final String trailing;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(
          children: [
            SizedBox(
              width: 100,
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12.5),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Meter(value: max == 0 ? 0 : value / max, tone: tone),
            ),
            const SizedBox(width: 10),
            SizedBox(
              width: 70,
              child: Text(
                trailing,
                textAlign: TextAlign.right,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: c.ink,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// One bar split into parts, with a legend underneath.
class _ShareBar extends StatelessWidget {
  const _ShareBar({required this.parts});
  final List<(String, int, Tone)> parts;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final total = parts.fold<int>(0, (a, p) => a + p.$2);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(99),
          child: SizedBox(
            height: 10,
            child: Row(
              children: [
                if (total == 0) Expanded(child: Container(color: c.hairline)),
                for (final p in parts)
                  if (p.$2 > 0)
                    Expanded(
                      flex: p.$2,
                      child: Container(color: c.tone[p.$3]),
                    ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 12,
          runSpacing: 4,
          children: [
            for (final p in parts)
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: c.tone[p.$3],
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 5),
                  Text(
                    '${p.$1} ${p.$2}',
                    style: TextStyle(fontSize: 11.5, color: c.muted),
                  ),
                ],
              ),
          ],
        ),
      ],
    );
  }
}

/// A small column chart.
class _Columns extends StatelessWidget {
  const _Columns({required this.points});
  final List<(String, int)> points;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final top = points.fold<int>(0, (a, p) => math.max(a, p.$2));
    return SizedBox(
      height: 110,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          for (final (i, p) in points.indexed)
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 2),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    if (p.$2 > 0)
                      Text(
                        '${p.$2}',
                        style: TextStyle(fontSize: 9.5, color: c.muted),
                      ),
                    const SizedBox(height: 2),
                    Container(
                      height: top == 0 ? 2 : math.max(2, 70 * p.$2 / top),
                      decoration: BoxDecoration(
                        color: i == points.length - 1
                            ? c.brandSolid
                            : c.brandSolid.withValues(alpha: 0.45),
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      i.isEven ? p.$1 : '',
                      maxLines: 1,
                      softWrap: false,
                      overflow: TextOverflow.visible,
                      style: TextStyle(fontSize: 8.5, color: c.faint),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}
