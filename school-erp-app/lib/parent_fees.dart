import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'admission_print.dart' show openPdfPreview;
import 'app_state.dart';
import 'parent_screens.dart' show FeeRecordsScreen, FeeRecordsView, FeesShowroom;
import 'portal_data.dart';
import 'record_data.dart';
import 'theme.dart';
import 'widgets.dart';

/* ========================================================================== */
/* Parent fees — the menu, the fee card by fee type, and choosing what to pay */
/* ========================================================================== */
//
// ── Why the card comes from the web ─────────────────────────────────────────
// The fee card (every fee type, every instalment, concessions, fines,
// transport slabs, adhoc charges) is `loadStudentFeeCard` on the web: some
// forty elevated reads a guardian's RLS cannot make. Building it on the phone
// is how a family gets quoted one figure and charged another, so the app asks
// `/api/mobile/parent/fees`, which hands back exactly what the browser's own
// `/parent/fees/pay` renders.
//
// ── The school decides whether a parent may choose ──────────────────────────
// Fee Collection Settings → Global:
//   • `parent_choice` — `select` lets a family tick fee types and instalments;
//     `due_only` offers only "pay what is due now" and "pay the whole year".
//   • `parent_order_lock` — earlier instalments must be paid first. Ticking a
//     line ticks everything due before it; unticking one unticks everything
//     after it (the web picker's own rule, `parent-fee-picker.tsx`).
// The server checks both again when the order is raised.

final _app = AppState.I;

/* ─────────────────────────────── data ──────────────────────────────────── */

double _n(Object? v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}') ?? 0;
String _s(Object? v) => v == null ? '' : '$v';
DateTime? _d(Object? v) => v == null ? null : DateTime.tryParse('$v');
List<Map<String, dynamic>> _list(Object? v) => [
      for (final e in (v is List ? v : const []))
        if (e is Map) e.cast<String, dynamic>(),
    ];

class FeeCardLine {
  FeeCardLine.from(Map<String, dynamic> m)
      : name = _s(m['name']),
        dueOn = _d(m['dueOn']),
        payable = _n(m['payable']),
        paid = _n(m['paid']),
        due = _n(m['due']),
        discount = _n(m['discount']),
        lateFee = _n(m['lateFee']);
  final String name;
  final DateTime? dueOn;
  final double payable, paid, due, discount, lateFee;
}

class FeeCardHead {
  FeeCardHead.from(Map<String, dynamic> m)
      : name = _s(m['name']),
        colour = _s(m['colour']),
        initials = _s(m['initials']),
        payable = _n(m['payable']),
        paid = _n(m['paid']),
        due = _n(m['due']),
        discount = _n(m['discount']),
        lateFee = _n(m['lateFee']),
        payableOnline = m['payableOnline'] != false,
        lines = [for (final l in _list(m['lines'])) FeeCardLine.from(l)];
  final String name, colour, initials;
  final double payable, paid, due, discount, lateFee;
  final bool payableOnline;
  final List<FeeCardLine> lines;

  /// The fee the school priced before concessions, the way the counter
  /// prints "Fee Amount" above "Concession".
  double get gross => payable + discount;
}

/// One unpaid instalment of one fee type, as the picker lists it.
class PayLine {
  PayLine.from(Map<String, dynamic> m)
      : id = _s(m['id']),
        head = _s(m['head']),
        name = _s(m['name']),
        dueOnRaw = m['dueOn'] == null ? '' : _s(m['dueOn']),
        amount = _n(m['amount']),
        isDue = m['isDue'] == true;
  final String id, head, name;

  /// The ISO date as sent, '' for an undated adhoc charge — the ordering key,
  /// compared as text exactly as the web compares it.
  final String dueOnRaw;
  final double amount;
  final bool isDue;
  DateTime? get dueOn => dueOnRaw.isEmpty ? null : DateTime.tryParse(dueOnRaw);
}

class PayPlan {
  PayPlan.from(Map<String, dynamic> m)
      : allAmount = _n((m['all'] as Map?)?['amount']),
        dueAmount = _n((m['due'] as Map?)?['amount']),
        nextDueOn = _d(m['nextDueOn']),
        overdue = (m['overdue'] as num?)?.toInt() ?? 0,
        lines = [for (final l in _list(m['lines'])) PayLine.from(l)],
        canSelect = m['choice'] == 'select',
        orderLock = m['orderLock'] != false;
  final double allAmount, dueAmount;
  final DateTime? nextDueOn;
  final int overdue;
  final List<PayLine> lines;

  /// Fee Collection Settings → Global → "Parents choose what to pay".
  final bool canSelect;

  /// Fee Collection Settings → Global → "Earlier instalments first".
  final bool orderLock;
}

