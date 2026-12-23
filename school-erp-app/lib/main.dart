import 'dart:async';

import 'dart:ui' show PlatformDispatcher;

import 'package:flutter/foundation.dart' show LicenseEntryWithLineBreaks, LicenseRegistry, kDebugMode;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:sentry_flutter/sentry_flutter.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'app_update.dart';
import 'brand.dart';
import 'chat_screens.dart';
import 'comms_compose.dart';
import 'comms_mailbox.dart';
import 'desk_screens.dart';
import 'error_report.dart';
import 'exam_entry.dart';
import 'face/face_attendance_screen.dart';
import 'home_badges.dart';
import 'parent_comms.dart';
import 'parent_conduct.dart';
import 'parent_screens.dart';
import 'parent_fees.dart';
import 'parent_screens2.dart';
import 'push.dart';
import 'splash_login.dart';
import 'staff_attendance.dart';
import 'staff_screens.dart';
import 'staff_screens2.dart';
import 'staff_fees_dashboard.dart';
import 'staff_screens3.dart';
import 'staff_planner.dart';
import 'task_screens.dart';
import 'theme.dart';
import 'transport_screens.dart';
import 'widgets.dart';
import 'support_chat.dart';

/// Start-up, with a crash reporter in front of it — 0604.
///
/// ── Why the handlers go in before anything else ───────────────────────────
/// Everything below this point can fail: `Supabase.initialize` recovers a
/// stored session over the network, `PushService.init` talks to FCM, and
/// `loadSavedAccounts` reads a preferences file written by an older build. A
/// failure in any of them used to leave the app on the launch image with no
/// record anywhere — the single worst shape this app has, because the user
/// cannot even reach a screen to describe. The handlers are installed first so
/// that window is covered too.
///
/// ── Two reporters, on purpose ─────────────────────────────────────────────
/// `SentryFlutter` sends to the self-hosted GlitchTip and is the only half
/// that can read a RELEASE stack: a crash in an obfuscated APK is hex offsets
/// until something symbolicates it. It also installs native handlers, so it
/// sees what Dart never does — an ANR, and a crash inside the platform
/// channels under `razorpay_flutter` or `just_audio`.
///
/// `ErrorReporter` writes to `app_errors`, the same table the web writes to,
/// so a phone's crash appears at /master/monitoring beside the browser's with
/// the school and the role stamped by the database from the session. It needs
/// no DSN and no third-party service, which is why it is the one that must
/// never be conditional.
///
/// With no `SENTRY_DSN` defined — the default, and every build before the
/// instance existed — the SDK is skipped entirely and only the in-house
/// reporter runs. Nothing else about start-up changes.
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  if (sentryDsn.isEmpty) {
    _installErrorHandlers();
    await _startSchoolDemo();
    return;
  }

  await SentryFlutter.init(
    (options) {
      options.dsn = sentryDsn;
      // A debug build says so, so a developer's own crashes never bury a
      // school's in the same issue list.
      options.environment = kDebugMode ? 'debug' : sentryEnvironment;

      /*
       * GlitchTip is not Sentry, and the difference is all in these four lines.
       *
       * It speaks the envelope protocol, so the SDK works against it unchanged
       * — but the parts it has not implemented are ACCEPTED AND SILENTLY
       * DROPPED, which is the worst failure shape available: the SDK reports
       * success. So each one is switched off deliberately rather than left at
       * its default.
       */
      options.enableAutoSessionTracking = false; // no session endpoint there
      options.tracesSampleRate = 0.0; // transactions only partly supported
      options.replay.sessionSampleRate = 0.0; // replay not implemented
      options.replay.onErrorSampleRate = 0.0;
      // Profiling needs no line: this SDK has no `profilesSampleRate`, and
      // with tracing at 0 the profiler never starts. GlitchTip could not
      // read one anyway.

      // Off. This app's users are schoolchildren's families; an IP address and
      // a device name are not worth attaching to every crash. `app_errors`
      // records the identity already, behind a super-admin-only read policy.
      options.sendDefaultPii = false;

      /*
       * The same two identifiers `ErrorReporter` masks, masked again here —
       * because this SDK collects things that reporter never sees: the
       * breadcrumb trail, and the message of any exception thrown inside a
       * platform channel. A fee screen that throws
       * "no receipt for parent@example.com" would otherwise arrive intact.
       */
      options.beforeSend = (event, hint) => _scrub(event);
    },
    appRunner: () async {
      // AFTER init, deliberately: `SentryFlutter.init` installs its own
      // `FlutterError.onError` and `PlatformDispatcher.onError`, and this
      // chains onto them rather than replacing them. Installed the other way
      // round, the in-house reporter would be the one that got overwritten and
      // `app_errors` would simply never see a mobile row.
      _installErrorHandlers();
      await _startSchoolDemo();
    },
  );
}

