import 'dart:io';
import 'dart:typed_data';

import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import 'face_check.dart';
import 'face_status.dart';

/// The face calls, exactly as migration 0646 declares them.
///
/// Every write is a security-definer function: no face table has an insert
/// policy, `submit_face_enrolment` exists so consent cannot be skipped, and
/// `verify_face` exists so a handset cannot write itself a match. This class is
/// a convenience, not a control.
///
/// Parameter names are the contract. PostgREST resolves a function by the
/// names it is called with, so one name the server does not declare (the
/// CRM's `p_captured_at`, say) is "function not found", not an ignored extra.
class FaceRepository {
  const FaceRepository(this._client);

  final SupabaseClient _client;

  static const _uuid = Uuid();

  /// 0174's private bucket. 0646 §7 lets a person insert into their own
  /// folder, `<school>/<staff>/…`, and nothing else; reading stays with the
  /// office.
  static const String bucket = 'face-captures';

  /// Where a photograph for this person will be stored, decided before the
  /// upload so the check and the upload can run side by side.
  static String selfiePathFor({required String schoolId, required String staffId}) =>
      '$schoolId/$staffId/${_uuid.v4()}.jpg';

  Future<void> uploadFile(String path, String localPath) async {
    final file = File(localPath);
    if (!await file.exists()) {
      throw const FaceCheckError('The photo was lost before it could be sent. Take it again.');
    }
    await uploadBytes(path, await file.readAsBytes());
  }

  Future<void> uploadBytes(String path, Uint8List bytes) async {
    await _client.storage.from(bucket).uploadBinary(
          path,
          bytes,
          fileOptions: const FileOptions(contentType: 'image/jpeg'),
        );
  }

  /// `my_face_status()`. Null when the server has no school in context.
  Future<FaceStatus?> status() async {
    final result = await _client.rpc<dynamic>('my_face_status');
    if (result is! Map) return null;
    return FaceStatus.fromMap(result.cast<String, dynamic>());
  }

  /// Three poses in one call. One call rather than three, so closing the app
  /// between poses cannot leave a half-registration that looks submitted.
  /// Returns the new enrolment's id (the function returns the row).
  Future<String?> submitEnrolment({
    required String consentVersion,
    required List<FaceCapture> captures,
    String model = FaceModel.version,
  }) async {
    final result = await _client.rpc<dynamic>(
      'submit_face_enrolment',
      params: <String, dynamic>{
        'p_consent_version': consentVersion,
        'p_model': model,
        'p_samples': [for (final c in captures) c.toJson()],
      },
    );
    if (result is Map) return result['id']?.toString();
    if (result is List && result.isNotEmpty && result.first is Map) {
      return (result.first as Map)['id']?.toString();
    }
    return null;
  }

  /// The live check. Never receives a score or a threshold.
  Future<FaceVerification> verify({
    required List<double>? descriptor,
    String model = FaceModel.version,
    String? selfiePath,
    bool? livenessPassed,
    int? facesFound,
    double? latitude,
    double? longitude,
    double? accuracyM,
    String? deviceHash,
    String? deviceLabel,
  }) async {
    final result = await _client.rpc<dynamic>(
      'verify_face',
      params: <String, dynamic>{
        'p_descriptor': descriptor,
        'p_model': model,
        'p_selfie_path': selfiePath,
        'p_liveness_passed': livenessPassed,
        'p_faces_found': facesFound,
        'p_latitude': latitude,
        'p_longitude': longitude,
        'p_accuracy_m': accuracyM,
        'p_device_hash': deviceHash,
        'p_device_label': deviceLabel,
        'p_surface': 'handset',
      },
    );
    if (result is! Map) {
      throw const FaceCheckError('The face check did not answer. Try again.');
    }
    return FaceVerification.fromMap(result.cast<String, dynamic>());
  }

  /// Spends one successful check on one punch, within 120 seconds of it.
  Future<FacePunch> punch({
    required String verificationId,
    required FacePunchType type,
    double? latitude,
    double? longitude,
    double? accuracyM,
  }) async {
    final result = await _client.rpc<dynamic>(
      'face_punch',
      params: <String, dynamic>{
        'p_verification': verificationId,
        'p_punch_type': type.wire,
        'p_latitude': latitude,
        'p_longitude': longitude,
        'p_accuracy_m': accuracyM,
        'p_surface': 'handset',
      },
    );
    if (result is! Map) {
      throw const FaceCheckError('The punch did not answer. Check My attendance before trying again.');
    }
    return FacePunch.fromMap(result.cast<String, dynamic>());
  }

  /// A look (glasses, say) on the approved face, on the strength of the match
  /// [verificationId] from the last three minutes. Returns how many looks are
  /// now on file.
  Future<int> addLook({
    required String verificationId,
    required List<double> descriptor,
    String model = FaceModel.version,
    String? selfiePath,
    double? quality,
  }) async {
    final result = await _client.rpc<dynamic>(
      'add_face_look',
      params: <String, dynamic>{
        'p_verification': verificationId,
        'p_descriptor': descriptor,
        'p_model': model,
        'p_selfie_path': selfiePath,
        'p_quality': quality,
      },
    );
    if (result is Map) return (result['looks'] as num?)?.toInt() ?? 1;
    return 1;
  }

  /// The person withdrawing their own consent. The readings are deleted at
  /// once (0646 §13); the photographs go with the school's purge.
  Future<int> withdraw({String? reason}) async {
    final result = await _client.rpc<dynamic>(
      'withdraw_face_consent',
      params: <String, dynamic>{'p_staff': null, 'p_reason': reason},
    );
    return (result as num?)?.toInt() ?? 0;
  }
}
