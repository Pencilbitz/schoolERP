/// A leave application's document, looked at inside the app.
///
/// The certificate is usually the whole basis of a leave decision, and the
/// approver used to be sent out to whatever the phone had for a PDF — or to
/// nothing at all. Photos and scans open here, zoomable; PDFs are drawn page by
/// page through `printing` (already in the app for receipts). Anything else —
/// a Word file — still goes to another app, which is the only thing that can
/// open it. The app bar's open-in-new button does that for every kind.
library;

import 'dart:typed_data' show Uint8List;

import 'package:flutter/material.dart';
import 'package:printing/printing.dart';
import 'package:url_launcher/url_launcher.dart';

import 'leave_data.dart';
import 'theme.dart';

class LeaveDocViewer extends StatefulWidget {
  const LeaveDocViewer({super.key, required this.doc});

  final LeaveDoc doc;

  /// Show [doc] full screen. A kind the app cannot draw goes straight to
  /// another app rather than to an empty page.
  static Future<void> open(BuildContext context, LeaveDoc doc) async {
    if (!doc.isPdf && !doc.isImage) {
      await openElsewhere(context, doc);
      return;
    }
    await Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => LeaveDocViewer(doc: doc)),
    );
  }

  /// Hand [doc] to another app through a link signed on demand.
  static Future<void> openElsewhere(BuildContext context, LeaveDoc doc) async {
    final messenger = ScaffoldMessenger.of(context);
    final url = await LeaveDocs.signedUrl(doc);
    if (url == null) {
      messenger.showSnackBar(SnackBar(content: Text('Could not open ${doc.label} just now.')));
      return;
    }
    if (!await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication)) {
      messenger.showSnackBar(
          SnackBar(content: Text('Nothing on this phone could open ${doc.label}.')));
    }
  }

  @override
  State<LeaveDocViewer> createState() => _LeaveDocViewerState();
}

class _LeaveDocViewerState extends State<LeaveDocViewer> {
  Uint8List? _bytes;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final bytes = await LeaveDocs.bytes(widget.doc);
    if (!mounted) return;
    setState(() {
      _bytes = bytes;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final doc = widget.doc;
    final dark = doc.isImage;

    return Scaffold(
      backgroundColor: dark ? Colors.black : c.canvas,
      appBar: AppBar(
        backgroundColor: dark ? Colors.black : null,
        foregroundColor: dark ? Colors.white : null,
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(doc.label,
              maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15)),
          if (doc.sizeBytes != null)
            Text(leaveBytesLabel(doc.sizeBytes),
                style: TextStyle(fontSize: 11.5, color: dark ? Colors.white60 : c.faint)),
        ]),
        actions: [
          IconButton(
            onPressed: () => LeaveDocViewer.openElsewhere(context, doc),
            icon: const Icon(Icons.open_in_new),
            tooltip: 'Open in another app',
          ),
        ],
      ),
      body: _body(c, doc, dark),
    );
  }

  Widget _body(SRColors c, LeaveDoc doc, bool dark) {
    if (_loading) {
      return Center(
        child: CircularProgressIndicator(color: dark ? Colors.white70 : c.brandSolid),
      );
    }
    final bytes = _bytes;
    if (bytes == null) return _cannot(c, dark, 'That document could not be loaded.');

    if (doc.isImage) {
      return Center(
        child: InteractiveViewer(
          maxScale: 6,
          child: Image.memory(
            bytes,
            // A HEIC from an iPhone is not decodable on every Android phone;
            // say so and offer the way out rather than a blank screen.
            errorBuilder: (_, _, _) =>
                _cannot(c, dark, 'This picture cannot be shown on this phone.'),
          ),
        ),
      );
    }

    return PdfPreview(
      build: (_) async => bytes,
      useActions: false,
      allowPrinting: false,
      allowSharing: false,
      canChangePageFormat: false,
      canChangeOrientation: false,
      canDebug: false,
      dynamicLayout: false,
      pdfFileName: doc.label,
      onError: (context, _) => _cannot(c, false, 'This PDF cannot be shown here.'),
    );
  }

  Widget _cannot(SRColors c, bool dark, String text) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.description_outlined, size: 36, color: dark ? Colors.white54 : c.faint),
            const SizedBox(height: 10),
            Text(text,
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13.5, color: dark ? Colors.white70 : c.muted)),
            const SizedBox(height: 14),
            OutlinedButton.icon(
              onPressed: () => LeaveDocViewer.openElsewhere(context, widget.doc),
              icon: const Icon(Icons.open_in_new, size: 16),
              label: const Text('Open in another app'),
            ),
          ]),
        ),
      );
}