class PaidHead {
  PaidHead.from(Map<String, dynamic> m)
      : head = _s(m['head']),
        installment = m['installment'] == null ? null : _s(m['installment']),
        amount = _n(m['amount']);
  final String head;
  final String? installment;
  final double amount;
}

class ParentFeeCard {
  ParentFeeCard.from(Map<String, dynamic> m)
      : sessionName = m['sessionName'] == null ? null : _s(m['sessionName']),
        payable = _n((m['totals'] as Map?)?['payable']),
        paid = _n((m['totals'] as Map?)?['paid']),
        due = _n((m['totals'] as Map?)?['due']),
        discount = _n((m['totals'] as Map?)?['discount']),
        lateFee = _n((m['totals'] as Map?)?['lateFee']),
        officeOnlyDue = _n(m['officeOnlyDue']),
        heads = [for (final h in _list(m['heads'])) FeeCardHead.from(h)],
        plan = PayPlan.from(((m['plan'] as Map?) ?? const {}).cast<String, dynamic>()),
        canPayOnline = m['canPayOnline'] == true,
        schoolTakesPayments = m['schoolTakesPayments'] == true,
        isReadOnlyYear = m['isReadOnlyYear'] == true,
        paidHeads = {
          for (final e in ((m['paidHeads'] as Map?) ?? const {}).entries)
            '${e.key}': [for (final p in _list(e.value)) PaidHead.from(p)],
        };
  final String? sessionName;
  final double payable, paid, due, discount, lateFee, officeOnlyDue;
  final List<FeeCardHead> heads;
  final PayPlan plan;
  final bool canPayOnline, schoolTakesPayments, isReadOnlyYear;
  final Map<String, List<PaidHead>> paidHeads;
}

class ParentFeesApi {
  ParentFeesApi._();

  /// The portal resolves the year from its own `parent_year` cookie, so the
  /// app's selected year is sent the same way — a past year then reads as it
  /// does in the browser, read-only.
  static Map<String, String>? _yearCookie() {
    final y = _app.activeYear;
    return y == null || y.id.isEmpty ? null : {'cookie': 'parent_year=${y.id}'};
  }

  static Future<({ParentFeeCard? card, String? error, bool missing})> load(String studentId) async {
    final r = await RecordApi.post('/api/mobile/parent/fees', {'studentId': studentId},
        headers: _yearCookie());
    if (r['ok'] == true) return (card: ParentFeeCard.from(r), error: null, missing: false);
    return (
      card: null,
      error: _s(r['message']).isEmpty ? 'The fee card could not be read.' : _s(r['message']),
      missing: r['missing'] == true,
    );
  }

  /// Raise the order on the school's server and return the checkout link.
  static Future<({String? url, String? error})> pay(
      String studentId, String scope, List<String> lineIds) async {
    final r = await RecordApi.post('/api/mobile/parent/fees/pay',
        {'studentId': studentId, 'scope': scope, 'lineIds': lineIds},
        headers: _yearCookie());
    if (r['ok'] != true) {
      return (url: null, error: _s(r['message']).isEmpty ? 'The payment could not be started.' : _s(r['message']));
    }
    final order = _s(r['orderId']);
    // The app's own base address first: behind a proxy the server's idea of
    // its origin can be an internal one.
    final base = RecordApi.baseUrl;
    final url = base.isNotEmpty && order.isNotEmpty ? '$base/pay/$order' : _s(r['payUrl']);
    return (url: url, error: null);
  }
}

/// A fee certificate the school has issued (Paid Fee / Fee Due).
class FeeCertificate {
  FeeCertificate.from(Map<String, dynamic> m)
      : id = _s(m['id']),
        title = _s(m['title']),
        documentNo = m['documentNo'] == null ? null : _s(m['documentNo']),
        className = m['className'] == null ? null : _s(m['className']),
        issuedAt = _d(m['issuedAt']),
        paid = m['kind'] != 'fee_due_certificate';
  final String id, title;
  final String? documentNo, className;
  final DateTime? issuedAt;
  final bool paid;
}

class FeeCertificateList {
  const FeeCertificateList(this.items, {this.canDownload = false, this.hasOtherYears = false, this.error});
  final List<FeeCertificate> items;
  final bool canDownload, hasOtherYears;
  final String? error;
}

extension ParentFeeCertificatesApi on ParentFeesApi {
  static const _route = '/api/mobile/parent/fees/certificates';

  static Future<FeeCertificateList> list(String studentId) async {
    final r = await RecordApi.post(_route, {'action': 'list', 'studentId': studentId},
        headers: ParentFeesApi._yearCookie());
    if (r['ok'] != true) {
      return FeeCertificateList(const [],
          error: _s(r['message']).isEmpty ? 'Certificates could not be read.' : _s(r['message']));
    }
    return FeeCertificateList(
      [for (final c in _list(r['certificates'])) FeeCertificate.from(c)],
      canDownload: r['canDownload'] == true,
      hasOtherYears: r['hasOtherYears'] == true,
    );
  }

