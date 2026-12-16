import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import 'brand.dart';

/// A fee receipt a parent can hold: school name on top, the lines that were
/// paid, how, and the VisionBitz footer — rendered on-device and handed to the
/// system share sheet (save, print, WhatsApp — the parent chooses).
Future<void> shareReceiptPdf({
  required String receiptNo,
  required String schoolName,
  required String studentLine,
  required List<(String, int)> lines, // title, amount in rupees
  required String paidVia,
  required String paidOn,
}) async {
  final total = lines.fold<int>(0, (sum, line) => sum + line.$2);
  final doc = pw.Document();

  // The app's own tokens (`theme.dart`): the website's blue and blue-grey.
  const brand = PdfColor.fromInt(0xFF0F5F9E);
  const ink = PdfColor.fromInt(0xFF1F252D);
  const muted = PdfColor.fromInt(0xFF5F6671);

  // `widgets.dart`'s `inr`, in the PDF's own vocabulary ("Rs", because the
  // bundled font has no ₹ glyph) — and with the same sign fix on it. Grouping
  // `n.toString()` whole counts the minus as a digit of the head, so a
  // refunded or cancelled line printed "Rs -,15,000" on the one copy of the
  // document a family keeps. The magnitude is grouped on its own and the sign
  // put back in front, which is what `Intl` gives the web.
  String inr(int n) {
    final neg = n < 0;
    // Off the STRING rather than with `abs()`: `(-9223372036854775808).abs()`
    // is itself, and the sign would survive into the grouping by another door.
    final s = neg ? n.toString().substring(1) : n.toString();
    final sign = neg ? '-' : '';
    if (s.length <= 3) return 'Rs $sign$s';
    final head = s.substring(0, s.length - 3);
    final tail = s.substring(s.length - 3);
    final grouped = StringBuffer();
    for (var i = 0; i < head.length; i++) {
      if (i > 0 && (head.length - i) % 2 == 0) grouped.write(',');
      grouped.write(head[i]);
    }
    return 'Rs $sign$grouped,$tail';
  }

  doc.addPage(
    pw.Page(
      pageFormat: PdfPageFormat.a5,
      build: (context) => pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.start,
        children: [
          pw.Row(
            mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Column(crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
                pw.Text(schoolName,
                    style: pw.TextStyle(fontSize: 16, fontWeight: pw.FontWeight.bold, color: ink)),
                pw.SizedBox(height: 2),
                pw.Text('Fee receipt', style: const pw.TextStyle(fontSize: 10, color: muted)),
              ]),
              pw.Container(
                padding: const pw.EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: pw.BoxDecoration(
                  color: brand,
                  borderRadius: pw.BorderRadius.circular(6),
                ),
                child: pw.Text(receiptNo,
                    style: pw.TextStyle(
                        fontSize: 11, fontWeight: pw.FontWeight.bold, color: PdfColors.white)),
              ),
            ],
          ),
          pw.SizedBox(height: 6),
          pw.Text(studentLine, style: const pw.TextStyle(fontSize: 11, color: ink)),
          pw.Text('Paid $paidOn - $paidVia', style: const pw.TextStyle(fontSize: 9.5, color: muted)),
          pw.SizedBox(height: 14),
          pw.Container(height: 1.2, color: brand),
          pw.SizedBox(height: 8),
          for (final line in lines)
            pw.Padding(
              padding: const pw.EdgeInsets.symmetric(vertical: 4),
              child: pw.Row(
                mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                children: [
                  pw.Text(line.$1, style: const pw.TextStyle(fontSize: 11, color: ink)),
                  pw.Text(inr(line.$2), style: const pw.TextStyle(fontSize: 11, color: ink)),
                ],
              ),
            ),
          pw.SizedBox(height: 8),
          pw.Container(height: 0.8, color: muted),
          pw.SizedBox(height: 8),
          pw.Row(
            mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
            children: [
              pw.Text('Total paid',
                  style: pw.TextStyle(fontSize: 12.5, fontWeight: pw.FontWeight.bold, color: ink)),
              pw.Text(inr(total),
                  style: pw.TextStyle(fontSize: 12.5, fontWeight: pw.FontWeight.bold, color: brand)),
            ],
          ),
          pw.Spacer(),
          pw.Center(
            child: pw.Text(kPoweredBy,
                style: pw.TextStyle(fontSize: 7, color: muted, letterSpacing: 1.4)),
          ),
        ],
      ),
    ),
  );

  final Uint8List bytes = await doc.save();
  await Printing.sharePdf(bytes: bytes, filename: '$receiptNo.pdf');
}
