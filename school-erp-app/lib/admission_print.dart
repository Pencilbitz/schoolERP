import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:printing/printing.dart';

import 'admission_data.dart';
import 'app_state.dart';
import 'chat_screens.dart' show toast, fieldDeco;
import 'record_data.dart' show RecordApi;
import 'theme.dart';
import 'widgets.dart';

/// Printing and downloading admission paperwork on the phone.
///
/// The school's own designs — admission forms, offer letters, application-fee
/// receipts — are rendered by the web (`/api/mobile/admission/print`, which
/// calls the very functions the web's print dialog calls). The phone turns
/// that HTML into a PDF and opens a preview with Print and Share/Save, so a
/// clerk can hand a family a receipt from the counter or send it on WhatsApp.

const _route = '/api/mobile/admission/print';

/// Which forms this record may be printed on, and what this login may print.
@immutable
class AdmPrintMenu {
  const AdmPrintMenu({required this.templates, required this.canForms, required this.canReceipts, this.error});
  final List<(String, String, String?)> templates; // id, name, stage
  final bool canForms, canReceipts;
  final String? error;
}

/// A question a form asks that the record does not answer.
@immutable
class AdmPrintQuestion {
  const AdmPrintQuestion(this.token, this.label, this.value, this.options);
  final String token, label, value;
  final List<(String, String)> options; // value, label
}

class AdmPrint {
  AdmPrint._();

  static Future<AdmPrintMenu> menu(String enquiryId) async {
    final res = await RecordApi.post(_route, {'action': 'list', 'enquiryId': enquiryId});
    if (res['ok'] != true) {
      return AdmPrintMenu(
        templates: const [],
        canForms: false,
        canReceipts: AppState.I.can('admission_fees', 'print'),
        error: '${res['message'] ?? 'Printing is not available.'}',
      );
    }
    return AdmPrintMenu(
      canForms: res['canPrintForms'] == true,
      canReceipts: res['canPrintReceipts'] == true,
      templates: [
        for (final t in (res['templates'] as List?) ?? const [])
          if (t is Map) ('${t['id']}', '${t['name'] ?? 'Form'}', t['stage']?.toString()),
      ],
    );
  }

  static Future<(List<AdmPrintQuestion>, String?)> questions(String enquiryId, String templateId) async {
    final res = await RecordApi.post(_route, {'action': 'questions', 'enquiryId': enquiryId, 'templateId': templateId});
    if (res['ok'] != true) return (const <AdmPrintQuestion>[], '${res['message'] ?? 'The form could not be opened.'}');
    return (
      [
        for (final q in (res['questions'] as List?) ?? const [])
          if (q is Map)
            AdmPrintQuestion(
              '${q['token']}',
              '${q['label'] ?? q['token']}',
              '${q['value'] ?? ''}',
              [
                for (final o in (q['options'] as List?) ?? const [])
                  if (o is Map) ('${o['value'] ?? o['label']}', '${o['label'] ?? o['value']}') else ('$o', '$o'),
              ],
            ),
      ],
      null,
    );
  }

  /// Fetches a filled form and opens the preview.
  static Future<void> printForm(
    BuildContext context, {
    required AdmRecord record,
    required String templateId,
    required String templateName,
    Map<String, String> fields = const {},
    bool force = false,
  }) async {
    final res = await RecordApi.post(_route, {
      'action': 'document',
      'enquiryId': record.id,
      'templateId': templateId,
      'fields': fields,
      'force': force,
    });
    if (!context.mounted) return;
    if (res['ok'] != true) {
      final msg = '${res['message'] ?? 'The form could not be printed.'}';
      if (res['notReady'] == true && !force) {
        final go = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Not ready to print'),
            content: Text(msg),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Go back')),
              FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Print anyway')),
            ],
          ),
        );
        if (go == true && context.mounted) {
          return printForm(context,
              record: record, templateId: templateId, templateName: templateName, fields: fields, force: true);
        }
        return;
      }
      toast(context, msg, bad: true);
      return;
    }
    final unresolved = [for (final u in (res['unresolved'] as List?) ?? const []) '$u'];
    if (unresolved.isNotEmpty) {
      toast(context, 'Left blank on the form: ${unresolved.take(4).join(', ')}${unresolved.length > 4 ? '…' : ''}');
    }
    final safe = record.name.replaceAll(RegExp(r'[^A-Za-z0-9]+'), '-');
    await openPdfPreview(context,
        html: '${res['html']}',
        title: '$templateName — ${record.name}',
        filename: '${templateName.replaceAll(RegExp(r'[^A-Za-z0-9]+'), '-')}-$safe.pdf');
  }

  /// Fetches a receipt in the school's design and opens the preview.
  static Future<void> printReceipt(BuildContext context, AdmReceipt receipt) async {
    final res = await RecordApi.post(_route, {'action': 'receipt', 'receiptId': receipt.id});
    if (!context.mounted) return;
    if (res['ok'] != true) {
      toast(context, '${res['message'] ?? 'The receipt could not be printed.'}', bad: true);
      return;
    }
    var name = '${res['filename'] ?? receipt.receiptNo ?? 'receipt'}';
    if (!name.toLowerCase().endsWith('.pdf')) name = '${name.replaceAll(RegExp(r'\.html?$'), '')}.pdf';
    await openPdfPreview(context, html: '${res['html']}', title: '${res['title'] ?? 'Receipt'}', filename: name);
  }
}

