import 'dart:convert';
import 'dart:io' show Directory, File, HttpClient, HttpStatus, Platform;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:in_app_update/in_app_update.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart' show supabaseUrl;
import 'theme.dart';
import 'widgets.dart';

/// A newer build, as `latest.json` in the `app-releases` bucket describes it.
///
/// `scripts/release-android.mjs` writes that file after it has uploaded the
/// APK, so a manifest never points at a file that is not there yet.
class UpdateRelease {
  const UpdateRelease({
    required this.versionCode,
    required this.versionName,
    required this.apk,
    this.notes = '',
    this.required = false,
  });

  /// Android's version code: the `+N` of pubspec's `version:`. The only thing
  /// compared, because Android refuses to install a lower one anyway.
  final int versionCode;
  final String versionName;
  final Uri apk;
  final String notes;

  /// A release the school cannot keep working without. It has no "Later".
  final bool required;

  /// Null for anything that is not a usable manifest, so a half-written or
  /// hand-edited file is ignored rather than offered.
  static UpdateRelease? fromJson(Object? json, {required Uri base}) {
    if (json is! Map) return null;
    final code = json['versionCode'];
    final apk = json['apk'];
    if (code is! int || code <= 0 || apk is! String || apk.isEmpty) {
      return null;
    }
    final name = json['versionName'];
    final notes = json['notes'];
    return UpdateRelease(
      versionCode: code,
      versionName: name is String && name.isNotEmpty ? name : '$code',
      // Relative to the manifest, so the file names live in one place.
      apk: base.resolve(apk),
      notes: notes is String ? notes.trim() : '',
      required: json['required'] == true,
    );
  }

  bool isNewerThan(int installed) => versionCode > installed;
}

/// Updates, for every way the app reaches a phone.
///
/// Sits above the whole Navigator (MaterialApp.builder), so it holds on every
/// screen, the splash and the sign-in form included, before anybody has
/// signed in. It asks on launch and again every time the app comes back to
/// the foreground, because a phone that is never cold-started would otherwise
/// never be asked.
///
/// - **Installed from Google Play:** Play's own "immediate" update. If that is
///   backed out of, or Play will not offer it, a blocking screen stays up.
/// - **Installed from an APK file:** the school's own release, published by
///   `scripts/release-android.mjs` to the public `app-releases` bucket of the
///   Supabase project this build talks to. The app offers it, downloads it
///   and hands it to Android's installer, which asks the person to confirm:
///   Android never lets an app install anything silently.
///
/// Both fail open. No answer from Play, no release published, no signal, an
/// iPhone: the app simply works. A gate that failed closed would lock out
/// every family the moment a server could not be reached.
class AppUpdateGate extends StatefulWidget {
  const AppUpdateGate({super.key, required this.child});
  final Widget child;

  @override
  State<AppUpdateGate> createState() => _AppUpdateGateState();
}

/// `MainActivity.kt`: the install permission, its settings page, and the
/// hand-over to the package installer.
const _installer = MethodChannel('schooldemo/app_installer');

const _playStore = 'com.android.vending';