  /// The certificate in the school's own design, as HTML for the PDF preview.
  static Future<({String? html, String? title, String? error})> document(String documentId) async {
    final r = await RecordApi.post(_route, {'action': 'document', 'documentId': documentId},
        headers: ParentFeesApi._yearCookie());
    if (r['ok'] != true) {
      return (
        html: null,
        title: null,
        error: _s(r['message']).isEmpty ? 'The certificate could not be opened.' : _s(r['message'])
      );
    }
    return (html: _s(r['html']), title: _s(r['title']), error: null);
  }
}

/// The colour a fee type is painted in on the web, so the two match.
Color feeColour(String name) => switch (name) {
      'sky' => const Color(0xFF0284C7),
      'amber' => const Color(0xFFD97706),
      'lime' => const Color(0xFF65A30D),
      'emerald' => const Color(0xFF059669),
      'rose' => const Color(0xFFE11D48),
      'violet' => const Color(0xFF7C3AED),
      _ => const Color(0xFF0E7490),
    };

/// What one receipt paid for, fee type by fee type.
void showPaidHeads(BuildContext context, FeeReceiptRow r, List<PaidHead> heads) {
  final c = context.sr;
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    backgroundColor: c.card,
    builder: (context) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(r.number, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          const SizedBox(height: 2),
          Text(
              [r.modeLabel, if (r.paidOn != null) 'paid ${dayMon(r.paidOn)}'].join(' · '),
              style: TextStyle(fontSize: 12.5, color: c.muted)),
          const SizedBox(height: 14),
          for (final h in heads)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(h.head, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                    if (h.installment != null && h.installment!.isNotEmpty)
                      Text(h.installment!, style: TextStyle(fontSize: 12, color: c.faint)),
                  ]),
                ),
                Text(rupees(h.amount), style: const TextStyle(fontSize: 13.5)),
              ]),
            ),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 10),
          Row(children: [
            const Expanded(child: Text('Amount', style: TextStyle(fontWeight: FontWeight.w600))),
            Text(rupees(r.amount), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
          ]),
        ]),
      ),
    ),
  );
}

/* ───────────────────────────── the menu ────────────────────────────────── */

/// The Fees tab: the child, the year's two figures, and where to go next.
class FeesScreen extends StatefulWidget {
  const FeesScreen({super.key});
  @override
  State<FeesScreen> createState() => _FeesScreenState();
}

class _FeesScreenState extends State<FeesScreen> {
  ParentFeeCard? _card;
  bool _loading = true;
  String? _error;
  bool _missing = false;
  String? _loadedFor;

  @override
  void initState() {
    super.initState();
    if (_app.isShowroom) {
      _loading = false;
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) => _load());
    }
  }

  String get _key => '${_app.child.id}|${_app.activeYear?.id}';

  Future<void> _load() async {
    final id = _app.child.id;
    _loadedFor = _key;
    if (id == null) {
      setState(() => _loading = false);
      return;
    }
    setState(() => _loading = true);
    final r = await ParentFeesApi.load(id);
    if (!mounted) return;
    setState(() {
      _card = r.card;
      _error = r.error;
      _missing = r.missing;
      _loading = false;
    });
  }

  Future<void> _open(Widget page) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));
    // A payment may have been made from a page below; read the card again.
    if (mounted && !_app.isShowroom) _load();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        if (_app.isShowroom) return const FeesShowroom();
        if (_app.child.id != null && _key != _loadedFor) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _load());
        }
        final c = context.sr;
        final card = _card;
        final child = _app.child;

        return SRScaffold(
          header: PageHead(title: 'Fees', sub: '${child.name} · ${child.klass}', glyph: 'fees'),
          dock: parentDock,
          dockIndex: 1,
          children: [
            // ── who ──
            SRCard(
              child: Row(children: [
                Avatar(child.initials, size: 52),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(child.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                    if ((child.admissionNo ?? '').isNotEmpty)
                      Text('Adm No: ${child.admissionNo}', style: TextStyle(fontSize: 12.5, color: c.muted)),
                    Text('Class Section : ${child.klass}', style: TextStyle(fontSize: 12.5, color: c.muted)),
                    if (card?.sessionName != null)
                      Text('Academic session: ${card!.sessionName}',
                          style: TextStyle(fontSize: 12.5, color: c.muted)),
                  ]),
                ),
              ]),
            ),
            const SizedBox(height: 12),

            // ── the year's two figures ──
            Row(children: [
              Expanded(
                child: _Figure(
                  label: 'Total Fee',
                  value: _loading || card == null ? '—' : rupees(card.payable),
                  onTap: card == null ? null : () => _open(FeeDetailsScreen(card: card)),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: _Figure(
                  label: 'Paid till date',
                  value: _loading || card == null ? '—' : rupees(card.paid),
                  onTap: () => _open(FeeRecordsScreen(
                      view: FeeRecordsView.history, paidHeads: card?.paidHeads ?? const {})),
                ),
              ),
            ]),
            const SizedBox(height: 12),

            if (_loading)
              const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator()))
            else if (_error != null)
              SRCard(
                accent: c.tone[Tone.destructive],
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(_missing ? 'Fee details are not available yet' : 'Your fee card could not be read',
                      style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 6),
                  Text(
                      _missing
                          ? 'The school’s server does not offer fee details to the app yet. '
                              'Bills and receipts are still below.'
                          : _error!,
                      style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
                  const SizedBox(height: 12),
                  BrandButton('Try again', ghost: true, icon: Icons.refresh, onTap: _load),
                ]),
              )
            else if (card != null)
              _DueBand(card: card, onPay: () => _open(FeePayScreen(card: card))),
            const SizedBox(height: 12),

            // ── where to go ──
            _MenuRow('Fee Payments', Icons.payments_outlined,
                enabled: card != null, onTap: () => _open(FeePayScreen(card: card!))),
            _MenuRow('Fee Details', Icons.list_alt_outlined,
                enabled: card != null, onTap: () => _open(FeeDetailsScreen(card: card!))),
            _MenuRow('Transaction History', Icons.receipt_long_outlined,
                onTap: () => _open(FeeRecordsScreen(
                    view: FeeRecordsView.history, paidHeads: card?.paidHeads ?? const {}))),
            _MenuRow('Fee Challan', Icons.description_outlined,
                onTap: () => _open(const FeeRecordsScreen(view: FeeRecordsView.challans))),
            _MenuRow('Fee Certificate', Icons.workspace_premium_outlined,
                onTap: () => _open(const FeeCertificatesScreen())),
          ],
        );
      },
    );
  }
}

