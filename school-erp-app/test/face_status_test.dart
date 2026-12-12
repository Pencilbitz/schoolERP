// Ported from the CRM app's test/face_status_test.dart and reshaped for the
// ERP's `my_face_status()` (0646 §10): no geofences, no field days, no
// enforce-from date — `enabled`, `linked`, `has_approved` and `today` instead.
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/face/face_check.dart';
import 'package:schoolradar_mobile/face/face_status.dart';

FaceStatus _status({
  bool enabled = true,
  bool linked = true,
  bool active = true,
  FaceEnrolmentState state = FaceEnrolmentState.none,
  bool hasApproved = false,
  String? decisionNote,
  double? agreement,
  double? agreementRequired,
}) =>
    FaceStatus(
      enabled: enabled,
      linked: linked,
      active: active,
      staffId: 'staff-1',
      state: state,
      hasApproved: hasApproved,
      decisionNote: decisionNote,
      agreement: agreement,
      agreementRequired: agreementRequired,
    );

FaceReadiness _ready(FaceStatus s, {bool canCompute = true}) =>
    s.readiness(canComputeDescriptor: canCompute);

/// The whole payload 0646 §10 builds, as PostgREST hands it over.
Map<String, dynamic> _wire({Map<String, dynamic> over = const {}}) => {
      'enabled': true,
      'linked': true,
      'active': true,
      'staff_id': '4c8d7f2e-0000-4000-8000-000000000001',
      'status': 'approved',
      'enrolment_id': '9b1e6c3a-0000-4000-8000-000000000002',
      'has_approved': true,
      'submitted_at': '2026-12-01T03:30:00+00:00',
      'decided_at': '2026-12-02T04:00:00+00:00',
      'decision_note': null,
      'consent_version': 'v2',
      'captures_required': 3,
      'captures': 3,
      'looks': 1,
      'agreement': 0.81,
      'agreement_required': 0.55,
      'capture_quality_floor': 0.4,
      'front_quality_floor': 0.7,
      'require_liveness': true,
      'web_punch': false,
      'location_required': true,
      'today': {
        'date': '2026-12-07',
        'status': 'present',
        'first_in': '2026-12-07T03:32:10+00:00',
        'last_out': null,
        'punches': 1,
        'last_type': 'in',
        'last_at': '2026-12-07T03:32:10+00:00',
      },
      'next_punch': 'out',
      ...over,
    };

