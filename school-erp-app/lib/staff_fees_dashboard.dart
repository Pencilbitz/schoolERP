import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'app_state.dart';
import 'parent_screens.dart' show Meter;
import 'portal_data.dart' show schoolToday;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

// ═════════════════════════ Fees (staff module home) ═════════════════════════

/// The school's own collection, read from `fees_dashboard()` — the same RPC
/// the web's fee dashboard calls, so the phone and the desk quote one number.
///
/// Every figure here is the RPC's: totals, `by_month`, `by_mode`, `by_class`
/// and the challan / refund buckets. The filters on this screen only choose
/// which of those figures to look at (a window of months, a breakdown, a
/// status); none of them invents a figure the RPC did not return. The year is
/// the year chip's, and changing it re-reads the board (`_reloadForYear`).
///
/// What is NOT here, deliberately: per-child dues or a "longest overdue" list.
/// Dues per child are the fee engine's job — `loadClassDues` in
/// `features/fees`, TypeScript — and re-deriving it in Dart would be a second
/// engine. The demand side is shown as what the school actually wrote down:
/// challans it issued.
class StaffFeesScreen extends StatefulWidget {
  const StaffFeesScreen({super.key});
  @override
  State<StaffFeesScreen> createState() => _StaffFeesScreenState();
}

enum _Period { m3, m6, year }

enum _Split { mode, klass, collector }

enum _ClassSort { high, low, az }

class _StaffFeesScreenState extends State<StaffFeesScreen> {
  _Period _period = _Period.year;
  _Split _split = _Split.mode;
  _ClassSort _classSort = _ClassSort.high;
  String _challanStatus = 'issued';
  String _refundStatus = 'pending';

  /// The month bar that is tapped, as an index into the windowed list. Null
  /// means "the latest month".
  int? _month;

