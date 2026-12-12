import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'app_state.dart';
import 'portal_data.dart' show portalBaseUrl;

/// Asking the server to fire the alert this phone just earned.
///
/// ── What was broken ───────────────────────────────────────────────────────
/// Mark a register in the BROWSER and the family hears about the absence on
/// up to four channels, because `saveAttendance` calls `notifyAlert(…)` →
/// `fireAlert`, which resolves the school's `communication_alert_rules` row,
/// its audience, its wording and its channels and queues `message_outbox`.
/// Mark the same register for the same child on the same morning from THIS
/// app and nobody was told — and `communication_alert_log` had no row either,
/// so "was this parent told" answered no with no explanation. The same went
/// for a leave applied or decided and for a ticket raised, answered or
/// settled, and a school's "always copy these people" was silently skipped
/// for every act taken on a phone.
///
/// None of that could be fixed on this side. `fireAlert` reads the rules, the
/// templates, the opt-outs and the routing policy inside the Node process;
/// there is no trigger on `attendance`, `tickets` or either leave table that
/// does it; and a client that resolved its own audience would be a second
/// rulebook, with the one in Dart being the wrong one. So the fix is a server
/// route — `src/app/api/mobile/alerts/route.ts` — and this is the one line
/// that reaches it.
///
/// ── Why a file of its own ─────────────────────────────────────────────────
/// Three unrelated data modules need it (`register_data`, `leave_data`,
/// `desk_data`), and the obvious shared home — `push.dart` — cannot have it:
/// `app_state.dart` imports `push.dart`, and the token this needs lives on
/// `AppState`.
///
/// ── The three rules every caller must keep ────────────────────────────────
///  1. **Fire and forget.** An alert that could not be queued must never fail
///     the write that caused it. The register is saved, the leave is decided,
///     the ticket is answered — none of that may be undone because the queue
///     is having a bad afternoon, which is the same rule `fireAlert` itself
///     keeps on the other side ("it never throws").
///  2. **Never shown to the user.** A failure here is a line in the device
///     log, not a toast. Telling a teacher "saved, but we could not notify
///     the parent" gives her nothing to do and reads as a failed save.
///  3. **Called AFTER the write succeeded**, never beside it. The server
///     proves the act happened by reading the row it left behind, so a ping
///     sent before the upsert lands is refused — correctly — as an event that
///     did not happen.
class AlertPing {
  AlertPing._();

  /// Short on purpose. Nothing is waiting on the answer, and a phone on one
  /// bar of signal must not hold a request open behind a save that already
  /// returned.
  static const _timeout = Duration(seconds: 15);

  static String get _base => portalBaseUrl.endsWith('/')
      ? portalBaseUrl.substring(0, portalBaseUrl.length - 1)
      : portalBaseUrl;

  /// Ask for one event.
  ///
  /// [event] is a key from `features/communication/alert-catalogue.ts`; the
  /// route refuses anything it is not, and refuses anything the app is not
  /// entitled to cause. [payload] names the ROW the act left behind and
  /// nothing else — every word the message will say is re-read server-side,
  /// because a client-supplied id is a request and not a fact.
  ///
  /// Returns nothing. There is deliberately no way for a caller to branch on
  /// the outcome: see rule 2 above.
  static Future<void> fire(String event, Map<String, dynamic> payload) async {
    if (portalBaseUrl.isEmpty) return;
    final token = AppState.I.session?.accessToken;
    if (token == null || token.isEmpty) return;

    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final req = await client
          .openUrl('POST', Uri.parse('$_base/api/mobile/alerts'))
          .timeout(_timeout);
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      req.headers.contentType = ContentType.json;
      req.write(jsonEncode({'event': event, 'payload': payload}));

      final res = await req.close().timeout(_timeout);
      final text = await res.transform(utf8.decoder).join().timeout(_timeout);

      /*
       * Read `ok`, never the status code.
       *
       * Every refusal ABOUT the request comes back 200 with `ok: false` and a
       * sentence — the convention every route under `/api/mobile` follows,
       * because captive portals rewrite non-2xx bodies into their own HTML. A
       * 4xx means the REQUEST was malformed, which is a bug in this file
       * rather than a fact about the school. Both are logged the same way and
       * neither is shown to anybody.
       */
      final decoded = jsonDecode(text);
      final m = decoded is Map ? decoded.cast<String, dynamic>() : null;
      if (m == null) {
        debugPrint('[alerts] $event: the server did not answer JSON');
        return;
      }
      if (m['ok'] == true) {
        debugPrint('[alerts] $event: ${m['status'] ?? 'accepted'}');
        return;
      }
      debugPrint('[alerts] $event refused: ${m['message'] ?? res.statusCode}');
    } catch (e) {
      // Rule 1. The act this reports on has already happened and stands.
      debugPrint('[alerts] $event could not be sent: $e');
    } finally {
      client.close(force: true);
    }
  }

  /// Fire several, one after the other, without anybody waiting.
  ///
  /// Sequential rather than `Future.wait`: a register with twelve absentees is
  /// twelve firings — one per child, because the message names the child and a
  /// single firing would tell every family about somebody else's — and twelve
  /// simultaneous requests off a phone is how a school's mobile data budget
  /// and its own rate limiter both notice. Nothing is waiting on the loop, so
  /// taking a second over it costs nobody anything.
  static Future<void> fireAll(List<(String, Map<String, dynamic>)> events) async {
    for (final (event, payload) in events) {
      await fire(event, payload);
    }
  }
}
