import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/app_state.dart';
import 'package:schooldemo_mobile/chat_data.dart';
import 'package:schooldemo_mobile/chat_monitor.dart';
import 'package:schooldemo_mobile/chat_screens.dart';
import 'package:schooldemo_mobile/theme.dart';
import 'package:schooldemo_mobile/web_parity.dart';

/// The parts of chat that are pure, and are shared with the web app by
/// agreement rather than by code.
///
/// The mention token is the clearest case: `src/features/chat/mentions.ts`
/// writes `@[Full Name](uuid)` into `messages.body`, and both sides read each
/// other's rows. A phone that wrote `@Name` instead would send a message the
/// browser renders as a raw string and the Mentions list never finds; one
/// that failed to strip the token would print the uuid at a parent. So the
/// round trip is tested in both directions.
void main() {
  const ravi = 'c0ffee00-1111-4222-8333-444455556666';
  const priya = 'deadbeef-aaaa-4bbb-8ccc-ddddeeeeffff';

  group('mentions', () {
    test('a token carries the name and the id', () {
      expect(mentionToken('Ravi Kulkarni', ravi), '@[Ravi Kulkarni]($ravi)');
    });

    test('stripping leaves @Name, which is what a preview shows', () {
      final body = 'Morning ${mentionToken('Ravi Kulkarni', ravi)} — PTM at 10?';
      expect(stripMentions(body), 'Morning @Ravi Kulkarni — PTM at 10?');
    });

    test('ids come back in first-appearance order, once each', () {
      final body = '${mentionToken('Ravi Kulkarni', ravi)} and '
          '${mentionToken('Priya Nair', priya)}, also '
          '${mentionToken('Ravi Kulkarni', ravi)} again';
      expect(mentionIdsIn(body), [ravi, priya]);
    });

    test('a body with no mention has no ids and is left alone', () {
      expect(mentionIdsIn('Just a sentence'), isEmpty);
      expect(stripMentions('Just a sentence'), 'Just a sentence');
      expect(stripMentions(null), '');
    });

    test('splitting hands the bubble runs of text and names to colour', () {
      final parts = splitMentions('Hi ${mentionToken('Priya Nair', priya)}!');
      expect(parts.length, 3);
      expect(parts[0], 'Hi ');
      expect((parts[1] as MentionRef).name, 'Priya Nair');
      expect((parts[1] as MentionRef).id, priya);
      expect(parts[2], '!');
    });

    test('a 36-character id is required, so an email is not a mention', () {
      // `@[Fees](office)` is a shape somebody could type by hand. It is not a
      // mention and must survive as written rather than being swallowed.
      const typed = 'Write to @[Fees](office) about it';
      expect(mentionIdsIn(typed), isEmpty);
      expect(stripMentions(typed), typed);
    });
  });

  group('what a list row says', () {
    Msg msg({String? body, List<Att> attachments = const [], bool deleted = false}) => Msg(
          id: 'm1',
          conversationId: 'c1',
          senderId: 's1',
          body: body,
          createdAt: DateTime(2026, 11, 20, 9, 5),
          deletedAt: deleted ? DateTime(2026, 11, 20, 9, 6) : null,
          attachments: attachments,
        );

    Att att(String name, String mime) =>
        Att(id: 'a1', fileName: name, mimeType: mime, sizeBytes: 2048);

    test('a deleted message says so instead of showing what it said', () {
      expect(msg(body: 'the thing I regret', deleted: true).preview,
          'This message was deleted');
    });

    test('an attachment with no words is named by what it is', () {
      expect(msg(attachments: [att('note.m4a', 'audio/mp4')]).preview, '🎤 Voice note');
      expect(msg(attachments: [att('ptm.jpg', 'image/jpeg')]).preview, '🖼 Photo');
      expect(msg(attachments: [att('Fee-receipt.pdf', 'application/pdf')]).preview,
          '📎 Fee-receipt.pdf');
    });

    test('words win over the attachment, with the token stripped', () {
      expect(
        msg(body: 'See this, ${mentionToken('Priya Nair', priya)}',
            attachments: [att('ptm.jpg', 'image/jpeg')]).preview,
        'See this, @Priya Nair',
      );
    });
  });

  group('file sizes', () {
    // The weight is on every attachment chip because it decides whether the
    // sender waits for the upload and whether the recipient pays for it on
    // mobile data. A limit printed as "52428800 B" says nothing.
    test('bytes, kilobytes and megabytes', () {
      expect(formatBytes(900), '900 B');
      expect(formatBytes(2048), '2 KB');
      expect(formatBytes(1024 * 1024 * 3 + 500), '3.0 MB');
      expect(formatBytes(maxAttachmentBytes), '50 MB');
    });

    test('the ceiling is the bucket\'s own, not a guess', () {
      // `chat-attachments` carries file_size_limit = 52428800 (0386). A
      // client number that disagreed would accept a file, spend thirty
      // seconds uploading it and then have it refused by a bare 413.
      expect(maxAttachmentBytes, 52428800);
      expect(maxAttachmentLabel, '50 MB');
    });

    test('a pending file knows when it is too big to send', () {
      final ok = PendingFile('small.png', Uint8List(1024), 'image/png');
      expect(ok.tooBig, isFalse);
      expect(ok.isImage, isTrue);
      final huge = PendingFile('huge.pdf', Uint8List(maxAttachmentBytes + 1), 'application/pdf');
      expect(huge.tooBig, isTrue);
    });
  });

  group('clocks and days', () {
    // Day labels are built from the LOCAL fields. In IST a UTC day boundary
    // would move everything said before 5:30am onto the day before — the
    // toISOString trap, one timezone over.
    test('today, yesterday, then the weekday, then the date', () {
      final now = DateTime.now();
      expect(dayLabel(now), 'Today');
      expect(dayLabel(now.subtract(const Duration(days: 1))), 'Yesterday');
      expect(dayLabel(now.subtract(const Duration(days: 30))), isNot('Today'));
    });

    test('the clock reads 12-hour with am/pm', () {
      expect(clockOf(DateTime(2026, 11, 20, 9, 5)), '9:05 am');
      expect(clockOf(DateTime(2026, 11, 20, 13, 0)), '1:00 pm');
      expect(clockOf(DateTime(2026, 11, 20, 0, 7)), '12:07 am');
      expect(clockOf(DateTime(2026, 11, 20, 12, 0)), '12:00 pm');
    });

    test('a list stamp is the clock today and a date a month ago', () {
      final now = DateTime.now();
      expect(listStamp(now), clockOf(now));
      expect(listStamp(now.subtract(const Duration(days: 1))), 'Yesterday');
      expect(listStamp(null), '');
    });
  });

  group('what a role is offered', () {
    // The web's two chat pages differ only in the flags they pass. A family
    // gets no send-later queue, no voice note, no saved replies, no block and
    // no way to take a thread off their own list — each for a reason written
    // out in `src/app/(parent)/parent/chat/page.tsx`. The phone must not
    // quietly hand them a door the browser withholds.
    test('a parent is offered the portal\'s set', () {
      AppState.I.roleKey = 'parent';
      final caps = ChatCaps.forSession();
      expect(caps.schedule, isFalse);
      expect(caps.voice, isFalse);
      expect(caps.savedReplies, isFalse);
      expect(caps.block, isFalse);
      expect(caps.hide, isFalse);
      expect(caps.broadcasts, isFalse);
      // ...and the recipient list is the four people a family escalates
      // through, not the school roll.
      expect(caps.curatedContacts, isTrue);
    });

    test('a student is a portal login too', () {
      AppState.I.roleKey = 'student';
      expect(ChatCaps.forSession().curatedContacts, isTrue);
    });

    test('staff keep all five, and browse the roll', () {
      for (final role in const ['staff', 'teacher', 'admin', 'super_admin']) {
        AppState.I.roleKey = role;
        final caps = ChatCaps.forSession();
        expect(caps.schedule, isTrue, reason: role);
        expect(caps.voice, isTrue, reason: role);
        expect(caps.savedReplies, isTrue, reason: role);
        expect(caps.block, isTrue, reason: role);
        expect(caps.hide, isTrue, reason: role);
        expect(caps.curatedContacts, isFalse, reason: role);
      }
      AppState.I.roleKey = '';
    });
  });

  _screens();

  group('a conversation names itself', () {
    Conv dm(String name, {String? label}) => Conv(
          id: 'c1',
          kind: 'dm',
          other: ChatPerson(id: 'p1', fullName: name, role: 'teacher'),
          unreadCount: 0,
          muted: false,
          notificationPreference: 'all',
          archived: false,
          archivedBySchool: false,
          contactLabel: label,
        );

    Conv group(String name, {required String kind, int members = 3, bool broadcast = false}) => Conv(
          id: 'c2',
          kind: 'group',
          group: GroupInfo(
            name: name,
            groupKind: kind,
            memberCount: members,
            sendPolicy: broadcast ? 'admins_only' : 'everyone',
            addPolicy: 'admins_only',
            editPolicy: 'admins_only',
            isBroadcast: broadcast,
          ),
          unreadCount: 0,
          muted: false,
          notificationPreference: 'all',
          archived: false,
          archivedBySchool: false,
        );

    test('a family is told who the person is to their child, not "Teacher"', () {
      // Three bare names and a header reading "Staff" is what this replaces:
      // the one word that is true of everybody in the building.
      expect(dm('Rachel D’Souza', label: 'Class teacher · LKG A').subtitle,
          'Class teacher · LKG A');
      expect(dm('Rachel D’Souza').subtitle, 'Teacher');
    });

    test('a group counts its members and says which kind it is', () {
      expect(group('LKG - A', kind: 'class', members: 24).subtitle,
          'Class group · 24 members');
      expect(group('Academics', kind: 'department', members: 1).subtitle,
          'Department group · 1 member');
      expect(group('Fee reminders', kind: 'custom', members: 40, broadcast: true).subtitle,
          'Broadcast · 40 members');
    });

    test('a thread keeps the same avatar tint every time it is opened', () {
      // Coloured by the title, never by the row's position: a list that
      // re-tints itself when a message arrives reads as a different list.
      final first = dm('Rachel D’Souza').hueShift;
      expect(dm('Rachel D’Souza').hueShift, first);
      expect(first, inInclusiveRange(0, 2));
    });

    test('a custom group is the only one whose roster may be edited', () {
      expect(group('Fee Desk', kind: 'custom').group!.isCustom, isTrue);
      expect(group('LKG - A', kind: 'class').group!.isCustom, isFalse);
    });
  });
}

