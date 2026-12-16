import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'brand.dart';
import 'doors.dart';
import 'record_data.dart';
import 'theme.dart';
import 'widgets.dart';

final _app = AppState.I;

// ═════════════════════════ Splash ═════════════════════════

class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});
  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> with TickerProviderStateMixin {
  late final AnimationController _intro =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 1100));
  late final AnimationController _pulse =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 1800));
  late final AnimationController _exit =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 260));
  bool _reduce = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _reduce = MediaQuery.of(context).disableAnimations;
      _intro.forward();
      if (!_reduce) {
        _pulse.repeat();
      } else {
        _intro.value = 1;
      }
      // The network work (session, grants, doors) starts NOW, under the
      // animation, rather than after a fixed 2.3 s wait — which used to put
      // every round trip on top of the whole intro. The splash leaves when
      // BOTH the work has answered and the shortest intro has played.
      final minimum = Future<void>.delayed(
          Duration(milliseconds: _reduce ? 300 : 1200));
      // A failure in the work must never hold the splash: it is reported
      // and the app opens on whatever it has, as it did before.
      final work = _prepare().catchError(
          (Object e) => debugPrint('launch preparation failed: $e'));
      Future.wait([minimum, work]).whenComplete(_leave);
    });
  }

  /// Everything the launch decision needs from the server, started as soon as
  /// the first frame is up. Each step still depends on the one before it.
  Future<void> _prepare() async {
    // Put the client back on the account this phone was last using, by
    // exchanging the refresh token the vault kept. This is what "stays signed
    // in" means in practice — and it must not be read as a sign-out when it
    // fails: offline it leaves the account in place and retries.
    if (_app.isSignedIn) {
      await _app.ensureActiveSession();
      if (!mounted) return;
    }
    // A restored session has never been through `signIn`, so nothing has
    // asked the server what it may open. Without this the app came back from
    // a cold start with every tile and every dock tab showing, whatever the
    // role — the grants only arrived on a fresh sign-in.
    //
    // It also decides which shell to open: `homeRoute` reads the role this
    // call is what fetches.
    if (_app.session != null && !_app.permsLoaded) {
      await _app.loadPermissions();
      if (!mounted) return;
    }
    // Which doors this login holds is not in the token, so a restored session
    // knows nothing about them until this asks — and until it has asked, the
    // app cannot tell "one school" from "two and standing in neither".
    //
    // Awaited, because the very next line decides a shell or the chooser and
    // that cannot be guessed. Bounded hard, because `main()` already learnt
    // this lesson the expensive way: a network call with no ceiling on the
    // launch path is how an app sits on its splash for ever on a dead
    // network. A timeout here costs the chooser, not the app — a session
    // that is already pinned opens where it stands, which is every ordinary
    // launch.
    if (_app.session != null) {
      await _app.refreshDoors().timeout(const Duration(seconds: 4),
          onTimeout: () => debugPrint('doors did not answer — opening anyway'));
    }
  }

  Future<void> _leave() async {
    if (!mounted) return;
    // `isSignedIn`, not `session != null`: an account whose token could not
    // be exchanged yet is still signed in, and belongs in its own shell with
    // a reconnecting notice — not back at the login screen it never left.
    //
    // `postSignInRoute`, not `homeRoute`: a login holding several doors and
    // pinned to none is sent to the chooser on a cold start too, the way the
    // web middleware redirects one (`hostVerdict`). Without that, quitting
    // the app was a way around the picker.
    final target = _app.isSignedIn ? _app.postSignInRoute : '/login';
    if (!_reduce) await _exit.forward();
    if (!mounted) return;
    if (target == '/login') {
      // Fade the login in underneath: both screens stand on the same navy
      // ground, so only the content changes.
      Navigator.of(context).pushReplacement(PageRouteBuilder(
        settings: const RouteSettings(name: '/login'),
        transitionDuration: const Duration(milliseconds: 420),
        pageBuilder: (_, _, _) => const LoginScreen(),
        transitionsBuilder: (_, anim, _, child) =>
            FadeTransition(opacity: CurvedAnimation(parent: anim, curve: Curves.easeOut), child: child),
      ));
    } else {
      Navigator.of(context).pushReplacementNamed(target);
    }
  }

  @override
  void dispose() {
    _intro.dispose();
    _pulse.dispose();
    _exit.dispose();
    super.dispose();
  }

  Animation<double> _slice(double a, double b, [Curve curve = Curves.easeOutCubic]) =>
      CurvedAnimation(parent: _intro, curve: Interval(a, b, curve: curve));

  @override
  Widget build(BuildContext context) {
    final mark = _slice(0, 0.42, Curves.easeOutBack);
    final word = _slice(0.3, 0.58);
    final tag = _slice(0.42, 0.7);

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: kSignInNavy,
        body: SignedOutGround(
          // Only the content fades on the way out: the ground is the same on
          // the sign-in screen that replaces this one.
          child: AnimatedBuilder(
            animation: _exit,
            builder: (context, child) {
              final t = Curves.easeIn.transform(_exit.value);
              return Opacity(
                opacity: 1 - t,
                child: Transform.scale(scale: 1 + 0.04 * t, child: child),
              );
            },
            child: SafeArea(
              child: Column(crossAxisAlignment: CrossAxisAlignment.center, children: [
                const Spacer(flex: 5),
                // The mark on a white tile, as the launcher icon the phone has
                // just shown, with a soft light breathing behind it.
                SizedBox(
                  width: 250,
                  height: 250,
                  child: Stack(alignment: Alignment.center, children: [
                    Positioned.fill(
                      child: AnimatedBuilder(
                        animation: _pulse,
                        builder: (context, _) =>
                            CustomPaint(painter: _HaloPainter(_pulse.value)),
                      ),
                    ),
                    ScaleTransition(
                      scale: mark,
                      child: FadeTransition(
                        opacity: _slice(0, 0.25),
                        child: Container(
                          width: 136,
                          height: 136,
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(36),
                            boxShadow: [
                              BoxShadow(
                                  color: kSignInSky.withValues(alpha: 0.38),
                                  blurRadius: 44,
                                  spreadRadius: 2),
                              BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.28),
                                  blurRadius: 20,
                                  offset: const Offset(0, 9)),
                            ],
                          ),
                          child: const BrandLogo(size: 108),
                        ),
                      ),
                    ),
                  ]),
                ),
                const SizedBox(height: 6),
                FadeTransition(
                  opacity: word,
                  child: SlideTransition(
                    position: Tween(begin: const Offset(0, 0.5), end: Offset.zero).animate(word),
                    child: const BrandName(
                      size: 40,
                      weight: FontWeight.w800,
                      color: Colors.white,
                      accent: kSignInSky,
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                FadeTransition(
                  opacity: tag,
                  child: SlideTransition(
                    position: Tween(begin: const Offset(0, 0.6), end: Offset.zero).animate(tag),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 24),
                      child: Text(kBrandSlogan,
                          textAlign: TextAlign.center,
                          style: TextStyle(
                              fontSize: 13.5, color: Colors.white.withValues(alpha: 0.8))),
                    ),
                  ),
                ),
                const Spacer(flex: 6),
                FadeTransition(
                  opacity: tag,
                  child: Column(children: [
                    SizedBox(
                      width: 34,
                      child: LinearProgressIndicator(
                        value: _reduce ? 1 : null,
                        minHeight: 3,
                        borderRadius: BorderRadius.circular(99),
                        backgroundColor: Colors.white.withValues(alpha: 0.18),
                        color: kSignInSky,
                      ),
                    ),
                    const SizedBox(height: 10),
                    // No school name here: the splash runs before sign-in, so
                    // the app does not yet know whose school this is. It used
                    // to print "Greenwood High School" to everyone.
                    Text(kPoweredBy,
                        style: TextStyle(
                            fontSize: 8.5,
                            fontWeight: FontWeight.w600,
                            letterSpacing: 1.4,
                            color: Colors.white.withValues(alpha: 0.6))),
                  ]),
                ),
                const SizedBox(height: 24),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// The light behind the splash's tile: a still glow, and one ring that leaves
/// the tile and fades, over and over.
class _HaloPainter extends CustomPainter {
  const _HaloPainter(this.t);
  final double t;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final maxR = size.width / 2;
    canvas.drawCircle(
      center,
      maxR,
      Paint()
        ..shader = RadialGradient(colors: [
          kSignInSky.withValues(alpha: 0.30),
          kSignInSky.withValues(alpha: 0),
        ]).createShader(Rect.fromCircle(center: center, radius: maxR)),
    );
    canvas.drawCircle(
      center,
      maxR * (0.56 + 0.42 * t),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.5
        ..color = Colors.white.withValues(alpha: 0.28 * (1 - t)),
    );
  }

  @override
  bool shouldRepaint(_HaloPainter old) => old.t != t;
}

// ═════════════════════════ Login (single form) ═════════════════════════

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final email = TextEditingController();
  final password = TextEditingController();
  final otp = TextEditingController();
  final newPass = TextEditingController();
  final confirmPass = TextEditingController();
  final _emailFocus = FocusNode();
  final _passFocus = FocusNode();
  final _otpFocus = FocusNode();
  final _newPassFocus = FocusNode();
  final _confirmFocus = FocusNode();

  /// 0 password · 1 ask for a sign-in code · 2 prove it ·
  /// 3 forgotten password · 4 prove that code · 5 choose the new password
  ///
  /// A NEW login has no step and no tab of its own (2026-12-05): it types
  /// its username or mobile and the school's OTP into step 0's own two
  /// fields. The server tries six digits as the school's OTP for a login that
  /// has no password yet, and the session it mints is held on "Set your
  /// password" by `_guard` until one is chosen; then the app opens.
  ///
  /// One screen rather than six routes, because what is carried between the
  /// steps is a challenge id and a ticket, and neither belongs anywhere
  /// durable: the right to set a password should die with the screen that was
  /// granted it. Held in state, it does.
  int mode = 0;

  /// The challenge the server opened — where the code went, and the id the
  /// next step is proved against. Null until a code has been asked for.
  AuthCode? _challenge;

  /// Minted by a proved code and spent by the password write. Never a
  /// session: proving a mailbox is not the same as having chosen a password.
  ResetTicket? _ticket;
  String? error, notice;
  bool busy = false;
  bool _showPass = false;
  bool _reduce = false;

  /// The form sits on the web's light card in both themes, as the website's
  /// does, so its pieces read the light tokens whatever the phone is set to.
  SRColors get _c => SRColors.light;

  // Nothing on this screen animates on its own. It used to: a robot bobbing
  // over a radar, which kept the screen repainting and, under a glass panel,
  // was enough to hand Android an "isn't responding" dialog on a
  // software-rendered device. The ground is painted once.

  @override
  void initState() {
    super.initState();
    for (final f in [_emailFocus, _passFocus, _otpFocus, _newPassFocus, _confirmFocus]) {
      f.addListener(() {
        if (mounted) setState(() {});
      });
    }
    // TEMP-DRIVER-PREFILL (removed before commit)
    const devEmail = String.fromEnvironment('SR_EMAIL');
    const devEmail2 = String.fromEnvironment('SR_EMAIL2');
    const devPassword = String.fromEnvironment('SR_PASSWORD');
    final pick = _app.savedAccounts.isEmpty ? devEmail : devEmail2;
    if (pick.isNotEmpty) {
      email.text = pick;
      password.text = devPassword;
    }
    // END TEMP-DRIVER-PREFILL
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _reduce = MediaQuery.of(context).disableAnimations;
      setState(() {});
    });
  }

  @override
  void dispose() {
    _emailFocus.dispose();
    _passFocus.dispose();
    _otpFocus.dispose();
    _newPassFocus.dispose();
    _confirmFocus.dispose();
    email.dispose();
    password.dispose();
    otp.dispose();
    newPass.dispose();
    confirmPass.dispose();
    super.dispose();
  }

  /// The web rule, and now actually applied: one door signs straight in,
  /// several open the chooser. `postSignInRoute` is where that is decided —
  /// this screen only navigates to whatever it answers.
  Future<void> _signIn() async {
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    final err = await _app.signIn(email.text.trim(), password.text);
    if (!mounted) return;
    setState(() {
      busy = false;
      error = err;
    });
    // `...AndRemoveUntil`, not `pushReplacement`: this screen is also the
    // "Add another account" door, reached by a push from inside a shell. A
    // replacement there left the previous account's screens underneath, and
    // Back walked into them holding the new account's session.
    if (err == null) {
      Navigator.of(context)
          .pushNamedAndRemoveUntil(_app.postSignInRoute, (_) => false);
    }
  }

  /* ---- the two code flows ---------------------------------------------- */

  /// What the current step is for. The server keeps the two kinds of challenge
  /// apart (a reset code cannot be walked into a sign-in), so every call has
  /// to say which it means.
  String get _purpose => mode >= 3 ? 'password_reset' : 'sign_in';

  /// Ask for a code, for whichever of the two reasons we are here.
  ///
  /// The identifier is the same field the password form uses, because the
  /// server resolves an address OR a mobile number — which is the whole point:
  /// most accounts here have no mailbox, and a parent only ever knows their
  /// number.
  Future<void> _sendCode({String? schoolId}) async {
    final who = email.text.trim();
    if (who.isEmpty) {
      setState(() => error = 'Enter your email address or mobile number first.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    final result = mode >= 3
        ? await _app.startPasswordReset(who)
        : await _app.requestSignInCode(who, schoolId: schoolId);
    if (!mounted) return;
    // Linked to more than one school: nothing was sent. Ask which, and send
    // through that school only.
    if (result.needsSchool) {
      setState(() => busy = false);
      final picked = await _pickSchool(result.schools);
      if (picked != null && mounted) await _sendCode(schoolId: picked.id);
      return;
    }
    setState(() {
      busy = false;
      if (!result.ok) {
        error = result.message;
        return;
      }
      /*
        The mailed-link ending, and only a reset can reach it: an account that
        belongs to no school has no gateway to send an SMS on, so the server
        falls back to Supabase's own mailer. There is no code to type, so the
        screen says where to go and looks and stops here.
      */
      if (result.isLink) {
        _challenge = null;
        mode = 0;
        notice = 'We have emailed a reset link to ${result.sentTo}. '
            'Open it to choose a new password.';
        return;
      }
      _challenge = result;
      otp.clear();
      final reset = mode >= 3;
      mode = reset ? 4 : 2;
      // "The latest code", not "a code was just sent": for a login the school
      // has just created the server hands back the OTP the school already
      // sent rather than texting a second one, and the answer is
      // deliberately the same shape either way.
      notice = reset
          ? '${result.bySms ? 'Code sent by SMS to' : 'Code sent to'} ${result.sentTo} — '
              'it expires in ${result.expiresInMinutes} minutes.'
          : 'Enter the latest code sent to ${result.sentTo}'
              '${result.bySms ? ' by SMS' : ''} — it works for ${result.expiresInMinutes} minutes.';
    });
  }

  /// "Which school?" — for a number linked to several. Null if dismissed.
  Future<LinkedSchool?> _pickSchool(List<LinkedSchool> schools) {
    return showModalBottomSheet<LinkedSchool>(
      context: context,
      showDragHandle: true,
      builder: (sheet) {
        final c = sheet.sr;
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Which school?',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                Text('This number is linked to more than one school. '
                    'Choose one and we will send the code from it.',
                    style: TextStyle(fontSize: 12.5, color: c.muted)),
                const SizedBox(height: 12),
                Flexible(
                  child: ListView(
                    shrinkWrap: true,
                    children: [
                      for (final s in schools)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: Avatar(AppState.initialsOf(s.name), size: 40, hueShift: 2),
                          title: Text(s.name,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                          trailing: Icon(Icons.chevron_right, color: c.faint),
                          onTap: () => Navigator.of(sheet).pop(s),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  /// It did not arrive. The same challenge gets a new code, so this screen
  /// stays the screen it is on.
  Future<void> _resendCode() async {
    final id = _challenge?.challengeId;
    if (id == null) return;
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    final err = await _app.resendCode(_purpose, id);
    if (!mounted) return;
    setState(() {
      busy = false;
      error = err;
      notice = err == null ? 'A new code is on its way to ${_challenge!.sentTo}.' : null;
    });
  }

  /// Prove a sign-in code. The session it mints has already entered the single
  /// door, server-side, so this lands where a password sign-in lands.
  ///
  /// A new login lands there too, proved by the school's OTP — and the guard
  /// draws "Set your password" in that route's place (`firstPassword`) until
  /// the password is saved, then lets the app open where it was going.
  Future<void> _verifyOtp() async {
    final id = _challenge?.challengeId;
    if (id == null) {
      setState(() => error = 'Ask for a new code.');
      return;
    }
    if (otp.text.trim().length < 6) {
      setState(() => error = 'Enter the 6-digit code.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    final err = await _app.verifySignInCode(id, otp.text.trim());
    if (!mounted) return;
    setState(() {
      busy = false;
      error = err;
    });
    if (err == null) {
      Navigator.of(context)
          .pushNamedAndRemoveUntil(_app.postSignInRoute, (_) => false);
    }
  }

  /// Prove a reset code. What comes back is the ticket, and the next screen.
  Future<void> _verifyResetCode() async {
    final id = _challenge?.challengeId;
    if (id == null) {
      setState(() => error = 'Ask for a new code.');
      return;
    }
    if (otp.text.trim().length < 6) {
      setState(() => error = 'Enter the 6-digit code.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    final result = await _app.verifyPasswordResetCode(id, otp.text.trim());
    if (!mounted) return;
    setState(() {
      busy = false;
      error = result.message;
      if (result.ok) {
        _ticket = result;
        newPass.clear();
        confirmPass.clear();
        mode = 5;
      }
    });
  }

  /// Spend the ticket. Deliberately NOT a sign-in afterwards — the reset never
  /// minted a session, so there is nothing to land in, and typing the new
  /// password on the sign-in screen is the only proof it is the one they meant.
  Future<void> _setPassword() async {
    final id = _ticket?.challengeId;
    final ticket = _ticket?.ticket;
    if (id == null || ticket == null) {
      setState(() {
        error = 'This reset is no longer valid. Start again.';
        mode = 0;
      });
      return;
    }
    if (newPass.text.length < 8) {
      setState(() => error = 'Use at least 8 characters.');
      return;
    }
    if (newPass.text != confirmPass.text) {
      setState(() => error = 'The two passwords do not match.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
      notice = null;
    });
    final err = await _app.completePasswordReset(
      challengeId: id,
      ticket: ticket,
      password: newPass.text,
      confirmPassword: confirmPass.text,
    );
    if (!mounted) return;
    setState(() {
      busy = false;
      error = err;
      if (err == null) {
        password.text = '';
        newPass.clear();
        confirmPass.clear();
        _challenge = null;
        _ticket = null;
        mode = 0;
        notice = 'Password updated. Sign in with it now — any password you were '
            'using before has stopped working.';
      }
    });
  }

  /// Moving between steps clears the challenge, because a challenge belongs to
  /// the step that opened it: carrying one into another step is how a stale id
  /// ends up being proved against a code that was sent for something else.
  void _switchMode(int m) => setState(() {
        mode = m;
        error = null;
        notice = null;
        otp.clear();
        // Never 5: that step is only reached by proving a code, never by a tap.
        if (m < 2 || m == 3) {
          _challenge = null;
          _ticket = null;
        }
        if (m != 5) {
          newPass.clear();
          confirmPass.clear();
        }
      });

  // ─────────── pieces ───────────

  /// A field that lights up — see [_authField].
  Widget _field({
    required TextEditingController controller,
    required FocusNode focus,
    required String label,
    String? hint,
    required IconData icon,
    bool obscure = false,
    Widget? suffix,
    TextInputType? keyboard,
    void Function(String)? onSubmitted,
  }) =>
      _authField(
        context,
        colors: _c,
        controller: controller,
        focus: focus,
        label: label,
        hint: hint,
        icon: icon,
        obscure: obscure,
        suffix: suffix,
        keyboard: keyboard,
        onSubmitted: onSubmitted,
      );

  /// The header every step past the first carries: a way back, what this step
  /// is, and — on a code step — where the code actually went.
  ///
  /// The destination is the server's MASKED one (`9•••••1234`), not the text
  /// that was typed. It is the half that matters to somebody with three
  /// addresses, and until the code comes back nobody has proved they own it.
  Widget _stepHeader() {
    final c = _c;
    final sentTo = _challenge?.sentTo ?? email.text.trim();
    // Said as the server's own minutes: the window is topped up when the code
    // is proved, so "expires with the code" would be wrong both ways.
    final minutes = _ticket?.expiresInMinutes ?? 5;
    final expiry = 'set it now, this step expires in $minutes '
        '${minutes == 1 ? 'minute' : 'minutes'}.';
    final (String title, String lead, int back) = switch (mode) {
      2 => ('Enter the code', 'Sent to $sentTo', 1),
      3 => (
          'Forgot your password?',
          'We send a 6-digit code to the email or mobile number on your account.',
          0
        ),
      4 => ('Enter the code', 'Sent to $sentTo', 3),
      _ => ('Choose a new password', 'Code verified — $expiry', 0),
    };

    return Row(children: [
      GestureDetector(
        onTap: busy ? null : () => _switchMode(back),
        child: Container(
          width: 32,
          height: 32,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: c.page,
            borderRadius: BorderRadius.circular(11),
            border: Border.all(color: c.hairline),
          ),
          child: Icon(Icons.arrow_back, size: 17, color: c.ink),
        ),
      ),
      const SizedBox(width: 11),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title,
              style: const TextStyle(
                  fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: -0.2)),
          Text(lead,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, color: c.muted)),
        ]),
      ),
    ]);
  }

  /* ---- the one button, on six steps ------------------------------------- */

  String get _actionLabel => switch (mode) {
        0 => 'Sign In',
        1 => 'Send code',
        2 => 'Verify & sign in',
        3 => 'Send me a code',
        4 => 'Verify code',
        _ => 'Update password',
      };

  IconData get _actionIcon => switch (mode) {
        0 => Icons.login,
        2 => Icons.login_outlined,
        5 => Icons.lock_reset,
        _ => Icons.send_outlined,
      };

  VoidCallback get _action => switch (mode) {
        0 => _signIn,
        1 || 3 => _sendCode,
        2 => _verifyOtp,
        4 => _verifyResetCode,
        _ => _setPassword,
      };

  /// Password ⇄ OTP as a segmented track with a sliding thumb, instead of a
  /// text link that read as fine print.
  Widget _modeToggle() {
    final c = _c;
    Widget half(int m, String label, IconData icon) {
      final on = mode == m;
      return Expanded(
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: busy || on ? null : () => _switchMode(m),
          child: Center(
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(icon, size: 15, color: on ? c.brandInk : c.muted),
              const SizedBox(width: 7),
              Text(label,
                  style: TextStyle(
                      fontSize: 13,
                      fontWeight: on ? FontWeight.w600 : FontWeight.w500,
                      color: on ? c.brandInk : c.muted)),
            ]),
          ),
        ),
      );
    }

    return Container(
      height: 44,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: c.page,
        borderRadius: BorderRadius.circular(15),
        border: Border.all(color: c.hairline),
      ),
      child: Stack(children: [
        AnimatedAlign(
          alignment: mode == 0 ? Alignment.centerLeft : Alignment.centerRight,
          duration: Duration(milliseconds: _reduce ? 0 : 240),
          curve: Curves.easeOutCubic,
          child: FractionallySizedBox(
            widthFactor: 0.5,
            heightFactor: 1,
            child: Container(
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(11),
                boxShadow: [
                  BoxShadow(
                      blurRadius: 9,
                      offset: const Offset(0, 2),
                      color: c.brandSolid2.withValues(alpha: 0.15)),
                ],
              ),
            ),
          ),
        ),
        Row(children: [
          half(0, 'Password', Icons.lock_outline),
          half(1, 'One-time code', Icons.sms_outlined),
        ]),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    // The website's sign-in, at phone width: the mark and the name across the
    // top of a navy page, and the form on a light card in its middle
    // (`school-erp/src/app/(signin)/login`). The page is navy in both themes,
    // and the card light in both, as on the web.
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: kSignInNavy,
        body: SignedOutGround(
          child: SafeArea(
            child: CustomScrollView(slivers: [
              SliverFillRemaining(
                hasScrollBody: false,
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 544),
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 18, 16, 20),
                      child: Column(children: [
                        const _SignInHeader(),
                        const Spacer(),
                        const SizedBox(height: 24),
                        Theme(data: _lightForm, child: _SignInCard(child: _form())),
                        const SizedBox(height: 24),
                        const Spacer(),
                        Text(kPoweredBy,
                            style: TextStyle(
                                fontSize: 8.5,
                                fontWeight: FontWeight.w600,
                                letterSpacing: 1.4,
                                color: Colors.white.withValues(alpha: 0.6))),
                      ]),
                    ),
                  ),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }

  /// What the card holds: password, or an OTP in two steps, or a reset.
  Widget _form() {
    final c = _c;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (mode < 2) ...[
        // The web card's own heading and line.
        const Text('Sign in',
            style: TextStyle(
                fontSize: 27,
                fontWeight: FontWeight.w700,
                height: 1.2,
                letterSpacing: -0.3,
                color: kSignInNavy)),
        const SizedBox(height: 3),
        Text(
            mode == 0
                ? 'Access your $kBrandName account'
                : 'We send a one-time code — no password needed.',
            style: TextStyle(fontSize: 13.5, color: c.muted)),
        const SizedBox(height: 16),
        _modeToggle(),
      ] else
        _stepHeader(),
      const SizedBox(height: 16),
      /*
       * The one field the password form asks, asked again by both code
       * flows — because the server resolves an ADDRESS or a MOBILE NUMBER
       * out of it, and a parent only ever knows the number.
       *
       * Its LABEL cannot be the same on both, though, and saying "Email
       * or mobile number" everywhere was wrong in both directions.
       *
       * On the password step a bare USERNAME works: `candidateEmails`
       * slugifies whatever is typed and matches it against every tenant's
       * synthetic `…@<code>.staff.local` / `.student.local` /
       * `.parent.local` address, which is how a teacher signs in with her
       * employee id. The label did not say so, so she tried her personal
       * address, which is not her login. The web says "Email, username or
       * mobile" here.
       *
       * On a CODE step a username is useless: nothing can be delivered to
       * a synthetic domain, so a code requested with one silently goes
       * nowhere. The web says so outright — "A username or employee ID
       * cannot receive one" — and that sentence is the whole reason the
       * two labels differ.
       */
      if (mode == 0 || mode == 1 || mode == 3) ...[
        _field(
          controller: email,
          focus: _emailFocus,
          label: mode == 0 ? 'Email, username or mobile' : 'Email address or mobile number',
          hint: mode == 0
              ? 'Enter your email, username or mobile'
              : 'Enter your email or mobile number',
          icon: Icons.mail_outline,
          keyboard: TextInputType.emailAddress,
          onSubmitted: mode == 0 ? null : (_) => busy ? null : _sendCode(),
        ),
        const SizedBox(height: 7),
        Text(
            switch (mode) {
              0 => 'Parents: use your mobile number.',
              _ => 'The code goes to your email or mobile. A username or employee ID cannot receive one.',
            },
            style: TextStyle(fontSize: 11.5, height: 1.35, color: c.faint)),
      ],
      if (mode == 0) ...[
        const SizedBox(height: 14),
        // "or OTP": a login the school has just created has no password
        // yet, and the OTP the school sent goes in this same field — the
        // server signs it in and the app asks for its password next.
        _field(
          controller: password,
          focus: _passFocus,
          label: 'Password or OTP',
          hint: 'Enter your password',
          icon: Icons.lock_outline,
          obscure: !_showPass,
          onSubmitted: (_) => busy ? null : _signIn(),
          suffix: IconButton(
            onPressed: () => setState(() => _showPass = !_showPass),
            icon: Icon(_showPass ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                size: 19, color: kSignInNavy),
            tooltip: _showPass ? 'Hide password' : 'Show password',
          ),
        ),
        const SizedBox(height: 9),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Text('New account? Enter the OTP your school sent.',
                style: TextStyle(fontSize: 11.5, height: 1.35, color: c.faint)),
          ),
          const SizedBox(width: 10),
          GestureDetector(
            // Step one of a reset, not a mailed link: the code goes to
            // whichever of the two this account can actually be reached on.
            onTap: busy ? null : () => _switchMode(3),
            child: const Text('Forgot password?',
                style: TextStyle(
                    fontSize: 12.5,
                    color: kSignInNavy,
                    decoration: TextDecoration.underline,
                    decorationColor: kSignInNavy)),
          ),
        ]),
      ],
      if (mode == 2 || mode == 4) ...[
        Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            boxShadow: [
              if (_otpFocus.hasFocus)
                BoxShadow(color: kSignInSky.withValues(alpha: 0.45), spreadRadius: 3),
            ],
          ),
          child: TextField(
            controller: otp,
            focusNode: _otpFocus,
            keyboardType: TextInputType.number,
            maxLength: 6,
            textAlign: TextAlign.center,
            autofillHints: const [AutofillHints.oneTimeCode],
            style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w700, letterSpacing: 14),
            decoration: InputDecoration(
              counterText: '',
              hintText: '······',
              hintStyle: TextStyle(fontSize: 26, letterSpacing: 14, color: c.faint),
              filled: true,
              fillColor: Colors.white,
              contentPadding: const EdgeInsets.symmetric(vertical: 15),
              border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: _fieldLine)),
              enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: _fieldLine)),
              focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: kSignInSky)),
            ),
            onSubmitted: (_) => busy ? null : (mode == 2 ? _verifyOtp() : _verifyResetCode()),
          ),
        ),
        const SizedBox(height: 9),
        Align(
          alignment: Alignment.centerRight,
          child: GestureDetector(
            // The same challenge, a new code — so this screen does not
            // restart and the id it is holding stays good. For the
            // school's OTP the server resends on the school's own row.
            onTap: busy ? null : _resendCode,
            child: const Text('Resend code',
                style: TextStyle(
                    fontSize: 12.5,
                    color: kSignInNavy,
                    decoration: TextDecoration.underline,
                    decorationColor: kSignInNavy)),
          ),
        ),
      ],
      if (mode == 5) ...[
        _field(
          controller: newPass,
          focus: _newPassFocus,
          label: 'New password',
          hint: 'Enter a new password',
          icon: Icons.lock_outline,
          obscure: !_showPass,
          suffix: IconButton(
            onPressed: () => setState(() => _showPass = !_showPass),
            icon: Icon(_showPass ? Icons.visibility_outlined : Icons.visibility_off_outlined,
                size: 19, color: kSignInNavy),
            tooltip: _showPass ? 'Hide password' : 'Show password',
          ),
        ),
        const SizedBox(height: 14),
        // Typed twice, like every password form here: a typo in something
        // obscured locks you out of the account you were recovering.
        _field(
          controller: confirmPass,
          focus: _confirmFocus,
          label: 'Confirm new password',
          hint: 'Enter it again',
          icon: Icons.lock_reset,
          obscure: !_showPass,
          onSubmitted: (_) => busy ? null : _setPassword(),
        ),
        const SizedBox(height: 8),
        Text('At least 8 characters. Pick something you have not used here before.',
            style: TextStyle(fontSize: 11.5, color: c.faint)),
      ],
      // Said BEFORE the password is typed, not after it is refused.
      // The phone can only hold so many signed-in logins, and finding
      // that out at the end of a form is finding it out too late.
      if (mode < 3 && !_app.canAddAccount && !_app.isShowroom) ...[
        const SizedBox(height: 12),
        _Banner(
            message: AppState.accountsFullMessage,
            tone: Tone.warning,
            icon: Icons.group_off_outlined),
      ],
      // ── Why you are looking at this screen ──────────────────────────
      //
      // A deactivated account is signed out mid-session now: the server
      // answers `reason: 'deactivated'` on a refresh or a session read,
      // and `_signOutDeactivated` revokes the session and lands here. Up
      // to this banner it landed here SILENTLY — the person was working
      // one moment and at the login screen the next, with their password
      // no longer being accepted and nothing on screen saying why, which
      // reads as the app having broken rather than as a decision the
      // office took. The browser says it in the same place and the same
      // shape (`src/lib/supabase/middleware.ts`).
      //
      // Read straight off the store rather than copied into `error` on
      // the way in: `error` is the form's own refusal and is cleared by
      // the next attempt, and this sentence has to outlive every failed
      // attempt an account that no longer exists will produce. `AppState`
      // owns the clearing — both sign-in paths drop it the moment
      // somebody gets in — so it goes when it stops being true.
      if (_app.deactivatedMessage != null) ...[
        const SizedBox(height: 12),
        _Banner(
            message: _app.deactivatedMessage!,
            tone: Tone.warning,
            icon: Icons.person_off_outlined),
      ],
      if (error != null) ...[
        const SizedBox(height: 12),
        _Banner(message: error!, tone: Tone.destructive, icon: Icons.error_outline),
      ],
      if (notice != null) ...[
        const SizedBox(height: 12),
        _Banner(message: notice!, tone: Tone.success, icon: Icons.check_circle_outline),
      ],
      const SizedBox(height: 18),
      BrandButton(
        busy ? (mode == 0 ? 'Signing in…' : 'Working…') : _actionLabel,
        icon: busy ? null : _actionIcon,
        onTap: busy ? null : _action,
      ),
      // No "Activate with OTP" button here any more (2026-12-05): a login
      // the school has just created types the school's OTP into the
      // password field above, and is asked for its password right after.
      const SizedBox(height: 14),
      const _LegalLine(),
    ]);
  }
}