  @override
  void initState() {
    super.initState();
    // With the filter bar hidden (`web_parity.dart`) nothing could take a
    // filter off again, so the board opens on the web's whole-year read.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!appOnlyExtras && _app.feesFiltered) {
        _app.clearFeesFilters();
      } else {
        _app.loadFeesDashboard();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final board = _app.feesBoard;
        final loading = _app.feesBoardLoading && board == null;
        final year = _app.activeYear?.label;

        return SRScaffold(
          header: PageHead(
              title: 'Fees',
              sub: year == null ? 'Collections & analysis' : 'Collections · $year',
              glyph: 'fees'),
          dock: staffDock,
          children: [
            _hero(context, loading, year),
            // The filter bar is app-only: the web's fee dashboard reads
            // `fees_dashboard` with no filters. See `web_parity.dart`.
            if (appOnlyExtras) ...[
              const SizedBox(height: 14),
              _filterBar(context),
            ],
            if (_app.feesBoardError != null) ...[
              const SizedBox(height: 14),
              _errorCard(context),
            ],
            const SizedBox(height: 14),
            _kpis(context, loading),
            const SizedBox(height: 14),
            _trend(context, loading),
            const SizedBox(height: 14),
            _breakdown(context, loading),
            const SizedBox(height: 14),
            _demand(context, loading),
          ],
        );
      },
    );
  }

  // ─────────────────────────────── Hero ───────────────────────────────

  Widget _hero(BuildContext context, bool loading, String? year) {
    final collected = _app.feesNum('collected');
    final receipts = _app.feesNum('receipts');
    final today = _app.feesNum('today');
    final todayReceipts = _app.feesNum('today_receipts');
    final avg = receipts == 0 ? 0 : (collected / receipts).round();
    final months = _app.feesMonths();
    final white = Colors.white;

    return Hero1(
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Text(
                _app.feesFiltered
                    ? 'COLLECTED · FILTERED'
                    : year == null
                        ? 'COLLECTED THIS YEAR'
                        : 'COLLECTED IN $year',
                style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.8,
                    color: white.withValues(alpha: 0.75))),
          ),
          // App-only: the web page has no refresh button.
          if (appOnlyExtras)
            _RefreshButton(
              busy: _app.feesBoardLoading,
              onTap: _app.loadFeesDashboard,
            ),
        ]),
        const SizedBox(height: 2),
        if (loading)
          const _Skeleton(width: 170, height: 36, onDark: true)
        else
          Text(inr(collected),
              style: TextStyle(
                  fontSize: 34,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.5,
                  color: white)),
        if (months.length > 1) ...[
          const SizedBox(height: 8),
          SizedBox(
            height: 42,
            width: double.infinity,
            child: CustomPaint(
              painter: _SparkPainter(
                [for (final m in months) m.$2.toDouble()],
                white,
              ),
            ),
          ),
        ],
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            color: white.withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: white.withValues(alpha: 0.22)),
          ),
          child: Row(children: [
            _heroStat('TODAY', loading ? '—' : inr(today),
                loading ? '' : '$todayReceipts ${todayReceipts == 1 ? 'receipt' : 'receipts'}'),
            _heroDivider(),
            _heroStat('RECEIPTS', loading ? '—' : '$receipts',
                _app.feesFiltered ? 'in filter' : 'this year'),
            _heroDivider(),
            _heroStat('AVG RECEIPT', loading ? '—' : inr(avg), 'per receipt'),
          ]),
        ),
        const SizedBox(height: 10),
        // Collecting is web-only. The hero says so plainly rather than
        // offering a button that refuses.
        Row(children: [
          Icon(Icons.computer_outlined, size: 14, color: white.withValues(alpha: 0.8)),
          const SizedBox(width: 6),
          Expanded(
            child: Text('Payments are collected on the web',
                style: TextStyle(fontSize: 11.5, color: white.withValues(alpha: 0.8))),
          ),
        ]),
      ]),
    );
  }

  Widget _heroStat(String label, String value, String sub) => Expanded(
        child: Column(children: [
          Text(label,
              style: TextStyle(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 0.7,
                  color: Colors.white.withValues(alpha: 0.7))),
          const SizedBox(height: 3),
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(value,
                style: const TextStyle(
                    fontSize: 15.5, fontWeight: FontWeight.w700, color: Colors.white)),
          ),
          if (sub.isNotEmpty)
            Text(sub,
                style: TextStyle(fontSize: 10.5, color: Colors.white.withValues(alpha: 0.7))),
        ]),
      );

  Widget _heroDivider() =>
      Container(width: 1, height: 34, color: Colors.white.withValues(alpha: 0.22));

  Widget _errorCard(BuildContext context) {
    final c = context.sr;
    return SRCard(
      child: Row(children: [
        Icon(Icons.cloud_off_outlined, size: 17, color: c.tone[Tone.warning]),
        const SizedBox(width: 10),
        Expanded(
            child: Text(_app.feesBoardError!,
                style: TextStyle(fontSize: 12.5, color: c.muted))),
        GestureDetector(
          onTap: _app.loadFeesDashboard,
          child: Text('Retry',
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.brandInk)),
        ),
      ]),
    );
  }

  // ─────────────────────────────── KPI tiles ───────────────────────────────

  Widget _kpis(BuildContext context, bool loading) {
    final collected = _app.feesNum('collected');
    final fines = _app.feesNum('fines');
    final (challanN, challanAmt) = _app.feesBucket('challans', 'issued');
    final (refundN, refundAmt) = _app.feesBucket('refunds', 'pending');
    final cancelN = _app.feesNum('cancelled');
    final cancelAmt = _app.feesNum('cancelled_amount');
    final finePct = collected == 0 ? 0.0 : fines * 100 / collected;

    return Column(children: [
      Row(children: [
        Expanded(
          child: _KpiTile(
            icon: Icons.gavel_rounded,
            tone: Tone.warning,
            label: 'Fines collected',
            value: inr(fines),
            sub: '${finePct.toStringAsFixed(1)}% of collection',
            loading: loading,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _KpiTile(
            icon: Icons.receipt_long_rounded,
            tone: Tone.info,
            label: 'Unpaid challans',
            value: inr(challanAmt),
            sub: '$challanN issued, not paid',
            loading: loading,
            onTap: appOnlyExtras ? () => setState(() => _challanStatus = 'issued') : null,
          ),
        ),
      ]),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(
          child: _KpiTile(
            icon: Icons.undo_rounded,
            tone: Tone.brand,
            label: 'Refunds pending',
            value: inr(refundAmt),
            sub: '$refundN awaiting approval',
            loading: loading,
            onTap: appOnlyExtras ? () => setState(() => _refundStatus = 'pending') : null,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: _KpiTile(
            icon: Icons.block_rounded,
            tone: Tone.destructive,
            label: 'Cancelled receipts',
            value: inr(cancelAmt),
            sub: '$cancelN ${_app.feesFiltered ? 'in filter' : 'this year'}',
            loading: loading,
          ),
        ),
      ]),
    ]);
  }

  // ─────────────────────────────── Trend ───────────────────────────────

  Widget _trend(BuildContext context, bool loading) {
    final c = context.sr;
    final all = _app.feesMonths();
    final take = switch (_period) {
      _Period.m3 => 3,
      _Period.m6 => 6,
      _Period.year => all.length,
    };
    final rows = all.length <= take ? all : all.sublist(all.length - take);
    final total = rows.fold<int>(0, (a, r) => a + r.$2);
    final avg = rows.isEmpty ? 0 : (total / rows.length).round();
    final best = rows.isEmpty ? null : rows.reduce((a, b) => b.$2 > a.$2 ? b : a);
    final sel = rows.isEmpty ? null : (_month ?? rows.length - 1).clamp(0, rows.length - 1);

    // Change of the latest month against the one before it, inside the whole
    // series (not just the window), so a 3-month window still has a "before".
    double? change;
    if (all.length >= 2 && all[all.length - 2].$2 > 0) {
      final last = all.last.$2, prev = all[all.length - 2].$2;
      change = (last - prev) * 100 / prev;
    }

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _CardHead(
          title: 'Collection trend',
          sub: 'Money receipted month by month',
          // App-only: the web draws the whole year with no period choice, which
          // is `_Period.year`, the default.
          trailing: !appOnlyExtras ? null : _Segmented<_Period>(
            value: _period,
            options: const [(_Period.m3, '3M'), (_Period.m6, '6M'), (_Period.year, 'All')],
            onChanged: (p) => setState(() {
              _period = p;
              _month = null;
            }),
          ),
        ),
        const SizedBox(height: 14),
        if (loading) ...[
          const _Skeleton(height: 40),
          const SizedBox(height: 10),
          const _Skeleton(height: 120),
        ] else if (rows.isEmpty)
          Text('No months to show for this year yet.',
              style: TextStyle(fontSize: 12.5, color: c.muted))
        else ...[
          // The period figures, the month banner and the bar taps are
          // app-only (`web_parity.dart`).
          if (appOnlyExtras) ...[
          Row(children: [
            _MiniStat(label: 'Period total', value: inr(total)),
            _MiniStat(label: 'Monthly avg', value: inr(avg)),
            _MiniStat(
              label: 'Best month',
              value: best == null || best.$2 == 0 ? '—' : best.$1,
              sub: best == null || best.$2 == 0 ? null : inr(best.$2),
            ),
          ]),
          const SizedBox(height: 14),
          ],
          if (appOnlyExtras && sel != null)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                color: c.toneBg[Tone.brand],
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(children: [
                Container(
                  width: 8,
                  height: 8,
                  decoration: BoxDecoration(color: c.brandSolid, shape: BoxShape.circle),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                      total > 0
                          ? '${rows[sel].$1} · ${(rows[sel].$2 * 100 / total).toStringAsFixed(0)}% of period'
                          : rows[sel].$1,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 12.5, fontWeight: FontWeight.w600, color: c.brandInk)),
                ),
                const SizedBox(width: 8),
                Text(inr(rows[sel].$2),
                    style: TextStyle(
                        fontSize: 14, fontWeight: FontWeight.w700, color: c.brandInk)),
              ]),
            ),
          if (appOnlyExtras) const SizedBox(height: 12),
          _BarChart(
            key: ValueKey(_period),
            rows: rows,
            selected: appOnlyExtras ? sel : null,
            onSelect: (i) {
              if (appOnlyExtras) setState(() => _month = i);
            },
          ),
          if (change != null) ...[
            const SizedBox(height: 12),
            Row(children: [
              Icon(
                change >= 0 ? Icons.trending_up_rounded : Icons.trending_down_rounded,
                size: 18,
                color: c.tone[change >= 0 ? Tone.success : Tone.destructive],
              ),
              const SizedBox(width: 6),
              Text('${change >= 0 ? '+' : ''}${change.toStringAsFixed(1)}%',
                  style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: c.tone[change >= 0 ? Tone.success : Tone.destructive])),
              const SizedBox(width: 6),
              Expanded(
                child: Text('${all.last.$1} against ${all[all.length - 2].$1}',
                    style: TextStyle(fontSize: 11.5, color: c.muted)),
              ),
            ]),
          ],
        ],
      ]),
    );
  }

  // ─────────────────────────────── Breakdown ───────────────────────────────

  Widget _breakdown(BuildContext context, bool loading) {
    final c = context.sr;
    final collected = _app.feesNum('collected');
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _CardHead(
          title: 'Where it came from',
          sub: switch (_split) {
            _Split.mode => 'Share of collection by payment mode',
            _Split.klass => 'Classes by money collected',
            _Split.collector => 'Who took the money, and how many receipts',
          },
        ),
        const SizedBox(height: 12),
        _Segmented<_Split>(
          expand: true,
          value: _split,
          // Collector totals come only with a filter, and the filters are
          // app-only, so Collector goes with them (`web_parity.dart`).
          options: [
            (_Split.mode, 'Mode'),
            (_Split.klass, 'Class'),
            if (appOnlyExtras) (_Split.collector, 'Collector'),
          ],
          onChanged: (s) => setState(() => _split = s),
        ),
        const SizedBox(height: 16),
        if (loading) ...[
          for (var i = 0; i < 3; i++) ...[
            const _Skeleton(height: 14),
            const SizedBox(height: 10),
          ],
        ] else
          switch (_split) {
            _Split.mode => _modeView(c, collected),
            _Split.klass => _classView(c, collected),
            _Split.collector => _collectorView(c, collected),
          },
      ]),
    );
  }

  Widget _modeView(SRColors c, int collected) {
    final rows = _app.feesBreakdown('by_mode');
    if (rows.isEmpty) {
      return Text('No money has been taken this year yet.',
          style: TextStyle(fontSize: 12.5, color: c.muted));
    }
    final sum = rows.fold<int>(0, (a, r) => a + r.$2);
    final palette = _palette(c);
    return Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
      SizedBox(
        width: 104,
        height: 104,
        child: TweenAnimationBuilder<double>(
          tween: Tween(begin: 0, end: 1),
          duration: const Duration(milliseconds: 700),
          curve: Curves.easeOutCubic,
          builder: (context, t, _) => CustomPaint(
            painter: _DonutPainter(
              fractions: [for (final r in rows) sum == 0 ? 0 : r.$2 / sum],
              colors: [for (var i = 0; i < rows.length; i++) palette[i % palette.length]],
              track: c.toneBg[Tone.neutral]!,
              progress: t,
            ),
            child: Center(
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text('${rows.length}',
                    style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
                Text(rows.length == 1 ? 'mode' : 'modes',
                    style: TextStyle(fontSize: 11, color: c.muted)),
              ]),
            ),
          ),
        ),
      ),
      const SizedBox(width: 14),
      Expanded(
        child: Column(children: [
          for (var i = 0; i < rows.length; i++)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Row(children: [
                Container(
                  width: 10,
                  height: 10,
                  decoration: BoxDecoration(
                      color: palette[i % palette.length],
                      borderRadius: BorderRadius.circular(3)),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(_modeLabel(rows[i].$1),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                ),
                const SizedBox(width: 6),
                Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text(inr(rows[i].$2),
                      style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                  Text('${sum == 0 ? 0 : (rows[i].$2 * 100 / sum).toStringAsFixed(1)}%',
                      style: TextStyle(fontSize: 10.5, color: c.muted)),
                ]),
              ]),
            ),
        ]),
      ),
    ]);
  }

  Widget _classView(SRColors c, int collected) {
    final rows = [..._app.feesBreakdown('by_class')];
    if (rows.isEmpty) {
      return Text('Nothing collected against a class yet.',
          style: TextStyle(fontSize: 12.5, color: c.muted));
    }
    switch (_classSort) {
      case _ClassSort.high:
        rows.sort((a, b) => b.$2.compareTo(a.$2));
      case _ClassSort.low:
        rows.sort((a, b) => a.$2.compareTo(b.$2));
      case _ClassSort.az:
        rows.sort((a, b) => a.$1.toLowerCase().compareTo(b.$1.toLowerCase()));
    }
    final top = rows.fold<int>(0, (a, r) => r.$2 > a ? r.$2 : a);
    final shown = rows.fold<int>(0, (a, r) => a + r.$2);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      // App-only: the web lists classes highest first, with no sort choice.
      if (appOnlyExtras) ...[
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final (s, label) in const [
          (_ClassSort.high, 'Highest'),
          (_ClassSort.low, 'Lowest'),
          (_ClassSort.az, 'A–Z'),
        ])
          _FilterChip(
            label: label,
            on: _classSort == s,
            onTap: () => setState(() => _classSort = s),
          ),
      ]),
      const SizedBox(height: 12),
      ],
      for (var i = 0; i < rows.length; i++)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(children: [
            Container(
              width: 24,
              height: 24,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: c.toneBg[Tone.brand],
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text('${i + 1}',
                  style: TextStyle(
                      fontSize: 11, fontWeight: FontWeight.w700, color: c.brandInk)),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text(rows[i].$1,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                  ),
                  Text(inr(rows[i].$2),
                      style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                  SizedBox(
                    width: 46,
                    child: Text(
                        collected == 0
                            ? ''
                            : '${(rows[i].$2 * 100 / collected).toStringAsFixed(1)}%',
                        textAlign: TextAlign.right,
                        style: TextStyle(fontSize: 11, color: c.muted)),
                  ),
                ]),
                const SizedBox(height: 5),
                Meter(value: top == 0 ? 0 : rows[i].$2 / top),
              ]),
            ),
          ]),
        ),
      // The RPC returns the top eight classes. Say so when the rest of the
      // year's money is not on the list, rather than let the list look whole.
      if (collected > shown) ...[
        const SizedBox(height: 6),
        Text('Showing the top ${rows.length} classes · ${inr(collected - shown)} '
            'from other classes is in the total',
            style: TextStyle(fontSize: 11, color: c.faint)),
      ],
    ]);
  }

  Widget _collectorView(SRColors c, int collected) {
    final raw = _app.feesBoard?['by_collector'];
    if (raw is! List) {
      // `fees_dashboard` has no collector split; only the filtered read does.
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Collector totals come with a filter.',
            style: TextStyle(fontSize: 12.5, color: c.muted)),
        if (appOnlyExtras) ...[
          const SizedBox(height: 10),
          _FilterChip(
            label: 'Show this year by collector',
            on: false,
            onTap: () => _applyRange(_seasonStart(), schoolToday()),
          ),
        ],
      ]);
    }
    final rows = [
      for (final r in raw)
        if (r is Map)
          (
            id: r['id']?.toString(),
            name: (r['name'] ?? '—').toString(),
            n: _num(r['n']),
            value: _num(r['value']),
          ),
    ];
    if (rows.isEmpty) {
      return Text('No receipts in this filter.',
          style: TextStyle(fontSize: 12.5, color: c.muted));
    }
    final top = rows.fold<int>(0, (a, r) => r.value > a ? r.value : a);
    return Column(children: [
      for (final r in rows)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            // Tapping a person narrows the whole board to them.
            onTap: !appOnlyExtras || r.id == null
                ? null
                : () => _app.setFeesFilters(
                      from: _app.feesFrom,
                      to: _app.feesTo,
                      classId: _app.feesClassId,
                      className: _app.feesClassName,
                      mode: _app.feesMode,
                      collectorId: r.id,
                      collectorName: r.name,
                    ),
            child: Row(children: [
              CircleAvatar(
                radius: 15,
                backgroundColor: c.toneBg[Tone.info],
                child: Text(_initials(r.name),
                    style: TextStyle(
                        fontSize: 11, fontWeight: FontWeight.w700, color: c.tone[Tone.info])),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(
                      child: Text(r.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                    ),
                    Text(inr(r.value),
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                  ]),
                  const SizedBox(height: 5),
                  Meter(value: top == 0 ? 0 : r.value / top, tone: Tone.info),
                  const SizedBox(height: 3),
                  Text(
                      '${r.n} ${r.n == 1 ? 'receipt' : 'receipts'}'
                      '${collected == 0 ? '' : ' · ${(r.value * 100 / collected).toStringAsFixed(1)}%'}',
                      style: TextStyle(fontSize: 10.5, color: c.faint)),
                ]),
              ),
            ]),
          ),
        ),
    ]);
  }

  static int _num(Object? v) => switch (v) {
        int n => n,
        double d => d.round(),
        String s => (num.tryParse(s) ?? 0).round(),
        _ => 0,
      };

  static String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  // ─────────────────────────────── Filters ───────────────────────────────

  static const _months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  static String _d(DateTime d) => '${d.day} ${_months[d.month - 1]}';

  /// The session's first day, off the board's own `season`; a year back when
  /// the session carries no dates.
  DateTime _seasonStart() {
    final s = _app.feesBoard?['season'];
    final raw = s is Map ? s['starts_on']?.toString() : null;
    final parsed = raw == null ? null : DateTime.tryParse(raw);
    final today = schoolToday();
    return parsed ?? DateTime(today.year - 1, today.month, today.day);
  }

  DateTime _seasonEnd() {
    final s = _app.feesBoard?['season'];
    final raw = s is Map ? s['ends_on']?.toString() : null;
    final parsed = raw == null ? null : DateTime.tryParse(raw);
    final today = schoolToday();
    return parsed == null || parsed.isAfter(today) ? today : parsed;
  }

  void _applyRange(DateTime? from, DateTime? to) => _app.setFeesFilters(
        from: from,
        to: to,
        classId: _app.feesClassId,
        className: _app.feesClassName,
        mode: _app.feesMode,
        collectorId: _app.feesCollectorId,
        collectorName: _app.feesCollectorName,
      );

  /// The quick ranges, each as (label, from, to). Weeks start on Monday.
  List<(String, DateTime, DateTime)> _presets() {
    final t = schoolToday();
    return [
      ('Today', t, t),
      ('This week', t.subtract(Duration(days: t.weekday - 1)), t),
      ('This month', DateTime(t.year, t.month, 1), t),
      ('Last 30 days', t.subtract(const Duration(days: 29)), t),
      ('Last month', DateTime(t.year, t.month - 1, 1), DateTime(t.year, t.month, 0)),
    ];
  }

  String? _rangeLabel() {
    final f = _app.feesFrom, t = _app.feesTo;
    if (f == null && t == null) return null;
    for (final (label, pf, pt) in _presets()) {
      if (f == pf && t == pt) return label;
    }
    if (f != null && t != null) return f == t ? _d(f) : '${_d(f)} – ${_d(t)}';
    return f != null ? 'From ${_d(f)}' : 'Until ${_d(t!)}';
  }

  Widget _filterBar(BuildContext context) {
    final c = context.sr;
    final range = _rangeLabel();
    final active = [
      if (range != null) (Icons.date_range_rounded, range, () => _applyRange(null, null)),
      if (_app.feesClassId != null)
        (
          Icons.class_outlined,
          _app.feesClassName ?? 'Class',
          () => _app.setFeesFilters(
              from: _app.feesFrom,
              to: _app.feesTo,
              classId: null,
              className: null,
              mode: _app.feesMode,
              collectorId: _app.feesCollectorId,
              collectorName: _app.feesCollectorName),
        ),
      if (_app.feesMode != null)
        (
          Icons.payments_outlined,
          _modeLabel(_app.feesMode!),
          () => _app.setFeesFilters(
              from: _app.feesFrom,
              to: _app.feesTo,
              classId: _app.feesClassId,
              className: _app.feesClassName,
              mode: null,
              collectorId: _app.feesCollectorId,
              collectorName: _app.feesCollectorName),
        ),
      if (_app.feesCollectorId != null)
        (
          Icons.person_outline_rounded,
          _app.feesCollectorName ?? 'Collector',
          () => _app.setFeesFilters(
              from: _app.feesFrom,
              to: _app.feesTo,
              classId: _app.feesClassId,
              className: _app.feesClassName,
              mode: _app.feesMode,
              collectorId: null,
              collectorName: null),
        ),
    ];

    return SRCard(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          GestureDetector(
            onTap: () => _openSheet(context),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                gradient: LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
                borderRadius: BorderRadius.circular(11),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                const Icon(Icons.tune_rounded, size: 16, color: Colors.white),
                const SizedBox(width: 6),
                const Text('Filters',
                    style: TextStyle(
                        fontSize: 12.5, fontWeight: FontWeight.w700, color: Colors.white)),
                if (active.isNotEmpty) ...[
                  const SizedBox(width: 6),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                    decoration: BoxDecoration(
                        color: Colors.white, borderRadius: BorderRadius.circular(99)),
                    child: Text('${active.length}',
                        style: TextStyle(
                            fontSize: 10.5, fontWeight: FontWeight.w700, color: c.brandInk)),
                  ),
                ],
              ]),
            ),
          ),
          const SizedBox(width: 8),
          // Quick ranges, one tap each.
          Expanded(
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                _FilterChip(
                  label: 'Whole year',
                  on: _app.feesFrom == null && _app.feesTo == null,
                  onTap: () => _applyRange(null, null),
                ),
                for (final (label, f, t) in _presets()) ...[
                  const SizedBox(width: 6),
                  _FilterChip(
                    label: label,
                    on: _app.feesFrom == f && _app.feesTo == t,
                    onTap: () => _applyRange(f, t),
                  ),
                ],
              ]),
            ),
          ),
        ]),
        if (active.isNotEmpty) ...[
          const SizedBox(height: 10),
          Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            for (final (icon, label, remove) in active)
              _ActiveChip(icon: icon, label: label, onRemove: remove),
            GestureDetector(
              onTap: _app.clearFeesFilters,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
                child: Text('Clear all',
                    style: TextStyle(
                        fontSize: 12, fontWeight: FontWeight.w600, color: c.tone[Tone.destructive])),
              ),
            ),
          ]),
        ],
      ]),
    );
  }

  Future<void> _openSheet(BuildContext context) async {
    unawaited(_app.loadFeesFilterOptions());
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: context.sr.card,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (_) => _FilterSheet(
        presets: _presets(),
        firstDate: _seasonStart(),
        lastDate: _seasonEnd(),
        modeLabel: _modeLabel,
        dayLabel: _d,
      ),
    );
  }

  // ─────────────────────────────── Demand ───────────────────────────────

  static const _challanStates = [
    ('issued', 'Unpaid', Tone.warning),
    ('paid', 'Paid', Tone.success),
    ('cancelled', 'Cancelled', Tone.destructive),
    ('superseded', 'Replaced', Tone.neutral),
  ];

  static const _refundStates = [
    ('pending', 'Pending', Tone.info),
    ('approved', 'Approved', Tone.success),
    ('rejected', 'Rejected', Tone.neutral),
  ];

  Widget _demand(BuildContext context, bool loading) {
    final c = context.sr;
    final (issuedN, issuedAmt) = _app.feesBucket('challans', 'issued');
    final (paidN, paidAmt) = _app.feesBucket('challans', 'paid');
    final live = issuedAmt + paidAmt;
    final settled = live == 0 ? 0.0 : paidAmt / live;

    final ch = _challanStates.firstWhere((s) => s.$1 == _challanStatus);
    final (chN, chAmt) = _app.feesBucket('challans', ch.$1);
    final rf = _refundStates.firstWhere((s) => s.$1 == _refundStatus);
    final (rfN, rfAmt) = _app.feesBucket('refunds', rf.$1);
    final cancelN = _app.feesNum('cancelled');
    final cancelAmt = _app.feesNum('cancelled_amount');

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const _CardHead(
          title: 'Demand & adjustments',
          sub: 'Challans the school wrote, and money going back out',
        ),
        const SizedBox(height: 14),

        // Challan settlement: paid against paid + still-open. Cancelled and
        // replaced challans are not demands any more, so they are left out.
        Row(children: [
          const Expanded(
            child: Text('Challan settlement',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
          ),
          if (!loading)
            Text('${(settled * 100).toStringAsFixed(0)}%',
                style: TextStyle(
                    fontSize: 15, fontWeight: FontWeight.w700, color: c.tone[Tone.success])),
        ]),
        const SizedBox(height: 6),
        if (loading)
          const _Skeleton(height: 10)
        else ...[
          _SplitBar(
            a: paidAmt.toDouble(),
            b: issuedAmt.toDouble(),
            aColor: c.tone[Tone.success]!,
            bColor: c.tone[Tone.warning]!,
            track: c.toneBg[Tone.neutral]!,
          ),
          const SizedBox(height: 6),
          Row(children: [
            _legendDot(c, c.tone[Tone.success]!, 'Paid $paidN · ${inr(paidAmt)}'),
            const SizedBox(width: 14),
            _legendDot(c, c.tone[Tone.warning]!, 'Unpaid $issuedN · ${inr(issuedAmt)}'),
          ]),
        ],
        const SizedBox(height: 16),
        KLabel('Challans by status'),
        const SizedBox(height: 8),
        // The status chips are app-only; without them each status is a plain
        // row, as the web lists them. See `web_parity.dart`.
        if (!appOnlyExtras)
          _bucketRows(c, 'challans', _challanStates, loading)
        else ...[
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final (key, label, _) in _challanStates)
            _FilterChip(
              label: loading ? label : '$label · ${_app.feesBucket('challans', key).$1}',
              on: _challanStatus == key,
              onTap: () => setState(() => _challanStatus = key),
            ),
        ]),
        const SizedBox(height: 10),
        _StatusFigure(
          tone: ch.$3,
          amount: chAmt,
          caption: '$chN ${chN == 1 ? 'challan' : 'challans'} ${switch (ch.$1) {
            'issued' => 'issued and still unpaid',
            'paid' => 'paid',
            'cancelled' => 'cancelled by the school',
            _ => 'replaced by a newer challan',
          }}',
          loading: loading,
        ),
        ],
        const SizedBox(height: 16),
        KLabel('Refunds'),
        const SizedBox(height: 8),
        if (!appOnlyExtras)
          _bucketRows(c, 'refunds', _refundStates, loading)
        else ...[
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final (key, label, _) in _refundStates)
            _FilterChip(
              label: loading ? label : '$label · ${_app.feesBucket('refunds', key).$1}',
              on: _refundStatus == key,
              onTap: () => setState(() => _refundStatus = key),
            ),
        ]),
        const SizedBox(height: 10),
        _StatusFigure(
          tone: rf.$3,
          amount: rfAmt,
          caption: '$rfN ${rfN == 1 ? 'refund' : 'refunds'} ${switch (rf.$1) {
            'pending' => 'waiting for approval',
            'approved' => 'approved',
            _ => 'rejected',
          }}',
          loading: loading,
        ),
        ],
        const SizedBox(height: 16),
        Container(height: 1, color: c.hairline),
        const SizedBox(height: 12),
        Row(children: [
          Icon(Icons.block_rounded, size: 16, color: c.tone[Tone.destructive]),
          const SizedBox(width: 8),
          const Expanded(
            child: Text('Receipts cancelled this year', style: TextStyle(fontSize: 13)),
          ),
          if (loading)
            const _Skeleton(width: 70, height: 13)
          else ...[
            Pill('$cancelN', tone: Tone.destructive),
            const SizedBox(width: 10),
            Text(inr(cancelAmt),
                style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: c.tone[Tone.destructive])),
          ],
        ]),
        const SizedBox(height: 14),
        // Reminders are composed from the school's template, priced per child by
        // the fee engine and dispatched with a `message_log` row behind each
        // — all TypeScript. The phone says where the act lives instead of
        // offering a button that does nothing.
        Container(
          padding: const EdgeInsets.all(11),
          decoration: BoxDecoration(
            color: c.toneBg[Tone.neutral],
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(Icons.notifications_active_outlined, size: 16, color: c.muted),
            const SizedBox(width: 9),
            Expanded(
              child: Text(
                  'Reminders are sent from Fees → Unpaid Fees & Reminders on the web, '
                  'where the family, the amount and the channel are chosen.',
                  style: TextStyle(fontSize: 11.5, height: 1.45, color: c.muted)),
            ),
          ]),
        ),
      ]),
    );
  }

  /// Every status of one bucket as a plain row — dot, name, count, amount —
  /// for when the status chips are hidden (`web_parity.dart`).
  Widget _bucketRows(SRColors c, String bucket,
          List<(String, String, Tone)> states, bool loading) =>
      Column(children: [
        for (final (key, label, tone) in states)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Row(children: [
              Container(
                  width: 8,
                  height: 8,
                  decoration: BoxDecoration(color: c.tone[tone], shape: BoxShape.circle)),
              const SizedBox(width: 8),
              Expanded(child: Text(label, style: const TextStyle(fontSize: 12.5))),
              Text(loading ? '—' : '${_app.feesBucket(bucket, key).$1}',
                  style: TextStyle(fontSize: 12, color: c.muted)),
              SizedBox(
                width: 96,
                child: Text(loading ? '' : inr(_app.feesBucket(bucket, key).$2),
                    textAlign: TextAlign.right,
                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
              ),
            ]),
          ),
      ]);

  Widget _legendDot(SRColors c, Color color, String text) => Flexible(
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Container(
              width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
          const SizedBox(width: 5),
          Flexible(
            child: Text(text,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11, color: c.muted)),
          ),
        ]),
      );

  static List<Color> _palette(SRColors c) => [
        c.brandSolid,
        c.tone[Tone.info]!,
        c.tone[Tone.warning]!,
        c.tone[Tone.destructive]!,
        c.tone[Tone.neutral]!,
        c.tone[Tone.success]!,
      ];

  /// `payment_mode` is stored lower-case; the counter says "Cash", not "cash".
  static String _modeLabel(String raw) => switch (raw.toLowerCase()) {
        '' => '—',
        'upi' || 'neft' || 'rtgs' || 'dd' || 'qr' => raw.toUpperCase(),
        _ => raw[0].toUpperCase() + raw.substring(1),
      };
}