/// The two screens, pumped with no database behind them.
///
/// There is no Supabase in a test, so every read answers nothing — which is
/// also exactly what a dead network looks like on a real phone. What must not
/// happen is a spinner that never stops (the office reads that as a school
/// whose conversations it cannot see) or a layout exception from the thread's
/// hand-rolled scaffold, which is the one screen in the app that does not use
/// `SRScaffold`.
void _screens() {
  group('the screens stand up without a database', () {
    testWidgets('the hub says it is opening the session, not "no conversations"',
        (tester) async {
      AppState.I.roleKey = 'parent';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const LiveChatHub(),
      ));
      await tester.pumpAndSettle();
      // Twice: the page's own heading, and the glass dock's Chat tab under it.
      expect(find.text('Chat'), findsNWidgets(2));
      expect(find.byType(CircularProgressIndicator), findsNothing);
      // Signed in with no token in hand is not an empty school.
      expect(find.textContaining('Opening your session'), findsOneWidget);
      expect(find.text('No conversations yet'), findsNothing);
    });

    testWidgets('a thread draws its header and composer, and offers a parent five of the six tools',
        (tester) async {
      AppState.I.roleKey = 'parent';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: LiveChatThread(conv: _conv()),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Rekha Pillai'), findsOneWidget);
      expect(find.text('Class teacher · LKG A'), findsOneWidget);
      expect(find.text('No messages yet'), findsOneWidget);
      // The composer: attach and emoji, and NOT the three a family does not
      // get — no microphone, no saved replies, no send-later.
      expect(find.byIcon(Icons.add_circle_outline), findsOneWidget);
      expect(find.byIcon(Icons.emoji_emotions_outlined), findsOneWidget);
      expect(find.byIcon(Icons.mic_none), findsNothing);
      expect(find.byIcon(Icons.bolt_outlined), findsNothing);
      expect(find.byIcon(Icons.schedule_send_outlined), findsNothing);
      expect(find.byIcon(Icons.send), findsOneWidget);
    });

    testWidgets('a desk gets all six', (tester) async {
      AppState.I.roleKey = 'staff';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: LiveChatThread(conv: _conv()),
      ));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.mic_none), findsOneWidget);
      expect(find.byIcon(Icons.bolt_outlined), findsOneWidget);
      expect(find.byIcon(Icons.schedule_send_outlined), findsOneWidget);
      AppState.I.roleKey = '';
    });

    testWidgets('the hub puts the lists on shortcuts — a family gets two, a desk three',
        (tester) async {
      AppState.I.roleKey = 'parent';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const LiveChatHub(),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Mentions'), findsOneWidget);
      expect(find.text('Starred'), findsOneWidget);
      expect(find.text('Scheduled'), findsNothing);
      // Never offered to a family, whatever the database might say.
      expect(find.text('Monitor'), findsNothing);
      for (final f in const ['All', 'Unread', 'Direct', 'Groups', 'Archived']) {
        expect(find.text(f), findsOneWidget, reason: f);
      }

      AppState.I.roleKey = 'staff';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const LiveChatHub(key: ValueKey('staff')),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Scheduled'), findsOneWidget);
      // No database, so nothing to watch, so no Monitor tile.
      expect(find.text('Monitor'), findsNothing);
      AppState.I.roleKey = '';
    }, skip: !appOnlyExtras);

    // The web's chat list: All, Unread and Archived, and the lists reached
    // from the ⋮ menu rather than a row of tiles.
    testWidgets('the hub draws the web\'s list: no shortcut tiles, three filters',
        (tester) async {
      AppState.I.roleKey = 'parent';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const LiveChatHub(),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Mentions'), findsNothing);
      expect(find.text('Starred'), findsNothing);
      for (final f in const ['All', 'Unread', 'Archived']) {
        expect(find.text(f), findsOneWidget, reason: f);
      }
      for (final f in const ['Direct', 'Groups']) {
        expect(find.text(f), findsNothing, reason: f);
      }
      AppState.I.roleKey = '';
    }, skip: appOnlyExtras);

    test('a family is never asked what it may monitor', () async {
      AppState.I.roleKey = 'parent';
      expect(await monitoredCount(), 0);
      final (rows, total) = await monitoredConversations();
      expect(rows, isEmpty);
      expect(total, 0);
      AppState.I.roleKey = '';
    });

    testWidgets('the monitored list says it is reconnecting rather than spinning', (tester) async {
      AppState.I.roleKey = 'staff';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const MonitoredChatsScreen(),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Monitored chats'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(find.textContaining('Still reconnecting'), findsOneWidget);
      AppState.I.roleKey = '';
    });

    testWidgets('a monitored thread offers the step-in composer only with the grant',
        (tester) async {
      AppState.I.roleKey = 'staff';
      MonitoredConv row({required bool intervene}) => MonitoredConv(
            id: '22222222-2222-4222-8222-222222222222',
            name: 'LKG - A',
            kind: 'class',
            people: const [],
            memberCount: 24,
            lastMessageAt: null,
            lastMessagePreview: null,
            reach: MonitorReach.section,
            canIntervene: intervene,
          );

      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: MonitoredThreadScreen(conv: row(intervene: false)),
      ));
      await tester.pumpAndSettle();
      expect(find.text('LKG - A'), findsOneWidget);
      expect(find.text('LIVE'), findsOneWidget);
      expect(find.textContaining('you can’t write in it'), findsOneWidget);
      expect(find.byIcon(Icons.send_rounded), findsNothing);

      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: MonitoredThreadScreen(key: const ValueKey('w'), conv: row(intervene: true)),
      ));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.send_rounded), findsOneWidget);
      expect(find.textContaining('CAME FROM A MONITOR'), findsOneWidget);
      AppState.I.roleKey = '';
    });

    testWidgets('an admins-only group says so in place of the composer\'s hint',
        (tester) async {
      AppState.I.roleKey = 'staff';
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: LiveChatThread(conv: _broadcast()),
      ));
      await tester.pumpAndSettle();
      // Nobody is an admin of this group in a test (there is no roster to
      // read), so the composer must refuse rather than take a message the
      // database would reject.
      expect(find.text('Only admins can post in this group'), findsOneWidget);
      expect(find.text('Only admins may post in this group.'), findsOneWidget);
      AppState.I.roleKey = '';
    });
  });
}

Conv _conv() => Conv(
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'dm',
      other: const ChatPerson(id: 'p1', fullName: 'Rekha Pillai', role: 'teacher'),
      unreadCount: 0,
      muted: false,
      notificationPreference: 'all',
      archived: false,
      archivedBySchool: false,
      contactLabel: 'Class teacher · LKG A',
    );

Conv _broadcast() => Conv(
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'group',
      group: const GroupInfo(
        name: 'Fee reminders',
        groupKind: 'custom',
        memberCount: 40,
        sendPolicy: 'admins_only',
        addPolicy: 'admins_only',
        editPolicy: 'admins_only',
        isBroadcast: true,
      ),
      unreadCount: 0,
      muted: false,
      notificationPreference: 'all',
      archived: false,
      archivedBySchool: false,
    );
