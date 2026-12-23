import 'dart:convert';
import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

/// The same Firebase project the web app pushes through
/// (public/firebase-messaging-sw.js), with this app's own ANDROID
/// registration (created 2026-10-23 via the Management API; the matching
/// google-services.json sits in android/app/). Override with --dart-define.
const _firebaseApiKey = String.fromEnvironment('FIREBASE_API_KEY',
    defaultValue: 'AIzaSyBO_rLxf3VEyTPbur2Up8UC4XfEthbjnNw');
const _firebaseAndroidAppId = String.fromEnvironment('FIREBASE_APP_ID',
    defaultValue: '1:734593868785:android:6660d328334ff208859a50');

/// The iOS registration in the same Firebase project (bundle ID
/// com.eduorbiq.schoolradarMobile, created 2026-12-10). Delivery to an iPhone
/// also needs the APNs auth key uploaded under Cloud Messaging in the
/// Firebase console; without it the app still registers, and FCM refuses the
/// send.
///
/// The Android id must never reach the iOS SDK: FirebaseApp validates the
/// app id's platform when it configures, natively, outside anything a Dart
/// try/catch can stop. Passing an empty --dart-define=FIREBASE_IOS_APP_ID=
/// makes iOS skip FCM and keep the in-app banner and local notifications.
const _firebaseIosAppId = String.fromEnvironment('FIREBASE_IOS_APP_ID',
    defaultValue: '1:734593868785:ios:039aecad278e2c3b859a50');

String get _firebaseAppId => Platform.isIOS ? _firebaseIosAppId : _firebaseAndroidAppId;
const _firebaseSenderId = String.fromEnvironment('FIREBASE_SENDER_ID', defaultValue: '734593868785');
const _firebaseProjectId = String.fromEnvironment('FIREBASE_PROJECT_ID', defaultValue: 'schoolradar-erp');

/// Runs in its own isolate when a data message arrives with the app
/// backgrounded or killed — must be a top-level function.
@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp(
    options: FirebaseOptions(
      apiKey: _firebaseApiKey,
      appId: _firebaseAppId,
      messagingSenderId: _firebaseSenderId,
      projectId: _firebaseProjectId,
    ),
  );
  final n = message.notification;
  if (n?.title != null) {
    // The payload travels with the tray entry, or a tap on it has nothing to
    // route by — this isolate is gone by the time anybody touches it.
    await PushService.showLocal(n!.title!, n.body ?? '', data: message.data);
  }
}

class PushService {
  PushService._();

  static final _local = FlutterLocalNotificationsPlugin();
  static bool _localReady = false;
  static bool firebaseReady = false;
  static String? fcmToken;

  /// Called when the token finally arrives.
  ///
  /// Registration is a race: `loadPermissions()` knows the school before
  /// Firebase knows the token about as often as the other way round. Both
  /// ends call `registerDevice()`, which is idempotent, so whichever finishes
  /// last is the one that writes.
  static void Function()? onTokenReady;

  /// Called for a push that arrived with the app in the foreground.
  ///
  /// It used to go straight to `showLocal` and no further, so a notification
  /// the school sent was a banner and then nothing: it never reached the
  /// bell, never counted against an account, and could not be opened again.
  /// `AppState` files it now — under the account named in `data.profile_id`,
  /// which may not be the one on screen.
  ///
  /// A callback rather than an import, because `app_state.dart` imports this
  /// file and the other direction would be a cycle.
  static void Function(String title, String body, Map<String, String> data)?
      onPush;