/// The light form theme the sign-in card is drawn in, built once.
final ThemeData _lightForm = srTheme(Brightness.light);

/// A field's resting rim on the sign-in card: the web's navy at 18%.
const Color _fieldLine = Color(0xFFD3DBE1);

/// The mark, a rule and the name, across the top of the sign-in page — the
/// web's `.header`.
class _SignInHeader extends StatelessWidget {
  const _SignInHeader();

  @override
  Widget build(BuildContext context) {
    return Row(mainAxisAlignment: MainAxisAlignment.center, children: [
      const BrandLogo(size: 62),
      const SizedBox(width: 17),
      Container(width: 2, height: 43, color: kSignInSky),
      const SizedBox(width: 17),
      const Flexible(
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: BrandName(size: 34, color: Colors.white, accent: kSignInSky),
        ),
      ),
    ]);
  }
}

/// The web's sign-in card (`signin.module.css` `.card`): a pale blue sheet
/// with a sky rim, lifted off the navy by a dark shadow and a blue glow.
class _SignInCard extends StatelessWidget {
  const _SignInCard({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(20, 26, 20, 20),
      decoration: BoxDecoration(
        // color-mix(in oklab, #40a2e3 9%, white)
        color: const Color(0xFFEEF7FD),
        borderRadius: BorderRadius.circular(25),
        border: Border.all(color: kSignInSky),
        boxShadow: [
          BoxShadow(
              color: Colors.black.withValues(alpha: 0.55),
              blurRadius: 60,
              spreadRadius: -20,
              offset: const Offset(0, 24)),
          BoxShadow(
              color: kSignInSky.withValues(alpha: 0.5),
              blurRadius: 70,
              spreadRadius: -24),
        ],
      ),
      child: DefaultTextStyle.merge(
        style: const TextStyle(color: kSignInNavy),
        child: child,
      ),
    );
  }
}