class _Figure extends StatelessWidget {
  const _Figure({required this.label, required this.value, this.onTap});
  final String label, value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      onTap: onTap,
      padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 12),
      child: Column(children: [
        Text(label, style: TextStyle(fontSize: 13, color: c.muted)),
        const SizedBox(height: 4),
        Text(value, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        Text('View Details',
            style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: onTap == null ? c.faint : c.tone[Tone.success])),
      ]),
    );
  }
}

class _MenuRow extends StatelessWidget {
  const _MenuRow(this.label, this.icon, {required this.onTap, this.enabled = true});
  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Opacity(
        opacity: enabled ? 1 : 0.5,
        child: SRCard(
          onTap: enabled ? onTap : null,
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
          child: Row(children: [
            NavChip(icon: icon, size: 36, radius: 11),
            const SizedBox(width: 12),
            Expanded(child: Text(label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
            Icon(Icons.chevron_right, color: c.faint),
          ]),
        ),
      ),
    );
  }
}

/// What is still owed, in one line, with the way to pay it.
class _DueBand extends StatelessWidget {
  const _DueBand({required this.card, required this.onPay});
  final ParentFeeCard card;
  final VoidCallback onPay;

  @override
  Widget build(BuildContext context) {
    final white = Colors.white.withValues(alpha: 0.85);
    final p = card.plan;
    final String sub;
    if (card.due <= 0) {
      sub = 'All fee dues cleared.';
    } else if (card.isReadOnlyYear) {
      sub = 'This is a past year. Payments are taken for the current year only.';
    } else if (p.dueAmount > 0) {
      sub = '${rupees(p.dueAmount)} due now'
          '${p.overdue > 0 ? ' · ${p.overdue} instalment${p.overdue == 1 ? '' : 's'} past the date' : ''}';
    } else if (p.nextDueOn != null) {
      sub = 'Nothing due yet · next instalment on ${dayMon(p.nextDueOn)}';
    } else {
      sub = 'Nothing due yet';
    }
    return Hero1(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('BALANCE FOR THE YEAR',
            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, letterSpacing: 0.8, color: white)),
        Text(rupees(card.due),
            style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w700, color: Colors.white)),
        Text(sub, style: TextStyle(fontSize: 12.5, color: white)),
        if (card.officeOnlyDue > 0)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text('${rupees(card.officeOnlyDue)} of it is paid at the school office.',
                style: TextStyle(fontSize: 11.5, color: white)),
          ),
        if (card.canPayOnline) ...[
          const SizedBox(height: 12),
          GestureDetector(
            onTap: onPay,
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 13),
              decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.96), borderRadius: BorderRadius.circular(15)),
              child: Center(
                child: Text(p.canSelect ? 'Choose fees to pay' : 'Pay fees',
                    style: TextStyle(fontWeight: FontWeight.w600, fontSize: 15, color: context.sr.brandSolid2)),
              ),
            ),
          ),
        ],
      ]),
    );
  }
}

/* ─────────────────────────── by fee type ───────────────────────────────── */