/// Report to `app_errors` as well, without displacing whatever is already
/// installed.
void _installErrorHandlers() {
  final existingFlutterOnError = FlutterError.onError;
  FlutterError.onError = (details) {
    existingFlutterOnError?.call(details);
    unawaited(
      ErrorReporter.I.report(
        details.exception,
        details.stack,
        boundary: 'flutter',
      ),
    );
  };

  final existingPlatformOnError = PlatformDispatcher.instance.onError;
  PlatformDispatcher.instance.onError = (error, stack) {
    unawaited(
      ErrorReporter.I.report(error, stack, boundary: 'platform'),
    );
    /*
     * The previous handler's answer is passed through, and `false` when there
     * is none.
     *
     * `true` here means "handled, do not print it" — which with no DSN set
     * would make every uncaught async error vanish from the console a
     * developer is watching. Reporting an error must not stop it being
     * printed.
     */
    return existingPlatformOnError?.call(error, stack) ?? false;
  };
}

/// Strip the two identifiers that are reused across systems.
///
/// Mirrors `ErrorReporter._mask`. Kept as its own function rather than shared
/// with it because that one works on strings on their way into a payload and
/// this one walks an event the SDK built.
SentryEvent _scrub(SentryEvent event) {
  final email = RegExp(r"[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+");
  final phone = RegExp(r'(?:\+?91[-\s]?)?\b[6-9]\d{9}\b');
  String mask(String value) =>
      value.replaceAll(email, '<email>').replaceAll(phone, '<phone>');

  /*
   * Edited in place. Neither `Breadcrumb` nor `SentryException` has a
   * `copyWith`, and both expose `message`/`value` as plain mutable fields —
   * so this is the shape the SDK intends, not a shortcut.
   *
   * `event.message` is deliberately not touched: it only carries a value for
   * `captureMessage`, and this app never calls it. Everything here arrives as
   * a thrown exception.
   */
  for (final crumb in event.breadcrumbs ?? const <Breadcrumb>[]) {
    final message = crumb.message;
    if (message != null) crumb.message = mask(message);
  }

  for (final exception in event.exceptions ?? const <SentryException>[]) {
    final value = exception.value;
    if (value != null) exception.value = mask(value);
  }

  return event;
}

/// Everything start-up did before 0604, unchanged.
Future<void> _startSchoolDemo() async {
  // The bundled Outfit files (assets/google_fonts/) ship under OFL-1.1, which
  // asks for its notice to travel with them: it is listed on the licences
  // page beside the packages'. Read lazily, only if that page is opened.
  LicenseRegistry.addLicense(() async* {
    final ofl = await rootBundle.loadString('assets/google_fonts/OFL.txt');
    yield LicenseEntryWithLineBreaks(['google_fonts'], ofl);
  });
  // NOT awaited to completion. `Supabase.initialize` recovers the stored
  // session, and recovering an expired one means a refresh — a network call
  // with its own retries. On a phone with no signal that never came back, and
  // the app sat on the launch image for ever: no Dart frame, no splash, no
  // way in. It is given a few seconds and then the app opens regardless;
  // whenever it does finish, `markSupabaseReady` picks the session up.
  final init = Supabase.initialize(url: supabaseUrl, publishableKey: supabaseAnonKey)
      .then((_) => AppState.I.markSupabaseReady())
      .catchError((Object e) {
    // Offline or misconfigured: the app still opens — on the accounts it
    // already has, or on demo data if it has none.
    debugPrint('Supabase init failed: $e');
  });
  await init.timeout(const Duration(seconds: 6), onTimeout: () {
    debugPrint('Supabase init is slow — opening the app without waiting.');
  });
  // Outside the try on purpose: who is signed in on this phone is known
  // without a server, and an app that failed to reach Supabase must still
  // open on the accounts it has rather than on the login screen.
  //
  // Awaited — it is a preferences read, milliseconds — because the splash's
  // very next decision is shell-or-login and it cannot be guessed.
  await AppState.I.loadSavedAccounts();
  // A phone that was offline at start-up is usually online by the time it is
  // picked up again; this retries there instead of waiting for a restart.
  AppState.I.startLifecycleWatch();
  // Fire-and-forget: FCM registration can take tens of seconds on a slow
  // device and must never hold the first frame hostage. Once ready, place
  // the event-day reminders (8:00 & 9:00 digests + event-time).
  // Before init, so a token that arrives early still finds somebody listening.
  AppState.I.watchForPushToken();
  // A pushed notice reloads the family board and re-counts the home badges,
  // so it is there — and counted as unread — when the app is opened.
  AppState.onNoticePosted = HomeBadges.noticesChanged;
  // A chat message from somebody else re-counts the home Chat badge live.
  AppState.onChatActivity = HomeBadges.chatChanged;
  // A new inbox notification re-counts the staff Messages badge live.
  AppState.onInboxActivity = HomeBadges.inboxChanged;
  // Reads the build number every report carries, installs the resume hook,
  // and drains anything a previous run could not send — a crash on a phone
  // with no signal is queued on the device, not lost. Not awaited: it is a
  // preferences read plus at most forty requests, and the first frame must
  // not wait for either.
  unawaited(ErrorReporter.I.init());
  //
  // The reminders used to be placed from `AppState.schoolEvents` — nine
  // `const` fixtures, every one of them stamped October, and the year written
  // in here as a literal `2026`. By November every date handed to the
  // scheduler was in the past, so the whole feature placed nothing and did it
  // silently.
  //
  // They are placed from the school's OWN calendar now, and only once it has
  // been read — which cannot happen before sign-in, so this waits for the
  // session rather than running at launch. `PushService.scheduleEventReminders`
  // is given real dates and drops anything already gone by itself.
  unawaited(PushService.init().then((_) => AppState.I.scheduleCalendarReminders()));
  runApp(const SchoolDemoApp());
}