// ═════════════════════════════ Building blocks ═════════════════════════════

class _CardHead extends StatelessWidget {
  const _CardHead({required this.title, required this.sub, this.trailing});
  final String title, sub;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
          const SizedBox(height: 2),
          Text(sub, style: TextStyle(fontSize: 11.5, color: c.muted)),
        ]),
      ),
      if (trailing != null) ...[const SizedBox(width: 10), trailing!],
    ]);
  }
}

class _ActiveChip extends StatelessWidget {
  const _ActiveChip({required this.icon, required this.label, required this.onRemove});
  final IconData icon;
  final String label;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 5, 4, 5),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.brand],
        borderRadius: BorderRadius.circular(99),
        border: Border.all(color: c.brandSolid.withValues(alpha: 0.35)),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 14, color: c.brandInk),
        const SizedBox(width: 5),
        ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 170),
          child: Text(label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
        ),
        GestureDetector(
          onTap: onRemove,
          behavior: HitTestBehavior.opaque,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 5),
            child: Icon(Icons.close_rounded, size: 15, color: c.brandInk),
          ),
        ),
      ]),
    );
  }
}

/// The full filter sheet: a date range (quick or custom), a class, a payment
/// mode and a collector. Nothing is read until Apply, so picking four things
/// is one query, not four.
class _FilterSheet extends StatefulWidget {
  const _FilterSheet({
    required this.presets,
    required this.firstDate,
    required this.lastDate,
    required this.modeLabel,
    required this.dayLabel,
  });
  final List<(String, DateTime, DateTime)> presets;
  final DateTime firstDate, lastDate;
  final String Function(String) modeLabel;
  final String Function(DateTime) dayLabel;

