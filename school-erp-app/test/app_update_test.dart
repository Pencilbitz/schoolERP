import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/app_update.dart';

/// `latest.json` is written by `scripts/release-android.mjs` and read by every
/// installed copy. What these guard is that the app offers an update only for
/// a manifest it can act on, and only when the build really is newer.
void main() {
  final manifest = Uri.parse(
      'https://example.supabase.co/storage/v1/object/public/app-releases/android/latest.json?t=1');

  test('a full manifest is read, and the APK is found beside it', () {
    final r = UpdateRelease.fromJson({
      'versionCode': 9,
      'versionName': '1.0.8',
      'apk': 'app-release.apk?v=9',
      'notes': '  Faster sign-in.  ',
      'required': true,
    }, base: manifest)!;

    expect(r.versionCode, 9);
    expect(r.versionName, '1.0.8');
    expect(r.notes, 'Faster sign-in.');
    expect(r.required, isTrue);
    expect(r.apk.toString(),
        'https://example.supabase.co/storage/v1/object/public/app-releases/android/app-release.apk?v=9');
  });

  test('only a higher version code is an update', () {
    final r = UpdateRelease.fromJson(
        {'versionCode': 8, 'apk': 'app-release.apk'}, base: manifest)!;
    expect(r.isNewerThan(7), isTrue);
    expect(r.isNewerThan(8), isFalse);
    expect(r.isNewerThan(9), isFalse);
    // Optional fields have plain defaults.
    expect(r.versionName, '8');
    expect(r.notes, '');
    expect(r.required, isFalse);
  });

  test('anything unusable is ignored rather than offered', () {
    for (final bad in <Object?>[
      null,
      'not json',
      <String, Object?>{},
      {'versionCode': '9', 'apk': 'a.apk'},
      {'versionCode': 0, 'apk': 'a.apk'},
      {'versionCode': 9},
      {'versionCode': 9, 'apk': ''},
    ]) {
      expect(UpdateRelease.fromJson(bad, base: manifest), isNull, reason: '$bad');
    }
  });
}
