import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'admission_data.dart';
import 'admission_print.dart';
import 'app_state.dart';
import 'chat_screens.dart' show toast, fieldDeco;
import 'theme.dart';
import 'widgets.dart';

/// The two parts of an admission record the web's workspace calls Documents
/// and Fees: the class's checklist with what the family has handed over
/// (scans go to the private `admission-docs` bucket, as on the web), and the
/// named application fees with their receipts.
///
/// Both cards load themselves, so the record screen only places them.

AdmissionDesk get _desk => AdmissionDesk.I;

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

String _rupees(double v) {
  final whole = v % 1 == 0;
  final s = v.toStringAsFixed(whole ? 0 : 2);
  // Indian grouping: 1,23,456
  final parts = s.split('.');
  var n = parts[0];
  if (n.length > 3) {
    final last = n.substring(n.length - 3);
    var rest = n.substring(0, n.length - 3);
    final groups = <String>[];
    while (rest.length > 2) {
      groups.insert(0, rest.substring(rest.length - 2));
      rest = rest.substring(0, rest.length - 2);
    }
    if (rest.isNotEmpty) groups.insert(0, rest);
    n = '${groups.join(',')},$last';
  }
  return '₹$n${parts.length > 1 ? '.${parts[1]}' : ''}';
}

String _when(DateTime? t) => t == null ? '' : '${t.day} ${_months[t.month - 1]} ${t.year}';

Tone _docTone(String status) => switch (status) {
      'collected' => Tone.success,
      'soft_copy' => Tone.info,
      _ => Tone.warning,
    };

Widget _cardHead(BuildContext context, String title, String sub, {Widget? trailing}) {
  final c = context.sr;
  return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    Row(children: [
      Expanded(child: Text(title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600))),
      ?trailing,
    ]),
    const SizedBox(height: 2),
    Text(sub, style: TextStyle(fontSize: 11.5, color: c.muted)),
    const SizedBox(height: 8),
  ]);
}

Widget _sheet(BuildContext context, {required String title, String? sub, required List<Widget> children}) {
  final c = context.sr;
  return Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
    child: Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
      decoration: BoxDecoration(color: c.card, borderRadius: const BorderRadius.vertical(top: Radius.circular(24))),
      padding: EdgeInsets.fromLTRB(20, 14, 20, 16 + MediaQuery.of(context).padding.bottom),
      child: SingleChildScrollView(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
                width: 38,
                height: 4,
                decoration: BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99))),
          ),
          const SizedBox(height: 14),
          Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          if (sub != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(sub, style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted)),
            ),
          const SizedBox(height: 6),
          ...children,
        ]),
      ),
    ),
  );
}

// ═══════════════════════════ Documents ═══════════════════════════

class AdmDocumentsCard extends StatefulWidget {
  const AdmDocumentsCard({super.key, required this.record});
  final AdmRecord record;
  @override
  State<AdmDocumentsCard> createState() => _AdmDocumentsCardState();
}

class _AdmDocumentsCardState extends State<AdmDocumentsCard> {
  List<AdmDocument>? _docs;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(AdmDocumentsCard old) {
    super.didUpdateWidget(old);
    if (old.record.className != widget.record.className || old.record.status != widget.record.status) _load();
  }

  Future<void> _load() async {
    final d = await _desk.documents(widget.record);
    if (mounted) setState(() => _docs = d);
  }

  bool get _canEdit => _desk.canEdit && !widget.record.locked;

  Future<void> _open(AdmDocument d) async {
    final url = await _desk.documentLink(d.filePath!);
    if (!mounted) return;
    if (url == null) {
      toast(context, 'The file could not be opened.', bad: true);
      return;
    }
    await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  }

  Future<void> _setStatus(AdmDocument d, String status) async {
    setState(() => _busy = d.name);
    final res = await _desk.setDocument(widget.record, d, status);
    if (!mounted) return;
    setState(() => _busy = null);
    if (res.ok) {
      toast(context, '${d.name} marked ${admDocumentStatusLabels[status]!.toLowerCase()}.');
      await _load();
    } else {
      toast(context, res.error!, bad: true);
    }
  }