  @override
  State<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<_FilterSheet> {
  DateTime? _from = _app.feesFrom, _to = _app.feesTo;
  String? _classId = _app.feesClassId, _className = _app.feesClassName;
  String? _mode = _app.feesMode;
  String? _collectorId = _app.feesCollectorId, _collectorName = _app.feesCollectorName;

  List<(String, String)> _pairs(String key) {
    final raw = _app.feesFilterOptions?[key];
    if (raw is! List) return const [];
    return [
      for (final r in raw)
        if (r is Map && r['id'] != null) (r['id'].toString(), (r['name'] ?? '—').toString()),
    ];
  }

  List<String> get _modes {
    final raw = _app.feesFilterOptions?['modes'];
    return raw is List ? [for (final m in raw) m.toString()] : const [];
  }

  Future<void> _pickCustom() async {
    final first = widget.firstDate.isAfter(widget.lastDate) ? widget.lastDate : widget.firstDate;
    DateTime clamp(DateTime d) => d.isBefore(first)
        ? first
        : d.isAfter(widget.lastDate)
            ? widget.lastDate
            : d;
    final picked = await showDateRangePicker(
      context: context,
      firstDate: first,
      lastDate: widget.lastDate,
      initialDateRange: _from != null && _to != null
          ? DateTimeRange(start: clamp(_from!), end: clamp(_to!))
          : null,
      helpText: 'Receipts written between',
    );
    if (picked != null) {
      setState(() {
        _from = picked.start;
        _to = picked.end;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final loadingOptions = _app.feesFilterOptionsLoading && _app.feesFilterOptions == null;
        final classes = _pairs('classes');
        final collectors = _pairs('collectors');
        final custom = _from != null &&
            _to != null &&
            !widget.presets.any((p) => p.$2 == _from && p.$3 == _to);

        Widget section(String title, List<Widget> chips) => Padding(
              padding: const EdgeInsets.only(top: 18),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                KLabel(title),
                const SizedBox(height: 8),
                if (loadingOptions && chips.isEmpty)
                  const _Skeleton(height: 28)
                else
                  Wrap(spacing: 8, runSpacing: 8, children: chips),
              ]),
            );

        return ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.85),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            const SizedBox(height: 10),
            Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 14, 18, 0),
              child: Row(children: [
                const Expanded(
                  child: Text('Filter collections',
                      style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                ),
                GestureDetector(
                  onTap: () => setState(() {
                    _from = _to = null;
                    _classId = _className = _mode = null;
                    _collectorId = _collectorName = null;
                  }),
                  child: Text('Reset',
                      style: TextStyle(
                          fontSize: 13, fontWeight: FontWeight.w600, color: c.tone[Tone.destructive])),
                ),
              ]),
            ),
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(18, 0, 18, 12),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  section('Date range', [
                    _FilterChip(
                      label: 'Whole year',
                      on: _from == null && _to == null,
                      onTap: () => setState(() => _from = _to = null),
                    ),
                    for (final (label, f, t) in widget.presets)
                      _FilterChip(
                        label: label,
                        on: _from == f && _to == t,
                        onTap: () => setState(() {
                          _from = f;
                          _to = t;
                        }),
                      ),
                    _FilterChip(
                      label: custom
                          ? '${widget.dayLabel(_from!)} – ${widget.dayLabel(_to!)}'
                          : 'Custom…',
                      on: custom,
                      onTap: _pickCustom,
                    ),
                  ]),
                  section('Class', [
                    _FilterChip(
                      label: 'All classes',
                      on: _classId == null,
                      onTap: () => setState(() => _classId = _className = null),
                    ),
                    for (final (id, name) in classes)
                      _FilterChip(
                        label: name,
                        on: _classId == id,
                        onTap: () => setState(() {
                          _classId = id;
                          _className = name;
                        }),
                      ),
                  ]),
                  section('Payment mode', [
                    _FilterChip(
                      label: 'All modes',
                      on: _mode == null,
                      onTap: () => setState(() => _mode = null),
                    ),
                    for (final m in _modes)
                      _FilterChip(
                        label: widget.modeLabel(m),
                        on: _mode == m,
                        onTap: () => setState(() => _mode = m),
                      ),
                  ]),
                  section('Collected by', [
                    _FilterChip(
                      label: 'Everyone',
                      on: _collectorId == null,
                      onTap: () => setState(() => _collectorId = _collectorName = null),
                    ),
                    for (final (id, name) in collectors)
                      _FilterChip(
                        label: name,
                        on: _collectorId == id,
                        onTap: () => setState(() {
                          _collectorId = id;
                          _collectorName = name;
                        }),
                      ),
                  ]),
                  const SizedBox(height: 10),
                  Text(
                      'Dates are the day each receipt was written. Challans and '
                      'refunds follow the date range and class only.',
                      style: TextStyle(fontSize: 11, height: 1.4, color: c.faint)),
                ]),
              ),
            ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(18, 4, 18, 14),
                child: SizedBox(
                  width: double.infinity,
                  child: BrandButton('Apply filters', icon: Icons.check_rounded, onTap: () {
                    _app.setFeesFilters(
                      from: _from,
                      to: _to,
                      classId: _classId,
                      className: _className,
                      mode: _mode,
                      collectorId: _collectorId,
                      collectorName: _collectorName,
                    );
                    Navigator.of(context).pop();
                  }),
                ),
              ),
            ),
          ]),
        );
      },
    );
  }
}