  /// Called when somebody TAPS a notification, from any of its four doors.
  ///
  /// ── What was missing ─────────────────────────────────────────────────────
  /// `onPush` above fires only while the app is on screen, which is the one
  /// moment a system notification is least likely to be the thing that brings
  /// somebody back. Every other arrival — tapped from the tray with the app
  /// backgrounded, tapped with the app KILLED, or tapped on one of the
  /// scheduled local reminders — reached no listener at all. The server has
  /// been sending a `link` all along (`PushPayload.link`) and `_onPush` reads
  /// it, so the routing existed; nothing was ever asking for it.
  ///
  /// The four doors, all funnelled here:
  ///   - `onMessageOpenedApp` — backgrounded, still alive
  ///   - `getInitialMessage` — cold start, the tap IS the launch
  ///   - `onDidReceiveNotificationResponse` — a local/tray entry tapped
  ///   - `getNotificationAppLaunchDetails` — a local entry that cold-started it
  ///
  /// A callback rather than an import, for the same reason as `onPush`:
  /// `app_state.dart` imports this file and the reverse would be a cycle.
  static void Function(Map<String, String> data)? onTap;

  static const _channel = AndroidNotificationChannel(
    'schoolradar_events',
    'School events',
    description: 'Fees, results, attendance, chat and notices',
    importance: Importance.high,
  );

  /// The channel the SERVER names.
  ///
  /// `src/lib/messaging/fcm.ts` sends `channel_id: 'schoolradar_default'`,
  /// and this app only ever created `schoolradar_events`. On Android 8 and
  /// up a notification naming a channel that does not exist is DROPPED — so
  /// every push the school sent from the web app arrived at the phone and
  /// was never shown. Both are created; neither end has to be redeployed for
  /// the other to work.
  static const _serverChannel = AndroidNotificationChannel(
    'schoolradar_default',
    'School notifications',
    description: 'Fees, results, attendance, chat and notices',
    importance: Importance.high,
  );

  static Future<void> init() async {
    // Local notifications carry everything while the app is alive — they need
    // no Firebase and no network.
    try {
      await _local.initialize(
        settings: const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
          iOS: DarwinInitializationSettings(),
        ),
        onDidReceiveNotificationResponse: (response) {
          final payload = response.payload;
          if (payload == null || payload.isEmpty) return;
          try {
            final decoded = jsonDecode(payload);
            if (decoded is Map<String, dynamic>) _deliverTap(decoded);
          } catch (_) {
            // A payload this app did not write, or wrote in an older build.
            // Dropping it beats crashing on a notification tap.
          }
        },
      );
      final android = _local.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      await android?.createNotificationChannel(_channel);
      await android?.createNotificationChannel(_serverChannel);
      await android?.requestNotificationsPermission();
      _localReady = true;

      /*
       * A local entry — one of the scheduled school reminders — that was itself
       * the thing that started the app. `onDidReceiveNotificationResponse` is
       * not called for that case on Android: the tap happened before there was
       * a Dart callback to receive it, so it has to be asked for.
       *
       * Same deferral as the FCM cold start below, and for the same reason.
       */
      final launch = await _local.getNotificationAppLaunchDetails();
      final payload = launch?.notificationResponse?.payload;
      if ((launch?.didNotificationLaunchApp ?? false) &&
          payload != null &&
          payload.isNotEmpty) {
        try {
          final decoded = jsonDecode(payload);
          if (decoded is Map<String, dynamic>) {
            Future<void>.delayed(
                const Duration(milliseconds: 600), () => _deliverTap(decoded));
          }
        } catch (_) {}
      }
    } catch (e) {
      debugPrint('local notifications unavailable: $e');
    }

