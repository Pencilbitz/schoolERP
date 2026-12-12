import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter/widgets.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app_state.dart';

/// Where a crash on a parent's phone gets written down — 0604.
///
/// ── The gap this closes ────────────────────────────────────────────────────
/// The web app has had an error log since 0345: five boundaries and ~1,100
/// server actions report into `app_errors`, read at /master/monitoring. This
/// app had nothing. No `FlutterError.onError`, no zone handler, no crash
/// reporter. A failure here produced a grey screen or a silent close, and the
/// only trace was a line in a logcat buffer on a device nobody will ever hold
/// again. "It closed itself" was the entire bug report, and it was
/// unanswerable.
///
/// ── Why this writes to the SAME table as the web ───────────────────────────
/// Because the question is the same question, and it is a cross-platform one:
/// "the fee screen is broken" needs answering across the web and the app at
/// once, and a separate mobile log would mean reading two lists and joining
/// them by eye. `source = 'mobile'` is the only thing 0604 had to add.
///
/// GlitchTip runs alongside this (see `main.dart`) and does the part this
/// cannot: it symbolicates an obfuscated release stack. This reporter does the
/// part GlitchTip cannot — it lands the row with the school and the role
/// stamped by the database from the session, so the console's "which schools
/// are affected" count covers phones too.
///
/// ── Three rules it must never break ────────────────────────────────────────
/// 1. It must never throw. It runs inside the error handler, and a reporter
///    that fails turns one crash into a loop of them.
/// 2. It must survive having no network. A crash is very often a crash on a
///    bus with one bar of signal, and that report has to still arrive. Hence
///    the queue in `shared_preferences`, flushed at launch and on resume.
/// 3. It must not flood. A widget that throws in `build` throws on every
///    frame, which is sixty reports a second, every one of them a round trip
///    on a phone's battery.
class ErrorReporter {
  ErrorReporter._();

  static final ErrorReporter I = ErrorReporter._();

  /// Reports that could not be sent yet. Versioned in the key: the shape below
  /// is stored on a real device, so a future change has to be able to tell an
  /// old payload from a new one rather than crash reading it.
  static const _queueKey = 'app_error_queue_v1';

  /// A full queue drops its OLDEST entry.
  ///
  /// The newest report is the one worth keeping: it is the one the user just
  /// met, and 40 of them is already far more than anybody will read. An
  /// unbounded queue on a device that has been offline for a week is a slow
  /// corruption of the preferences file.
  static const _queueCap = 40;

  /// The database folds a repeat of the same signature within two minutes into
  /// `repeat_count`. Matching that window here means a build loop costs one
  /// request rather than one per frame, and the fold still happens — it just
  /// happens before the radio wakes up instead of after.
  static const _foldWindow = Duration(minutes: 2);

  final RouteWatcher routes = RouteWatcher();

  String _appVersion = 'unknown';
  final Map<String, DateTime> _lastSent = {};
  bool _flushing = false;
  AppLifecycleListener? _lifecycle;

  /// Read the build number and drain anything a previous run could not send.
  ///
  /// Safe to call before Supabase is ready; the flush simply finds no client
  /// and leaves the queue where it is for the next attempt.
  Future<void> init() async {
    try {
      final info = await PackageInfo.fromPlatform();
      _appVersion = '${info.version}+${info.buildNumber}';
    } catch (e) {
      debugPrint('[errors] could not read the package version: $e');
    }

    /*
     * Its OWN lifecycle listener, rather than a line inside
     * `AppState.startLifecycleWatch`.
     *
     * Two reasons. That callback opens with `if (_signed.isEmpty) return`, and
     * a phone with no account signed in is exactly the phone whose crash on the
     * login screen is still worth having — the flush would have been skipped in
     * the one case it matters most. And `app_state.dart` would then have to
     * import this file while this file imports it, which Dart permits but which
     * puts the reporter inside the cycle it is meant to be able to observe.
     */
    _lifecycle ??= AppLifecycleListener(onResume: () => unawaited(flush()));

    await flush();
  }