class _KpiTile extends StatelessWidget {
  const _KpiTile({
    required this.icon,
    required this.tone,
    required this.label,
    required this.value,
    required this.sub,
    required this.loading,
    this.onTap,
  });
  final IconData icon;
  final Tone tone;
  final String label, value, sub;
  final bool loading;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [c.chipTop[tone]!, c.chipBot[tone]!],
            ),
            borderRadius: BorderRadius.circular(11),
            border: Border.all(color: c.tone[tone]!.withValues(alpha: 0.24)),
          ),
          child: Icon(icon, size: 18, color: c.chipInk[tone]),
        ),
        const SizedBox(height: 10),
        Text(label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: c.muted)),
        const SizedBox(height: 3),
        if (loading)
          const _Skeleton(width: 80, height: 18)
        else
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(value,
                style: TextStyle(
                    fontSize: 19, fontWeight: FontWeight.w700, color: c.tone[tone])),
          ),
        const SizedBox(height: 2),
        Text(loading ? ' ' : sub,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 10.5, color: c.faint)),
      ]),
    );
  }
}

class _MiniStat extends StatelessWidget {
  const _MiniStat({required this.label, required this.value, this.sub});
  final String label, value;
  final String? sub;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Expanded(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        KLabel(label),
        const SizedBox(height: 3),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(value, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
        ),
        if (sub != null) Text(sub!, style: TextStyle(fontSize: 10.5, color: c.muted)),
      ]),
    );
  }
}