/// The year's bill, fee type by fee type — "Total Fee Details".
class FeeDetailsScreen extends StatelessWidget {
  const FeeDetailsScreen({super.key, required this.card});
  final ParentFeeCard card;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRScaffold(
      header: PageHead(
          title: 'Total Fee Details', sub: card.sessionName ?? _app.child.name, glyph: 'fees'),
      children: [
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Text('Total Amount: ', style: TextStyle(fontSize: 15, color: c.muted)),
              Text(rupees(card.payable), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ]),
            Text('(Fee Amount + Fine - Concession)', style: TextStyle(fontSize: 12, color: c.faint)),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: _Mini('Paid', rupees(card.paid), Tone.success)),
              Expanded(child: _Mini('Due', rupees(card.due), card.due > 0 ? Tone.destructive : Tone.neutral)),
              if (card.discount > 0) Expanded(child: _Mini('Concession', rupees(card.discount), Tone.info)),
            ]),
          ]),
        ),
        const SizedBox(height: 12),
        if (card.heads.isEmpty)
          SRCard(
            child: Text('The school has not set any fees for this child in this year.',
                style: TextStyle(fontSize: 12.5, color: c.muted)),
          ),
        for (final h in card.heads)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: SRCard(
              onTap: () => Navigator.of(context)
                  .push(MaterialPageRoute(builder: (_) => FeeHeadScreen(head: h, sessionName: card.sessionName))),
              child: Row(children: [
                Container(
                  width: 6,
                  height: 44,
                  decoration: BoxDecoration(color: feeColour(h.colour), borderRadius: BorderRadius.circular(3)),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(h.name, style: TextStyle(fontSize: 14, color: feeColour(h.colour), fontWeight: FontWeight.w600)),
                    const SizedBox(height: 2),
                    Text(rupees(h.payable), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                    Text(
                        h.due <= 0 ? 'Paid in full' : '${rupees(h.due)} due',
                        style: TextStyle(
                            fontSize: 12, color: h.due <= 0 ? c.tone[Tone.success] : c.tone[Tone.destructive])),
                  ]),
                ),
                Text('VIEW MORE',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.tone[Tone.success])),
              ]),
            ),
          ),
      ],
    );
  }
}

class _Mini extends StatelessWidget {
  const _Mini(this.label, this.value, this.tone);
  final String label, value;
  final Tone tone;
  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(label, style: TextStyle(fontSize: 11.5, color: c.faint)),
      Text(value, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: c.tone[tone])),
    ]);
  }
}

/// One fee type: its figures, then each instalment.
class FeeHeadScreen extends StatelessWidget {
  const FeeHeadScreen({super.key, required this.head, this.sessionName});
  final FeeCardHead head;
  final String? sessionName;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    Widget row(String k, double v, {bool strong = false}) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(children: [
            Expanded(
                child: Text(k,
                    style: TextStyle(fontSize: strong ? 15 : 13.5, color: strong ? null : c.muted,
                        fontWeight: strong ? FontWeight.w600 : null))),
            Text(rupees(v), style: TextStyle(fontSize: strong ? 16 : 13.5, fontWeight: strong ? FontWeight.w700 : null)),
          ]),
        );

    return SRScaffold(
      header: PageHead(title: head.name, sub: sessionName ?? _app.child.name, glyph: 'fees'),
      children: [
        SRCard(
          child: Column(children: [
            row('Total Amount', head.payable, strong: true),
            row('Fee Amount', head.gross),
            row('Fine Amount', head.lateFee),
            row('Concession amount', head.discount),
            row('Paid amount', head.paid),
            row('Due Amount', head.due),
            if (!head.payableOnline)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Row(children: [
                  Icon(Icons.storefront_outlined, size: 14, color: c.faint),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text('The school collects this fee at the office only.',
                        style: TextStyle(fontSize: 12, color: c.faint)),
                  ),
                ]),
              ),
          ]),
        ),
        const SizedBox(height: 14),
        Padding(
          padding: const EdgeInsets.only(left: 4, bottom: 8),
          child: Text('No of Installment - ${head.lines.length}',
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
        ),
        for (final l in head.lines)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: SRCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Expanded(
                    child: Text(l.name,
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: feeColour(head.colour))),
                  ),
                  Pill(
                    l.due <= 0 ? 'Paid' : (l.dueOn != null && l.dueOn!.isBefore(schoolToday()) ? 'Overdue' : 'Due'),
                    tone: l.due <= 0
                        ? Tone.success
                        : (l.dueOn != null && l.dueOn!.isBefore(schoolToday()) ? Tone.destructive : Tone.warning),
                  ),
                ]),
                if (l.dueOn != null)
                  Text('Due Date: ${dayMon(l.dueOn)}', style: TextStyle(fontSize: 12.5, color: c.faint)),
                Text(rupees(l.payable), style: const TextStyle(fontSize: 16)),
                const SizedBox(height: 8),
                Container(height: 1, color: c.hairline),
                const SizedBox(height: 6),
                _kv(c, 'Fee', l.payable + l.discount),
                _kv(c, 'Fine', l.lateFee),
                _kv(c, 'Concession', l.discount),
                _kv(c, 'Paid', l.paid),
                _kv(c, 'Due', l.due),
              ]),
            ),
          ),
      ],
    );
  }

  Widget _kv(SRColors c, String k, double v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(children: [
          Expanded(child: Text(k, style: TextStyle(fontSize: 12.5, color: c.muted))),
          Text(rupees(v), style: const TextStyle(fontSize: 12.5)),
        ]),
      );
}

