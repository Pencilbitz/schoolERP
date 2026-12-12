/// Where this staff member stands with face attendance, as the server sees it.
///
/// Read from `my_face_status()` (0646 §10) rather than inferred from anything
/// cached: the answer changes because somebody in the office pressed Approve,
/// which no amount of local state can predict.
///
/// Ported from the CRM app's `face_status.dart` and reshaped for the ERP. The
/// ERP has no geofences, no field days and no breaks — a school either checks
/// a campus point (`location_required`) or does not — and the status carries
/// today's punches too, so one read draws the whole screen.
library;

/// The review state of the enrolment `my_face_status` reports.
///
/// The server reports only `none`, `pending`, `approved` and `rejected`: a
/// replaced or withdrawn registration is not "live" and reads as `none`.
enum FaceEnrolmentState {
  /// Never submitted anything, or withdrew it.
  none,

  /// Submitted, waiting for somebody in the office to look at it.
  pending,

  /// Approved. Punching can use it.
  approved,

  /// Turned down, with a note saying why.
  rejected;

  static FaceEnrolmentState parse(String? wire) => switch (wire) {
        'pending' => FaceEnrolmentState.pending,
        'approved' => FaceEnrolmentState.approved,
        'rejected' => FaceEnrolmentState.rejected,
        _ => FaceEnrolmentState.none,
      };
}

/// What the screen must do before it can offer a punch.
enum FaceReadiness {
  /// Face attendance is off for this school, or this login is not linked to a
  /// staff record. Nothing about faces is shown at all.
  hidden,

  /// The staff record is not active. `verify_face` refuses every check.
  inactive,

  /// Nothing submitted (or withdrawn): register.
  needsEnrolment,

  /// Submitted and waiting on somebody with `attendance:approve`.
  awaitingApproval,

  /// Submitted, but the three poses do not agree with each other well enough
  /// to clear the school's enrolment bar — so no approval is coming
  /// (`decide_face_enrolment` refuses it). Distinct from [awaitingApproval]
  /// because the remedy is the opposite: retake, do not wait.
  capturesDisagree,

  /// Turned down. The note says why.
  rejected,

  /// An approved face, and this build cannot compute the descriptor the
  /// server compares against. Better said here than discovered at the gate.
  cannotMatch,

  /// Nothing stands in the way.
  ready,
}

/// In or out — `face_punch`'s `p_punch_type`.
enum FacePunchType {
  punchIn('in', 'Punch in', 'Punched in'),
  punchOut('out', 'Punch out', 'Punched out');

  const FacePunchType(this.wire, this.action, this.done);

  final String wire;

  /// The button.
  final String action;

  /// The confirmation.
  final String done;

  /// Anything that is not 'out' is an arrival: `my_face_status` answers 'in'
  /// whenever the last punch today was not an 'in', and a terminal's
  /// 'unknown' says nothing about which comes next.
  static FacePunchType parse(Object? wire) =>
      wire == 'out' ? FacePunchType.punchOut : FacePunchType.punchIn;
}

/// Today, as `my_face_status().today` reports it — from every surface, the
/// wall terminal's punches included.
class FaceToday {
  const FaceToday({
    this.date,
    this.status,
    this.firstIn,
    this.lastOut,
    this.punches = 0,
    this.lastType,
    this.lastAt,
  });

  final String? date;

  /// The day's roll-up status (`staff_attendance_days.status`), when one exists.
  final String? status;

  final DateTime? firstIn;

  /// Null until there has been more than one punch: the server will not call
  /// the only punch of the day a departure.
  final DateTime? lastOut;

  final int punches;

  /// 'in' or 'out', the last directed punch today.
  final String? lastType;
  final DateTime? lastAt;

  factory FaceToday.fromMap(Map<String, dynamic>? map) {
    if (map == null) return const FaceToday();
    return FaceToday(
      date: map['date']?.toString(),
      status: map['status']?.toString(),
      firstIn: _at(map['first_in']),
      lastOut: _at(map['last_out']),
      punches: (map['punches'] as num?)?.toInt() ?? 0,
      lastType: map['last_type']?.toString(),
      lastAt: _at(map['last_at']),
    );
  }
}