/// A pill-shaped segmented switch.
class _Segmented<T> extends StatelessWidget {
  const _Segmented({
    required this.value,
    required this.options,
    required this.onChanged,
    this.expand = false,
  });
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onChanged;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    Widget seg((T, String) o) {
      final on = o.$1 == value;
      final child = GestureDetector(
        onTap: () => onChanged(o.$1),
        behavior: HitTestBehavior.opaque,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: on ? c.card : Colors.transparent,
            borderRadius: BorderRadius.circular(9),
            boxShadow: on
                ? [
                    BoxShadow(
                        blurRadius: 6,
                        offset: const Offset(0, 1),
                        color: c.brandSolid2.withValues(alpha: 0.14)),
                  ]
                : null,
          ),
          child: Text(o.$2,
              style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: on ? c.brandInk : c.muted)),
        ),
      );
      return expand ? Expanded(child: child) : child;
    }

    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.neutral],
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        mainAxisSize: expand ? MainAxisSize.max : MainAxisSize.min,
        children: [for (final o in options) seg(o)],
      ),
    );
  }
}

class _FilterChip extends StatelessWidget {
  const _FilterChip({required this.label, required this.on, required this.onTap});
  final String label;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: on ? c.toneBg[Tone.brand] : c.card,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: on ? c.brandSolid : c.hairline, width: 1.5),
        ),
        child: Text(label,
            style: TextStyle(
                fontSize: 12, fontWeight: FontWeight.w600, color: on ? c.brandInk : c.muted)),
      ),
    );
  }
}