/// "By signing in you agree to our Terms and Privacy Policy." — the web card's
/// last line, its two links opening the website's own pages.
class _LegalLine extends StatelessWidget {
  const _LegalLine();

  @override
  Widget build(BuildContext context) {
    final c = SRColors.light;
    final style = TextStyle(fontSize: 11.5, height: 1.4, color: c.muted);
    Widget link(String label, String path) => GestureDetector(
          onTap: () => launchUrl(Uri.parse('${RecordApi.baseUrl}$path'),
              mode: LaunchMode.externalApplication),
          child: Text(label,
              style: style.copyWith(
                  decoration: TextDecoration.underline, decorationColor: c.muted)),
        );
    return Wrap(alignment: WrapAlignment.center, children: [
      Text('By signing in you agree to our ', style: style),
      link('Terms', '/terms'),
      Text(' and ', style: style),
      link('Privacy Policy', '/privacy'),
      Text('.', style: style),
    ]);
  }
}

/// A field as the website draws one: its label above it, a red asterisk for
/// a field the form needs, a white well with the icon in it, and a sky ring
/// round the well while it holds focus (`signin.module.css` `.field`).
///
/// The ring reads `focus.hasFocus` at build time, so the screen using it must
/// rebuild when focus moves — both screens in this file listen to their focus
/// nodes for exactly that.
///
/// [colors] pins the tokens: the sign-in card is light in both themes, so it
/// passes [SRColors.light]; everything else reads the theme's.
Widget _authField(
  BuildContext context, {
  required TextEditingController controller,
  required FocusNode focus,
  required String label,
  String? hint,
  required IconData icon,
  SRColors? colors,
  bool obscure = false,
  Widget? suffix,
  TextInputType? keyboard,
  Iterable<String>? autofillHints,
  void Function(String)? onSubmitted,
}) {
  final c = colors ?? context.sr;
  final light = c.card.computeLuminance() > 0.5;
  final on = focus.hasFocus;
  // The web's field ink is its navy; on a dark card that would vanish.
  final ink = light ? c.brandSolid2 : c.brandInk;
  OutlineInputBorder ring(Color color) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: color));
  return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
    // The asterisk is its own Text, so the label still reads (and is found)
    // as the label alone.
    Row(children: [
      Flexible(
        child: Text(label,
            style: TextStyle(
                fontSize: 13, fontWeight: FontWeight.w600, color: light ? ink : c.ink)),
      ),
      ExcludeSemantics(
        child: Text(' *',
            style: TextStyle(
                fontSize: 13, fontWeight: FontWeight.w600, color: c.tone[Tone.destructive])),
      ),
    ]),
    const SizedBox(height: 6),
    AnimatedContainer(
      duration: const Duration(milliseconds: 190),
      curve: Curves.easeOut,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        boxShadow: [
          // box-shadow: 0 0 0 3px rgb(64 162 227 / .45)
          BoxShadow(
            spreadRadius: on ? 3 : 0,
            color: kSignInSky.withValues(alpha: on ? 0.45 : 0),
          ),
        ],
      ),
      child: TextField(
        controller: controller,
        focusNode: focus,
        obscureText: obscure,
        keyboardType: keyboard,
        autofillHints: autofillHints,
        onSubmitted: onSubmitted,
        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: c.ink),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: TextStyle(fontSize: 14, color: c.muted),
          prefixIcon: Icon(icon, size: 19, color: ink),
          suffixIcon: suffix,
          filled: true,
          fillColor: light ? Colors.white : c.card,
          contentPadding: const EdgeInsets.fromLTRB(2, 15, 14, 15),
          border: ring(light ? _fieldLine : c.hairline),
          enabledBorder: ring(light ? _fieldLine : c.hairline),
          focusedBorder: ring(kSignInSky),
        ),
      ),
    ),
  ]);
}