class _AppUpdateGateState extends State<AppUpdateGate>
    with WidgetsBindingObserver {
  // ── Play ──
  bool _required = false;
  bool _immediateAllowed = false;
  bool _prompting = false;
  String? _packageName;

  // ── the school's own release ──
  UpdateRelease? _offer;
  bool _later = false;
  double? _progress;
  bool _needsPermission = false;
  String? _error;

  bool _checking = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) => _check());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    // Back from "Install unknown apps": carry on with the update they asked
    // for, if the switch is now on.
    if (_needsPermission) {
      _resumeAfterPermission();
      return;
    }
    _check();
  }

  /// Set at build time with `--dart-define=NO_UPDATE_PROMPT=true` for a test
  /// build signed with the debug key: the published release is signed with a
  /// different key, so Android refuses to install it over such a build and the
  /// prompt could only ever end in "App not installed". Off by default, so a
  /// real release always checks.
  static const _promptOff = bool.fromEnvironment('NO_UPDATE_PROMPT');

  Future<void> _check() async {
    if (_promptOff) return;
    if (!Platform.isAndroid || _checking || _prompting || _progress != null) {
      return;
    }
    _checking = true;
    try {
      final pkg = await PackageInfo.fromPlatform();
      if (pkg.installerStore == _playStore) {
        await _checkPlay();
      } else {
        await _checkOwnRelease(int.tryParse(pkg.buildNumber) ?? 0);
      }
    } catch (e) {
      debugPrint('[update] check failed: $e');
    } finally {
      _checking = false;
    }
  }

  // ─────────────────────────────── Play ───────────────────────────────

  Future<void> _checkPlay() async {
    try {
      final info = await InAppUpdate.checkForUpdate();
      if (!mounted) return;
      final availability = info.updateAvailability;
      final pending = availability == UpdateAvailability.updateAvailable ||
          availability ==
              UpdateAvailability.developerTriggeredUpdateInProgress;

      if (!pending) {
        if (availability == UpdateAvailability.updateNotAvailable &&
            _required) {
          setState(() => _required = false);
        }
        return;
      }

      final firstSighting = !_required;
      setState(() {
        _required = true;
        _packageName = info.packageName;
        _immediateAllowed = info.immediateUpdateAllowed ||
            availability ==
                UpdateAvailability.developerTriggeredUpdateInProgress;
      });
      // Play's screen opens by itself only the first time. Coming back from a
      // cancelled update also fires `resumed`, and re-opening Play on every
      // one of those would trap the phone in a loop. After that, our screen
      // and its button do the asking.
      if (firstSighting && _immediateAllowed) await _startImmediate();
    } catch (e) {
      // No Play services, or offline: let them in.
      debugPrint('[update] Play update check failed: $e');
    }
  }

  Future<void> _startImmediate() async {
    if (_prompting) return;
    _prompting = true;
    try {
      // On success Play installs and restarts the app, so this rarely returns
      // success. Anything else leaves the blocking screen in place.
      final result = await InAppUpdate.performImmediateUpdate();
      debugPrint('[update] immediate update: $result');
    } catch (e) {
      debugPrint('[update] immediate update failed: $e');
      await _openStore();
    } finally {
      _prompting = false;
    }
  }

  /// The Play Store listing, for when the in-app flow is not on offer.
  Future<void> _openStore() async {
    final id = _packageName ?? 'com.visionbitz.schoolerp';
    final market = Uri.parse('market://details?id=$id');
    final web = Uri.parse('https://play.google.com/store/apps/details?id=$id');
    try {
      if (await launchUrl(market, mode: LaunchMode.externalApplication)) {
        return;
      }
    } catch (_) {}
    await launchUrl(web, mode: LaunchMode.externalApplication);
  }

  void _onPlayUpdatePressed() {
    if (_immediateAllowed) {
      _startImmediate();
    } else {
      _openStore();
    }
  }

  // ───────────────────────── the school's own release ─────────────────────────

  /// The manifest, past any cache: a phone asking a minute after a release
  /// must see it.
  static Uri get _manifest => Uri.parse(
      '$supabaseUrl/storage/v1/object/public/app-releases/android/latest.json'
      '?t=${DateTime.now().millisecondsSinceEpoch}');

  Future<void> _checkOwnRelease(int installed) async {
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 10);
    try {
      final manifest = _manifest;
      final res = await (await client.getUrl(manifest))
          .close()
          .timeout(const Duration(seconds: 15));
      // Nothing published yet (404) is the normal answer, not a failure.
      if (res.statusCode != HttpStatus.ok) {
        await res.drain<void>();
        return;
      }
      final body = await res
          .transform(utf8.decoder)
          .join()
          .timeout(const Duration(seconds: 15));
      final release = UpdateRelease.fromJson(jsonDecode(body), base: manifest);
      if (!mounted) return;
      final offer =
          release != null && release.isNewerThan(installed) ? release : null;
      if (offer?.versionCode != _offer?.versionCode) {
        setState(() {
          _offer = offer;
          _error = null;
        });
      }
    } catch (e) {
      debugPrint('[update] release check failed: $e');
    } finally {
      client.close(force: true);
    }
  }

  Future<void> _update() async {
    final offer = _offer;
    if (offer == null || _progress != null) return;
    setState(() => _error = null);
    try {
      final allowed = await _installer.invokeMethod<bool>('canInstall') ?? true;
      if (!allowed) {
        setState(() => _needsPermission = true);
        await _installer.invokeMethod<void>('openInstallSettings');
        return;
      }
    } on PlatformException catch (e) {
      debugPrint('[update] permission check failed: $e');
    }
    await _downloadAndInstall(offer);
  }

  Future<void> _resumeAfterPermission() async {
    bool allowed = false;
    try {
      allowed = await _installer.invokeMethod<bool>('canInstall') ?? false;
    } on PlatformException catch (_) {}
    if (!mounted) return;
    setState(() => _needsPermission = false);
    final offer = _offer;
    if (allowed && offer != null) await _downloadAndInstall(offer);
  }

  Future<void> _downloadAndInstall(UpdateRelease offer) async {
    setState(() => _progress = 0);
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 15);
    try {
      // The app's own cache folder, which `res/xml/update_paths.xml` shares
      // with the installer. Earlier downloads go first.
      final dir =
          Directory('${(await getTemporaryDirectory()).path}/updates');
      if (dir.existsSync()) dir.deleteSync(recursive: true);
      dir.createSync(recursive: true);
      final file = File('${dir.path}/update-${offer.versionCode}.apk');

      final res = await (await client.getUrl(offer.apk)).close();
      if (res.statusCode != HttpStatus.ok) {
        await res.drain<void>();
        throw StateError('HTTP ${res.statusCode}');
      }
      final total = res.contentLength;
      var received = 0;
      var shown = 0;
      final sink = file.openWrite();
      try {
        await for (final chunk in res) {
          sink.add(chunk);
          received += chunk.length;
          // A repaint per whole percent, not per network packet.
          final pct = total > 0 ? received * 100 ~/ total : 0;
          if (pct != shown && mounted) {
            shown = pct;
            setState(() => _progress = pct / 100);
          }
        }
      } finally {
        await sink.close();
      }
      if (total > 0 && received != total) {
        throw StateError('got $received of $total bytes');
      }
      if (!mounted) return;
      setState(() => _progress = null);
      // Android's own "Do you want to install this update?" comes up now. If
      // it is confirmed, the app is replaced and restarted; if not, the offer
      // is still here.
      await _installer.invokeMethod<void>('install', {'path': file.path});
    } catch (e) {
      debugPrint('[update] download failed: $e');
      if (mounted) {
        setState(() {
          _progress = null;
          _error = 'The download did not finish. Check the connection and '
              'try again.';
        });
      }
    } finally {
      client.close(force: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final offer = _offer;
    return Stack(
      children: [
        widget.child,
        if (_required)
          _UpdateRequiredScreen(onUpdate: _onPlayUpdatePressed)
        else if (offer != null && (offer.required || !_later))
          _UpdateOffer(
            release: offer,
            progress: _progress,
            needsPermission: _needsPermission,
            error: _error,
            onUpdate: _update,
            onLater: offer.required ? null : () => setState(() => _later = true),
          ),
      ],
    );
  }
}

