import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show RealtimeChannel;

import 'app_state.dart';
import 'chat_data.dart' show listConversations;
import 'comms_data.dart';
import 'desk_data.dart' show Desk;
import 'parent_screens.dart' show loadNoticeBoard;
import 'parent_screens2.dart' show countFamilyPostsSince;
import 'portal_data.dart' show Portal;

/// The red counts on the home screen's tiles: what is new and not yet read.
///
/// One place for all of them, so the staff and the family home read the same
/// figures and refresh them the same way: when the home screen opens, and
/// every time somebody comes BACK to it ([homeBadgeObserver]) — which is the
/// moment a count they have just cleared by reading must go down, and the
/// moment something that arrived while they were elsewhere must show.
class HomeBadges {
  HomeBadges._();

  /// Unread chat messages, across every conversation not archived.
  static final chat = ValueNotifier<int>(0);

  /// Staff: unread notices addressed to staff (`my_staff_inbox`, 0592).
  static final staffNotices = ValueNotifier<int>(0);

  /// Staff: unread post in the inbox that is not a notice.
  static final staffMessages = ValueNotifier<int>(0);

  /// Family: post sent to this family (SMS, WhatsApp, e-mail, push, bell)
  /// since they last opened Messages. A gateway delivery has no read receipt,
  /// so "seen" is this device's record of the last visit — see
  /// [markMessagesSeen].
  static final familyMessages = ValueNotifier<int>(0);

  /// Family: forms open today that nobody has submitted an answer to, one per
  /// child the form was sent to (`Portal.formsAwaiting`). Clears itself as
  /// they are answered.
  static final familyForms = ValueNotifier<int>(0);

  /// Family: help-desk tickets where somebody else (the school) wrote last,
  /// after this device last opened that ticket — see [markTicketSeen].
  static final familyHelpdesk = ValueNotifier<int>(0);

  static bool _running = false;

  /// Listening for "a notice went up" in this school — the web's
  /// `announceNotice` (`features/communication/notice-push.ts`) broadcasts on
  /// `notices:<school id>` the moment one is published. Re-armed whenever the
  /// school changes; dropped on sign-out.
  static RealtimeChannel? _noticeChannel;
  static String? _noticeSchool;

  static void _listenForNotices() {
    final app = AppState.I;
    final c = app.client;
    final school = app.liveSchoolId;
    if (c == null || app.session == null || school == null || app.isShowroom) {
      _noticeChannel?.unsubscribe();
      _noticeChannel = null;
      _noticeSchool = null;
      return;
    }
    if (_noticeChannel != null && _noticeSchool == school) return;
    _noticeChannel?.unsubscribe();
    _noticeSchool = school;
    _noticeChannel = c
        .channel('notices:$school')
        .onBroadcast(
          event: 'posted',
          // A notice went up: re-count, shortly, so a burst is one read.
          callback: (_) => noticesChanged(),
        )
        .subscribe();
  }

  static Timer? _inboxSoon;

  /// Re-count the staff Messages (and Notices) badges shortly — a burst of
  /// notifications is one read of the inbox, not one per row.
  static void inboxChanged() {
    final app = AppState.I;
    if (app.isShowroom || app.session == null) return;
    final role = app.roleKey;
    final family = role == 'parent' || role == 'student';
    _inboxSoon?.cancel();
    // A family's new notification is usually news on one of its own three
    // tiles — a message, a reply on a ticket, a form to answer.
    _inboxSoon = Timer(const Duration(milliseconds: 800),
        () => unawaited(family ? _familyTiles() : _staffInbox()));
  }

  static Timer? _noticesSoon;

  /// Re-count the Notices badge (and re-read the family board) shortly.
  static void noticesChanged() {
    _noticesSoon?.cancel();
    _noticesSoon = Timer(const Duration(milliseconds: 800), () => unawaited(refresh()));
  }

