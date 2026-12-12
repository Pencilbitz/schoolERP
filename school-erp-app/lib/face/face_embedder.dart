// PARITY CONTRACT — ported byte-for-byte from the CRM app's
// lib/attendance/face/face_embedder.dart, and mirrored by the web's
// school-erp/src/features/face/pipeline/{crop,embedder}.ts. Do not "improve"
// the arithmetic: a descriptor is only comparable with ones made the same way.
// (image is pinned to 4.9.1 in pubspec.yaml for the same reason.)

import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' show Offset, Rect;

import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:tflite_flutter/tflite_flutter.dart';

import 'face_check.dart';
import 'face_frame.dart';

/// Turns a photograph of a face into the 192 numbers `verify_face` compares.
///
/// ---------------------------------------------------------------------------
/// Where the decision still is not
///
/// This is the part that was missing, and adding it does not move the verdict
/// onto the handset. The phone produces a *descriptor*; Postgres holds the
/// approved descriptors, does the cosine comparison and applies the threshold,
/// and returns yes or no without ever saying the score. That is option A in
/// ATTENDANCE.md §11.1 and it is what keeps §8 true — a threshold shipped to a
/// client is a threshold the client can edit.
///
/// What it does change is the honest answer to "can this build do a face
/// check". Until now that was no, and every punch under a face-required policy
/// was refused with "this app version cannot perform a face check".
///
/// ---------------------------------------------------------------------------
/// The model
///
/// MobileFaceNet: 112x112x3 float32 in, 192 floats out. Both figures were read
/// out of the FlatBuffer rather than copied from a README — a model wired up to
/// the wrong input size still runs, still returns numbers, and never matches
/// anybody, which is the worst possible failure because it looks like the
/// employee's fault.
///
/// ---------------------------------------------------------------------------
/// Three preprocessing choices, each of which changes the answer
///
/// **Crop with a margin.** ML Kit's box is tight to the face; MobileFaceNet was
/// trained on crops with a little room around them. 15% is the usual figure and
/// it is a judgement, not a derivation.
///
/// **Undo the head roll.** ML Kit reports `headEulerAngleZ`, so a head tilted
/// against the shoulder can be rotated upright before cropping. The model was
/// trained on eye-aligned faces and this is the cheap 80% of that alignment.
/// Yaw and pitch are not corrected — they cannot be, from one photograph — but
/// [FaceRules] already refuses a capture beyond 22° and 18°.
///
/// **(x - 127.5) / 128.** The normalisation MobileFaceNet expects. Feeding it
/// 0..1 instead produces a plausible-looking vector that matches nothing.
class FaceEmbedder {
  FaceEmbedder._(this._interpreter);

  final Interpreter _interpreter;

  static const String modelAsset = 'assets/models/mobilefacenet.tflite';

  /// Recorded against every descriptor. Defined in [FaceModel] so the parts of
  /// the app that only need the name do not have to import a native library.
  static const String modelVersion = FaceModel.version;

  static const int inputSize = 112;
  static const int descriptorLength = FaceModel.descriptorLength;

  /// How much room to leave around ML Kit's box, as a fraction of its width.
  static const double cropMargin = 0.15;

  static FaceEmbedder? _instance;
  static bool _failed = false;

  /// The shared instance, loaded on first use.
  ///
  /// Returns null when the interpreter will not start — a device without the
  /// right native library, a corrupted asset. Null is handled everywhere it is
  /// used: the capture still uploads and the server records 'pending', which is
  /// the same place this app was before the model existed. Failing the punch
  /// outright would be a worse answer than the one it replaces.
  static Future<FaceEmbedder?> instance() async {
    if (_instance != null) return _instance;
    if (_failed) return null;

    try {
      final interpreter = await Interpreter.fromAsset(
        modelAsset,
        options: InterpreterOptions()..threads = 2,
      );

      // Check the model is the shape this code was written against, rather
      // than trusting it. A mismatch here is a wiring error and should be loud.
      final input = interpreter.getInputTensor(0).shape;
      final output = interpreter.getOutputTensor(0).shape;
      final ok = input.length == 4 &&
          input[1] == inputSize &&
          input[2] == inputSize &&
          input[3] == 3 &&
          output.last == descriptorLength;
      if (!ok) {
        debugPrint('Face model has unexpected shape: $input -> $output');
        interpreter.close();
        _failed = true;
        return null;
      }

      return _instance = FaceEmbedder._(interpreter);
    } catch (error) {
      debugPrint('Face model would not load: $error');
      _failed = true;
      return null;
    }
  }

  /// Reads [imagePath], crops to [box], and returns a unit-length descriptor.
  ///
  /// [rollDegrees] is ML Kit's `headEulerAngleZ` for the same face.
  Future<List<double>?> embedFile({
    required String imagePath,
    required Rect box,
    double rollDegrees = 0,
  }) async {
    try {
      final bytes = await File(imagePath).readAsBytes();
      // Off the UI thread. Decoding a 1280x960 JPEG in Dart is tens of
      // milliseconds at best and the camera preview is still animating.
      final face = await compute(
        _prepare,
        _PrepareRequest(bytes, box, rollDegrees),
      );
      if (face == null) return null;
      return embedImage(face);
    } catch (error) {
      debugPrint('Face embedding failed: $error');
      return null;
    }
  }

