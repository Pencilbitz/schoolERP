import 'package:flutter/material.dart';

import 'app_state.dart';
import 'record_data.dart' show RecordApi;
import 'theme.dart';
import 'widgets.dart';

final _app = AppState.I;

/// Conduct: what the school has shared about the child's behaviour.
///
/// The web's `/parent/conduct`, which the app did not have. The discipline
/// tables have no guardian arm in their policies, on purpose, so the phone
/// asks `/api/mobile/parent/conduct`, which runs the web page's own loader
/// with its three gates: the `parent_conduct` grant, the child being this
/// login's own, and `visible_to_parents` on each incident. Only actions the
/// school has settled are listed; a suspension still awaiting the Principal
/// is not news to give a family.
class ConductScreen extends StatefulWidget {
  const ConductScreen({super.key});

  @override
  State<ConductScreen> createState() => _ConductScreenState();
}

class _Incident {
  _Incident({
    required this.typeName,
    required this.severity,
    required this.severityLabel,
    required this.description,
    required this.location,
    required this.occurredAt,
    required this.statusNote,
    required this.actions,
  });

  final String typeName, severity, severityLabel, description;
  final String? location, statusNote;
  final DateTime? occurredAt;
  final List<(String, String?)> actions;

  static _Incident from(Map m) => _Incident(
        typeName: (m['typeName'] ?? 'Incident').toString(),
        severity: (m['severity'] ?? '').toString(),
        severityLabel: (m['severityLabel'] ?? '').toString(),
        description: (m['description'] ?? '').toString(),
        location: _text(m['location']),
        occurredAt: DateTime.tryParse((m['occurredAt'] ?? '').toString())?.toLocal(),
        statusNote: _text(m['statusNote']),
        actions: [
          for (final a in (m['actions'] as List? ?? const []))
            if (a is Map) ((a['label'] ?? '').toString(), _text(a['notes'])),
        ],
      );

  static String? _text(Object? v) {
    final s = (v ?? '').toString().trim();
    return s.isEmpty ? null : s;
  }
}

class _ConductScreenState extends State<ConductScreen> {
  String? _loadedFor;
  bool _loading = false;
  String? _error;
  List<_Incident> _incidents = const [];

  static const _months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  /// The portal resolves the year from its `parent_year` cookie, as the
  /// profile record does, so a child on a past year's login still resolves.
  Map<String, String>? _yearCookie() {
    final y = _app.activeYear;
    return y == null || y.id.isEmpty ? null : {'cookie': 'parent_year=${y.id}'};
  }

  Future<void> _load() async {
    final id = _app.child.id;
    if (id == null || id.isEmpty) return;
    setState(() {
      _loadedFor = id;
      _loading = true;
      _error = null;
    });
    List<_Incident>? rows;
    String? error;
    try {
      final r = await RecordApi.post('/api/mobile/parent/conduct', {'studentId': id},
          headers: _yearCookie());
      if (r['ok'] == true && r['incidents'] is List) {
        rows = [
          for (final m in r['incidents'] as List)
            if (m is Map) _Incident.from(m),
        ];
      } else {
        error = (r['message'] ?? '').toString().trim();
      }
    } catch (e) {
      debugPrint('conduct load failed: $e');
    }
    if (!mounted || id != _app.child.id) return;
    setState(() {
      _loading = false;
      if (rows != null) {
        _incidents = rows;
      } else {
        _incidents = const [];
        _error = (error == null || error.isEmpty)
            ? 'The conduct records could not be read. Check your internet and try again.'
            : error;
      }
    });
  }

  String _date(DateTime? d) =>
      d == null ? '' : '${d.day} ${_months[d.month - 1]} ${d.year}';

  Tone _tone(String severity) => switch (severity) {
        'major' => Tone.destructive,
        'moderate' => Tone.warning,
        _ => Tone.neutral,
      };

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final c = context.sr;
        final kid = _app.child;
        final id = kid.id;
        if (id != null && id.isNotEmpty && id != _loadedFor && !_loading) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) _load();
          });
        }
        final first = kid.name.trim().split(' ').first;
        final noChild = id == null || id.isEmpty;

        return SRScaffold(
          header: PageHead(
            title: 'Conduct',
            sub: noChild ? 'What the school has shared' : kid.name,
            glyph: 'conduct',
            tone: Tone.destructive,
          ),
          dock: parentDock,
          children: [
            Text(
              'Read the school’s notes about your child. Check what the school did. '
              'The newest is first.',
              style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted),
            ),
            const SizedBox(height: 14),
            if (noChild)
              SRCard(
                child: Text(
                  'Your child’s record has not loaded yet. Conduct records appear '
                  'here once it has.',
                  style: TextStyle(fontSize: 13, height: 1.5, color: c.muted),
                ),
              )
            else if (_loading && _incidents.isEmpty)
              const Center(
                  child: Padding(
                      padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
            else if (_error != null)
              SRCard(
                accent: c.tone[Tone.destructive],
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(_error!,
                      style: TextStyle(fontSize: 13, height: 1.5, color: c.muted)),
                  const SizedBox(height: 12),
                  BrandButton('Try again', ghost: true, icon: Icons.refresh, onTap: _load),
                ]),
              )
            else if (_incidents.isEmpty)
              SRCard(
                child: Text(
                  'There is nothing here for $first. You can see only the notes the '
                  'school shared with you. If the school spoke to you about something '
                  'and you cannot see it here, ask the class teacher.',
                  style: TextStyle(fontSize: 13, height: 1.5, color: c.muted),
                ),
              )
            else ...[
              for (final i in _incidents) ...[
                _card(c, i),
                const SizedBox(height: 12),
              ],
              Text(
                'Ask the class teacher if any details look wrong. The school can fix '
                'its records.',
                style: TextStyle(fontSize: 11.5, height: 1.45, color: c.faint),
              ),
            ],
          ],
        );
      },
    );
  }

  Widget _card(SRColors c, _Incident i) {
    final when = _date(i.occurredAt);
    final where = i.location == null ? when : (when.isEmpty ? i.location! : '$when · ${i.location}');
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(i.typeName,
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              if (where.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(where, style: TextStyle(fontSize: 12, color: c.muted)),
              ],
            ]),
          ),
          if (i.severityLabel.isNotEmpty) ...[
            const SizedBox(width: 8),
            Pill(i.severityLabel, tone: _tone(i.severity), dot: true),
          ],
        ]),
        if (i.description.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(i.description, style: const TextStyle(fontSize: 13, height: 1.5)),
        ],
        if (i.actions.isNotEmpty) ...[
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.fromLTRB(12, 9, 12, 10),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.hairline),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('What the school did',
                  style: TextStyle(
                      fontSize: 11.5, fontWeight: FontWeight.w600, color: c.muted)),
              const SizedBox(height: 4),
              for (final (label, notes) in i.actions)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text.rich(TextSpan(children: [
                    TextSpan(text: label, style: const TextStyle(fontSize: 13)),
                    if (notes != null)
                      TextSpan(
                          text: ' — $notes',
                          style: TextStyle(fontSize: 13, color: c.muted)),
                  ])),
                ),
            ]),
          ),
        ],
        if (i.statusNote != null) ...[
          const SizedBox(height: 8),
          Text(i.statusNote!, style: TextStyle(fontSize: 11.5, color: c.faint)),
        ],
      ]),
    );
  }
}