  /// Camera, gallery or a file, then up to the bucket.
  Future<void> _upload(AdmDocument d, String from) async {
    List<int>? bytes;
    String? name;
    String? type;
    try {
      if (from == 'file') {
        final files = await FilePicker.pickFiles(
          type: FileType.custom,
          allowedExtensions: const ['pdf', 'png', 'jpg', 'jpeg', 'webp'],
        );
        if (files.isEmpty) return;
        final f = files.single;
        bytes = await f.readAsBytes();
        name = f.name;
        final ext = (f.extension ?? '').toLowerCase();
        type = ext == 'pdf' ? 'application/pdf' : 'image/${ext == 'jpg' ? 'jpeg' : ext}';
      } else {
        final x = await ImagePicker().pickImage(
          source: from == 'camera' ? ImageSource.camera : ImageSource.gallery,
          imageQuality: 80,
          maxWidth: 2200,
        );
        if (x == null) return;
        bytes = await x.readAsBytes();
        name = x.name.contains('.') ? x.name : '${x.name}.jpg';
        type = 'image/jpeg';
      }
    } catch (e) {
      if (mounted) toast(context, 'Could not read the file — $e', bad: true);
      return;
    }
    if (!mounted) return;
    setState(() => _busy = d.name);
    final res = await _desk.uploadDocument(widget.record, d, bytes: bytes, fileName: name, contentType: type);
    if (!mounted) return;
    setState(() => _busy = null);
    if (res.ok) {
      toast(context, '${d.name} uploaded.');
      await _load();
    } else {
      toast(context, res.error!, bad: true);
    }
  }

  Future<void> _actions(AdmDocument d) async {
    final c = context.sr;
    final pick = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        Widget row(String value, IconData icon, String label, {bool on = false}) => ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(icon, color: on ? c.brandInk : c.muted),
              title: Text(label, style: TextStyle(fontWeight: on ? FontWeight.w600 : FontWeight.w400)),
              trailing: on ? Icon(Icons.check, color: c.brandInk, size: 19) : null,
              onTap: () => Navigator.pop(ctx, value),
            );
        return _sheet(ctx,
            title: d.name,
            sub: d.required ? 'Required for this class.' : 'Optional.',
            children: [
              if (d.filePath != null) row('open', Icons.open_in_new, 'Open the attached file'),
              if (_canEdit) ...[
                row('camera', Icons.photo_camera_outlined, 'Scan with the camera'),
                row('gallery', Icons.photo_library_outlined, 'Choose a photo'),
                row('file', Icons.attach_file, 'Attach a PDF or image'),
                const Divider(),
                for (final e in admDocumentStatusLabels.entries)
                  row('status:${e.key}', switch (e.key) {
                    'collected' => Icons.inventory_2_outlined,
                    'soft_copy' => Icons.description_outlined,
                    _ => Icons.hourglass_empty,
                  }, 'Mark ${e.value.toLowerCase()}', on: d.status == e.key),
              ],
            ]);
      },
    );
    if (pick == null || !mounted) return;
    if (pick == 'open') return _open(d);
    if (pick.startsWith('status:')) return _setStatus(d, pick.substring(7));
    return _upload(d, pick);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final r = widget.record;
    final docs = _docs;
    final asked = admStageCollectsDocuments(r.status);
    final required = docs?.where((d) => d.required).toList() ?? const [];
    final have = required.where((d) => d.status == 'collected' || d.status == 'soft_copy').length;

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _cardHead(
          context,
          'Documents',
          !asked
              ? 'Asked for from the Application stage onward.'
              : required.isEmpty
                  ? 'What the family has handed over.'
                  : '$have of ${required.length} required documents in.',
          trailing: required.isEmpty
              ? null
              : Pill(have >= required.length ? 'Complete' : 'Pending',
                  tone: have >= required.length ? Tone.success : Tone.warning),
        ),
        if (docs == null)
          for (var i = 0; i < 3; i++)
            Container(
              height: 16,
              margin: const EdgeInsets.symmetric(vertical: 6),
              decoration: BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(6)),
            )
        else if (docs.isEmpty)
          Text(
              'The school has no document checklist for ${r.className ?? 'this class'}. '
              'It is set up under Admission setup on the web.',
              style: TextStyle(fontSize: 12.5, color: c.muted))
        else
          for (final (i, d) in docs.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            InkWell(
              onTap: _busy != null || (!_canEdit && d.filePath == null) ? null : () => _actions(d),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Row(children: [
                  Icon(d.filePath != null ? Icons.description : Icons.description_outlined,
                      size: 20, color: c.tone[_docTone(d.status)]),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(d.name, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
                      Text(
                          [
                            if (d.required) 'Required',
                            if (d.extra) 'Not on the checklist',
                            if (d.filePath != null) 'file attached',
                          ].join(' · '),
                          style: TextStyle(fontSize: 11.5, color: c.faint)),
                    ]),
                  ),
                  if (_busy == d.name)
                    const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                  else
                    Pill(admDocumentStatusLabels[d.status] ?? d.status, tone: _docTone(d.status)),
                ]),
              ),
            ),
          ],
      ]),
    );
  }
}