/// "Update available", over whatever screen is open. "Later" puts it away
/// until the app is next opened from cold.
class _UpdateOffer extends StatelessWidget {
  const _UpdateOffer({
    required this.release,
    required this.progress,
    required this.needsPermission,
    required this.error,
    required this.onUpdate,
    required this.onLater,
  });

  final UpdateRelease release;
  final double? progress;
  final bool needsPermission;
  final String? error;
  final VoidCallback onUpdate;
  final VoidCallback? onLater;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final downloading = progress != null;
    return Positioned.fill(
      child: Material(
        color: Colors.black54,
        child: SafeArea(
          child: Align(
            alignment: Alignment.bottomCenter,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Container(
                constraints: const BoxConstraints(maxWidth: 480),
                padding: const EdgeInsets.fromLTRB(20, 20, 20, 16),
                decoration: BoxDecoration(
                  color: c.card,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(children: [
                      Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: c.toneBg[Tone.brand],
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Icon(Icons.system_update,
                            size: 22, color: c.tone[Tone.brand]),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                                release.required
                                    ? 'Update required'
                                    : 'Update available',
                                style: TextStyle(
                                    fontSize: 16.5,
                                    fontWeight: FontWeight.w700,
                                    color: c.ink)),
                            const SizedBox(height: 2),
                            Text('Version ${release.versionName}',
                                style:
                                    TextStyle(fontSize: 12.5, color: c.muted)),
                          ],
                        ),
                      ),
                    ]),
                    const SizedBox(height: 12),
                    Text(
                      release.notes.isNotEmpty
                          ? release.notes
                          : 'A new version of the app is ready. It installs '
                              'over this one, and you stay signed in.',
                      style: TextStyle(
                          fontSize: 13.5, height: 1.45, color: c.ink),
                    ),
                    if (needsPermission) ...[
                      const SizedBox(height: 10),
                      Text(
                        'Turn on "Allow from this source" for this app, then '
                        'come back. The update carries on by itself.',
                        style: TextStyle(
                            fontSize: 12.5,
                            height: 1.45,
                            color: c.tone[Tone.warning]),
                      ),
                    ],
                    if (error != null) ...[
                      const SizedBox(height: 10),
                      Text(error!,
                          style: TextStyle(
                              fontSize: 12.5,
                              height: 1.45,
                              color: c.tone[Tone.destructive])),
                    ],
                    if (downloading) ...[
                      const SizedBox(height: 14),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(99),
                        child: LinearProgressIndicator(
                          value: progress == 0 ? null : progress,
                          minHeight: 6,
                          color: c.tone[Tone.brand],
                          backgroundColor: c.toneBg[Tone.brand],
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                          'Downloading… ${((progress ?? 0) * 100).round()}%',
                          style: TextStyle(fontSize: 12, color: c.muted)),
                    ],
                    const SizedBox(height: 16),
                    Row(children: [
                      if (onLater != null) ...[
                        Expanded(
                          child: BrandButton('Later',
                              ghost: true,
                              onTap: downloading ? null : onLater),
                        ),
                        const SizedBox(width: 10),
                      ],
                      Expanded(
                        child: BrandButton(
                            downloading ? 'Downloading…' : 'Update now',
                            icon: Icons.download,
                            onTap: downloading ? null : onUpdate),
                      ),
                    ]),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _UpdateRequiredScreen extends StatelessWidget {
  const _UpdateRequiredScreen({required this.onUpdate});
  final VoidCallback onUpdate;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Positioned.fill(
      child: Material(
        color: c.page,
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 28),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Icon(Icons.system_update, size: 64,
                    color: c.tone[Tone.brand]),
                const SizedBox(height: 20),
                Text(
                  'Update required',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      color: c.ink),
                ),
                const SizedBox(height: 10),
                Text(
                  'A new version of School ERP is available. Please update '
                  'from the Play Store to keep using the app.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 14, height: 1.45, color: c.muted),
                ),
                const SizedBox(height: 28),
                BrandButton('Update now',
                    icon: Icons.download, onTap: onUpdate),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
