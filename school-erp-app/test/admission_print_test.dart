import 'package:flutter_test/flutter_test.dart';
import 'package:pdf/pdf.dart';
import 'package:schoolradar_mobile/admission_print.dart';

/// The PDF is cut to the page the school's design asked for.
void main() {
  test('reads a width and height in mm', () {
    final f = pageFormatOf('<style>@page { size: 148mm 210mm; margin: 8mm; }</style>');
    expect(f.width, closeTo(148 * PdfPageFormat.mm, 0.01));
    expect(f.height, closeTo(210 * PdfPageFormat.mm, 0.01));
  });

  test('reads named sizes and landscape', () {
    expect(pageFormatOf('@page{size:A5}').width, closeTo(PdfPageFormat.a5.width, 0.01));
    final l = pageFormatOf('@page { size: A4 landscape }');
    expect(l.width, greaterThan(l.height));
  });

  test('A4 when the design says nothing', () {
    expect(pageFormatOf('<p>hello</p>').width, closeTo(PdfPageFormat.a4.width, 0.01));
  });
}