class FaceStatus {
  const FaceStatus({
    required this.enabled,
    required this.linked,
    this.active = true,
    this.staffId,
    this.state = FaceEnrolmentState.none,
    this.enrolmentId,
    this.hasApproved = false,
    this.submittedAt,
    this.decidedAt,
    this.decisionNote,
    this.consentVersion = 'v1',
    this.capturesRequired = 3,
    this.captures = 0,
    this.looks = 0,
    this.agreement,
    this.agreementRequired,
    this.captureQualityFloor = 0.40,
    this.frontQualityFloor = 0.70,
    this.requireLiveness = true,
    this.webPunch = false,
    this.locationRequired = false,
    this.today = const FaceToday(),
    this.nextPunch = FacePunchType.punchIn,
  });

  /// The school has switched face attendance on.
  final bool enabled;

  /// This login is a staff member's.
  final bool linked;

  /// The staff record is active.
  final bool active;

  /// `iam.current_staff_id()` — the second folder of every photograph path.
  final String? staffId;

  /// The live enrolment's state. A pending re-registration outranks the
  /// approved one here, so read [hasApproved] for "may this person punch".
  final FaceEnrolmentState state;
  final String? enrolmentId;

  /// An approved face exists. True alongside a pending [state] when somebody
  /// has sent new photos: they keep punching with the approved face until the
  /// new one is decided.
  final bool hasApproved;

  final DateTime? submittedAt;
  final DateTime? decidedAt;

  /// Why it was turned down. Only ever sent for a rejected enrolment.
  final String? decisionNote;

  /// The school's consent wording version, recorded against a registration.
  final String consentVersion;

  final int capturesRequired;
  final int captures;

  /// How many looks (glasses, say) are on the approved face.
  final int looks;

  /// How well the front pose agrees with the side poses, and the school's
  /// bar. Both or neither.
  final double? agreement;
  final double? agreementRequired;

  /// What `submit_face_enrolment` holds each pose, and the front one, to.
  final double captureQualityFloor;
  final double frontQualityFloor;

  final bool requireLiveness;

  /// Whether a browser punch is allowed for this person. Not used by the app;
  /// carried so the shape is complete.
  final bool webPunch;

  /// The school checks the campus on every punch: send a location.
  final bool locationRequired;

  final FaceToday today;
  final FacePunchType nextPunch;

  /// Whether anything about faces is shown at all.
  bool get visible => enabled && linked;

  bool get isApproved => state == FaceEnrolmentState.approved || hasApproved;

  /// New photos waiting behind an approved face.
  bool get replacementPending =>
      hasApproved && state == FaceEnrolmentState.pending;

  /// The poses disagree by the school's own measure, so the office cannot
  /// approve them. `<`, as the server's own test is: exactly at the bar is
  /// good enough.
  bool get capturesDisagree {
    final a = agreement;
    final bar = agreementRequired;
    return a != null && bar != null && a < bar;
  }

  /// What stands between this person and a punch.
  ///
  /// [canComputeDescriptor] is the app's own answer about itself — whether
  /// this build can turn a photograph into the vector `verify_face` compares.
  FaceReadiness readiness({required bool canComputeDescriptor}) {
    if (!visible) return FaceReadiness.hidden;
    if (!active) return FaceReadiness.inactive;

    // First: an approved face is a face that punches, whatever is pending
    // behind it (`submit_face_enrolment` keeps the approved one until the new
    // one is decided).
    if (hasApproved || state == FaceEnrolmentState.approved) {
      return canComputeDescriptor
          ? FaceReadiness.ready
          : FaceReadiness.cannotMatch;
    }

    switch (state) {
      case FaceEnrolmentState.pending:
        // Checked before "waiting": these look identical from here and only
        // one of them ends in an approval.
        return capturesDisagree
            ? FaceReadiness.capturesDisagree
            : FaceReadiness.awaitingApproval;
      case FaceEnrolmentState.rejected:
        return FaceReadiness.rejected;
      case FaceEnrolmentState.none:
      case FaceEnrolmentState.approved:
        return FaceReadiness.needsEnrolment;
    }
  }

