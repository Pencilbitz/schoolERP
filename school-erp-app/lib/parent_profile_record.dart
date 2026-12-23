import 'package:flutter/material.dart';

import 'app_state.dart';
import 'record_data.dart';
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

/// The child's record on the parent profile, arranged the way THEIR school
/// arranges it.
///
/// Each school shapes its Student record under Settings → Form fields on the
/// web: which fields it asks, under which headings, in what order and under
/// what names, plus custom fields of its own. The server already resolves that
/// (`loadMyChildsProfile`, the same function `/parent/profile` renders), so
/// this asks `/api/mobile/parent/profile` rather than porting the field
/// registry to Dart — the browser and the phone cannot then disagree.
///
/// When the server cannot answer (an older deployment without the route, a
/// student login, no network) it falls back to the fixed [StudentRecord], so
/// the screen never loses the record it had before.
class SchoolStudentRecord extends StatefulWidget {
  const SchoolStudentRecord({super.key, required this.studentId});

  final String studentId;

  @override
  State<SchoolStudentRecord> createState() => _SchoolStudentRecordState();
}

class _ProfileGroup {
  _ProfileGroup(this.title, this.fields);
  final String title;
  final List<(String, String)> fields;
}

class _SchoolStudentRecordState extends State<SchoolStudentRecord> {
  /// Per child, for the life of the app: switching child and back should not
  /// re-ask. Cleared on pull-to-refresh by a fresh widget key, if ever needed.
  static final Map<String, (List<_ProfileGroup>, int)> _cache = {};

  bool _loading = true;
  bool _fallback = false;
  List<_ProfileGroup> _groups = const [];
  int _blank = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(SchoolStudentRecord old) {
    super.didUpdateWidget(old);
    if (old.studentId != widget.studentId) _load();
  }

  /// The portal resolves the year from its `parent_year` cookie, as the fee
  /// card does, so a child on a past year's login still resolves.
  Map<String, String>? _yearCookie() {
    final y = AppState.I.activeYear;
    return y == null || y.id.isEmpty ? null : {'cookie': 'parent_year=${y.id}'};
  }

  Future<void> _load() async {
    final id = widget.studentId;
    final cached = _cache[id];
    if (cached != null) {
      setState(() {
        _groups = cached.$1;
        _blank = cached.$2;
        _loading = false;
        _fallback = false;
      });
      return;
    }
    setState(() {
      _loading = true;
      _fallback = false;
    });

    List<_ProfileGroup>? groups;
    var blank = 0;
    try {
      final r = await RecordApi.post('/api/mobile/parent/profile', {'studentId': id},
          headers: _yearCookie());
      if (r['ok'] == true && r['groups'] is List) {
        groups = [
          for (final g in r['groups'] as List)
            if (g is Map)
              _ProfileGroup(
                (g['title'] ?? '').toString(),
                [
                  for (final f in (g['fields'] as List? ?? const []))
                    if (f is Map && (f['value'] ?? '').toString().trim().isNotEmpty)
                      ((f['label'] ?? '').toString(), f['value'].toString()),
                ],
              ),
        ].where((g) => g.fields.isNotEmpty).toList();
        blank = (r['blankCount'] as num?)?.toInt() ?? 0;
      }
    } catch (e) {
      debugPrint('school profile load failed: $e');
    }

    if (!mounted || id != widget.studentId) return;
    setState(() {
      _loading = false;
      if (groups == null) {
        _fallback = true;
      } else {
        _cache[id] = (groups, blank);
        _groups = groups;
        _blank = blank;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;

    if (_fallback) {
      // The Guardians card below already names the family. With the app-only
      // extras off that card is not drawn, so the record names it, as the web
      // profile does.
      return StudentRecord(studentId: widget.studentId, showFamily: !appOnlyExtras);
    }

    if (_loading) {
      return SRCard(
        child: Row(children: [
          SizedBox(
              width: 15,
              height: 15,
              child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid)),
          const SizedBox(width: 11),
          Text('Reading the record…', style: TextStyle(fontSize: 13, color: c.muted)),
        ]),
      );
    }

    if (_groups.isEmpty) {
      return SRCard(
        child: Text('The school has not filled in any details yet.',
            style: TextStyle(fontSize: 13, color: c.muted)),
      );
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final (i, g) in _groups.indexed) ...[
        if (i > 0) const SizedBox(height: 16),
        FactGroup(title: g.title, facts: [for (final (k, v) in g.fields) Fact(k, v)]),
      ],
      const SizedBox(height: 12),
      Text(
          _blank > 0
              ? 'This is what the school holds on file. $_blank '
                  '${_blank == 1 ? 'detail the school asks for is' : 'details the school asks for are'} '
                  'not filled in yet — tell the office if anything is missing or wrong.'
              : 'This is what the school holds on file. Tell the office if '
                  'anything here is wrong.',
          style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
    ]);
  }
}
