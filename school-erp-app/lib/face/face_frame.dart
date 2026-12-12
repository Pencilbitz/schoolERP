// PARITY CONTRACT — ported byte-for-byte from the CRM app's
// lib/attendance/face/face_frame.dart. The conversion decides the pixels the
// model sees; see face_embedder.dart.

import 'dart:typed_data';

import 'package:image/image.dart' as img;

/// A camera preview frame, as plain data.
///
/// The face check used to stop the preview, take a photograph and read the
/// face back out of the JPEG — a second or more on the phones this company
/// carries, and the part people experienced as "it is taking a photo". Since
/// 1.43 (as 1.39.3 did before the Mac was lost) the first attempt is made on
/// the very frame the detector approved, so a check takes as long as the
/// server's answer.
///
/// Plain data, and nothing from Flutter, so it crosses to a background isolate
/// with `compute` and so the conversion can be tested with the Dart SDK alone.
class RawFrame {
  const RawFrame({
    required this.width,
    required this.height,
    required this.format,
    required this.planes,
    required this.rowStrides,
    required this.pixelStrides,
  });

  final int width;
  final int height;
  final FrameFormat format;

  /// The planes as the camera delivered them: one for NV21 (Y then interleaved
  /// V/U) and for BGRA, three for YUV 4:2:0 (Y, U, V).
  final List<Uint8List> planes;
  final List<int> rowStrides;

  /// Bytes between neighbouring samples in a row: 1 for Y, usually 2 for the
  /// chroma planes of an interleaved YUV 4:2:0 buffer.
  final List<int> pixelStrides;
}

enum FrameFormat { nv21, yuv420, bgra8888 }

/// The frame converted to RGB and turned the right way up.
///
/// [rotation] is the clockwise turn, in degrees, that makes the frame upright
/// — the same figure ML Kit is given, so the face box it reports is in the
/// coordinates of the image this returns. `img.copyRotate` turns clockwise.
///
/// No mirroring. A front camera's raw frames are not mirrored (only the
/// preview on screen is), and neither are the photographs every registered
/// face was taken from: the web's face check, which reads unmirrored webcam
/// frames, matches the phone's registrations at the same rate the phone does.
img.Image? uprightFrame(RawFrame frame, int rotation) {
  final rgb = switch (frame.format) {
    FrameFormat.nv21 => _fromNv21(frame),
    FrameFormat.yuv420 => _fromYuv420(frame),
    FrameFormat.bgra8888 => _fromBgra(frame),
  };
  if (rgb == null) return null;
  final turn = ((rotation % 360) + 360) % 360;
  return turn == 0 ? rgb : img.copyRotate(rgb, angle: turn);
}

/// The photograph kept with the check: a square around the face, at most
/// [maxSide] pixels across, as a JPEG.
///
/// Smaller than the still the old path uploaded, on purpose — it is evidence
/// for a person looking at the record, uploaded on mobile data at the moment
/// somebody is waiting to be let in.
Uint8List selfieJpeg(
  img.Image upright, {
  required double left,
  required double top,
  required double width,
  required double height,
  int maxSide = 480,
}) {
  final side = (width > height ? width : height) * 1.8;
  final cx = left + width / 2;
  final cy = top + height / 2;
  final x0 = (cx - side / 2).round().clamp(0, upright.width - 1);
  final y0 = (cy - side / 2).round().clamp(0, upright.height - 1);
  final x1 = (cx + side / 2).round().clamp(x0 + 1, upright.width);
  final y1 = (cy + side / 2).round().clamp(y0 + 1, upright.height);
  var crop = img.copyCrop(upright, x: x0, y: y0, width: x1 - x0, height: y1 - y0);
  final longest = crop.width > crop.height ? crop.width : crop.height;
  if (longest > maxSide) {
    crop = crop.width >= crop.height
        ? img.copyResize(crop, width: maxSide)
        : img.copyResize(crop, height: maxSide);
  }
  return img.encodeJpg(crop, quality: 85);
}

int _clamp(double v) => v < 0 ? 0 : (v > 255 ? 255 : v.toInt());

/// BT.601 limited-range YUV to RGB, the conversion Android's camera uses.
void _put(img.Image out, int x, int y, int yy, int u, int v) {
  final c = yy - 16 < 0 ? 0 : yy - 16;
  final d = u - 128;
  final e = v - 128;
  out.setPixelRgb(
    x,
    y,
    _clamp(1.164 * c + 1.596 * e),
    _clamp(1.164 * c - 0.392 * d - 0.813 * e),
    _clamp(1.164 * c + 2.017 * d),
  );
}

img.Image? _fromNv21(RawFrame f) {
  if (f.planes.isEmpty) return null;
  final data = f.planes.first;
  final stride = f.rowStrides.isEmpty || f.rowStrides.first < f.width
      ? f.width
      : f.rowStrides.first;
  final chromaStart = stride * f.height;
  if (data.length < chromaStart + f.width) return null;
  final out = img.Image(width: f.width, height: f.height);
  for (var y = 0; y < f.height; y++) {
    final yRow = y * stride;
    final cRow = chromaStart + (y >> 1) * stride;
    for (var x = 0; x < f.width; x++) {
      final c = cRow + (x & ~1);
      if (c + 1 >= data.length) return null;
      _put(out, x, y, data[yRow + x], data[c + 1], data[c]);
    }
  }
  return out;
}

img.Image? _fromYuv420(RawFrame f) {
  if (f.planes.length < 3 || f.rowStrides.length < 3) return null;
  final yp = f.planes[0];
  final up = f.planes[1];
  final vp = f.planes[2];
  final ys = f.rowStrides[0];
  final cs = f.rowStrides[1];
  final ps = f.pixelStrides.length > 1 ? f.pixelStrides[1] : 1;
  final out = img.Image(width: f.width, height: f.height);
  for (var y = 0; y < f.height; y++) {
    for (var x = 0; x < f.width; x++) {
      final ci = (y >> 1) * cs + (x >> 1) * ps;
      final yi = y * ys + x;
      if (yi >= yp.length || ci >= up.length || ci >= vp.length) return null;
      _put(out, x, y, yp[yi], up[ci], vp[ci]);
    }
  }
  return out;
}

img.Image? _fromBgra(RawFrame f) {
  if (f.planes.isEmpty) return null;
  final data = f.planes.first;
  final stride = f.rowStrides.isEmpty ? f.width * 4 : f.rowStrides.first;
  final out = img.Image(width: f.width, height: f.height);
  for (var y = 0; y < f.height; y++) {
    for (var x = 0; x < f.width; x++) {
      final i = y * stride + x * 4;
      if (i + 2 >= data.length) return null;
      out.setPixelRgb(x, y, data[i + 2], data[i + 1], data[i]);
    }
  }
  return out;
}