  factory FaceStatus.fromMap(Map<String, dynamic> map) => FaceStatus(
        enabled: map['enabled'] == true,
        linked: map['linked'] == true,
        // Absent reads as active: a payload without the field must not tell
        // a working teacher her record is switched off.
        active: map['active'] != false,
        staffId: map['staff_id']?.toString(),
        state: FaceEnrolmentState.parse(map['status'] as String?),
        enrolmentId: map['enrolment_id']?.toString(),
        hasApproved: map['has_approved'] == true,
        submittedAt: _at(map['submitted_at']),
        decidedAt: _at(map['decided_at']),
        decisionNote: _text(map['decision_note']),
        consentVersion: _text(map['consent_version']) ?? 'v1',
        capturesRequired: (map['captures_required'] as num?)?.toInt() ?? 3,
        captures: (map['captures'] as num?)?.toInt() ?? 0,
        looks: (map['looks'] as num?)?.toInt() ?? 0,
        agreement: _num(map['agreement']),
        agreementRequired: _num(map['agreement_required']),
        captureQualityFloor: _num(map['capture_quality_floor']) ?? 0.40,
        frontQualityFloor: _num(map['front_quality_floor']) ?? 0.70,
        requireLiveness: map['require_liveness'] != false,
        webPunch: map['web_punch'] == true,
        locationRequired: map['location_required'] == true,
        today: FaceToday.fromMap(
            (map['today'] as Map?)?.cast<String, dynamic>()),
        nextPunch: FacePunchType.parse(map['next_punch']),
      );

  /// A login `my_face_status` returned null for: no school in context.
  static const FaceStatus none = FaceStatus(enabled: false, linked: false);
}

/// What the server made of one live check.
///
/// No score and no threshold, because `verify_face` does not send them. The
/// app gets a yes, a no, and an id to hang the punch on.
class FaceVerification {
  const FaceVerification({
    required this.id,
    required this.matched,
    required this.result,
  });

  final String? id;
  final bool matched;

  /// match · no_match · no_face · many_faces · liveness_failed · not_enrolled
  /// · pending. `pending` means the server had nothing comparable — no reading
  /// came with the check.
  final String result;

  factory FaceVerification.fromMap(Map<String, dynamic> map) => FaceVerification(
        id: map['verification_id']?.toString(),
        matched: map['matched'] == true,
        result: map['result']?.toString() ?? 'pending',
      );

  /// What to tell the person. Each one names something they can do, except
  /// the ones that are nobody's fault, which say so.
  String get message => switch (result) {
        'match' => 'Verified',
        'no_match' => 'That did not look like your registered face. '
            'If you are wearing glasses, take them off and try again.',
        'not_enrolled' => 'Your face has not been approved yet.',
        'liveness_failed' => 'Hold the phone steady, keep your eyes open and '
            'look straight at the camera.',
        'no_face' => 'No face in the frame.',
        'many_faces' => 'Only you should be in the frame.',
        _ => 'This version of the app could not read your face. '
            'Update the app, or ask the school office.',
      };
}

/// A face check that could not be asked, or a punch that was refused, in
/// words for the person.
class FaceCheckError implements Exception {
  const FaceCheckError(this.message, {this.openSettings = false});
  final String message;

  /// The fix is in the phone's settings (a permission turned off for good).
  final bool openSettings;

  @override
  String toString() => message;
}

/// One of the three registration poses.
///
/// Three angles rather than three photographs of the same pose. A single
/// front-on reading is compared months later against a face at the gate in
/// different light and at a slightly different angle, and similarity falls
/// off with pose far faster than it falls off between two different people —
/// so one pose produces the failure that kills trust in the feature: the right
/// person, refused. `submit_face_enrolment` refuses anything but these three.
enum FaceAngle {
  front('front', 'Look straight at the camera', 'Straight on'),
  left('left', 'Turn your head slightly to your left', 'Slightly left'),
  right('right', 'Turn your head slightly to your right', 'Slightly right');