class SchoolDemoApp extends StatelessWidget {
  const SchoolDemoApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: kBrandName,
      debugShowCheckedModeBanner: false,
      navigatorKey: AppState.I.navigatorKey,
      // The first gives every mobile report a `route` to group by. Without it
      // all of them would fold into one row in a console list that is sorted
      // by occurrence precisely so it can say what to fix first.
      //
      // The second is the app's answer to the web's `onRouterTransitionStart`:
      // a navigation breadcrumb per screen. The question asked of any crash
      // report is "what was the user doing", and the three screens before it
      // answer that faster than the stack does. Added only with a DSN set —
      // with none, the SDK is not initialised and the observer would be
      // collecting breadcrumbs for a client that does not exist.
      navigatorObservers: [
        ErrorReporter.I.routes,
        // Re-counts the home tiles' unread badges on coming back to home.
        homeBadgeObserver,
        if (sentryDsn.isNotEmpty) SentryNavigatorObserver(),
      ],
      theme: srTheme(Brightness.light),
      darkTheme: srTheme(Brightness.dark),
      // Above the Navigator, so a pending Play Store update blocks every
      // screen, the splash and sign-in included (lib/app_update.dart).
      builder: (context, child) =>
          AppUpdateGate(child: child ?? const SizedBox.shrink()),
      initialRoute: '/',
      routes: {
        '/': (_) => _guard('/', const SplashScreen()),
        '/login': (_) => _guard('/login', const LoginScreen()),
        '/choose': (_) => _guard('/choose', const WorkspaceChooserScreen()),
        // The profile's "Change password". The held version of the same
        // screen is drawn by `_guard` in place of whatever route was asked
        // for — see `ChangePasswordScreen`.
        '/change-password': (_) =>
            _guard('/change-password', const ChangePasswordScreen()),
        '/home': (_) => _guard('/home', const HomeScreen()),
        '/fees': (_) => _guard('/fees', const FeesScreen()),
        // Two pages, as the web's family menu has them.
        '/results': (_) => _guard('/results', const ResultsScreen(only: 1)),
        '/exams': (_) => _guard('/exams', const ResultsScreen(only: 0)),
        '/attendance': (_) => _guard('/attendance', const AttendanceScreen()),
        '/chat': (_) => _guard('/chat', const ChatHubScreen()),
        '/transport': (_) => _guard('/transport', const TransportScreen()),
        // One screen, two halves. Both of the old addresses still work and
        // open on their own half: a notification tap, a message card's "Open
        // the notice" and the home ribbon all still point at them.
        // Kept for anything written before the split; the board is what a
        // parent means by "the school said".
        '/communication': (_) =>
            _guard('/communication', const ParentNoticesScreen()),
        '/notices': (_) => _guard('/notices', const ParentNoticesScreen()),
        '/alerts': (_) => _guard('/alerts', const AlertsScreen()),
        '/accounts': (_) => _guard('/accounts', const AccountsScreen()),
        '/library': (_) => _guard('/library', const LibraryScreen()),
        '/leave': (_) => _guard('/leave', const LeaveScreen()),
        '/messages': (_) => _guard('/messages', const ParentMessagesScreen()),
        '/forms': (_) => _guard('/forms', const FormsScreen()),
        '/calendar': (_) => _guard('/calendar', const CalendarScreen()),
        '/documents': (_) => _guard('/documents', const DocumentsScreen()),
        '/conduct': (_) => _guard('/conduct', const ConductScreen()),
        '/helpdesk': (_) => _guard('/helpdesk', const HelpdeskScreen()),
        '/profile': (_) => _guard('/profile', const ProfileScreen()),
        // SchoolDemo's own support team (0702), for anybody signed in.
        '/support': (_) => _guard('/support', const SupportChatScreen()),
        '/staff': (_) => _guard('/staff', const StaffHomeScreen()),
        '/staff/register': (_) => _guard('/staff/register', const StaffRegisterScreen()),
        '/staff/exams': (_) => _guard('/staff/exams', const StaffExamsHubScreen()),
        // One screen, two addresses, the way `/communication` and `/notices`
        // are one screen on two tabs. The Exams list names them separately
        // because a teacher does; they share their five answers because the
        // marks and the remark are about the same children.
        '/staff/marks': (_) =>
            _guard('/staff/marks', const StaffMarksScreen(half: ExamHalf.marks)),
        '/staff/remarks': (_) =>
            _guard('/staff/remarks', const StaffMarksScreen(half: ExamHalf.remarks)),
        '/staff/approvals': (_) => _guard('/staff/approvals', const StaffApprovalsScreen()),
        '/staff/students': (_) => _guard('/staff/students', const StaffStudentsScreen()),
        '/staff/staff': (_) => _guard('/staff/staff', const StaffDirectoryScreen()),
        // The staffroom's day, the web's `/attendance/staff`: the Attendance
        // hub's third row. The directory above keeps its own door, the Staff
        // tile on the home screen.
        '/staff/staff-attendance': (_) =>
            _guard('/staff/staff-attendance', const StaffAttendanceScreen()),
        // Two doors, matching the family portal: the board the school keeps,
        // and the post it sends. `/staff/comms` is kept as the messages door
        // because that is the half holding the Inbox, and every deep link and
        // notification tap written before the split names it.
        '/staff/communication': (_) =>
            _guard('/staff/communication', const StaffCommunicationHubScreen()),
        '/staff/comms': (_) =>
            _guard('/staff/comms', const StaffMessagesScreen()),
        '/staff/notices': (_) =>
            _guard('/staff/notices', const StaffNoticesScreen()),
        // Everybody who can open Communication can open the queue: an author
        // needs to see where their own message got to. The decision buttons
        // are what the `approve` grant guards.
        '/staff/comms/approvals': (_) =>
            _guard('/staff/comms/approvals', const CommsApprovalsScreen()),
        // The composer, with the first question already answered by whichever
        // door opened it.
        '/staff/comms/new': (_) => _guard(
            '/staff/comms/new', const StaffComposeScreen(kind: 'message')),
        '/staff/notices/new': (_) => _guard(
            '/staff/notices/new', const StaffComposeScreen(kind: 'notice')),
        '/staff/library': (_) => _guard('/staff/library', const StaffLibraryScreen()),
        '/staff/transport': (_) => _guard('/staff/transport', const StaffTransportScreen()),
        '/staff/payroll': (_) => _guard('/staff/payroll', const StaffPayrollScreen()),
        '/staff/admission': (_) => _guard('/staff/admission', const StaffAdmissionScreen()),
        '/staff/settings': (_) => _guard('/staff/settings', const StaffSettingsScreen()),
        '/staff/attendance': (_) => _guard('/staff/attendance', const StaffAttendanceHubScreen()),
        '/staff/leave': (_) => _guard('/staff/leave', const StaffLeaveHubScreen()),
        '/staff/my-attendance': (_) => _guard('/staff/my-attendance', const StaffMyAttendanceScreen()),
        // Punching in and out with your face (0646). The door is
        // FaceAttendanceCard (lib/face/), which draws only for a staff login
        // at a school that has face attendance switched on.
        '/staff/face-attendance': (_) => _guard('/staff/face-attendance', const FaceAttendanceScreen()),
        '/staff/my-leave': (_) => _guard('/staff/my-leave', const StaffMyLeaveScreen()),
        '/staff/tickets': (_) => _guard('/staff/tickets', const StaffTicketsScreen()),
        '/staff/forms': (_) => _guard('/staff/forms', const StaffFormsScreen()),
        '/staff/frontdesk': (_) => _guard('/staff/frontdesk', const FrontDeskScreen()),
        '/staff/fees': (_) => _guard('/staff/fees', const StaffFeesScreen()),
        '/staff/planner': (_) => _guard('/staff/planner', const StaffPlannerScreen()),
        '/staff/tasks': (_) => _guard('/staff/tasks', const StaffTasksScreen()),
        // The web's own address for the module. A task push carries
        // `/tasks/<uuid>`, and `appRouteForLink` drops the id on its way down
        // to a route this app has — the way `/helpdesk/<id>` lands on the
        // desk. Same screen, same grant.
        '/tasks': (_) => _guard('/tasks', const StaffTasksScreen()),
      },
    );
  }
}