// ═══════════════════════════ Application fee ═══════════════════════════

class AdmFeesCard extends StatefulWidget {
  const AdmFeesCard({super.key, required this.record});
  final AdmRecord record;
  @override
  State<AdmFeesCard> createState() => _AdmFeesCardState();
}

class _AdmFeesCardState extends State<AdmFeesCard> {
  AdmMoney? _m;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(AdmFeesCard old) {
    super.didUpdateWidget(old);
    if (old.record.className != widget.record.className ||
        old.record.status != widget.record.status ||
        old.record.locked != widget.record.locked) {
      _load();
    }
  }

  Future<void> _load() async {
    final m = await _desk.money(widget.record);
    if (mounted) setState(() => _m = m);
  }

  bool get _canCollect => _desk.canCollectFees && !widget.record.locked;

  Future<void> _collect(AdmFee fee) async {
    final no = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _CollectSheet(record: widget.record, fee: fee, classId: _m?.classId),
    );
    if (no == null || !mounted) return;
    await _load();
    if (!mounted) return;
    final receipt = _m?.receipts.where((x) => x.id == no).firstOrNull;
    final label = receipt?.receiptNo == null ? 'Payment recorded.' : 'Payment recorded — receipt ${receipt!.receiptNo}.';
    if (receipt == null || !_canPrint) {
      toast(context, label);
      return;
    }
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: Icon(Icons.check_circle, color: ctx.sr.tone[Tone.success], size: 34),
        title: Text(label),
        content: const Text('Print the receipt for the family, or save and share it as a PDF.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Later')),
          FilledButton.icon(
            onPressed: () => Navigator.pop(ctx, true),
            icon: const Icon(Icons.print_outlined, size: 18),
            label: const Text('Print receipt'),
          ),
        ],
      ),
    );
    if (go == true && mounted) await _printReceipt(receipt);
  }

  bool get _canPrint => AppState.I.can('admission_fees', 'print');
  String? _printing;

  Future<void> _printReceipt(AdmReceipt receipt) async {
    setState(() => _printing = receipt.id);
    await AdmPrint.printReceipt(context, receipt);
    if (mounted) setState(() => _printing = null);
  }

  Future<void> _cancel(AdmReceipt receipt) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Cancel ${receipt.receiptNo ?? 'this receipt'}?'),
        content: Text('${_rupees(receipt.amount)} for ${receipt.feeFor} goes back to outstanding. '
            'The receipt is kept, marked cancelled.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep it')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Cancel receipt')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final res = await _desk.cancelReceipt(receipt);
    if (!mounted) return;
    if (res.ok) {
      toast(context, 'Receipt cancelled.');
      await _load();
    } else {
      toast(context, res.error!, bad: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final r = widget.record;
    final m = _m;

    if (!_desk.canSeeFees) {
      return SRCard(
        child: _cardHead(context, 'Application fee', 'Application fees are open to the fee desk, not to this login.'),
      );
    }

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _cardHead(
          context,
          'Application fee',
          m == null
              ? 'Reading the fees…'
              : m.fees.isEmpty
                  ? (m.problem ?? 'No application fee is charged to this class.')
                  : '${_rupees(m.paid)} of ${_rupees(m.due)} collected.',
          trailing: m == null || m.fees.isEmpty
              ? null
              : Pill(m.paid >= m.due ? 'Paid' : 'Due', tone: m.paid >= m.due ? Tone.success : Tone.warning),
        ),
        if (m == null)
          Container(
            height: 16,
            margin: const EdgeInsets.symmetric(vertical: 6),
            decoration: BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(6)),
          )
        else ...[
          for (final (i, f) in m.fees.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(f.name, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                    Text(
                        [
                          '${_rupees(f.paid)} of ${_rupees(f.amount)}',
                          if (f.collectAt != null) 'from ${admStageLabel(f.collectAt!)}',
                          if (!f.hasDesign) 'no receipt design',
                        ].join(' · '),
                        style: TextStyle(
                            fontSize: 11.5, color: f.hasDesign ? c.faint : c.tone[Tone.warning])),
                  ]),
                ),
                if (f.outstanding <= 0)
                  const Pill('Paid', tone: Tone.success)
                else if (_canCollect)
                  FilledButton.tonal(
                    onPressed: () => _collect(f),
                    child: Text('Collect ${_rupees(f.outstanding)}'),
                  )
                else
                  Pill('${_rupees(f.outstanding)} due', tone: Tone.warning),
              ]),
            ),
          ],
          if (m.receipts.isNotEmpty) ...[
            const SizedBox(height: 8),
            const KLabel('Receipts'),
            for (final x in m.receipts)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 7),
                child: Row(children: [
                  Icon(Icons.receipt_long_outlined, size: 18, color: x.cancelled ? c.faint : c.muted),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${x.receiptNo ?? 'Receipt'} · ${_rupees(x.amount)}',
                          style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              decoration: x.cancelled ? TextDecoration.lineThrough : null,
                              color: x.cancelled ? c.faint : c.ink)),
                      Text(
                          [
                            x.feeFor,
                            admSourceLabel(x.mode),
                            if (x.reference != null) x.reference!,
                            _when(x.createdAt),
                          ].join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 11.5, color: c.faint)),
                    ]),
                  ),
                  if (_canPrint)
                    _printing == x.id
                        ? const Padding(
                            padding: EdgeInsets.all(12),
                            child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
                          )
                        : IconButton(
                            tooltip: 'Print or download',
                            icon: Icon(Icons.print_outlined, size: 19, color: c.brandInk),
                            onPressed: _printing != null ? null : () => _printReceipt(x),
                          ),
                  if (x.cancelled)
                    const Pill('Cancelled', tone: Tone.destructive)
                  else if (_desk.canCollectFees && !r.locked)
                    IconButton(
                      tooltip: 'Cancel receipt',
                      icon: Icon(Icons.block, size: 19, color: c.muted),
                      onPressed: () => _cancel(x),
                    ),
                ]),
              ),

          ],
        ],
      ]),
    );
  }
}

