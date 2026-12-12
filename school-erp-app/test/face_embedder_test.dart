// Ported from the CRM app's test/face_embedder_test.dart. The crop and the
// normalisation are a parity contract with the CRM's stored descriptors and
// with the web's pipeline (school-erp/src/features/face/pipeline/crop.ts):
// these tests pin the geometry without a camera or the native interpreter.
import 'dart:io';
import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:schoolradar_mobile/face/face_check.dart';
import 'package:schoolradar_mobile/face/face_embedder.dart';

/// A grey frame with one bright square in it, standing in for a face.
img.Image _frameWithFaceAt(Rect box, {int width = 400, int height = 400}) {
  final image = img.Image(width: width, height: height);
  img.fill(image, color: img.ColorRgb8(40, 40, 40));
  img.fillRect(
    image,
    x1: box.left.round(),
    y1: box.top.round(),
    x2: box.right.round(),
    y2: box.bottom.round(),
    color: img.ColorRgb8(250, 250, 250),
  );
  return image;
}

/// How much of the crop is the bright square.
double _brightFraction(img.Image image) {
  var bright = 0;
  for (var y = 0; y < image.height; y++) {
    for (var x = 0; x < image.width; x++) {
      if (image.getPixel(x, y).r > 128) bright++;
    }
  }
  return bright / (image.width * image.height);
}

void main() {
  group('normalising', () {
    test('a descriptor comes back at unit length', () {
      final unit = FaceEmbedder.l2Normalise([3, 4]);
      expect(unit, isNotNull);
      expect(unit![0], closeTo(0.6, 1e-9));
      expect(unit[1], closeTo(0.8, 1e-9));
    });

    test('length is one whatever the input scale', () {
      for (final scale in [1e-3, 1.0, 1e4]) {
        final v = FaceEmbedder.l2Normalise(
          List<double>.generate(192, (i) => (i - 96) * scale),
        )!;
        var sum = 0.0;
        for (final x in v) {
          sum += x * x;
        }
        expect(sum, closeTo(1.0, 1e-9), reason: 'scale $scale');
      }
    });

    test('a zero vector is null, not a vector of zeros', () {
      expect(FaceEmbedder.l2Normalise(List<double>.filled(192, 0)), isNull);
    });

    test('a vector the model could not finish is null', () {
      expect(FaceEmbedder.l2Normalise([double.nan, 1, 2]), isNull);
      expect(FaceEmbedder.l2Normalise([double.infinity, 1]), isNull);
    });
  });

  group('cropping', () {
    const box = Rect.fromLTWH(150, 150, 100, 100);

    test('the model is handed exactly what it asked for', () {
      final crop = FaceEmbedder.cropFace(_frameWithFaceAt(box), box);
      expect(crop.width, FaceEmbedder.inputSize);
      expect(crop.height, FaceEmbedder.inputSize);
    });

    test('the crop lands on the face', () {
      final crop = FaceEmbedder.cropFace(_frameWithFaceAt(box), box);
      expect(_brightFraction(crop), greaterThan(0.5));
    });

    test('the margin leaves room around it, and is why it is not all face', () {
      final tight = FaceEmbedder.cropFace(_frameWithFaceAt(box), box, margin: 0);
      final padded = FaceEmbedder.cropFace(_frameWithFaceAt(box), box, margin: 0.15);
      expect(_brightFraction(tight), greaterThan(_brightFraction(padded)));
      expect(_brightFraction(tight), closeTo(1.0, 0.02));
    });

    test('a face against the edge does not crop off the image', () {
      const edge = Rect.fromLTWH(0, 0, 60, 60);
      final crop = FaceEmbedder.cropFace(_frameWithFaceAt(edge), edge);
      expect(crop.width, FaceEmbedder.inputSize);
      expect(_brightFraction(crop), greaterThan(0.3));
    });

    test('a tilted head is straightened and still found', () {
      final crop = FaceEmbedder.cropFace(_frameWithFaceAt(box), box, rollDegrees: 20);
      expect(crop.width, FaceEmbedder.inputSize);
      expect(_brightFraction(crop), greaterThan(0.4));
    });

    test('a tilt too small to matter is left alone', () {
      final still = FaceEmbedder.cropFace(_frameWithFaceAt(box), box);
      final nudged = FaceEmbedder.cropFace(_frameWithFaceAt(box), box, rollDegrees: 1);
      expect(_brightFraction(nudged), closeTo(_brightFraction(still), 1e-9));
    });
  });

  group('the parity contract', () {
    test('the numbers the web port copies are the numbers here', () {
      // pipeline/crop.ts: INPUT_SIZE 112, CROP_MARGIN 0.15;
      // pipeline/embedder.ts: MODEL_VERSION, DESCRIPTOR_LENGTH 192.
      expect(FaceEmbedder.inputSize, 112);
      expect(FaceEmbedder.cropMargin, 0.15);
      expect(FaceEmbedder.descriptorLength, FaceModel.descriptorLength);
      expect(FaceModel.descriptorLength, 192);
      expect(FaceEmbedder.modelVersion, 'mobilefacenet-192@1');
      expect(FaceModel.version, 'mobilefacenet-192@1');
    });

    test('image is pinned to the version the web port copied', () {
      // raster.ts ports `image` 4.9.1's getPixelCubic — including the
      // top-row quirk 4.11.0 fixed. A caret here would quietly move the
      // phone's pixels away from every stored descriptor and from the web.
      final pubspec = File('pubspec.yaml').readAsStringSync();
      expect(RegExp(r'^\s*image:\s*4\.9\.1\s*$', multiLine: true).hasMatch(pubspec), isTrue,
          reason: 'pubspec.yaml must pin `image: 4.9.1` exactly');
      final lock = File('pubspec.lock').readAsLinesSync();
      final at = lock.indexWhere((l) => l.trimRight() == '  image:');
      expect(at, isNonNegative, reason: 'image is missing from pubspec.lock');
      final version = lock
          .skip(at + 1)
          .takeWhile((l) => l.startsWith('    '))
          .firstWhere((l) => l.trim().startsWith('version:'), orElse: () => '');
      expect(version.trim(), 'version: "4.9.1"',
          reason: 'pubspec.lock must resolve image 4.9.1');
    });

    test('the model shipped is the model the web and the CRM run', () {
      final model = File('assets/models/mobilefacenet.tflite');
      expect(model.existsSync(), isTrue);
      // be4bc7cf…5354854, 5 233 552 bytes — the same file as
      // school-erp/public/models/mobilefacenet.tflite.
      expect(model.lengthSync(), 5233552);
    });
  });
}