/// The page the design asked for, read off its `@page` rule — named sizes or
/// a width and height in mm, cm or in. A4 when it says nothing.
PdfPageFormat pageFormatOf(String html) {
  final m = RegExp(r'@page\s*\{[^}]*size:\s*([^;}]+)', caseSensitive: false).firstMatch(html);
  final size = (m?.group(1) ?? '').trim().toLowerCase();
  PdfPageFormat named(String s) {
    final landscape = s.contains('landscape');
    final f = s.contains('a5')
        ? PdfPageFormat.a5
        : s.contains('a3')
            ? PdfPageFormat.a3
            : s.contains('letter')
                ? PdfPageFormat.letter
                : s.contains('legal')
                    ? PdfPageFormat.legal
                    : PdfPageFormat.a4;
    return landscape ? f.landscape : f;
  }

  final dims = RegExp(r'([\d.]+)\s*(mm|cm|in)\s+([\d.]+)\s*(mm|cm|in)').firstMatch(size);
  if (dims != null) {
    double unit(String u) => u == 'cm' ? PdfPageFormat.cm : (u == 'in' ? PdfPageFormat.inch : PdfPageFormat.mm);
    final w = double.parse(dims.group(1)!) * unit(dims.group(2)!);
    final h = double.parse(dims.group(3)!) * unit(dims.group(4)!);
    if (w > 0 && h > 0) return PdfPageFormat(w, h, marginAll: 0);
  }
  return named(size).copyWith(marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0);
}

/// HTML → PDF on the device, then a preview with Print and Share/Save.
Future<void> openPdfPreview(BuildContext context,
    {required String html,
    required String title,
    required String filename,
    String routeName = '/staff/admission'}) async {
  final format = pageFormatOf(html);
  // `convertHtml` lays the page out in the platform's web view. Relative
  // images in a design (a school logo uploaded as `/…`) resolve against the
  // web app.
  final base = portalBaseForPrint();
  await Navigator.of(context).push(MaterialPageRoute(
    settings: RouteSettings(name: routeName),
    builder: (_) => _PdfPreviewScreen(
      title: title,
      filename: filename,
      format: format,
      // ignore: deprecated_member_use
      makePdf: () => Printing.convertHtml(format: format, html: html, baseUrl: base),
    ),
  ));
}

String? portalBaseForPrint() => RecordApi.baseUrl;

class _PdfPreviewScreen extends StatelessWidget {
  const _PdfPreviewScreen({required this.title, required this.filename, required this.format, required this.makePdf});
  final String title, filename;
  final PdfPageFormat format;
  final Future<Uint8List> Function() makePdf;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Scaffold(
      backgroundColor: c.canvas,
      appBar: AppBar(
        backgroundColor: c.canvas,
        title: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16)),
      ),
      body: PdfPreview(
        build: (_) => makePdf(),
        initialPageFormat: format,
        canChangePageFormat: false,
        canChangeOrientation: false,
        canDebug: false,
        allowPrinting: true,
        allowSharing: true,
        pdfFileName: filename,
        loadingWidget: const Center(child: CircularProgressIndicator()),
        onError: (context, e) => Padding(
          padding: const EdgeInsets.all(24),
          child: Center(child: Text('The document could not be prepared — $e', textAlign: TextAlign.center)),
        ),
      ),
    );
  }
}

// ═══════════════════════════ Print card ═══════════════════════════

/// "Print & download" on a record: every admission form the school designed.
class AdmPrintCard extends StatefulWidget {
  const AdmPrintCard({super.key, required this.record});
  final AdmRecord record;
  @override
  State<AdmPrintCard> createState() => _AdmPrintCardState();
}