  /// Re-read every count. Best effort: a count that cannot be read keeps the
  /// last figure rather than flashing to nought.
  static Future<void> refresh() async {
    final app = AppState.I;
    _listenForNotices();
    if (_running || app.isShowroom || app.session == null) return;
    _running = true;
    try {
      final role = app.roleKey;
      final family = role == 'parent' || role == 'student';

      final jobs = <Future<void>>[
        _chat(),
        // A family's Notices badge is the board's own unread set; re-reading
        // the board is what makes a notice put up meanwhile count.
        if (family) loadNoticeBoard(),
        if (family) _familyTiles(),
        if (!family) _staffInbox(),
      ];
      await Future.wait(jobs);
    } catch (e) {
      debugPrint('[badges] refresh failed: $e');
    } finally {
      _running = false;
    }
  }

  static Timer? _chatSoon;

  /// Re-count chat shortly — a burst of messages (a busy class group) is one
  /// read, not one per message.
  static void chatChanged() {
    if (AppState.I.isShowroom || AppState.I.session == null) return;
    _chatSoon?.cancel();
    _chatSoon = Timer(const Duration(milliseconds: 800), () => unawaited(_chat()));
  }

  static Future<void> _chat() async {
    try {
      final convs = await listConversations();
      chat.value =
          convs.fold<int>(0, (n, c) => n + (c.archived ? 0 : c.unreadCount));
    } catch (e) {
      debugPrint('[badges] chat failed: $e');
    }
  }

  static Future<void> _staffInbox() async {
    final r = await Comms.inbox(limit: 150);
    if (r.error != null) return;
    var notices = 0, messages = 0;
    for (final p in r.rows) {
      if (!p.unread) continue;
      if (p.source == 'notice') {
        notices++;
      } else {
        messages++;
      }
    }
    staffNotices.value = notices;
    staffMessages.value = messages;
  }

  /* ── The family's three device-remembered tiles ─────────────────────── */

  /// Whose figures the family notifiers hold. A different login or school
  /// starts them from nought rather than showing the last family's counts
  /// while the new ones are read.
  static String? _familyOwner;

  /// `<profile id>.<school id>`: one phone holds several logins, and one
  /// login can be a parent at two schools.
  static String? get _owner {
    final app = AppState.I;
    final uid = app.session?.user.id;
    final school = app.liveSchoolId;
    if (uid == null || school == null) return null;
    return '$uid.$school';
  }

  static String _messagesKey(String owner) => 'badge.seen.messages.$owner';
  static String _deskKey(String owner) => 'badge.seen.helpdesk.$owner';

  static Future<void> _familyTiles() async {
    final app = AppState.I;
    if (app.isShowroom || app.session == null) return;
    final owner = _owner;
    if (owner == null) return;
    if (_familyOwner != owner) {
      _familyOwner = owner;
      familyMessages.value = 0;
      familyForms.value = 0;
      familyHelpdesk.value = 0;
    }
    await Future.wait([
      _familyMessages(owner),
      _familyForms(),
      _familyHelpdesk(owner),
    ]);
  }

  static Future<void> _familyMessages(String owner) async {
    try {
      final p = await SharedPreferences.getInstance();
      final key = _messagesKey(owner);
      final seen = DateTime.tryParse(p.getString(key) ?? '');
      if (seen == null) {
        // Never opened on this device: start counting from now, rather than
        // greeting a family with "99+" for the history the school sent before
        // they installed the app.
        await p.setString(key, DateTime.now().toUtc().toIso8601String());
        familyMessages.value = 0;
        return;
      }
      final n = await countFamilyPostsSince(seen.toLocal());
      if (n != null && _owner == owner) familyMessages.value = n;
    } catch (e) {
      debugPrint('[badges] family messages failed: $e');
    }
  }

  static Future<void> _familyForms() async {
    try {
      final ids = [
        for (final k in AppState.I.liveChildren) if (k.id != null) k.id!,
      ];
      // The children not read yet is not "no forms": keep the last figure.
      if (ids.isEmpty) return;
      final n = await Portal.formsAwaiting(ids);
      if (n != null) familyForms.value = n;
    } catch (e) {
      debugPrint('[badges] family forms failed: $e');
    }
  }