/// Every route passes through here.
///
/// Hiding a launcher tile tidies the menu; it does not keep anybody out. A
/// route is still reachable from the back stack, from a notification tap and
/// from any `pushNamed` elsewhere in the app, so the grant is checked at the
/// door as well — the same shape the web's `requirePage()` has.
///
/// This is the app's own courtesy, NOT the security boundary: every table is
/// behind RLS and every write goes through a definer function that re-checks,
/// so a session that got past this would still read and write nothing.
///
/// ── "Change this password at the next sign-in" (0639) ────────────────────
/// Asked here, before the grant, for the same reason the web proxy asks it
/// before its role routing: it is about the login, not about any one screen,
/// and it has to hold on every way in — a sign-in, a cold start, an account
/// switch, a notification tap. While the flag is up, the route draws the
/// change screen in its own place; when the password changes the flag drops,
/// this rebuilds, and the route the person was going to is simply there.
Widget _guard(String route, Widget child) {
  return ListenableBuilder(
    listenable: AppState.I,
    builder: (context, _) {
      final app = AppState.I;
      if (app.mustChangePassword && !_notHeldForPassword.contains(route)) {
        return const ChangePasswordScreen(forced: true);
      }
      return app.canRoute(route) ? child : _NoAccessScreen(route: route);
    },
  );
}