class _AdmPrintCardState extends State<AdmPrintCard> {
  AdmPrintMenu? _menu;
  String? _busy;

  @override
  void initState() {
    super.initState();
    AdmPrint.menu(widget.record.id).then((m) {
      if (mounted) setState(() => _menu = m);
    });
  }

  Future<void> _print(String id, String name) async {
    setState(() => _busy = id);
    final (qs, err) = await AdmPrint.questions(widget.record.id, id);
    if (!mounted) return;
    if (err != null) {
      setState(() => _busy = null);
      toast(context, err, bad: true);
      return;
    }
    var fields = <String, String>{};
    if (qs.isNotEmpty) {
      final answered = await showModalBottomSheet<Map<String, String>>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => _QuestionsSheet(title: name, questions: qs),
      );
      if (answered == null || !mounted) {
        setState(() => _busy = null);
        return;
      }
      fields = answered;
    }
    await AdmPrint.printForm(context, record: widget.record, templateId: id, templateName: name, fields: fields);
    if (mounted) setState(() => _busy = null);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final m = _menu;
    if (m != null && !m.canForms && m.error == null) return const SizedBox.shrink();
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Print & download', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
        const SizedBox(height: 2),
        Text('The school\'s own forms, filled from this record. Print, or save and share as PDF.',
            style: TextStyle(fontSize: 11.5, color: c.muted)),
        const SizedBox(height: 6),
        if (m == null)
          Container(
              height: 16,
              margin: const EdgeInsets.symmetric(vertical: 6),
              decoration: BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(6)))
        else if (m.error != null)
          Text(m.error!, style: TextStyle(fontSize: 12.5, color: c.muted))
        else if (m.templates.isEmpty)
          Text('No admission form has been designed yet. Forms are designed under Templates on the web.',
              style: TextStyle(fontSize: 12.5, color: c.muted))
        else
          for (final (i, t) in m.templates.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            InkWell(
              onTap: _busy != null ? null : () => _print(t.$1, t.$2),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 11),
                child: Row(children: [
                  Icon(Icons.article_outlined, size: 20, color: c.brandInk),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(t.$2, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
                      if (t.$3 != null && t.$3 != 'both' && admStageLabels.containsKey(t.$3))
                        Text('For the ${admStageLabel(t.$3!)} step', style: TextStyle(fontSize: 11.5, color: c.faint)),
                    ]),
                  ),
                  if (_busy == t.$1)
                    const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                  else
                    Icon(Icons.print_outlined, size: 20, color: c.muted),
                ]),
              ),
            ),
          ],
      ]),
    );
  }
}

class _QuestionsSheet extends StatefulWidget {
  const _QuestionsSheet({required this.title, required this.questions});
  final String title;
  final List<AdmPrintQuestion> questions;
  @override
  State<_QuestionsSheet> createState() => _QuestionsSheetState();
}

class _QuestionsSheetState extends State<_QuestionsSheet> {
  late final Map<String, TextEditingController> _ctl = {
    for (final q in widget.questions) q.token: TextEditingController(text: q.value),
  };

  @override
  void dispose() {
    for (final t in _ctl.values) {
      t.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
        decoration: BoxDecoration(color: c.card, borderRadius: const BorderRadius.vertical(top: Radius.circular(24))),
        padding: EdgeInsets.fromLTRB(20, 14, 20, 16 + MediaQuery.of(context).padding.bottom),
        child: SingleChildScrollView(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
            Text(widget.title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('This form asks a few things the record does not hold. Your answers are kept for the next print.',
                style: TextStyle(fontSize: 12.5, color: c.muted)),
            for (final q in widget.questions) ...[
              Padding(
                padding: const EdgeInsets.only(top: 14, bottom: 6),
                child: Text(q.label, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.muted)),
              ),
              if (q.options.isNotEmpty)
                Wrap(spacing: 7, runSpacing: 4, children: [
                  for (final o in q.options)
                    ChoiceChip(
                      label: Text(o.$2),
                      selected: _ctl[q.token]!.text == o.$1,
                      onSelected: (_) => setState(() => _ctl[q.token]!.text = o.$1),
                    ),
                ])
              else
                TextField(controller: _ctl[q.token], decoration: fieldDeco(c, q.label)),
            ],
            const SizedBox(height: 18),
            BrandButton('Prepare the form', icon: Icons.print_outlined, onTap: () {
              Navigator.of(context).pop({for (final e in _ctl.entries) e.key: e.value.text.trim()});
            }),
          ]),
        ),
      ),
    );
  }
}