  static Future<void> _familyHelpdesk(String owner) async {
    try {
      final p = await SharedPreferences.getInstance();
      final key = _deskKey(owner);
      final seen = _readDeskSeen(p.getString(key));
      final base = DateTime.tryParse(seen['_base'] ?? '');
      if (base == null) {
        // First run on this device — same reason as Messages above.
        seen['_base'] = DateTime.now().toUtc().toIso8601String();
        await p.setString(key, jsonEncode(seen));
        familyHelpdesk.value = 0;
        return;
      }
      final replies = await Desk.repliesAwaitingMe();
      if (replies == null || _owner != owner) return;
      var n = 0;
      replies.forEach((ticket, at) {
        final opened = DateTime.tryParse(seen[ticket] ?? '');
        final since = opened != null && opened.isAfter(base) ? opened : base;
        if (at.isAfter(since.toLocal())) n++;
      });
      familyHelpdesk.value = n;
    } catch (e) {
      debugPrint('[badges] family helpdesk failed: $e');
    }
  }

  static Map<String, String> _readDeskSeen(String? raw) {
    if (raw == null || raw.isEmpty) return {};
    try {
      final m = jsonDecode(raw);
      if (m is! Map) return {};
      return {for (final e in m.entries) '${e.key}': '${e.value}'};
    } catch (_) {
      return {};
    }
  }

  /// The family opened Messages: everything up to now is seen. Clears the
  /// tile at once; the next refresh counts from here.
  static Future<void> markMessagesSeen() async {
    final app = AppState.I;
    if (app.isShowroom) return;
    final owner = _owner;
    if (owner == null) return;
    familyMessages.value = 0;
    try {
      final p = await SharedPreferences.getInstance();
      await p.setString(
          _messagesKey(owner), DateTime.now().toUtc().toIso8601String());
    } catch (e) {
      debugPrint('[badges] messages seen not saved: $e');
    }
  }

  /// The family opened one help-desk ticket: the school's reply on it is
  /// seen. Re-counted rather than decremented, because the tile counts
  /// tickets and this one may not have been counted at all.
  static Future<void> markTicketSeen(String ticketId) async {
    final app = AppState.I;
    final role = app.roleKey;
    if (app.isShowroom || ticketId.isEmpty) return;
    if (role != 'parent' && role != 'student') return;
    final owner = _owner;
    if (owner == null) return;
    try {
      final p = await SharedPreferences.getInstance();
      final key = _deskKey(owner);
      final seen = _readDeskSeen(p.getString(key));
      seen[ticketId] = DateTime.now().toUtc().toIso8601String();
      // Bounded: a ticket opened long ago and never again is not worth a
      // line in the preferences file for ever.
      if (seen.length > 200) {
        final keep = seen.entries.where((e) => e.key != '_base').toList()
          ..sort((a, b) => b.value.compareTo(a.value));
        final trimmed = {
          if (seen['_base'] != null) '_base': seen['_base']!,
          for (final e in keep.take(150)) e.key: e.value,
        };
        seen
          ..clear()
          ..addAll(trimmed);
      }
      await p.setString(key, jsonEncode(seen));
      await _familyHelpdesk(owner);
    } catch (e) {
      debugPrint('[badges] ticket seen not saved: $e');
    }
  }

  /// "3", "99+", or null for nothing — what a tile's badge takes.
  static String? label(int n) => n <= 0 ? null : (n > 99 ? '99+' : '$n');
}

/// Refreshes [HomeBadges] whenever a screen is popped back to a home screen.
class _HomeBadgeObserver extends NavigatorObserver {
  static const _homes = {'/home', '/staff'};

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (_homes.contains(previousRoute?.settings.name)) {
      unawaited(HomeBadges.refresh());
    }
  }
}

final homeBadgeObserver = _HomeBadgeObserver();

/// Put on a home screen: refreshes the counts once when the screen first opens.
/// Draws nothing.
class HomeBadgeKick extends StatefulWidget {
  const HomeBadgeKick({super.key});
  @override
  State<HomeBadgeKick> createState() => _HomeBadgeKickState();
}

class _HomeBadgeKickState extends State<HomeBadgeKick> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => unawaited(HomeBadges.refresh()));
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