  const FaceAngle(this.wire, this.instruction, this.label);

  /// What the database's check constraint accepts.
  final String wire;

  /// What the person is asked to do.
  final String instruction;

  /// What the progress row calls it afterwards.
  final String label;

  /// Straight on first: the one most likely to succeed.
  static const List<FaceAngle> sequence = [front, left, right];

  /// The floor `submit_face_enrolment` holds this pose to.
  double floorIn(FaceStatus status) => this == FaceAngle.front
      ? status.frontQualityFloor
      : status.captureQualityFloor;
}

/// A registration pose, uploaded and ready to submit.
///
/// The reading is required. 0646 refuses a sample without its 192 numbers —
/// the CRM's 0556 lesson: a capture that stores nothing looks like a success,
/// is approved, and never matches anybody.
class FaceCapture {
  const FaceCapture({
    required this.angle,
    required this.selfiePath,
    required this.descriptor,
    this.quality,
    this.capturedAt,
  });

  final FaceAngle angle;

  /// Where the photograph landed: `<school>/<staff>/<uuid>.jpg` in the
  /// private `face-captures` bucket.
  final String selfiePath;

  final List<double> descriptor;
  final double? quality;
  final DateTime? capturedAt;

  /// The keys are `descriptor` and `selfie_path`. The CRM once sent
  /// `embedding` / `image_path`, and the server silently stored nothing.
  Map<String, dynamic> toJson() => <String, dynamic>{
        'angle': angle.wire,
        'descriptor': descriptor,
        'selfie_path': selfiePath,
        'quality': quality,
        'captured_at': (capturedAt ?? DateTime.now()).toUtc().toIso8601String(),
      };
}

/// What `face_punch` answered.
class FacePunch {
  const FacePunch({
    required this.type,
    this.punchId,
    this.punchedAt,
    this.replayed = false,
    this.firstIn,
    this.lastOut,
    this.punches = 0,
    this.distanceM,
  });

  final FacePunchType type;
  final String? punchId;
  final DateTime? punchedAt;

  /// The network dropped the first answer and this is the punch it made.
  final bool replayed;
  final DateTime? firstIn;
  final DateTime? lastOut;
  final int punches;

  /// How far from the campus point, when the school has one.
  final int? distanceM;

  factory FacePunch.fromMap(Map<String, dynamic> map) => FacePunch(
        type: FacePunchType.parse(map['punch_type']),
        punchId: map['punch_id']?.toString(),
        punchedAt: _at(map['punched_at']),
        replayed: map['replayed'] == true,
        firstIn: _at(map['first_in']),
        lastOut: _at(map['last_out']),
        punches: (map['punches'] as num?)?.toInt() ?? 0,
        distanceM: (map['distance_m'] as num?)?.round(),
      );
}

/// A server refusal in plain words.
///
/// `face_punch` raises "Punch refused: you are 340 m from school. Punch when
/// you are on campus." The prefix is for logs; the person is told the rest,
/// as a sentence.
String plainRefusal(String message) {
  var text = message.trim();
  const prefix = 'punch refused:';
  if (text.toLowerCase().startsWith(prefix)) {
    text = text.substring(prefix.length).trim();
  }
  if (text.isEmpty) return 'The punch was not recorded. Try again.';
  text = text[0].toUpperCase() + text.substring(1);
  if (!text.endsWith('.') && !text.endsWith('!') && !text.endsWith('?')) {
    text = '$text.';
  }
  return text;
}

DateTime? _at(Object? value) =>
    value is String ? DateTime.tryParse(value)?.toLocal() : null;

double? _num(Object? value) {
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value);
  return null;
}

String? _text(Object? value) {
  final s = value?.toString().trim();
  return (s == null || s.isEmpty) ? null : s;
}