/// A message the form can hand back, in the tone's own colours rather than
/// as a loose coloured line.
class _Banner extends StatelessWidget {
  const _Banner({required this.message, required this.tone, required this.icon});
  final String message;
  final Tone tone;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.fromLTRB(11, 9, 11, 9),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(13),
        border: Border.all(color: c.tone[tone]!.withValues(alpha: 0.22)),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, size: 15, color: c.tone[tone]),
        const SizedBox(width: 7),
        Expanded(
          child: Text(message,
              style: TextStyle(fontSize: 12.5, height: 1.35, color: c.chipInk[tone])),
        ),
      ]),
    );
  }
}

/// The sign-in card. GlassPanel's shape, lit: a brand-tinted sheen down the
/// glass, a highlight along the top edge and a deeper lift off the canvas.
class _AuthCard extends StatelessWidget {
  const _AuthCard({required this.child, required this.padding});
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(26),
        boxShadow: [
          BoxShadow(
              blurRadius: 42,
              offset: const Offset(0, 20),
              color: c.brandSolid2.withValues(alpha: dark ? 0.40 : 0.16)),
          BoxShadow(
              blurRadius: 9,
              offset: const Offset(0, 3),
              color: c.brandSolid2.withValues(alpha: dark ? 0.22 : 0.07)),
        ],
      ),
      // No `BackdropFilter` here, deliberately.
      //
      // Elsewhere in the app glass sits over content — a list, a dashboard —
      // and the blur is the whole point. On the login it sits over a smooth
      // wash and a soft hero glow, where a real blur is all but invisible: a
      // tinted translucent fill is indistinguishable from it. It is also the
      // single most expensive thing on the screen, because the filter re-reads
      // the layer beneath it, and on a software-rendered device that was the
      // difference between a sign-in and an "isn't responding" dialog.
      child: ClipRRect(
        borderRadius: BorderRadius.circular(26),
        child: Container(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(26),
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [
                  Color.alphaBlend(
                      (dark ? Colors.white : c.washA).withValues(alpha: dark ? 0.05 : 0.28),
                      Color.alphaBlend(c.glass, c.canvas)),
                  Color.alphaBlend(c.glass, c.canvas),
                ],
              ),
              border: Border.all(
                  color: Colors.white.withValues(alpha: dark ? 0.09 : 0.55)),
            ),
            child: Stack(children: [
              // the lit top edge
              Positioned(
                top: 0,
                left: 26,
                right: 26,
                child: Container(
                  height: 1,
                  decoration: BoxDecoration(
                    gradient: LinearGradient(colors: [
                      Colors.white.withValues(alpha: 0),
                      Colors.white.withValues(alpha: dark ? 0.22 : 0.9),
                      Colors.white.withValues(alpha: 0),
                    ]),
                  ),
                ),
              ),
              Padding(padding: padding, child: child),
            ]),
          ),
      ),
    );
  }
}

