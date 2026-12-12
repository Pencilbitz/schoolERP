import 'dart:math' as math;

import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';

/// What the handset was able to establish about a frame.
///
/// Ported from the CRM app (`lib/attendance/face/face_check.dart`).
///
/// Deliberately not "is this the right person". The handset checks that it is
/// looking at a live, well-lit, single face pointed at the camera; who that
/// face belongs to is the server's decision (`verify_face`, 0646 §14),
/// because a device that could answer it could also lie about it.
enum FaceCheck {
  ok,
  noFace,
  manyFaces,
  tooSmall,
  offCentre,
  eyesClosed,
  turnedAway;

  bool get isOk => this == FaceCheck.ok;

  /// What to put on screen while somebody is trying to line themselves up.
  /// Second person, present tense, and never blaming the person for the light.
  String get guidance => switch (this) {
        FaceCheck.ok => 'Hold still',
        FaceCheck.noFace => 'Bring your face into the circle',
        FaceCheck.manyFaces => 'Only you should be in the frame',
        FaceCheck.tooSmall => 'Move a little closer',
        FaceCheck.offCentre => 'Centre your face in the circle',
        FaceCheck.eyesClosed => 'Open your eyes and look at the camera',
        FaceCheck.turnedAway => 'Look straight at the camera',
      };

  /// `verify_face`'s `p_liveness_passed`.
  ///
  /// True only when the framing rules passed. An automatic capture only fires
  /// on a passing frame, so `false` there is the camera reporting closed eyes
  /// or a turned head. A capture somebody took by hand on a frame the rules
  /// did not pass sends null — "this handset will not vouch" — rather than a
  /// false the person cannot argue with (the CRM's production lesson, see
  /// `FaceAttendance.verifyLive`).
  bool? livenessFor({required bool manual}) =>
      isOk ? true : (manual ? null : false);

  /// `verify_face`'s `p_faces_found`. A manual capture reports one face even
  /// where the preview's detector found none: the photograph decides, and with
  /// no face in it there is no descriptor and the server records 'pending'.
  int facesFoundFor({required bool manual}) => switch (this) {
        FaceCheck.noFace => manual ? 1 : 0,
        FaceCheck.manyFaces => 2,
        _ => 1,
      };
}

/// The rules for deciding whether a frame is worth capturing.
///
/// Pure, and separated from the camera so the awkward cases are testable —
/// two people in shot, somebody blinking, a face at the edge of the frame.
///
/// The web's `school-erp/src/features/face/pipeline/rules.ts` is a port of
/// this class. Change one, change both.
class FaceRules {
  const FaceRules._();

  /// The face must fill at least this much of the shorter side of the frame.
  /// Below it there is not enough detail for a match to mean anything.
  static const double minFaceRatio = 0.22;

  /// How far the centre of the face may sit from the centre of the frame, as a
  /// fraction of the shorter side.
  static const double maxOffCentre = 0.22;

  /// Eyes at least this open. ML Kit reports a probability; a blink lands near
  /// zero and a squint in daylight around 0.3, so this is set low enough not to
  /// punish somebody standing in the sun.
  static const double minEyeOpen = 0.25;

  /// Degrees of head rotation tolerated in each axis.
  static const double maxYaw = 22;
  static const double maxPitch = 18;