class _CollectSheet extends StatefulWidget {
  const _CollectSheet({required this.record, required this.fee, required this.classId});
  final AdmRecord record;
  final AdmFee fee;
  final String? classId;
  @override
  State<_CollectSheet> createState() => _CollectSheetState();
}

class _CollectSheetState extends State<_CollectSheet> {
  late final _amount = TextEditingController(
      text: widget.fee.outstanding.toStringAsFixed(widget.fee.outstanding % 1 == 0 ? 0 : 2));
  final _ref = TextEditingController();
  final _remark = TextEditingController();
  String _mode = 'cash';
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _amount.dispose();
    _ref.dispose();
    _remark.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final amount = double.tryParse(_amount.text.replaceAll(',', '').trim()) ?? 0;
    setState(() {
      _saving = true;
      _error = null;
    });
    final res = await _desk.collectFee(widget.record, widget.fee,
        amount: amount, mode: _mode, reference: _ref.text, remark: _remark.text, classId: widget.classId);
    if (!mounted) return;
    setState(() => _saving = false);
    if (res.ok) {
      Navigator.of(context).pop(res.value ?? '');
    } else {
      setState(() => _error = res.error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final f = widget.fee;
    Widget label(String t) => Padding(
          padding: const EdgeInsets.only(top: 14, bottom: 6),
          child: Text(t, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.muted)),
        );
    return _sheet(context,
        title: 'Collect ${f.name}',
        sub: '${widget.record.name} · ${_rupees(f.outstanding)} outstanding of ${_rupees(f.amount)}',
        children: [
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(_error!, style: TextStyle(fontSize: 12.5, color: c.tone[Tone.destructive])),
          ],
          label('Amount (₹)'),
          TextField(
            controller: _amount,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: fieldDeco(c, 'Amount'),
          ),
          label('Paid by'),
          Wrap(spacing: 7, children: [
            for (final m in admPaymentModes)
              ChoiceChip(
                label: Text(admSourceLabel(m)),
                selected: _mode == m,
                onSelected: (_) => setState(() => _mode = m),
              ),
          ]),
          if (_mode != 'cash') ...[
            label(_mode == 'cheque' ? 'Cheque number' : 'Transaction reference'),
            TextField(controller: _ref, decoration: fieldDeco(c, 'Reference')),
          ],
          label('Remark'),
          TextField(controller: _remark, decoration: fieldDeco(c, 'Optional')),
          const SizedBox(height: 18),
          BrandButton(_saving ? 'Recording…' : 'Record payment',
              icon: Icons.currency_rupee, onTap: _saving ? null : _save),
        ]);
  }
}