class _StatusFigure extends StatelessWidget {
  const _StatusFigure({
    required this.tone,
    required this.amount,
    required this.caption,
    required this.loading,
  });
  final Tone tone;
  final int amount;
  final String caption;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return AnimatedContainer(
      duration: const Duration(milliseconds: 200),
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(14),
      ),
      child: loading
          ? const _Skeleton(width: 120, height: 20)
          : Row(children: [
              Expanded(
                child: Text(caption,
                    style: TextStyle(fontSize: 12, color: c.chipInk[tone])),
              ),
              const SizedBox(width: 10),
              Text(inr(amount),
                  style: TextStyle(
                      fontSize: 18, fontWeight: FontWeight.w700, color: c.tone[tone])),
            ]),
    );
  }
}

/// Two shares of one bar, e.g. paid against unpaid.
class _SplitBar extends StatelessWidget {
  const _SplitBar({
    required this.a,
    required this.b,
    required this.aColor,
    required this.bColor,
    required this.track,
  });
  final double a, b;
  final Color aColor, bColor, track;

  @override
  Widget build(BuildContext context) {
    final total = a + b;
    return ClipRRect(
      borderRadius: BorderRadius.circular(99),
      child: SizedBox(
        height: 10,
        child: total == 0
            ? Container(color: track)
            : TweenAnimationBuilder<double>(
                tween: Tween(begin: 0, end: a / total),
                duration: const Duration(milliseconds: 700),
                curve: Curves.easeOutCubic,
                builder: (context, f, _) => Row(children: [
                  Expanded(flex: (f * 1000).round(), child: Container(color: aColor)),
                  Expanded(
                      flex: ((1 - f) * 1000).round(),
                      child: Container(color: bColor.withValues(alpha: 0.85))),
                ]),
              ),
      ),
    );
  }
}

