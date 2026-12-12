import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import '../app_state.dart';
import 'face_check.dart';
import 'face_location.dart';
import 'face_repository.dart';
import 'face_scan_screen.dart';
import 'face_status.dart';

/// The staff member's face attendance: what `my_face_status` last said, and
/// every call the screens make, with the server's refusals turned into words.
///
/// The CRM's `AttendanceController`, cut down to what face punching needs.
/// The ERP has no geofence objects, no field day, no breaks and no offline
/// queue: a punch is one check and one `face_punch`, made while somebody is
/// standing there, and if the network is gone the answer is "try again".
class FaceAttendance extends ChangeNotifier {
  FaceAttendance._();
  static final FaceAttendance I = FaceAttendance._();

  /// Whether this build can turn a photograph into the vector `verify_face`
  /// compares. It can — it carries MobileFaceNet. A handset where the
  /// interpreter will not start still gets a check: it sends no reading, the
  /// server records 'pending', and the screen says the app could not read
  /// the face.
  static const bool canComputeDescriptor = true;

  FaceStatus? _status;
  bool _loading = false;
  String? _error;
  DateTime? _readAt;

  /// Whose status [_status] is: the account and the school it was read for.
  /// An account switch must never show one person's face state to another.
  String? _readFor;

  DateTime? _triedAt;
  String? _triedFor;
  bool _again = false;

  /// The last successful check this session, which lets "add a look" skip
  /// straight to "put your glasses on" while it is fresh (`add_face_look`
  /// accepts a match from the last three minutes; this offers two).
  String? lastMatchId;
  DateTime? lastMatchAt;

  String? get freshMatchId {
    final at = lastMatchAt;
    if (lastMatchId == null || at == null) return null;
    return DateTime.now().difference(at) < const Duration(minutes: 2) ? lastMatchId : null;
  }

  FaceStatus? get status => _status;
  bool get loading => _loading;
  String? get error => _error;

  FaceReadiness get readiness =>
      (_status ?? FaceStatus.none).readiness(canComputeDescriptor: canComputeDescriptor);

  SupabaseClient? get _client => AppState.I.client;

  String? get _who {
    final app = AppState.I;
    final uid = app.session?.user.id;
    if (uid == null) return null;
    return '$uid@${app.liveSchoolId ?? '-'}';
  }

  /// What is held was read for the login and school standing now.
  bool get isCurrent => _readFor != null && _readFor == _who;

  /// True when what is held is for somebody else, or old enough to re-ask.
  bool get stale {
    if (_readFor != _who) return true;
    final at = _readAt;
    return at == null || DateTime.now().difference(at) > const Duration(minutes: 1);
  }

  /// Re-reads `my_face_status`. Quiet on failure: the last answer stays, and
  /// every gate that matters is enforced by the server anyway.
  Future<void> refresh({bool force = false}) async {
    final c = _client;
    final who = _who;
    if (c == null || who == null || AppState.I.isShowroom) {
      if (_status != null || _readFor != null) {
        _status = null;
        _readFor = null;
        notifyListeners();
      }
      return;
    }
    if (_loading) {
      // A forced read asked for mid-read (straight after a punch, say) runs
      // once the current one lands, rather than being dropped.
      if (force) _again = true;
      return;
    }
    if (!force && !stale) return;
    // A read that failed is not retried on every rebuild of the home screen:
    // once per 20 seconds unless somebody asks (Try again, a punch).
    final tried = _triedAt;
    if (!force && _triedFor == who && tried != null &&
        DateTime.now().difference(tried) < const Duration(seconds: 20)) {
      return;
    }
    _triedAt = DateTime.now();
    _triedFor = who;
    if (_readFor != who) {
      // Another account or school: drop the old answer before the new one
      // arrives, rather than drawing the previous person's face state.
      _status = null;
      _error = null;
      lastMatchId = null;
      lastMatchAt = null;
    }
    _loading = true;
    notifyListeners();
    try {
      // Null also covers a server still on 0174's `my_face_status`, which
      // returned rows rather than this object: no face attendance there yet.
      final status = await FaceRepository(c).status();
      if (_who != who) return; // switched while asking
      _status = status ?? FaceStatus.none;
      _readFor = who;
      _readAt = DateTime.now();
      _error = null;
    } on PostgrestException catch (e) {
      debugPrint('my_face_status failed: ${e.message}');
      // PGRST202: the function is not on this server yet (0646 not applied).
      // That is "face attendance is not here", not an error to show.
      if (e.code == 'PGRST202') {
        _status = FaceStatus.none;
        _readFor = who;
        _readAt = DateTime.now();
      } else {
        _error = 'Face attendance could not be loaded. Try again in a moment.';
      }
    } catch (e) {
      debugPrint('my_face_status failed: $e');
      _error = 'Face attendance could not be loaded. Check your connection.';
    } finally {
      _loading = false;
      notifyListeners();
      if (_again) {
        _again = false;
        unawaited(refresh(force: true));
      }
    }
  }