// ═════════════════════════ Change password ═════════════════════════

/// Choosing your own password while signed in — the browser's
/// `/change-password`, and the profile page's password card, as one screen.
///
/// ── Held: the first sign-in on a password the school set ──────────────────
/// When the school creates or resets a login and ticks "change at next
/// sign-in" (0639), the web proxy keeps that browser on `/change-password`
/// until a new password is chosen. The app's `_guard` (`main.dart`) does the
/// same: while `AppState.mustChangePassword` is true, every guarded route
/// draws this screen in its own place, with no way back and one way out —
/// "Sign out instead", the same two buttons the browser offers. Once the
/// password changes, the flag clears and the guard draws the route that was
/// asked for, so the person lands exactly where the sign-in was taking them.
///
/// ── Held: a new login's FIRST password (2026-12-05) ──────────────────────
/// A login the school created by OTP has a random password nobody knows. Its
/// owner signs in on the ordinary sign-in form, the school's OTP in the
/// password field, and the same hold puts this screen up as "Set your
/// password" (`AppState.firstPassword`). Saved, the app opens. There is no separate
/// activation step on the sign-in screen any more.
///
/// ── Not held: "Change password" on the profile ───────────────────────────
/// Opened as its own route (`/change-password`), with a way back.
///
/// ── Why there is no "current password" field ────────────────────────────
/// The same reason the web's card has none: `updateUser` authenticates from
/// the live session, so the person typing has already proved who they are by
/// being signed in as them. A box that nothing checks only teaches people
/// that the box is decoration.
class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({super.key, this.forced, this.first});

  /// True when drawn by the guard. Null: decided from
  /// `AppState.mustChangePassword` as the screen opens.
  final bool? forced;

  /// A NEW login choosing its first password: the school created it by OTP
  /// and the owner has just signed in with that OTP. Null: decided from
  /// `AppState.firstPassword` as the screen opens. Only the words differ.
  final bool? first;

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final _pass = TextEditingController();
  final _confirm = TextEditingController();
  final _passFocus = FocusNode();
  final _confirmFocus = FocusNode();

  /// Read once: the flag clears the instant the change succeeds, and this
  /// screen must not turn into the voluntary one in the frame before it goes.
  late final bool _forced = widget.forced ?? _app.mustChangePassword;
  late final bool _first = _forced && (widget.first ?? _app.firstPassword);
  bool _show = false;
  bool _busy = false;
  bool _leaving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    for (final f in [_passFocus, _confirmFocus]) {
      f.addListener(() {
        if (mounted) setState(() {});
      });
    }
  }

  @override
  void dispose() {
    _pass.dispose();
    _confirm.dispose();
    _passFocus.dispose();
    _confirmFocus.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    // The web schema's rules, said before the request rather than after it.
    if (_pass.text.length < 8) {
      setState(() => _error = 'Use at least 8 characters.');
      return;
    }
    if (_pass.text != _confirm.text) {
      setState(() => _error = 'The two passwords do not match.');
      return;
    }
    // Taken before the await. When this screen is the guard's stand-in, the
    // success below clears the flag and the guard swaps the real route in —
    // this State is gone by the time the call returns, and so is `context`.
    final nav = Navigator.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final ownRoute = ModalRoute.of(context)?.settings.name == '/change-password';
    setState(() {
      _busy = true;
      _error = null;
    });
    final err = await _app.changeOwnPassword(_pass.text);
    if (err != null) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = err;
        });
      }
      return;
    }
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
          content: Text(_first
              ? 'Password set. Sign in with it from now on.'
              : _forced
                  ? 'Password changed. Use it the next time you sign in.'
                  : 'Password changed. It applies the next time you sign in.')));
    // A stand-in needs nothing more: the guard has already drawn the screen
    // the sign-in was going to. Only the screen's own route has to move.
    if (!ownRoute) return;
    if (_forced) {
      nav.pushNamedAndRemoveUntil(_app.postSignInRoute, (_) => false);
    } else {
      nav.maybePop();
    }
  }

  Future<void> _signOut() async {
    setState(() => _leaving = true);
    final nav = Navigator.of(context);
    final next = await _app.signOutAccount();
    nav.pushNamedAndRemoveUntil(next, (_) => false);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final who = _app.isShowroom ? '' : _app.account.name.trim();
    final working = _busy || _leaving;

    return PopScope(
      // Held means held: Back would only walk into a screen the guard is
      // going to draw this one over again.
      canPop: !_forced,
      child: SRScaffold(bar: false, children: [
        const SizedBox(height: 10),
        Row(children: [
          if (!_forced) ...[
            GestureDetector(
              onTap: working ? null : () => Navigator.of(context).maybePop(),
              child: Container(
                width: 34,
                height: 34,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: c.card,
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(color: c.hairline),
                ),
                child: Icon(Icons.chevron_left, size: 20, color: c.muted),
              ),
            ),
            const SizedBox(width: 12),
          ],
          const BrandLogo(size: 38),
          const SizedBox(width: 10),
          const BrandName(size: 20),
        ]),
        const SizedBox(height: 18),
        _AuthCard(
          padding: const EdgeInsets.fromLTRB(18, 18, 18, 18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Container(
                width: 40,
                height: 40,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: c.toneBg[Tone.brand],
                  borderRadius: BorderRadius.circular(13),
                ),
                child: Icon(Icons.key_outlined, size: 20, color: c.brandInk),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(
                      _first
                          ? 'Set your password'
                          : (_forced ? 'Choose your own password' : 'Change password'),
                      style: const TextStyle(
                          fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: -0.2)),
                  if (who.isNotEmpty)
                    Text('Signed in as $who',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12, color: c.muted)),
                ]),
              ),
            ]),
            const SizedBox(height: 14),
            // The browser's own sentences, so a person who meets this on both
            // is told the same thing twice rather than two different things.
            _Banner(
              message: _first
                  ? 'Your school has created your account and your OTP is verified. '
                      'Choose the password you will sign in with from now on.'
                  : _forced
                      ? 'The school set the password you just used. Pick a new one that '
                          'only you know before you carry on.'
                      : 'You are already signed in as yourself, so this does not ask for '
                          'your old one.',
              tone: _first ? Tone.success : (_forced ? Tone.warning : Tone.info),
              icon: _first
                  ? Icons.verified_user_outlined
                  : (_forced ? Icons.shield_outlined : Icons.info_outline),
            ),
            const SizedBox(height: 14),
            _authField(
              context,
              controller: _pass,
              focus: _passFocus,
              label: _first ? 'Password' : 'New password',
              icon: Icons.lock_outline,
              obscure: !_show,
              autofillHints: const [AutofillHints.newPassword],
              onSubmitted: (_) => _confirmFocus.requestFocus(),
              suffix: IconButton(
                onPressed: () => setState(() => _show = !_show),
                icon: Icon(_show ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                    size: 19, color: c.faint),
                tooltip: _show ? 'Hide password' : 'Show password',
              ),
            ),
            const SizedBox(height: 12),
            // Typed twice: a typo in something obscured is a lock-out from
            // the account this screen exists to secure.
            _authField(
              context,
              controller: _confirm,
              focus: _confirmFocus,
              label: _first ? 'Confirm password' : 'Confirm new password',
              icon: Icons.lock_reset,
              obscure: !_show,
              autofillHints: const [AutofillHints.newPassword],
              onSubmitted: (_) => working ? null : _save(),
            ),
            const SizedBox(height: 8),
            Text('At least 8 characters.', style: TextStyle(fontSize: 11.5, color: c.faint)),
            if (_error != null) ...[
              const SizedBox(height: 12),
              _Banner(message: _error!, tone: Tone.destructive, icon: Icons.error_outline),
            ],
            const SizedBox(height: 16),
            BrandButton(
              _busy
                  ? 'Saving…'
                  : (_first
                      ? 'Set password & open'
                      : (_forced ? 'Save and continue' : 'Change password')),
              icon: _busy ? null : Icons.check,
              onTap: working ? null : _save,
            ),
            if (_forced) ...[
              const SizedBox(height: 10),
              BrandButton(
                _leaving ? 'Signing out…' : 'Sign out instead',
                ghost: true,
                icon: _leaving ? null : Icons.logout,
                onTap: working ? null : _signOut,
              ),
            ],
          ]),
        ),
        if (!_forced) ...[
          const SizedBox(height: 12),
          Text(
              'Cannot sign in at all? Use “Forgot password?” on the sign-in screen — '
              'the school sends a 6-digit code.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
        ],
      ]),
    );
  }
}