  /// Record one failure. Never throws, never rethrows, and never awaits
  /// anything the caller depends on.
  ///
  /// [boundary] is which handler caught it — 'flutter', 'platform', or a
  /// screen's own name. The console reads it out of `context`, the same way it
  /// reads the web's five boundary names.
  Future<void> report(
    Object error,
    StackTrace? stack, {
    String boundary = 'unknown',
    String? route,
    Map<String, dynamic>? extra,
  }) async {
    try {
      final message = _mask(_describe(error));
      if (message.isEmpty) return;

      final where = route ?? routes.current;
      final signature = '$where $message';

      // Rule 3. See `_foldWindow`.
      final last = _lastSent[signature];
      final now = DateTime.now();
      if (last != null && now.difference(last) < _foldWindow) return;
      _lastSent[signature] = now;
      if (_lastSent.length > 64) {
        // Keep the map from becoming its own leak during a long loop.
        final cutoff = now.subtract(_foldWindow);
        _lastSent.removeWhere((_, seen) => seen.isBefore(cutoff));
      }

      final payload = <String, dynamic>{
        'p_source': 'mobile',
        'p_message': message,
        // Prefixed so a mobile failure never groups with the web page of the
        // same name. They are different code and usually different bugs, and
        // `app_error_signature` groups on the route.
        'p_route': 'app:$where',
        'p_url': null,
        'p_digest': null,
        'p_stack': _mask(stack?.toString() ?? ''),
        'p_context': <String, dynamic>{
          'boundary': boundary,
          'platform': Platform.operatingSystem,
          'app_version': _appVersion,
          'os': Platform.operatingSystemVersion,
          ...?extra,
        },
        // There is no browser here, so this column carries what a user agent
        // carries: the build and the device's OS. It is the first thing read
        // when one version crashes and the one before it did not.
        'p_user_agent': 'SchoolRadar/$_appVersion '
            '(${Platform.operatingSystem} ${Platform.operatingSystemVersion})',
        'p_ip': null,
      };

      if (!await _send(payload)) await _enqueue(payload);
    } catch (e) {
      // Rule 1. Nothing above is allowed to reach the caller.
      debugPrint('[errors] the reporter itself failed: $e');
    }
  }

  /// One attempt. `true` when the row is written, `false` when it should wait.
  Future<bool> _send(Map<String, dynamic> payload) async {
    final client = AppState.I.client;
    // Not an error: the app opens before Supabase finishes recovering the
    // session, and a crash in that window is one of the ones worth having.
    // It goes to the queue and leaves with the next flush.
    if (client == null) return false;

    try {
      await client.rpc('record_app_error', params: payload);
      return true;
    } catch (e) {
      debugPrint('[errors] record_app_error did not land: $e');
      return false;
    }
  }

  Future<void> _enqueue(Map<String, dynamic> payload) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final queue = prefs.getStringList(_queueKey) ?? <String>[];
      queue.add(jsonEncode(payload));
      while (queue.length > _queueCap) {
        queue.removeAt(0);
      }
      await prefs.setStringList(_queueKey, queue);
    } catch (e) {
      debugPrint('[errors] could not queue the report: $e');
    }
  }

  /// Send everything waiting, oldest first.
  ///
  /// Stops at the first failure and puts the rest back. Draining past a failure
  /// would mean a phone with no signal burning through forty requests to
  /// discover it forty times — and the order matters, because `repeat_count`
  /// folds by recency.
  Future<void> flush() async {
    if (_flushing) return;
    _flushing = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      final queue = prefs.getStringList(_queueKey) ?? <String>[];
      if (queue.isEmpty) return;

      final remaining = <String>[];
      var stopped = false;

      for (final entry in queue) {
        if (stopped) {
          remaining.add(entry);
          continue;
        }
        try {
          final payload = (jsonDecode(entry) as Map).cast<String, dynamic>();
          if (await _send(payload)) continue;
          stopped = true;
          remaining.add(entry);
        } catch (e) {
          // A payload this build cannot read is dropped rather than kept for
          // ever — it was written by an older version of this file.
          debugPrint('[errors] discarding an unreadable queued report: $e');
        }
      }

      await prefs.setStringList(_queueKey, remaining);
    } catch (e) {
      debugPrint('[errors] flush failed: $e');
    } finally {
      _flushing = false;
    }
  }

  static String _describe(Object error) {
    final text = error is FlutterError ? error.message : error.toString();
    final trimmed = text.trim();
    return trimmed.length > 2000 ? trimmed.substring(0, 2000) : trimmed;
  }

  /// The same two identifiers the web reporter masks, for the same reason: an
  /// email address and a mobile number are a family's login somewhere else
  /// too. A child's NAME is left alone — it is not reversible into anything,
  /// and it is usually the part that makes the error diagnosable.
  static String _mask(String value) => value
      .replaceAll(
        RegExp(r"[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+"),
        '<email>',
      )
      .replaceAll(RegExp(r'(?:\+?91[-\s]?)?\b[6-9]\d{9}\b'), '<phone>');
}

/// Which screen the user is on, for the `route` a report groups by.
///
/// There are no URLs in an app, and without this every mobile report would
/// group under one route and the console's list — which is sorted by occurrence
/// to decide what gets fixed — would be a single useless row. The names come
/// from `MaterialApp.routes`, so they read as `/fees`, `/staff/marks`, and line
/// up with the web paths they mirror.
class RouteWatcher extends NavigatorObserver {
  String current = '/';

  void _record(Route<dynamic>? route) {
    final name = route?.settings.name;
    if (name != null && name.isNotEmpty) current = name;
  }

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    _record(route);
    super.didPush(route, previousRoute);
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    // The one being popped is going away; what matters is what is underneath.
    _record(previousRoute);
    super.didPop(route, previousRoute);
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) {
    _record(newRoute);
    super.didReplace(newRoute: newRoute, oldRoute: oldRoute);
  }
}