    // FCM: delivery with the app killed. Survives failure quietly — the
    // in-app banner and local notifications still work without it.
    try {
      if (_firebaseAppId.isEmpty) {
        throw StateError('no Firebase app id for ${Platform.operatingSystem}');
      }
      await Firebase.initializeApp(
        options: FirebaseOptions(
          apiKey: _firebaseApiKey,
          appId: _firebaseAppId,
          messagingSenderId: _firebaseSenderId,
          projectId: _firebaseProjectId,
        ),
      );
      FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
      final messaging = FirebaseMessaging.instance;
      await messaging.requestPermission();
      FirebaseMessaging.onMessage.listen((m) {
        final n = m.notification;
        if (n?.title == null) return;
        final data = <String, String>{
          for (final e in m.data.entries) e.key: '${e.value}',
        };
        final sink = onPush;
        if (sink != null) {
          // The app decides what to do with it — banner, bell, which
          // account — because only the app knows who is signed in.
          sink(n!.title!, n.body ?? '', data);
          return;
        }
        showLocal(n!.title!, n.body ?? '');
      });
      // Tapped from the tray with the app alive but backgrounded — the common
      // case, and the one that did nothing at all before.
      FirebaseMessaging.onMessageOpenedApp.listen((m) => _deliverTap(m.data));

      messaging.onRegistered.listen((token) {
        fcmToken = token;
        firebaseReady = true;
        debugPrint('FCM token: $token');
        onTokenReady?.call();
      });
      await messaging.register();

      /*
       * The cold start, where the tap IS the launch.
       *
       * Deferred rather than delivered inline: `init()` runs during start-up,
       * before any account is loaded and before a Navigator exists, so routing
       * now would be routing into an app that cannot yet say who is signed in.
       * `onTap` is assigned by `AppState.watchForPushToken`, and the microtask
       * lets that happen first; the handler itself re-checks.
       */
      final opening = await messaging.getInitialMessage();
      if (opening != null) {
        Future<void>.delayed(const Duration(milliseconds: 600),
            () => _deliverTap(opening.data));
      }
    } catch (e) {
      debugPrint('FCM not registered on this build: $e');
    }
  }

  /// The school's clock — reminders fire in school-local time.
  static const _schoolTz = 'Asia/Kolkata';

  /// Daily digest hours on a day that has an event: 8:00 and 9:00.
  static const digestHours = [8, 9];

  /// One reminder to place: when it fires and what it says.
  /// Call once after init with every upcoming event; old schedules are
  /// replaced (stable ids), so re-running is idempotent.
  static Future<void> scheduleEventReminders(
      List<({DateTime day, int? hour, int minute, String title, String detail, String scope})>
          events) async {
    if (!_localReady) return;
    try {
      tzdata.initializeTimeZones();
      tz.setLocalLocation(tz.getLocation(_schoolTz));
      final now = tz.TZDateTime.now(tz.local);
      var id = 5000, placed = 0;
      const details = NotificationDetails(
        android: AndroidNotificationDetails(
          'schoolradar_events',
          'School events',
          channelDescription: 'Fees, results, attendance, chat and notices',
          importance: Importance.high,
          priority: Priority.high,
        ),
        iOS: DarwinNotificationDetails(),
      );
      Future<void> place(tz.TZDateTime when, String title, String body) async {
        id++;
        if (when.isBefore(now)) return;
        await _local.zonedSchedule(
          id: id,
          title: title,
          body: body,
          scheduledDate: when,
          notificationDetails: details,
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
        );
        placed++;
      }

      for (final e in events) {
        final d = e.day;
        // the 8 o'clock and 9 o'clock digests on the event's day
        for (final h in digestHours) {
          await place(
            tz.TZDateTime(tz.local, d.year, d.month, d.day, h),
            'Today at school',
            '${e.title}${e.hour != null ? ' · ${e.hour}:${e.minute.toString().padLeft(2, '0')}' : ''} — ${e.scope}',
          );
        }
        // and at the event's own hour, when it has one
        if (e.hour != null) {
          await place(
            tz.TZDateTime(tz.local, d.year, d.month, d.day, e.hour!, e.minute),
            e.title,
            '${e.detail} — ${e.scope}',
          );
        }
      }
      final pending = await _local.pendingNotificationRequests();
      debugPrint('event reminders scheduled: $placed placed, ${pending.length} pending');
    } catch (e) {
      debugPrint('event reminder scheduling failed: $e');
    }
  }

  /// Whether this phone lets the app ring at an exact minute.
  ///
  /// Android 12+ gates exact alarms behind `SCHEDULE_EXACT_ALARM`, which
  /// Android 14+ leaves OFF until the person turns it on in settings. Without
  /// it a reminder is placed inexactly, and Android may hold it back by up to
  /// an hour — fine for the 8 o'clock digest, not for "ring at 3:30".
  static Future<bool> exactAllowed() async {
    if (!_localReady) return false;
    final android = _local.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    if (android == null) return true;
    try {
      return await android.canScheduleExactNotifications() ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Opens Android's "Alarms & reminders" page for this app.
  static Future<void> askForExact() async {
    final android = _local.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    try {
      await android?.requestExactAlarmsPermission();
    } catch (_) {}
  }

  /// One alert the person set for themselves — a planner reminder. Fires
  /// once, at [at] on the school's clock — to the minute when [exactAllowed],
  /// otherwise when Android next gets round to it. Returns false when nothing
  /// could be placed: notifications unavailable, or the time already past.
  static Future<bool> scheduleOne({
    required int id,
    required DateTime at,
    required String title,
    required String body,
    String? link,
  }) async {
    if (!_localReady) return false;
    try {
      tzdata.initializeTimeZones();
      tz.setLocalLocation(tz.getLocation(_schoolTz));
      final when = tz.TZDateTime(tz.local, at.year, at.month, at.day, at.hour, at.minute);
      if (when.isBefore(tz.TZDateTime.now(tz.local))) return false;
      await _local.zonedSchedule(
        id: id,
        title: title,
        body: body,
        scheduledDate: when,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            _channel.id,
            _channel.name,
            channelDescription: _channel.description,
            importance: Importance.high,
            priority: Priority.high,
          ),
          iOS: const DarwinNotificationDetails(),
        ),
        androidScheduleMode: await exactAllowed()
            ? AndroidScheduleMode.exactAllowWhileIdle
            : AndroidScheduleMode.inexactAllowWhileIdle,
        payload: link == null ? null : jsonEncode({'link': link}),
      );
      return true;
    } catch (e) {
      debugPrint('reminder not scheduled: $e');
      return false;
    }
  }

  static Future<void> cancelOne(int id) async {
    if (!_localReady) return;
    try {
      await _local.cancel(id: id);
    } catch (_) {}
  }

  /// Takes back every calendar reminder [scheduleEventReminders] placed.
  ///
  /// Those take ids from 5001 up; the planner's own reminders start at
  /// 700000 (`PlannerReminder.notificationId`) and are left alone.
  static Future<void> cancelEventReminders() async {
    if (!_localReady) return;
    try {
      for (final p in await _local.pendingNotificationRequests()) {
        if (p.id > 5000 && p.id < 700000) await _local.cancel(id: p.id);
      }
    } catch (_) {}
  }

  static int _id = 0;
  static Future<void> showLocal(String title, String body,
      {Map<String, dynamic>? data}) async {
    if (!_localReady) return;
    try {
      await _local.show(
        id: _id++,
        title: title,
        body: body,
        notificationDetails: NotificationDetails(
          android: AndroidNotificationDetails(
            _channel.id,
            _channel.name,
            channelDescription: _channel.description,
            importance: Importance.high,
            priority: Priority.high,
          ),
          iOS: const DarwinNotificationDetails(),
        ),
        // A tray entry with no payload is a dead end: `NotificationResponse`
        // carries nothing else back, so without this a tap on a notification
        // the app itself raised could not find the record it was about.
        payload: (data == null || data.isEmpty) ? null : jsonEncode(_strings(data)),
      );
    } catch (_) {}
  }

  /// FCM data payloads are `Map<String, dynamic>` and every consumer here
  /// wants strings, so the coercion happens once.
  static Map<String, String> _strings(Map<String, dynamic> raw) =>
      <String, String>{for (final e in raw.entries) e.key: '${e.value}'};

  /// Hand a tap to the app, whichever of the four doors it came through.
  static void _deliverTap(Map<String, dynamic> raw) {
    final sink = onTap;
    if (sink == null) return;
    sink(_strings(raw));
  }
}