  /// The numbers and a photograph to keep, from a preview frame (1.43).
  ///
  /// The frame is turned upright, cropped exactly as [embedFile] crops a
  /// photograph — same margin, same roll correction, same cubic resize — so a
  /// descriptor made this way is comparable with every registered one. The
  /// box is ML Kit's, which is already in upright coordinates.
  Future<FrameDescription?> describeFrame({
    required RawFrame frame,
    required int rotation,
    required Rect box,
    double rollDegrees = 0,
  }) async {
    try {
      final prepared = await compute(
        _prepareFrame,
        _FrameRequest(frame, rotation, box, rollDegrees),
      );
      if (prepared == null) return null;
      final descriptor = embedImage(prepared.face);
      if (descriptor == null) return null;
      return FrameDescription(descriptor, prepared.selfie);
    } catch (error) {
      debugPrint('Face embedding from a frame failed: $error');
      return null;
    }
  }

  /// The inference itself, on an already-cropped 112x112 face.
  ///
  /// Separate from the file handling so the tensor arithmetic can be tested
  /// against a synthetic image without a camera.
  List<double>? embedImage(img.Image face) {
    if (face.width != inputSize || face.height != inputSize) return null;

    final input = List.generate(
      1,
      (_) => List.generate(
        inputSize,
        (y) => List.generate(inputSize, (x) {
          final p = face.getPixel(x, y);
          return <double>[
            (p.r - 127.5) / 128.0,
            (p.g - 127.5) / 128.0,
            (p.b - 127.5) / 128.0,
          ];
        }),
      ),
    );

    final output = List.generate(1, (_) => List<double>.filled(descriptorLength, 0));

    try {
      _interpreter.run(input, output);
    } catch (error) {
      debugPrint('Face inference failed: $error');
      return null;
    }

    return l2Normalise(output.first);
  }

  /// Scales a vector to unit length.
  ///
  /// Cosine similarity does not require it — `face_cosine` divides by both
  /// norms itself — but sending unit vectors means every descriptor in the
  /// table is on the same scale, so a threshold means the same thing for
  /// everybody and a stored vector can be eyeballed for sanity.
  ///
  /// A zero vector is returned as null rather than as zeros: it is what a
  /// failed inference looks like, and storing it would be storing a face that
  /// matches nothing at exactly the same distance.
  static List<double>? l2Normalise(List<double> v) {
    var sum = 0.0;
    for (final x in v) {
      sum += x * x;
    }
    final norm = math.sqrt(sum);
    if (!norm.isFinite || norm < 1e-6) return null;
    return [for (final x in v) x / norm];
  }

  /// Rotates, crops and resizes — the part that decides what the model sees.
  ///
  /// Pure and static so it can be run on a synthetic image in a test, which is
  /// the only way the geometry gets checked without a face to hand.
  @visibleForTesting
  static img.Image cropFace(
    img.Image source,
    Rect box, {
    double rollDegrees = 0,
    double margin = cropMargin,
  }) {
    var image = source;
    var rect = box;

    // Undo the head tilt around the centre of the face, then follow the face's
    // centre through the same rotation so the crop still lands on it.
    if (rollDegrees.abs() > 2) {
      final radians = -rollDegrees * math.pi / 180.0;
      final cx = image.width / 2.0;
      final cy = image.height / 2.0;
      image = img.copyRotate(source, angle: -rollDegrees);

      final dx = rect.center.dx - cx;
      final dy = rect.center.dy - cy;
      final rx = dx * math.cos(radians) - dy * math.sin(radians);
      final ry = dx * math.sin(radians) + dy * math.cos(radians);
      final centre = Offset(
        rx + image.width / 2.0,
        ry + image.height / 2.0,
      );
      rect = Rect.fromCenter(
        center: centre,
        width: rect.width,
        height: rect.height,
      );
    }

    final pad = rect.width * margin;
    final left = (rect.left - pad).round().clamp(0, image.width - 1);
    final top = (rect.top - pad).round().clamp(0, image.height - 1);
    final right = (rect.right + pad).round().clamp(left + 1, image.width);
    final bottom = (rect.bottom + pad).round().clamp(top + 1, image.height);

    final cropped = img.copyCrop(
      image,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    );

    return img.copyResize(
      cropped,
      width: inputSize,
      height: inputSize,
      interpolation: img.Interpolation.cubic,
    );
  }

  void close() {
    _interpreter.close();
    if (identical(_instance, this)) _instance = null;
  }
}

/// What [_prepare] needs, in one object because `compute` takes one argument.
class _PrepareRequest {
  const _PrepareRequest(this.bytes, this.box, this.roll);

  final Uint8List bytes;
  final Rect box;
  final double roll;
}

/// A preview frame's numbers, and the photograph kept with the check.
class FrameDescription {
  const FrameDescription(this.descriptor, this.selfieJpeg);

  final List<double> descriptor;
  final Uint8List selfieJpeg;
}

class _FrameRequest {
  const _FrameRequest(this.frame, this.rotation, this.box, this.roll);

  final RawFrame frame;
  final int rotation;
  final Rect box;
  final double roll;
}

class _PreparedFrame {
  const _PreparedFrame(this.face, this.selfie);

  final img.Image face;
  final Uint8List selfie;
}

/// Convert, turn upright, crop — on a background isolate.
_PreparedFrame? _prepareFrame(_FrameRequest request) {
  final upright = uprightFrame(request.frame, request.rotation);
  if (upright == null) return null;
  final face = FaceEmbedder.cropFace(upright, request.box, rollDegrees: request.roll);
  final selfie = selfieJpeg(
    upright,
    left: request.box.left,
    top: request.box.top,
    width: request.box.width,
    height: request.box.height,
  );
  return _PreparedFrame(face, selfie);
}

/// Decode, rotate, crop, resize — all of it on a background isolate.
img.Image? _prepare(_PrepareRequest request) {
  final decoded = img.decodeImage(request.bytes);
  if (decoded == null) return null;
  return FaceEmbedder.cropFace(
    decoded,
    request.box,
    rollDegrees: request.roll,
  );
}
