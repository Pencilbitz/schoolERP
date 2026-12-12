import 'dart:async';

import 'package:geolocator/geolocator.dart';

import 'face_status.dart';

/// Where the phone is, for a school that checks its campus on every punch.
///
/// Asked only when `my_face_status().location_required` is true — a school
/// that has not drawn a campus point never sees a location prompt from this
/// feature. The server measures the distance (`face_punch`, 0646 §15); the
/// phone only reports where it is and how sure it is.
class FaceLocation {
  const FaceLocation({
    required this.latitude,
    required this.longitude,
    this.accuracyM,
  });

  final double latitude;
  final double longitude;
  final double? accuracyM;

  /// A fresh fix, or a [FaceCheckError] saying what to do about it.
  ///
  /// Asked BEFORE the camera, so a phone with location switched off finds
  /// out before anybody has lined their face up — not after.
  static Future<FaceLocation> current() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw const FaceCheckError(
        'Your school checks that you are on campus when you punch. Turn on '
        'location on this phone and try again.',
      );
    }

    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.deniedForever) {
      throw const FaceCheckError(
        'Your school checks that you are on campus when you punch, and '
        'location is turned off for this app. Allow it in the phone\'s '
        'settings, then try again.',
        openSettings: true,
      );
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.unableToDetermine) {
      throw const FaceCheckError(
        'Your school checks that you are on campus when you punch. Allow '
        'location when the phone asks, then try again.',
      );
    }

    try {
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 20),
        ),
      );
      return FaceLocation._from(position);
    } on TimeoutException {
      // A fix from the last two minutes is still where this person is; an
      // older one could be home. Older than that is "cannot tell".
      final last = await Geolocator.getLastKnownPosition();
      if (last != null &&
          DateTime.now().difference(last.timestamp) < const Duration(minutes: 2)) {
        return FaceLocation._from(last);
      }
      throw const FaceCheckError(
        'Your location could not be found. Step outside or near a window and '
        'try again.',
      );
    } catch (_) {
      throw const FaceCheckError(
        'Your location could not be found. Check that location is on and try '
        'again.',
      );
    }
  }

  factory FaceLocation._from(Position p) => FaceLocation(
        latitude: p.latitude,
        longitude: p.longitude,
        accuracyM: p.accuracy > 0 ? p.accuracy : null,
      );

  static Future<bool> openSettings() => Geolocator.openAppSettings();
}