// ═══════════════════════════ Entrance exam ═══════════════════════════

Tone _verdictTone(String v) => switch (v) {
      'pass' => Tone.success,
      'fail' => Tone.destructive,
      'in_progress' => Tone.warning,
      _ => Tone.neutral,
    };

String _mk(double v) => v % 1 == 0 ? v.toStringAsFixed(0) : v.toStringAsFixed(1);

class AdmExamCard extends StatefulWidget {
  const AdmExamCard({super.key, required this.record, this.onSaved});
  final AdmRecord record;
  final VoidCallback? onSaved;
  @override
  State<AdmExamCard> createState() => _AdmExamCardState();
}

class _AdmExamCardState extends State<AdmExamCard> {
  AdmExam? _exam;
  bool _loaded = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(AdmExamCard old) {
    super.didUpdateWidget(old);
    if (old.record.className != widget.record.className || old.record.status != widget.record.status) _load();
  }

  Future<void> _load() async {
    final e = await _desk.exam(widget.record);
    if (mounted) {
      setState(() {
        _exam = e;
        _loaded = true;
      });
    }
  }

  Future<void> _enter() async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(
      settings: const RouteSettings(name: '/staff/admission'),
      builder: (_) => AdmExamEntryScreen(record: widget.record, exam: _exam!),
    ));
    if (saved == true) {
      await _load();
      widget.onSaved?.call();
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final r = widget.record;
    final e = _exam;
    final reached = admStageIndex(r.status) >= admStageIndex('evaluation');
    final res = e?.result;
    final canEdit = _desk.canEdit && !r.locked && reached && (e?.papers.isNotEmpty ?? false);

    String sub;
    if (!reached) {
      sub = 'Marks are entered once the record reaches the Entrance exam stage.';
    } else if (!_loaded) {
      sub = 'Reading the papers…';
    } else if (e == null) {
      sub = 'Could not read the entrance exam.';
    } else if (r.className == null) {
      sub = 'Record the class applied for first — it decides which papers are sat.';
    } else if (e.papers.isEmpty) {
      sub = 'No entrance papers are set up for ${r.className}. They are set up under Admission setup on the web.';
    } else {
      final rule = [
        if (e.requireEach) 'pass every paper',
        if (e.passPercent != null) 'score ${_mk(e.passPercent!)}% overall',
      ];
      sub = rule.isEmpty ? '${e.papers.length} papers.' : '${e.papers.length} papers · to pass: ${rule.join(' and ')}.';
    }

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _cardHead(context, 'Entrance exam', sub,
            trailing: res == null || !reached || e!.papers.isEmpty
                ? null
                : Pill(admVerdictLabels[res.verdict]!, tone: _verdictTone(res.verdict))),
        if (reached && e != null && e.papers.isNotEmpty) ...[
          Row(children: [
            Text('${_mk(res!.obtained)} / ${_mk(res.total)}',
                style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: c.tone[_verdictTone(res.verdict)])),
            const SizedBox(width: 10),
            Text('${res.percent.toStringAsFixed(1)}% · ${res.entered} of ${e.papers.length} marked',
                style: TextStyle(fontSize: 12, color: c.muted)),
          ]),
          const SizedBox(height: 6),
          for (final p in e.papers)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 5),
              child: Row(children: [
                Expanded(child: Text(p.name, style: const TextStyle(fontSize: 13))),
                if (e.absent.contains(p.id))
                  const Pill('Absent', tone: Tone.destructive)
                else if (e.marks[p.id] == null)
                  Text('—  / ${_mk(p.max)}', style: TextStyle(fontSize: 13, color: c.faint))
                else
                  Text('${_mk(e.marks[p.id]!)} / ${_mk(p.max)}',
                      style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: e.marks[p.id]! < p.pass ? c.tone[Tone.destructive] : c.ink)),
              ]),
            ),
          if (e.remark != null) ...[
            const SizedBox(height: 4),
            Text('“${e.remark}”', style: TextStyle(fontSize: 12.5, fontStyle: FontStyle.italic, color: c.muted)),
          ],
          if (canEdit) ...[
            const SizedBox(height: 10),
            BrandButton(res.entered == 0 ? 'Enter marks' : 'Edit marks', icon: Icons.edit_note, ghost: true, onTap: _enter),
          ],
        ],
      ]),
    );
  }
}