/// Vertical month bars, tappable. Bars grow in when the period changes (the
/// parent keys this widget by period).
class _BarChart extends StatelessWidget {
  const _BarChart({super.key, required this.rows, required this.selected, required this.onSelect});
  final List<(String, int)> rows;
  final int? selected;
  final ValueChanged<int> onSelect;

  static const _height = 130.0;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final top = rows.fold<int>(0, (a, r) => r.$2 > a ? r.$2 : a);
    final dense = rows.length > 6;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 650),
      curve: Curves.easeOutCubic,
      builder: (context, t, _) => Column(children: [
        SizedBox(
          height: _height,
          child: Stack(children: [
            // Guide lines at a quarter, half and three quarters of the top.
            for (final f in const [0.25, 0.5, 0.75, 1.0])
              Positioned(
                left: 0,
                right: 0,
                bottom: _height * f,
                child: Container(height: 1, color: c.hairline.withValues(alpha: 0.6)),
              ),
            Positioned.fill(
              child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                for (var i = 0; i < rows.length; i++)
                  Expanded(
                    child: GestureDetector(
                      onTap: () => onSelect(i),
                      behavior: HitTestBehavior.opaque,
                      child: Padding(
                        padding: EdgeInsets.symmetric(horizontal: dense ? 3 : 8),
                        child: Align(
                          alignment: Alignment.bottomCenter,
                          child: Container(
                            height: math.max(
                                3, (top == 0 ? 0 : rows[i].$2 / top) * (_height - 4) * t),
                            decoration: BoxDecoration(
                              borderRadius:
                                  const BorderRadius.vertical(top: Radius.circular(6)),
                              gradient: LinearGradient(
                                begin: Alignment.topCenter,
                                end: Alignment.bottomCenter,
                                // Null is no selection: every bar at full
                                // strength.
                                colors: selected == null || i == selected
                                    ? [c.brandSolid, c.brandSolid2]
                                    : [
                                        c.brandSolid.withValues(alpha: 0.32),
                                        c.brandSolid.withValues(alpha: 0.18),
                                      ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
              ]),
            ),
          ]),
        ),
        const SizedBox(height: 6),
        Row(children: [
          for (var i = 0; i < rows.length; i++)
            Expanded(
              child: Text(
                  // "Mar '27" is too wide under twelve bars; the strip above
                  // the chart gives the full label of the tapped month.
                  dense ? rows[i].$1.split(' ').first : rows[i].$1,
                  textAlign: TextAlign.center,
                  maxLines: 1,
                  overflow: TextOverflow.clip,
                  style: TextStyle(
                      fontSize: dense ? 9.5 : 11,
                      fontWeight: i == selected ? FontWeight.w700 : FontWeight.w500,
                      color: i == selected ? c.brandInk : c.faint)),
            ),
        ]),
      ]),
    );
  }
}

class _DonutPainter extends CustomPainter {
  _DonutPainter({
    required this.fractions,
    required this.colors,
    required this.track,
    required this.progress,
  });
  final List<double> fractions;
  final List<Color> colors;
  final Color track;
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    const stroke = 14.0;
    final rect = Rect.fromCircle(
        center: size.center(Offset.zero), radius: size.shortestSide / 2 - stroke / 2);
    canvas.drawArc(
        rect,
        0,
        math.pi * 2,
        false,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = stroke
          ..color = track);
    final gap = fractions.where((f) => f > 0).length > 1 ? 0.04 : 0.0;
    var start = -math.pi / 2;
    for (var i = 0; i < fractions.length; i++) {
      final sweep = fractions[i] * math.pi * 2 * progress;
      if (sweep > gap) {
        canvas.drawArc(
            rect,
            start + gap / 2,
            sweep - gap,
            false,
            Paint()
              ..style = PaintingStyle.stroke
              ..strokeWidth = stroke
              ..strokeCap = StrokeCap.butt
              ..color = colors[i]);
      }
      start += sweep;
    }
  }

  @override
  bool shouldRepaint(_DonutPainter old) =>
      old.progress != progress || old.fractions != fractions || old.track != track;
}

/// The year's months as a soft line on the hero.
class _SparkPainter extends CustomPainter {
  _SparkPainter(this.values, this.color);
  final List<double> values;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    if (values.length < 2) return;
    final top = values.reduce(math.max);
    final dx = size.width / (values.length - 1);
    Offset at(int i) => Offset(
        i * dx, size.height - 3 - (top == 0 ? 0 : values[i] / top) * (size.height - 6));

    final line = Path()..moveTo(at(0).dx, at(0).dy);
    for (var i = 1; i < values.length; i++) {
      final p0 = at(i - 1), p1 = at(i);
      final mx = (p0.dx + p1.dx) / 2;
      line.cubicTo(mx, p0.dy, mx, p1.dy, p1.dx, p1.dy);
    }
    final fill = Path.from(line)
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(
        fill,
        Paint()
          ..shader = LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [color.withValues(alpha: 0.28), color.withValues(alpha: 0.0)],
          ).createShader(Offset.zero & size));
    canvas.drawPath(
        line,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..strokeCap = StrokeCap.round
          ..color = color.withValues(alpha: 0.9));
    canvas.drawCircle(at(values.length - 1), 3.5, Paint()..color = color);
  }

  @override
  bool shouldRepaint(_SparkPainter old) => old.values != values || old.color != color;
}

class _RefreshButton extends StatelessWidget {
  const _RefreshButton({required this.busy, required this.onTap});
  final bool busy;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: busy ? null : onTap,
      child: Container(
        width: 30,
        height: 30,
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.16),
          shape: BoxShape.circle,
        ),
        alignment: Alignment.center,
        child: busy
            ? const SizedBox(
                width: 14,
                height: 14,
                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
            : const Icon(Icons.refresh_rounded, size: 17, color: Colors.white),
      ),
    );
  }
}

/// A grey bar standing in for a figure that has not arrived. Shown rather
/// than a zero, because a confident ₹0 and "not loaded yet" are different
/// claims about the school's money.
class _Skeleton extends StatelessWidget {
  const _Skeleton({this.width, this.height = 12, this.onDark = false});
  final double? width;
  final double height;
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      width: width,
      height: height,
      margin: const EdgeInsets.symmetric(vertical: 4),
      decoration: BoxDecoration(
        color: onDark ? Colors.white.withValues(alpha: 0.2) : c.hairline.withValues(alpha: 0.7),
        borderRadius: BorderRadius.circular(6),
      ),
    );
  }
}