/// The routes a held login may still stand on: the launch screen deciding
/// where to go, the sign-in screen it leaves for on "Sign out instead", and
/// the change screen itself.
const _notHeldForPassword = {'/', '/login', '/change-password'};

/// What a refused route shows: what was asked for, and who to ask — never a
/// blank screen, which reads as the app being broken rather than as a door
/// that is shut on purpose.
class _NoAccessScreen extends StatelessWidget {
  const _NoAccessScreen({required this.route});
  final String route;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final app = AppState.I;
    final held = app.roleNames.isEmpty ? app.roleKey : app.roleNames.join(' · ');
    return SRScaffold(
      header: const PageHead(
        title: 'Not your screen',
        sub: 'This login has not been given it',
        icon: Icons.lock_outline,
        tone: Tone.warning,
      ),
      children: [
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(Icons.lock_outline, size: 18, color: c.tone[Tone.warning]),
              const SizedBox(width: 9),
              const Expanded(
                child: Text('You cannot open this',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 8),
            Text(
                held.isEmpty
                    ? 'This screen is not part of what your login may open.'
                    : 'Your login signs in as $held, and that role has not been '
                        'given this screen.',
                style: TextStyle(fontSize: 13, height: 1.4, color: c.muted)),
            const SizedBox(height: 10),
            Text('The office can grant it under Settings → Roles.',
                style: TextStyle(fontSize: 12.5, color: c.faint)),
            const SizedBox(height: 14),
            BrandButton('Go back', icon: Icons.arrow_back, onTap: () {
              final nav = Navigator.of(context);
              if (nav.canPop()) {
                nav.pop();
              } else {
                nav.pushNamedAndRemoveUntil(app.homeRoute, (_) => false);
              }
            }),
            const SizedBox(height: 8),
            // Always reachable from here, whichever door was shut. Sign-out
            // lives on screens that are themselves gated, so without this a
            // role refused in the wrong place has no way out of the app.
            BrandButton('Sign out', ghost: true, icon: Icons.logout, onTap: () async {
              final next = await app.signOutAccount();
              if (!context.mounted) return;
              Navigator.of(context).pushNamedAndRemoveUntil(next, (_) => false);
            }),
          ]),
        ),
      ],
    );
  }
}
