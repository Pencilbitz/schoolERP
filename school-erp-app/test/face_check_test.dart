// Ported from the CRM app's test/face_check_test.dart. The framing rules are
// the same rules (and the web's pipeline/rules.ts ports them too); what the
// ERP's server is told is `p_liveness_passed` / `p_faces_found`, not the CRM's
// `record_face_check` wire values.
import 'package:flutter_test/flutter_test.dart';
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:schoolradar_mobile/face/face_check.dart';

/// A detected face, shaped for the case under test — built from the map ML
/// Kit's platform channel returns, which has no public constructor otherwise.
Face _face({
  double left = 300,
  double top = 300,
  double width = 400,
  double height = 400,
  double? yaw = 0,
  double? pitch = 0,
  double? leftEye = 0.9,
  double? rightEye = 0.9,
}) =>
    Face.fromJson(<String, dynamic>{
      'rect': <String, dynamic>{
        'left': left,
        'top': top,
        'right': left + width,
        'bottom': top + height,
      },
      'headEulerAngleX': pitch,
      'headEulerAngleY': yaw,
      'headEulerAngleZ': 0.0,
      'leftEyeOpenProbability': leftEye,
      'rightEyeOpenProbability': rightEye,
      'smilingProbability': null,
      'trackingId': null,
      'landmarks': <String, dynamic>{},
      'contours': <String, dynamic>{},
    });

// A 1000 x 1000 frame keeps the arithmetic obvious: the centre is (500, 500)
// and the shorter side is 1000, so a 400px face is 0.4 of it.
const double _w = 1000;
const double _h = 1000;

void main() {
  group('framing', () {
    test('a centred, open-eyed, forward-facing face passes', () {
      expect(FaceRules.judge([_face()], _w, _h), FaceCheck.ok);
    });

    test('an empty frame asks for a face', () {
      expect(FaceRules.judge([], _w, _h), FaceCheck.noFace);
    });

    test('two faces is refused rather than guessed at', () {
      // Whose attendance would the second one be?
      expect(
        FaceRules.judge([_face(), _face(left: 10, top: 10)], _w, _h),
        FaceCheck.manyFaces,
      );
    });

    test('a face too small to match asks the person closer', () {
      // 0.15 of the frame, under the 0.22 floor.
      expect(
        FaceRules.judge([_face(left: 425, top: 425, width: 150, height: 150)], _w, _h),
        FaceCheck.tooSmall,
      );
    });

    test('a face at the edge of the frame asks them to centre', () {
      expect(
        FaceRules.judge([_face(left: 0, top: 200)], _w, _h),
        FaceCheck.offCentre,
      );
    });
  });

  group('liveness', () {
    test('closed eyes are refused', () {
      expect(
        FaceRules.judge([_face(leftEye: 0.02, rightEye: 0.03)], _w, _h),
        FaceCheck.eyesClosed,
      );
    });

    test('one open eye is enough — people squint in daylight', () {
      expect(
        FaceRules.judge([_face(leftEye: 0.02, rightEye: 0.8)], _w, _h),
        FaceCheck.ok,
      );
    });

    test('an unavailable probability is treated as open, not closed', () {
      expect(
        FaceRules.judge([_face(leftEye: null, rightEye: null)], _w, _h),
        FaceCheck.ok,
      );
    });

    test('a head turned away is refused', () {
      expect(FaceRules.judge([_face(yaw: 40)], _w, _h), FaceCheck.turnedAway);
      expect(FaceRules.judge([_face(pitch: -30)], _w, _h), FaceCheck.turnedAway);
    });

    test('a small natural head tilt is not', () {
      expect(FaceRules.judge([_face(yaw: 12, pitch: -8)], _w, _h), FaceCheck.ok);
    });
  });

  group('what verify_face is told', () {
    test('a passing frame vouches for liveness, automatic or not', () {
      expect(FaceCheck.ok.livenessFor(manual: false), isTrue);
      expect(FaceCheck.ok.livenessFor(manual: true), isTrue);
    });

    test('an automatic capture reports a failing frame as a failure', () {
      for (final check in FaceCheck.values.where((c) => !c.isOk)) {
        expect(check.livenessFor(manual: false), isFalse, reason: check.name);
      }
    });

    test('a manual capture on a failing frame does not vouch either way', () {
      // The CRM's production lesson: a phone whose eye-open reading never
      // cleared 0.25 was refused ten times on a clear photograph, because the
      // app told the server "liveness failed" about a capture the person took
      // precisely because the rules would not pass them.
      for (final check in FaceCheck.values.where((c) => !c.isOk)) {
        expect(check.livenessFor(manual: true), isNull, reason: check.name);
      }
    });

    test('faces found', () {
      expect(FaceCheck.ok.facesFoundFor(manual: false), 1);
      expect(FaceCheck.noFace.facesFoundFor(manual: false), 0);
      // The photograph decides, not the preview that could not see a face.
      expect(FaceCheck.noFace.facesFoundFor(manual: true), 1);
      expect(FaceCheck.manyFaces.facesFoundFor(manual: true), 2);
      expect(FaceCheck.eyesClosed.facesFoundFor(manual: false), 1);
    });

    test('every refusal has something the person can act on', () {
      for (final check in FaceCheck.values) {
        expect(check.guidance, isNotEmpty);
        expect(check.guidance.toLowerCase(), isNot(contains('error')));
        expect(check.guidance.toLowerCase(), isNot(contains('failed')));
      }
    });
  });

  group('quality', () {
    test('a well-framed face clears the school\'s front floor (0.70)', () {
      expect(FaceRules.quality(_face(), _w, _h), greaterThan(0.7));
    });

    test('a small, turned, half-shut face scores low', () {
      expect(
        FaceRules.quality(
          _face(width: 120, height: 120, yaw: 20, pitch: 16, leftEye: 0.1, rightEye: 0.1),
          _w,
          _h,
        ),
        lessThan(0.4),
      );
    });

    test('a side pose still clears the 0.40 floor for side poses', () {
      // Registration's left and right poses are turned on purpose; the
      // default floor for them must not refuse every one.
      expect(FaceRules.quality(_face(yaw: 18), _w, _h), greaterThan(0.4));
    });

    test('stays inside 0..1 whatever it is given', () {
      final scores = [
        FaceRules.quality(_face(width: 5000, height: 5000), _w, _h),
        FaceRules.quality(_face(width: 1, height: 1, yaw: 90, pitch: 90), _w, _h),
        FaceRules.quality(_face(), 0, 0),
      ];
      for (final score in scores) {
        expect(score, inInclusiveRange(0.0, 1.0));
      }
    });
  });

  group('consent', () {
    test('it says the things the DPDP Act wants said', () {
      final all = FaceConsent.points.join(' ').toLowerCase();
      expect(all, contains('stored')); // that it is kept
      expect(all, contains('attendance')); // what for
      expect(all, contains('withdraw')); // that it can be revoked
      expect(all, contains('leave')); // how long it is kept
    });

    test('speaks of the school, never an employer or a company', () {
      final all = '${FaceConsent.title} ${FaceConsent.points.join(' ')} ${FaceConsent.agree}'
          .toLowerCase();
      for (final word in ['employer', 'employee', 'company', ' hr ', 'software']) {
        expect(all, isNot(contains(word)), reason: word);
      }
      expect(all, contains('school'));
    });
  });
}