/// The marks sheet: one row per paper, Absent beside each, the remark, and
/// the verdict worked out live as the marks go in.
class AdmExamEntryScreen extends StatefulWidget {
  const AdmExamEntryScreen({super.key, required this.record, required this.exam});
  final AdmRecord record;
  final AdmExam exam;
  @override
  State<AdmExamEntryScreen> createState() => _AdmExamEntryScreenState();
}

class _AdmExamEntryScreenState extends State<AdmExamEntryScreen> {
  late final Map<String, TextEditingController> _ctl = {
    for (final p in widget.exam.papers)
      p.id: TextEditingController(text: widget.exam.marks[p.id] == null ? '' : _mk(widget.exam.marks[p.id]!)),
  };
  late final Set<String> _absent = {...widget.exam.absent};
  late final _remark = TextEditingController(text: widget.exam.remark);
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    for (final t in _ctl.values) {
      t.dispose();
    }
    _remark.dispose();
    super.dispose();
  }

  Map<String, double?> get _marks => {
        for (final e in _ctl.entries) e.key: double.tryParse(e.value.text.trim()),
      };

  String? _rowError(AdmPaper p) {
    if (_absent.contains(p.id)) return null;
    final t = _ctl[p.id]!.text.trim();
    if (t.isEmpty) return null;
    final v = double.tryParse(t);
    if (v == null || v < 0 || v > p.max) return '0 – ${_mk(p.max)}';
    return null;
  }

  Future<void> _save() async {
    for (final p in widget.exam.papers) {
      if (_rowError(p) != null) {
        setState(() => _error = '${p.name} is out of ${_mk(p.max)}. Enter a mark between 0 and ${_mk(p.max)}.');
        return;
      }
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final res = await _desk.saveExam(widget.record, widget.exam.papers, _marks, _absent, _remark.text);
    if (!mounted) return;
    setState(() => _saving = false);
    if (res.ok) {
      toast(context, 'Marks saved.');
      Navigator.of(context).pop(true);
    } else {
      setState(() => _error = res.error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final e = widget.exam;
    final res = AdmExamResult.of(e.papers, _marks, _absent, requireEach: e.requireEach, passPercent: e.passPercent);
    final tone = _verdictTone(res.verdict);

    return SRScaffold(
      header: PageHead(
        title: 'Entrance marks',
        sub: '${widget.record.name}${widget.record.className == null ? '' : ' · ${widget.record.className}'}',
        glyph: 'admission',
      ),
      bottom: Padding(
        padding: EdgeInsets.fromLTRB(20, 8, 20, 12 + MediaQuery.of(context).padding.bottom),
        child: BrandButton(_saving ? 'Saving…' : 'Save marks', icon: Icons.check, onTap: _saving ? null : _save),
      ),
      children: [
        SRCard(
          accent: c.tone[tone],
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(admVerdictLabels[res.verdict]!,
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: c.tone[tone])),
                Text(
                    '${_mk(res.obtained)} of ${_mk(res.total)} · ${res.percent.toStringAsFixed(1)}%'
                    '${res.verdict == 'fail' && e.requireEach && res.failedPapers > 0 ? ' · ${res.failedPapers} paper${res.failedPapers == 1 ? '' : 's'} below the pass mark' : ''}',
                    style: TextStyle(fontSize: 12, color: c.muted)),
              ]),
            ),
            Text('${res.entered}/${e.papers.length}', style: TextStyle(fontSize: 13, color: c.faint)),
          ]),
        ),
        if (_error != null) ...[
          const SizedBox(height: 10),
          Text(_error!, style: TextStyle(fontSize: 12.5, color: c.tone[Tone.destructive])),
        ],
        const SizedBox(height: 14),
        SRCard(
          child: Column(children: [
            for (final (i, p) in e.papers.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(p.name, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                      Text(
                          'Out of ${_mk(p.max)} · pass ${_mk(p.pass)}${p.duration == null ? '' : ' · ${p.duration}'}',
                          style: TextStyle(fontSize: 11.5, color: c.faint)),
                      Row(children: [
                        SizedBox(
                          height: 30,
                          child: Checkbox(
                            value: _absent.contains(p.id),
                            visualDensity: VisualDensity.compact,
                            onChanged: (v) => setState(() {
                              if (v == true) {
                                _absent.add(p.id);
                              } else {
                                _absent.remove(p.id);
                              }
                            }),
                          ),
                        ),
                        Text('Absent', style: TextStyle(fontSize: 12, color: c.muted)),
                      ]),
                    ]),
                  ),
                  SizedBox(
                    width: 92,
                    child: TextField(
                      controller: _ctl[p.id],
                      enabled: !_absent.contains(p.id),
                      textAlign: TextAlign.center,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      textInputAction: i == e.papers.length - 1 ? TextInputAction.done : TextInputAction.next,
                      onChanged: (_) => setState(() {}),
                      decoration: fieldDeco(c, _absent.contains(p.id) ? 'AB' : '—').copyWith(
                        errorText: _rowError(p),
                        errorStyle: const TextStyle(fontSize: 10.5),
                      ),
                    ),
                  ),
                ]),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Text('Remark', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            TextField(
              controller: _remark,
              minLines: 2,
              maxLines: 5,
              maxLength: 500,
              textCapitalization: TextCapitalization.sentences,
              decoration: fieldDeco(c, 'What the examiner noticed (optional)'),
            ),
          ]),
        ),
      ],
    );
  }
}
