import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:in_app_update/in_app_update.dart';
import 'package:url_launcher/url_launcher.dart';

import 'theme.dart';
import 'widgets.dart';

/// Forced update from the Play Store.
///
/// Sits above the whole Navigator (MaterialApp.builder), so it holds on every
/// screen, the splash and the sign-in form included, before anybody has
/// signed in. It asks Play on launch and again every time the app comes back
/// to the foreground, because a phone that is never cold-started would
/// otherwise never be asked.
///
/// When Play says a newer build exists, Play's own full-screen "immediate"
/// update is started. If that is backed out of, or Play will not offer it,
/// this screen stays up with no way past it except updating.
///
/// It fails open. Play answers only for an install that came from Play, so a
/// debug build, a sideloaded APK, an iPhone, or a phone with no signal gets
/// no answer, and then the app simply works. A gate that failed closed would
/// lock out every family the moment Play could not be reached.
class AppUpdateGate extends StatefulWidget {
  const AppUpdateGate({super.key, required this.child});
  final Widget child;

  @override
  State<AppUpdateGate> createState() => _AppUpdateGateState();
}

class _AppUpdateGateState extends State<AppUpdateGate>
    with WidgetsBindingObserver {
  bool _required = false;
  bool _immediateAllowed = false;
  bool _checking = false;
  bool _prompting = false;
  String? _packageName;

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
    if (state == AppLifecycleState.resumed) _check();
  }

  Future<void> _check() async {
    if (!Platform.isAndroid || _checking || _prompting) return;
    _checking = true;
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
      // Not installed from Play, no Play services, or offline: let them in.
      debugPrint('[update] Play update check failed: $e');
    } finally {
      _checking = false;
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
    final id = _packageName ?? 'com.eduorbiq.schoolradar_mobile';
    final market = Uri.parse('market://details?id=$id');
    final web = Uri.parse('https://play.google.com/store/apps/details?id=$id');
    try {
      if (await launchUrl(market, mode: LaunchMode.externalApplication)) {
        return;
      }
    } catch (_) {}
    await launchUrl(web, mode: LaunchMode.externalApplication);
  }

  void _onUpdatePressed() {
    if (_immediateAllowed) {
      _startImmediate();
    } else {
      _openStore();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        widget.child,
        if (_required) _UpdateRequiredScreen(onUpdate: _onUpdatePressed),
      ],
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
                  'A new version of SchoolRadar is available. Please update '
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