/* ─────────────────────────────── paying ────────────────────────────────── */

/// Fee Payments: the unpaid instalments by fee type, and what to pay.
///
/// Under `parent_choice = select` each instalment and each fee type has a tick
/// box; under `due_only` the list is read-only and the two buttons are "due
/// now" and "the whole year", which is all the school allows.
class FeePayScreen extends StatefulWidget {
  const FeePayScreen({super.key, required this.card});
  final ParentFeeCard card;
  @override
  State<FeePayScreen> createState() => _FeePayScreenState();
}

class _FeePayScreenState extends State<FeePayScreen> {
  final Set<String> _picked = {};
  bool _busy = false;
  late final List<MapEntry<String, List<PayLine>>> _byHead;

  PayPlan get _plan => widget.card.plan;

  @override
  void initState() {
    super.initState();
    final bag = <String, List<PayLine>>{};
    for (final l in _plan.lines) {
      (bag[l.head] ??= []).add(l);
    }
    _byHead = bag.entries.toList();
    // Opens with NOTHING ticked, as the web picker does ("You have chosen
    // ₹0.00"). It used to open with every due line ticked, so a parent who
    // tapped one fee to choose it actually UNticked it and paid the others:
    // on 2026-12-11 a parent tapped Test: Library Fee and was charged for
    // Test: Sports Fee. A tap must always mean "pay this".
  }

  /// The web picker's rule: tick backward, untick forward.
  void _settle(List<PayLine> added, List<PayLine> removed) {
    if (!_plan.orderLock) return;
    for (final line in added) {
      for (final row in _plan.lines) {
        if (row.dueOnRaw.compareTo(line.dueOnRaw) < 0) _picked.add(row.id);
      }
    }
    for (final line in removed) {
      for (final row in _plan.lines) {
        if (row.dueOnRaw.compareTo(line.dueOnRaw) > 0) _picked.remove(row.id);
      }
    }
  }

  void _toggle(PayLine l) => setState(() {
        final on = _picked.remove(l.id);
        if (!on) _picked.add(l.id);
        _settle(on ? [] : [l], on ? [l] : []);
      });

  void _toggleHead(List<PayLine> rows) => setState(() {
        final allOn = rows.every((r) => _picked.contains(r.id));
        if (allOn) {
          for (final r in rows) {
            _picked.remove(r.id);
          }
          _settle([], rows);
        } else {
          _picked.addAll(rows.map((r) => r.id));
          _settle(rows, []);
        }
      });

  double get _pickedTotal =>
      _plan.lines.where((l) => _picked.contains(l.id)).fold(0.0, (s, l) => s + l.amount);

  void _toast(String s) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  Future<void> _pay(String scope) async {
    final id = _app.child.id;
    if (id == null || _busy) return;
    setState(() => _busy = true);
    final r = await ParentFeesApi.pay(id, scope, scope == 'pick' ? _picked.toList() : const []);
    if (!mounted) return;
    setState(() => _busy = false);
    if (r.error != null) {
      _toast(r.error!);
      return;
    }
    final ok = await launchUrl(Uri.parse(r.url!), mode: LaunchMode.externalApplication);
    if (!ok && mounted) _toast('No browser on this phone could open the payment page.');
    // Back to the menu, which reads the card again when the family returns.
    if (ok && mounted) Navigator.of(context).maybePop();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final card = widget.card;
    final select = _plan.canSelect && card.canPayOnline;

    return SRScaffold(
      header: PageHead(title: 'Fee Payments', sub: card.sessionName ?? _app.child.name, glyph: 'fees'),
      bottom: card.canPayOnline ? _payBar(c, select) : null,
      children: [
        Row(children: [
          Expanded(child: _Figure(label: 'Total Fee', value: rupees(card.payable))),
          const SizedBox(width: 12),
          Expanded(child: _Figure(label: 'Paid till date', value: rupees(card.paid))),
        ]),
        const SizedBox(height: 12),

        if (_plan.lines.isEmpty)
          SRCard(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Column(children: [
                Icon(Icons.celebration_outlined, size: 54, color: c.tone[Tone.success]),
                const SizedBox(height: 10),
                const Text('Hurray!', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                Text(
                    card.officeOnlyDue > 0
                        ? 'Nothing is left to pay online. ${rupees(card.officeOnlyDue)} is paid at the school office.'
                        : 'All fee dues cleared.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 14, color: c.muted)),
              ]),
            ),
          )
        else ...[
          if (!card.canPayOnline)
            _note(
                c,
                card.isReadOnlyYear
                    ? 'This is a past year. Payments are taken for the current year only.'
                    : !card.schoolTakesPayments
                        ? 'The school is not taking payments online at the moment. Please pay at the school office.'
                        : 'Nothing here can be paid online.')
          else if (!select)
            _note(c, 'Your school collects fees in the order they fall due, so the amounts are set for you.')
          else if (_plan.orderLock)
            _note(c, 'Your school asks for earlier instalments first. Ticking one also ticks anything due before it.'),
          for (final e in _byHead) _headCard(c, e.key, e.value, select),
        ],
        const SizedBox(height: 10),
        Center(
          child: Text('The payment opens on your school’s secure payment page.',
              textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: c.faint)),
        ),
      ],
    );
  }