  /// Judges one frame.
  ///
  /// [faces] is what the detector returned; [width] and [height] are the
  /// dimensions of the image it looked at.
  static FaceCheck judge(List<Face> faces, double width, double height) {
    if (faces.isEmpty) return FaceCheck.noFace;
    if (faces.length > 1) return FaceCheck.manyFaces;

    final face = faces.first;
    final box = face.boundingBox;
    final shorter = math.min(width, height);
    if (shorter <= 0) return FaceCheck.noFace;

    if (math.max(box.width, box.height) / shorter < minFaceRatio) {
      return FaceCheck.tooSmall;
    }

    final dx = (box.center.dx - width / 2).abs() / shorter;
    final dy = (box.center.dy - height / 2).abs() / shorter;
    if (dx > maxOffCentre || dy > maxOffCentre) return FaceCheck.offCentre;

    final yaw = face.headEulerAngleY?.abs() ?? 0;
    final pitch = face.headEulerAngleX?.abs() ?? 0;
    if (yaw > maxYaw || pitch > maxPitch) return FaceCheck.turnedAway;

    // Null means the detector was not asked for classification, or could not
    // tell. Treated as open rather than closed: refusing a punch because a
    // probability was unavailable would be a refusal nobody can act on.
    final left = face.leftEyeOpenProbability;
    final right = face.rightEyeOpenProbability;
    if (left != null && right != null && left < minEyeOpen && right < minEyeOpen) {
      return FaceCheck.eyesClosed;
    }

    return FaceCheck.ok;
  }

  /// A rough 0..1 quality figure, stored with the enrolment and held against
  /// the school's floors (`capture_quality_floor`, `front_quality_floor`) by
  /// `submit_face_enrolment`.
  static double quality(Face face, double width, double height) {
    final shorter = math.min(width, height);
    if (shorter <= 0) return 0;

    final size = (math.max(face.boundingBox.width, face.boundingBox.height) / shorter)
        .clamp(0.0, 0.6) /
        0.6;
    final yaw = 1 - (face.headEulerAngleY?.abs() ?? 0).clamp(0.0, maxYaw) / maxYaw;
    final pitch = 1 - (face.headEulerAngleX?.abs() ?? 0).clamp(0.0, maxPitch) / maxPitch;
    final eyes = ((face.leftEyeOpenProbability ?? 1) +
            (face.rightEyeOpenProbability ?? 1)) /
        2;

    // Evenly weighted. There is no evidence for a cleverer formula, and a
    // number that pretends to more precision than it has is worse than one that
    // does not.
    return ((size + yaw + pitch + eyes) / 4).clamp(0.0, 1.0);
  }
}

/// Which model produced a descriptor.
///
/// Lives here rather than on `FaceEmbedder` so that the repository, the tests
/// and anything else that only needs the *name* can have it without pulling in
/// tflite_flutter and its native library.
///
/// Sent with every enrolment and every check. The web sends the same string
/// (`pipeline/embedder.ts` MODEL_VERSION), because both run the same file —
/// change the model, change both, and everybody re-registers.
class FaceModel {
  const FaceModel._();

  static const String version = 'mobilefacenet-192@1';

  /// How many numbers [version] produces. Checked against the model file when
  /// the interpreter starts, and by `submit_face_enrolment`, which refuses a
  /// capture whose reading is any other length.
  static const int descriptorLength = 192;
}

/// The wording somebody agrees to before their face is registered.
///
/// The VERSION recorded against the enrolment is the school's own
/// (`face_settings.consent_version`, read from `my_face_status`), so the
/// office can tell later which wording a registration agreed to. This text is
/// the app's statement of what it actually does; it has not been through
/// legal review, and the CRM flags the same open question (DPDP Act).
class FaceConsent {
  const FaceConsent._();

  static const String title = 'Using your face to mark attendance';

  static const List<String> points = [
    'Three photographs of your face are stored, with a reading made from '
        'them, so the platform can check it is you when you punch in or out. '
        'The school office can see them.',
    'Each time you punch with your face a photograph is taken and kept with '
        'that attendance record, including when the check does not pass.',
    'It is used only to confirm your attendance. It is not used to identify '
        'you anywhere else, and it is not shared outside your school.',
    'It is kept for the period your school has set, and removed when you '
        'leave.',
    'You can withdraw at any time from the Face attendance screen. The reading '
        'is deleted at once, and your attendance is then marked the way the '
        'school marks it for everybody else.',
  ];

  static const String agree = 'I agree to my face being used this way';
}