  /* ───────────────────────────── registration ───────────────────────────── */

  /// Uploads one registration pose and returns it ready to submit, or throws a
  /// [FaceCheckError] saying why not.
  Future<FaceCapture> uploadCapture(FaceAngle angle, FaceScanResult scan) async {
    final c = _client;
    final status = _status;
    if (c == null || status == null) {
      throw const FaceCheckError('You are not signed in. Sign in and try again.');
    }
    final descriptor = scan.descriptor;
    if (descriptor == null || descriptor.length != FaceModel.descriptorLength) {
      throw const FaceCheckError(
        'No face could be read from that photo. Hold the phone at eye level, '
        'in good light, and take it again.',
      );
    }
    final quality = scan.quality;
    final floor = angle.floorIn(status);
    if (quality != null && quality < floor) {
      throw FaceCheckError(angle == FaceAngle.front
          ? 'That photo is not clear enough for the straight-on pose, which '
              'every check is measured against. Face the light, hold still, '
              'look straight at the camera and take it again.'
          : 'That photo is not clear enough. Face the light, hold still and '
              'take it again.');
    }
    final path = scan.imagePath;
    if (path == null) {
      throw const FaceCheckError('The photo was not taken. Try again.');
    }
    final selfie = _selfiePath(status);
    try {
      await FaceRepository(c).uploadFile(selfie, path);
    } on FaceCheckError {
      rethrow;
    } catch (e) {
      debugPrint('face capture upload failed: $e');
      throw const FaceCheckError('That photo could not be uploaded. Check your signal and try again.');
    }
    return FaceCapture(
      angle: angle,
      selfiePath: selfie,
      descriptor: descriptor,
      quality: quality,
      capturedAt: DateTime.now(),
    );
  }

  /// Sends the three poses for the office to approve. Null when accepted, or
  /// the server's reason in its own words.
  Future<String?> submitEnrolment(List<FaceCapture> captures) async {
    final c = _client;
    final status = _status;
    if (c == null || status == null) return 'You are not signed in. Sign in and try again.';
    try {
      await FaceRepository(c).submitEnrolment(
        consentVersion: status.consentVersion,
        captures: captures,
      );
      await refresh(force: true);
      return null;
    } on PostgrestException catch (e) {
      return _words(e);
    } catch (e) {
      debugPrint('submit_face_enrolment failed: $e');
      return 'Could not send it for approval. Check your connection and try again.';
    }
  }

  /* ─────────────────────────────── the check ─────────────────────────────── */

  /// Sends one live check to the server, which decides whether it is you.
  ///
  /// The photograph uploads alongside rather than before: the answer is what
  /// somebody at the gate is waiting for, and `verify_face` checks only that
  /// the path is in their own folder.
  ///
  /// [FaceScanResult]/[FaceAttempt.manual] decides the liveness flag — see
  /// [FaceCheck.livenessFor]. Throws a [FaceCheckError] with words for the
  /// person when it cannot ask.
  Future<FaceVerification> verifyLive(FaceAttempt attempt, {FaceLocation? at}) async {
    final c = _client;
    final status = _status;
    if (c == null || status == null) {
      throw const FaceCheckError('You are not signed in. Sign in and try again.');
    }

    Future<void>? upload;
    String? path;
    final local = attempt.imagePath;
    if (local != null && status.staffId != null && AppState.I.liveSchoolId != null) {
      path = _selfiePath(status);
      upload = FaceRepository(c).uploadFile(path, local).catchError((Object e) {
        debugPrint('face check photo did not upload: $e');
      });
    }

    try {
      final answer = await FaceRepository(c).verify(
        descriptor: attempt.descriptor,
        selfiePath: path,
        livenessPassed: attempt.check.livenessFor(manual: attempt.manual),
        facesFound: attempt.check.facesFoundFor(manual: attempt.manual),
        latitude: at?.latitude,
        longitude: at?.longitude,
        accuracyM: at?.accuracyM,
        deviceHash: await _deviceId(),
        deviceLabel: Platform.isIOS ? 'iPhone' : 'Android phone',
      );
      if (upload != null) unawaited(upload);
      if (answer.matched && answer.id != null) {
        lastMatchId = answer.id;
        lastMatchAt = DateTime.now();
      }
      return answer;
    } on FaceCheckError {
      rethrow;
    } on PostgrestException catch (e) {
      // "Too many face checks", "Your staff record is not active" — the
      // server's own words are the useful ones.
      throw FaceCheckError(_words(e));
    } catch (e) {
      debugPrint('verify_face failed: $e');
      throw const FaceCheckError(
          'No signal for the face check. Check your connection and try again.');
    }
  }