// ═════════════════════════ Workspace chooser ═════════════════════════

/// The web's door picker (`/choose-school`), as the app's own screen.
///
/// Every school AND kind this login holds — a teacher whose child is enrolled
/// at the same school gets two cards, because entering one is not entering the
/// other. The list is NOT built here: `memberships_for` is revoked from
/// `authenticated`, so a session cannot enumerate the schools it could reach.
/// It comes from `AppState.doors`, which the sign-in route filled in.
///
/// This used to be two `const` records — "Priya Sharma, Parent, Greenwood
/// High" and "Sunita Nair, Staff, Greenwood High" — and nothing ever navigated
/// here, so the fixtures were never seen and the promise on the sign-in screen
/// ("An account in more than one school or role picks its workspace after
/// sign-in") was never kept.
class WorkspaceChooserScreen extends StatefulWidget {
  const WorkspaceChooserScreen({super.key});

  @override
  State<WorkspaceChooserScreen> createState() => _WorkspaceChooserScreenState();
}

class _WorkspaceChooserScreenState extends State<WorkspaceChooserScreen> {
  final _app = AppState.I;

  /// The door being entered, so its own card shows the spinner rather than
  /// the whole screen going blank — and so a second tap cannot start a
  /// second `enter-door` against a session that is already moving.
  Door? _entering;
  String? _error;