void main() {
  group('who sees face attendance at all', () {
    test('a school that has not switched it on sees nothing', () {
      expect(_ready(_status(enabled: false)), FaceReadiness.hidden);
      expect(_status(enabled: false).visible, isFalse);
    });

    test('a login that is not a staff member sees nothing', () {
      // `my_face_status` answers {enabled, linked: false, status: 'none'} for
      // a parent or an unlinked login, and that must draw no card.
      final status = FaceStatus.fromMap(const {
        'enabled': true,
        'linked': false,
        'status': 'none',
      });
      expect(status.visible, isFalse);
      expect(_ready(status), FaceReadiness.hidden);
    });

    test('no school in context reads as hidden, never a crash', () {
      expect(_ready(FaceStatus.none), FaceReadiness.hidden);
    });

    test('an inactive staff record is said before anything else', () {
      // verify_face refuses every check for it; telling somebody to register
      // a face they could never use would be work for nothing.
      expect(_ready(_status(active: false)), FaceReadiness.inactive);
      expect(
        _ready(_status(active: false, state: FaceEnrolmentState.approved, hasApproved: true)),
        FaceReadiness.inactive,
      );
    });
  });

  group('what blocks a punch', () {
    test('nothing submitted means register', () {
      expect(_ready(_status()), FaceReadiness.needsEnrolment);
    });

    test('submitted means wait, and that is not a failure', () {
      expect(_ready(_status(state: FaceEnrolmentState.pending)),
          FaceReadiness.awaitingApproval);
    });

    test('turned down means register again', () {
      expect(
        _ready(_status(state: FaceEnrolmentState.rejected, decisionNote: 'Too dark')),
        FaceReadiness.rejected,
      );
    });

    test('approved and comparable is ready', () {
      expect(
        _ready(_status(state: FaceEnrolmentState.approved, hasApproved: true)),
        FaceReadiness.ready,
      );
    });

    test('new photos waiting behind an approved face do not stop the punching', () {
      // `my_face_status` reports the PENDING row first, but
      // `submit_face_enrolment` keeps the approved face working until the new
      // one is decided. Reading `status` alone would lock out somebody who
      // only asked to update their photos.
      final status = _status(state: FaceEnrolmentState.pending, hasApproved: true);
      expect(_ready(status), FaceReadiness.ready);
      expect(status.replacementPending, isTrue);
      expect(status.isApproved, isTrue);
    });

    test('a newer rejection does not undo an approved face either', () {
      expect(
        _ready(_status(state: FaceEnrolmentState.rejected, hasApproved: true)),
        FaceReadiness.ready,
      );
    });
  });

  group('the honest admission', () {
    test('a build that cannot compute a descriptor says so up front', () {
      expect(
        _ready(_status(state: FaceEnrolmentState.approved, hasApproved: true),
            canCompute: false),
        FaceReadiness.cannotMatch,
      );
    });
  });

  group('captures that do not agree with each other', () {
    // decide_face_enrolment refuses an enrolment whose poses disagree below
    // the school's bar, so "waiting for approval" would be a wait with no end.
    test('a submission that cannot be approved does not say "waiting"', () {
      expect(
        _ready(_status(
          state: FaceEnrolmentState.pending,
          agreement: 0.41,
          agreementRequired: 0.55,
        )),
        FaceReadiness.capturesDisagree,
      );
    });

    test('one that clears the bar waits normally', () {
      expect(
        _ready(_status(
          state: FaceEnrolmentState.pending,
          agreement: 0.83,
          agreementRequired: 0.55,
        )),
        FaceReadiness.awaitingApproval,
      );
    });

    test('exactly at the bar is good enough', () {
      // The server's test is `agreement < bar`; a screen that disagreed by one
      // boundary would tell somebody to retake photos about to be approved.
      expect(
        _ready(_status(
          state: FaceEnrolmentState.pending,
          agreement: 0.55,
          agreementRequired: 0.55,
        )),
        FaceReadiness.awaitingApproval,
      );
    });

    test('an agreement with no bar beside it means nothing', () {
      expect(
        _ready(_status(state: FaceEnrolmentState.pending, agreement: 0.2)),
        FaceReadiness.awaitingApproval,
      );
    });

    test('it is read off the wire, not invented here', () {
      final status = FaceStatus.fromMap(_wire(over: {
        'status': 'pending',
        'has_approved': false,
        'agreement': 0.412,
        'agreement_required': 0.55,
      }));
      expect(status.agreement, closeTo(0.412, 1e-9));
      expect(status.agreementRequired, closeTo(0.55, 1e-9));
      expect(status.capturesDisagree, isTrue);
      expect(_ready(status), FaceReadiness.capturesDisagree);
    });
  });

  group('parsing', () {
    test('reads every status the server reports', () {
      const wire = {
        'pending': FaceEnrolmentState.pending,
        'approved': FaceEnrolmentState.approved,
        'rejected': FaceEnrolmentState.rejected,
        'none': FaceEnrolmentState.none,
      };
      wire.forEach((text, expected) {
        expect(FaceEnrolmentState.parse(text), expected, reason: text);
      });
    });

    test('an unknown status is "none", never a crash', () {
      // A status added by a later migration must not take the app down.
      expect(FaceEnrolmentState.parse('withdrawn'), FaceEnrolmentState.none);
      expect(FaceEnrolmentState.parse('replaced'), FaceEnrolmentState.none);
      expect(FaceEnrolmentState.parse(null), FaceEnrolmentState.none);
    });

    test('the whole 0646 payload', () {
      final s = FaceStatus.fromMap(_wire());
      expect(s.enabled, isTrue);
      expect(s.linked, isTrue);
      expect(s.active, isTrue);
      expect(s.staffId, '4c8d7f2e-0000-4000-8000-000000000001');
      expect(s.state, FaceEnrolmentState.approved);
      expect(s.hasApproved, isTrue);
      expect(s.consentVersion, 'v2');
      expect(s.captures, 3);
      expect(s.looks, 1);
      expect(s.captureQualityFloor, closeTo(0.4, 1e-9));
      expect(s.frontQualityFloor, closeTo(0.7, 1e-9));
      expect(s.requireLiveness, isTrue);
      expect(s.locationRequired, isTrue);
      expect(s.nextPunch, FacePunchType.punchOut);
      expect(s.today.punches, 1);
      expect(s.today.lastType, 'in');
      expect(s.today.firstIn, isNotNull);
      expect(s.today.firstIn!.toUtc(), DateTime.utc(2026, 12, 7, 3, 32, 10));
      // One punch is an arrival, not a departure: the server sends no
      // last_out until there are two.
      expect(s.today.lastOut, isNull);
      expect(_ready(s), FaceReadiness.ready);
    });

    test('numbers that arrive as strings are still numbers', () {
      // jsonb numerics can come back as text through some proxies.
      final s = FaceStatus.fromMap(_wire(over: {
        'agreement': '0.6',
        'front_quality_floor': '0.75',
      }));
      expect(s.agreement, closeTo(0.6, 1e-9));
      expect(s.frontQualityFloor, closeTo(0.75, 1e-9));
    });

    test('a missing field falls back to the safe reading', () {
      final s = FaceStatus.fromMap(const {'enabled': true, 'linked': true});
      // Absent `active` is active: a payload without it must not tell a
      // working teacher her record is switched off.
      expect(s.active, isTrue);
      expect(s.consentVersion, 'v1');
      expect(s.capturesRequired, 3);
      expect(s.locationRequired, isFalse);
      expect(s.nextPunch, FacePunchType.punchIn);
      expect(s.today.punches, 0);
      expect(_ready(s), FaceReadiness.needsEnrolment);
    });

    test('a decision note is kept, and an empty one is no note', () {
      expect(
        FaceStatus.fromMap(_wire(over: {'status': 'rejected', 'decision_note': 'Too dark'}))
            .decisionNote,
        'Too dark',
      );
      expect(
        FaceStatus.fromMap(_wire(over: {'decision_note': '   '})).decisionNote,
        isNull,
      );
    });
  });

  group('in or out', () {
    test('next_punch decides the button', () {
      expect(FacePunchType.parse('in'), FacePunchType.punchIn);
      expect(FacePunchType.parse('out'), FacePunchType.punchOut);
    });

    test('anything else is an arrival', () {
      // A terminal's 'unknown' punch says nothing about which comes next.
      expect(FacePunchType.parse(null), FacePunchType.punchIn);
      expect(FacePunchType.parse('unknown'), FacePunchType.punchIn);
    });

    test('the wire values are the two face_punch accepts', () {
      expect(FacePunchType.values.map((t) => t.wire).toSet(), {'in', 'out'});
    });
  });

  group('the three angles', () {
    test('are three, and all different', () {
      expect(FaceAngle.sequence, hasLength(3));
      expect(FaceAngle.sequence.map((a) => a.wire).toSet(), hasLength(3));
    });

    test('start straight on', () {
      expect(FaceAngle.sequence.first, FaceAngle.front);
    });

    test('are exactly the three submit_face_enrolment accepts', () {
      expect(FaceAngle.values.map((a) => a.wire).toSet(), {'front', 'left', 'right'});
    });

    test('each one tells the person what to do', () {
      for (final angle in FaceAngle.values) {
        expect(angle.instruction, isNotEmpty);
        expect(angle.label, isNotEmpty);
      }
    });

    test('the front pose is held to the front floor, the sides to the other', () {
      final s = FaceStatus.fromMap(_wire(over: {
        'capture_quality_floor': 0.4,
        'front_quality_floor': 0.7,
      }));
      expect(FaceAngle.front.floorIn(s), closeTo(0.7, 1e-9));
      expect(FaceAngle.left.floorIn(s), closeTo(0.4, 1e-9));
      expect(FaceAngle.right.floorIn(s), closeTo(0.4, 1e-9));
    });
  });

  group('a capture on the wire', () {
    test('uses the keys 0646 reads: descriptor and selfie_path', () {
      // The CRM once sent `embedding` / `image_path`, and the server silently
      // stored nothing.
      final capture = FaceCapture(
        angle: FaceAngle.left,
        selfiePath: 'school/staff/z.jpg',
        descriptor: List<double>.filled(FaceModel.descriptorLength, 0.1),
        quality: 0.8,
      );
      final json = capture.toJson();

      expect(json.keys.toSet(),
          {'angle', 'descriptor', 'selfie_path', 'quality', 'captured_at'});
      expect(json['angle'], 'left');
      expect(json['selfie_path'], 'school/staff/z.jpg');
      expect(json['quality'], 0.8);
      expect(json['descriptor'], hasLength(192));
      expect(json.containsKey('embedding'), isFalse);
      expect(json.containsKey('image_path'), isFalse);
      expect(DateTime.tryParse(json['captured_at'] as String), isNotNull);
    });
  });

  group('what the server said', () {
    test('every result has something to show the person', () {
      for (final result in [
        'match', 'no_match', 'not_enrolled', 'liveness_failed',
        'no_face', 'many_faces', 'pending',
      ]) {
        final verification =
            FaceVerification(id: 'x', matched: result == 'match', result: result);
        expect(verification.message, isNotEmpty, reason: result);
      }
    });

    test('pending blames the app, not the person', () {
      const verification = FaceVerification(id: null, matched: false, result: 'pending');
      expect(verification.message.toLowerCase(), contains('app'));
    });

    test('is read from verify_face\'s three keys, and nothing else', () {
      final v = FaceVerification.fromMap(const {
        'verification_id': 'abc',
        'matched': true,
        'result': 'match',
      });
      expect(v.id, 'abc');
      expect(v.matched, isTrue);
      expect(v.result, 'match');
    });

    test('a punch answer is read whole', () {
      final p = FacePunch.fromMap(const {
        'punch_id': 'p1',
        'punch_type': 'out',
        'punched_at': '2026-12-07T11:30:00+00:00',
        'replayed': false,
        'first_in': '2026-12-07T03:32:10+00:00',
        'last_out': '2026-12-07T11:30:00+00:00',
        'punches': 2,
        'distance_m': 42,
      });
      expect(p.type, FacePunchType.punchOut);
      expect(p.punches, 2);
      expect(p.distanceM, 42);
      expect(p.lastOut, isNotNull);
      expect(p.replayed, isFalse);
    });
  });

  group('a refusal in plain words', () {
    test('loses the "Punch refused:" prefix and reads as a sentence', () {
      expect(
        plainRefusal('Punch refused: you are 340 m from school. Punch when you are on campus.'),
        'You are 340 m from school. Punch when you are on campus.',
      );
      expect(
        plainRefusal('Punch refused: the face check has expired. Try again.'),
        'The face check has expired. Try again.',
      );
    });

    test('ends with a full stop even when the server forgot one', () {
      expect(
        plainRefusal('Punch refused: punching from a web browser is not enabled for you'),
        'Punching from a web browser is not enabled for you.',
      );
    });

    test('leaves a message without the prefix alone', () {
      expect(
        plainRefusal('Too many face checks. Wait a moment and try again.'),
        'Too many face checks. Wait a moment and try again.',
      );
    });

    test('never comes back empty', () {
      expect(plainRefusal('Punch refused:'), isNotEmpty);
      expect(plainRefusal(''), isNotEmpty);
    });
  });
}