  Widget _note(SRColors c, String text) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.info_outline, size: 15, color: c.muted),
          const SizedBox(width: 6),
          Expanded(child: Text(text, style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted))),
        ]),
      );

  Widget _box(SRColors c, bool on, {bool partial = false}) => Container(
        width: 22,
        height: 22,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(7),
          gradient: on || partial ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
          color: on || partial ? null : c.card,
          border: on || partial ? null : Border.all(color: c.hairline, width: 1.5),
        ),
        child: on
            ? const Icon(Icons.check, size: 15, color: Colors.white)
            : partial
                ? const Icon(Icons.remove, size: 15, color: Colors.white)
                : null,
      );

  Widget _headCard(SRColors c, String head, List<PayLine> rows, bool select) {
    final cardHead = widget.card.heads.where((h) => h.name == head).firstOrNull;
    final colour = feeColour(cardHead?.colour ?? '');
    final on = rows.where((r) => _picked.contains(r.id)).length;
    final total = rows.fold(0.0, (s, r) => s + r.amount);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: SRCard(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: select ? () => _toggleHead(rows) : null,
            child: Row(children: [
              if (select) ...[
                _box(c, on == rows.length, partial: on > 0 && on < rows.length),
                const SizedBox(width: 10),
              ],
              Container(width: 4, height: 30, decoration: BoxDecoration(color: colour, borderRadius: BorderRadius.circular(2))),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(head, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: colour)),
                  Text('${rows.length} instalment${rows.length == 1 ? '' : 's'} unpaid',
                      style: TextStyle(fontSize: 11.5, color: c.faint)),
                ]),
              ),
              Text(rupees(total), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
            ]),
          ),
          const SizedBox(height: 6),
          for (final l in rows) ...[
            Container(height: 1, color: c.hairline),
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: select ? () => _toggle(l) : null,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Row(children: [
                  if (select) ...[
                    const SizedBox(width: 4),
                    _box(c, _picked.contains(l.id)),
                    const SizedBox(width: 12),
                  ],
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(l.name, style: const TextStyle(fontSize: 13.5)),
                      Text(
                          l.dueOn == null
                              ? 'Due now'
                              : '${l.dueOn!.isBefore(schoolToday()) ? 'Was due' : 'Due'} ${dayMon(l.dueOn)}',
                          style: TextStyle(
                              fontSize: 11.5,
                              color: l.dueOn != null && l.dueOn!.isBefore(schoolToday())
                                  ? c.tone[Tone.destructive]
                                  : c.faint)),
                    ]),
                  ),
                  Text(rupees(l.amount), style: const TextStyle(fontSize: 13.5)),
                ]),
              ),
            ),
          ],
        ]),
      ),
    );
  }

  Widget _payBar(SRColors c, bool select) {
    final p = _plan;
    Widget button(String label, VoidCallback? onTap, {bool ghost = false}) => Expanded(
          child: Opacity(
            opacity: onTap == null ? 0.5 : 1,
            child: GestureDetector(
              onTap: onTap,
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 13),
                decoration: BoxDecoration(
                  gradient: ghost ? null : LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
                  color: ghost ? c.card : null,
                  border: ghost ? Border.all(color: c.brandSolid) : null,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Center(
                  child: _busy
                      ? SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: ghost ? c.brandSolid : Colors.white))
                      : Text(label,
                          textAlign: TextAlign.center,
                          style: TextStyle(
                              fontWeight: FontWeight.w600,
                              fontSize: 14,
                              color: ghost ? c.brandInk : Colors.white)),
                ),
              ),
            ),
          ),
        );

    return Container(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
      decoration: BoxDecoration(
        color: c.card,
        border: Border(top: BorderSide(color: c.hairline)),
      ),
      child: SafeArea(
        top: false,
        child: select
            ? Row(children: [
                Expanded(
                  child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${_picked.length} selected', style: TextStyle(fontSize: 12, color: c.muted)),
                    Text(rupees(_pickedTotal), style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w700)),
                  ]),
                ),
                const SizedBox(width: 10),
                button('Pay now', _picked.isEmpty || _busy ? null : () => _pay('pick')),
              ])
            : Row(children: [
                if (p.dueAmount > 0) ...[
                  button('Pay due ${rupees(p.dueAmount)}', _busy ? null : () => _pay('due')),
                  const SizedBox(width: 10),
                ],
                button('Pay full ${rupees(p.allAmount)}', _busy ? null : () => _pay('all'),
                    ghost: p.dueAmount > 0),
              ]),
      ),
    );
  }
}