  Future<void> _enter(Door door) async {
    if (_entering != null) return;
    setState(() {
      _entering = door;
      _error = null;
    });
    final err = await _app.enterDoor(door);
    if (!mounted) return;
    if (err != null) {
      setState(() {
        _entering = null;
        _error = err;
      });
      return;
    }
    /*
     * The landing comes from the DOOR, never from the cached role.
     *
     * This used to push `_app.homeRoute`, which reads `roleKey` — and
     * `enterDoor` calls `_resetLiveData()` (clearing `roleKey`) before
     * awaiting `loadPermissions()`, whose catch block swallows the failure and
     * only sets `sessionOffline`. So on a weak connection `roleKey` was still
     * empty here and `homeRoute` fell back to `activeSaved.home` — the
     * vault's last-known shell for this LOGIN, which is the shell of the door
     * just LEFT. A teacher-and-parent at one school tapped her Parent door
     * and landed in the staff shell, where every screen then read empty
     * because `session_identity` has her standing in the parent door.
     *
     * `enterDoor` has already returned null, which means the door was
     * entered; `Door.home` is what it was entered INTO. The web cannot
     * produce the old state because `enterDoor` there derives the landing
     * from `door.kind` and nothing else (src/lib/auth/enter-door.ts).
     */
    Navigator.of(context).pushNamedAndRemoveUntil(door.home, (_) => false);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final doors = _app.doors;
    return SRScaffold(bar: false, children: [
      const SizedBox(height: 26),
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        const BrandLogo(size: 46),
        const SizedBox(width: 10),
        const BrandName(size: 25),
      ]),
      const SizedBox(height: 26),
      const Text('Choose a workspace',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, letterSpacing: -0.2)),
      const SizedBox(height: 3),
      Center(
        child: Text(
            doors.length < 2
                ? 'This login opens one account.'
                : 'This login opens ${doors.length} accounts.',
            style: TextStyle(fontSize: 12.5, color: c.muted)),
      ),
      const SizedBox(height: 18),
      if (_error != null) ...[
        SRCard(
          child: Row(children: [
            Icon(Icons.error_outline, size: 18, color: c.tone[Tone.destructive]),
            const SizedBox(width: 9),
            Expanded(
              child: Text(_error!,
                  style: TextStyle(fontSize: 13, height: 1.35, color: c.ink)),
            ),
          ]),
        ),
        const SizedBox(height: 12),
      ],
      // A door list that never arrived is not an empty list — saying "no
      // accounts" to somebody who has two would be worse than saying nothing.
      if (doors.isEmpty) ...[
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Still reading your accounts',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
            const SizedBox(height: 6),
            Text(
                'The school has not answered yet. Pull back and sign in again '
                'if this does not clear.',
                style: TextStyle(fontSize: 13, height: 1.4, color: c.muted)),
          ]),
        ),
        const SizedBox(height: 12),
      ],
      for (final d in doors) ...[
        SRCard(
          onTap: _entering == null ? () => _enter(d) : null,
          child: Row(children: [
            // `isFamily`, so the third door kind is tinted as what it is.
            // Through `isParent` a pupil's own door took the staff hue and
            // the staff pill below — the card said "Staff" to a child.
            Avatar(AppState.initialsOf(d.schoolName),
                size: 46, hueShift: d.isFamily ? 1 : 2),
            const SizedBox(width: 13),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Flexible(
                    child: Text(d.schoolName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                  ),
                  const SizedBox(width: 8),
                  Pill(d.kindLabel, tone: d.isFamily ? Tone.brand : Tone.info),
                ]),
                const SizedBox(height: 2),
                Text(d.subtitle,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500, color: c.ink)),
                if (d.schoolCode.isNotEmpty)
                  Text(d.schoolCode, style: TextStyle(fontSize: 11.5, color: c.muted)),
              ]),
            ),
            if (_entering != null && _entering!.sameAs(d))
              const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2))
            else
              Icon(Icons.chevron_right, size: 20, color: c.faint),
          ]),
        ),
        const SizedBox(height: 12),
      ],
      Center(
        child: GestureDetector(
          onTap: () => Navigator.of(context).pushReplacementNamed('/login'),
          child: Text('Sign in with a different account',
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.brandInk)),
        ),
      ),
      const SizedBox(height: 16),
      Center(
        child: Text(kPoweredBy,
            style: TextStyle(
                fontSize: 8.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 1.4,
                color: c.faint.withValues(alpha: 0.75))),
      ),
    ]);
  }
}