  /// One check, one punch. Throws a [FaceCheckError] carrying the refusal in
  /// plain words ("You are 340 m from school. Punch when you are on campus.").
  Future<FacePunch> punch(
    String verificationId,
    FacePunchType type, {
    FaceLocation? at,
  }) async {
    final c = _client;
    if (c == null) throw const FaceCheckError('You are not signed in. Sign in and try again.');
    try {
      final punch = await FaceRepository(c).punch(
        verificationId: verificationId,
        type: type,
        latitude: at?.latitude,
        longitude: at?.longitude,
        accuracyM: at?.accuracyM,
      );
      unawaited(refresh(force: true));
      // The home screen's own day figures read the same punches.
      unawaited(AppState.I.loadMyAttendance(force: true).catchError((_) {}));
      return punch;
    } on FaceCheckError {
      rethrow;
    } on PostgrestException catch (e) {
      throw FaceCheckError(plainRefusal(_words(e)));
    } catch (e) {
      debugPrint('face_punch failed: $e');
      throw const FaceCheckError(
        'No signal, so the punch may not have been recorded. Check your '
        'connection and look at My attendance before trying again.',
      );
    }
  }

  /// Saves a look (glasses on, say) on the approved face, on the strength of
  /// the match [matchId] from moments ago. Null when saved, or why not.
  Future<String?> addLook(String matchId, FaceAttempt attempt) async {
    final c = _client;
    final status = _status;
    if (c == null || status == null) return 'You are not signed in. Sign in and try again.';
    final descriptor = attempt.descriptor;
    if (descriptor == null) {
      return 'The photo could not be read. Try again in better light.';
    }
    try {
      String? path;
      final local = attempt.imagePath;
      if (local != null && status.staffId != null && AppState.I.liveSchoolId != null) {
        path = _selfiePath(status);
        await FaceRepository(c).uploadFile(path, local);
      }
      await FaceRepository(c).addLook(
        verificationId: matchId,
        descriptor: descriptor,
        selfiePath: path,
        quality: attempt.quality,
      );
      unawaited(refresh(force: true));
      return null;
    } on PostgrestException catch (e) {
      return _words(e);
    } on FaceCheckError catch (e) {
      return e.message;
    } catch (e) {
      debugPrint('add_face_look failed: $e');
      return 'No signal. Check your connection and try again.';
    }
  }

  /// The person's own "remove my face". Null when done, or why not.
  Future<String?> withdraw() async {
    final c = _client;
    if (c == null) return 'You are not signed in. Sign in and try again.';
    try {
      await FaceRepository(c).withdraw(reason: 'Withdrawn by the staff member in the app');
      await refresh(force: true);
      return null;
    } on PostgrestException catch (e) {
      return _words(e);
    } catch (e) {
      debugPrint('withdraw_face_consent failed: $e');
      return 'No signal. Check your connection and try again.';
    }
  }

  /* ─────────────────────────────── plumbing ─────────────────────────────── */

  String _selfiePath(FaceStatus status) {
    final school = AppState.I.liveSchoolId;
    final staff = status.staffId;
    if (school == null || staff == null) {
      throw const FaceCheckError('Your school has not finished loading. Go back and try again.');
    }
    return FaceRepository.selfiePathFor(schoolId: school, staffId: staff);
  }

  /// A value minted once on this phone and kept, sent as `p_device_hash` so
  /// the office can tell one handset from another. Not a platform identifier:
  /// equality is all the server needs, and a random value gives exactly that.
  static String? _device;
  static const _deviceKey = 'face_device_id';

  static Future<String?> _deviceId() async {
    if (_device != null) return _device;
    try {
      final prefs = await SharedPreferences.getInstance();
      var id = prefs.getString(_deviceKey);
      if (id == null || id.isEmpty) {
        id = const Uuid().v4();
        await prefs.setString(_deviceKey, id);
      }
      return _device = id;
    } catch (_) {
      return null;
    }
  }

  /// The server's message, which 0646 writes for the person. Falls back to a
  /// sentence when it is empty or obviously internal.
  static String _words(PostgrestException e) {
    if (e.code == 'PGRST202') {
      return 'Face attendance is not ready on the server yet. Ask the school office.';
    }
    final m = e.message.trim();
    if (m.isEmpty) return 'That did not work. Try again.';
    return m;
  }
}