/* ──────────────────────────── certificates ─────────────────────────────── */

/// Fee Certificate: the Paid Fee and Fee Due letters the school has signed,
/// each opened as a PDF to share, save or print.
class FeeCertificatesScreen extends StatefulWidget {
  const FeeCertificatesScreen({super.key});
  @override
  State<FeeCertificatesScreen> createState() => _FeeCertificatesScreenState();
}

class _FeeCertificatesScreenState extends State<FeeCertificatesScreen> {
  FeeCertificateList? _list;
  String? _opening;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final id = _app.child.id;
    if (id == null) {
      setState(() => _list = const FeeCertificateList([]));
      return;
    }
    setState(() => _list = null);
    final r = await ParentFeeCertificatesApi.list(id);
    if (mounted) setState(() => _list = r);
  }

  Future<void> _openCertificate(FeeCertificate cert) async {
    if (_opening != null) return;
    setState(() => _opening = cert.id);
    final r = await ParentFeeCertificatesApi.document(cert.id);
    if (!mounted) return;
    setState(() => _opening = null);
    if (r.error != null) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(r.error!)));
      return;
    }
    final name = _app.child.name.replaceAll(RegExp(r'[^A-Za-z0-9]+'), '-');
    final label = (cert.documentNo ?? cert.title).replaceAll(RegExp(r'[^A-Za-z0-9]+'), '-');
    await openPdfPreview(context,
        html: r.html!,
        title: '${cert.title} — ${_app.child.name}',
        filename: '$label-$name.pdf',
        routeName: '/fees');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final list = _list;
    return SRScaffold(
      header: PageHead(
          title: 'Fee Certificate', sub: '${_app.child.name} · ${_app.child.klass}', glyph: 'fees'),
      children: [
        if (_app.isShowroom)
          SRCard(
            child: Text('Sign in to see the certificates your school has issued.',
                style: TextStyle(fontSize: 12.5, color: c.muted)),
          )
        else if (list == null)
          const Center(child: Padding(padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (list.error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Certificates could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(list.error!, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 12),
              BrandButton('Try again', ghost: true, icon: Icons.refresh, onTap: _load),
            ]),
          )
        else if (list.items.isEmpty)
          SRCard(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Column(children: [
                Icon(Icons.workspace_premium_outlined, size: 44, color: c.faint),
                const SizedBox(height: 10),
                Text(
                    'The school has not issued a fee certificate for ${_app.child.first} yet. '
                    'Ask the school office for a letter showing the fees paid or still to pay — '
                    'the paid fee letter can be used for a tax return or a scholarship.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              ]),
            ),
          )
        else
          for (final cert in list.items)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: SRCard(
                onTap: list.canDownload ? () => _openCertificate(cert) : null,
                child: Row(children: [
                  NavChip(
                      icon: cert.paid ? Icons.verified_outlined : Icons.pending_actions_outlined,
                      tone: cert.paid ? Tone.success : Tone.warning,
                      size: 40,
                      radius: 12),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(cert.title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                      Text(
                          [
                            if (cert.documentNo != null && cert.documentNo!.isNotEmpty) 'No. ${cert.documentNo}',
                            if (cert.issuedAt != null) 'Issued ${dayMon(cert.issuedAt)}',
                            if (cert.className != null) cert.className!,
                          ].join(' · '),
                          style: TextStyle(fontSize: 12, color: c.muted)),
                    ]),
                  ),
                  if (list.canDownload)
                    _opening == cert.id
                        ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                        : Text('View',
                            style: TextStyle(
                                fontSize: 13, fontWeight: FontWeight.w600, color: c.tone[Tone.success])),
                ]),
              ),
            ),
        if (list != null && list.items.isNotEmpty && !list.canDownload)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text('Your school has not allowed copies to be downloaded. Ask the office for a printed copy.',
                textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: c.faint)),
          ),
        if (list != null && list.hasOtherYears)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text('To find an older certificate, switch to its year at the top of the screen.',
                textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: c.faint)),
          ),
      ],
    );
  }
}
