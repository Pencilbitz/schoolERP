import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/comms_compose.dart';
import 'package:schooldemo_mobile/comms_data.dart';
import 'package:schooldemo_mobile/comms_mailbox.dart';
import 'package:schooldemo_mobile/theme.dart';
import 'package:schooldemo_mobile/web_parity.dart';

/// The staff side of Communication used to be an OUTBOX wearing the word
/// mailbox: one flat list of campaigns, newest first, and no answer anywhere
/// in the app to "what was I told".
///
/// What these guard is that the four folders stayed VISIBLE and stayed
/// honest — the strip is the only thing telling somebody that a pile other
/// than the one on screen exists — and that the composer asks which of the two
/// acts it is about to perform before it lets anybody write a word.
void main() {
  Widget host(Widget child) => MaterialApp(
        theme: srTheme(Brightness.light),
        home: child,
      );

  /// `SRScaffold` lays its children out in a lazy `ListView`, so a control
  /// below the fold is not BUILT and `find.text` cannot see it. Anything this
  /// reaches for down the page has to be scrolled to first.
  Future<void> toBottom(WidgetTester tester) async {
    await tester.drag(find.byType(ListView).last, const Offset(0, -1400));
    await tester.pump(const Duration(milliseconds: 300));
  }

  group('the two doors', () {
    testWidgets('Messages opens on a list of every folder', (tester) async {
      await tester.pumpWidget(host(const StaffMessagesScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Messages'), findsWidgets);
      // The hub names every pile, received and sent, each as its own door.
      // Section headings are sentence case since the hero redesign.
      expect(find.text('Received'), findsOneWidget);
      expect(find.text('Inbox'), findsOneWidget);
      expect(find.text('Alerts'), findsOneWidget);
      expect(find.text('Sent by the school'), findsOneWidget);
      expect(find.text('Sent'), findsOneWidget);
      expect(find.text('Scheduled'), findsOneWidget);
      expect(find.text('Drafts'), findsOneWidget);
      expect(find.text('Waiting approval'), findsOneWidget);

      // The other door is named, because nothing else on this screen would
      // tell somebody it exists. App-only: the web's menu names both pages.
      await toBottom(tester);
      expect(find.text('Notice board'),
          appOnlyExtras ? findsOneWidget : findsNothing);
    });

    testWidgets('Inbox and Sent pages carry the channel tabs', (tester) async {
      for (final f in [MailFolder.inbox, MailFolder.sent, MailFolder.alerts]) {
        await tester.pumpWidget(host(StaffMessagesScreen(folder: f)));
        await tester.pump(const Duration(milliseconds: 600));
        expect(find.text('All'), findsWidgets);
        // The strip scrolls sideways, so only its first tabs are built here.
        expect(find.text('Notification'), findsOneWidget);
        // SMS and WhatsApp were withdrawn on 2026-12-18 and have no tab.
        expect(find.text('SMS'), findsNothing);
        expect(find.text('WhatsApp'), findsNothing);
      }

      // A drafts page has no channel to sort by, and gets its own lens.
      await tester.pumpWidget(
          host(const StaffMessagesScreen(folder: MailFolder.drafts)));
      await tester.pump(const Duration(milliseconds: 600));
      expect(find.text('Notification'), findsNothing);
      // The lens chips are app-only (`web_parity.dart`).
      expect(find.text('Sent back'),
          appOnlyExtras ? findsOneWidget : findsNothing);
    });

    testWidgets('the board has no inbox, and says "on the board"',
        (tester) async {
      await tester.pumpWidget(host(const StaffNoticesScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Notice board'), findsWidgets);
      // A notice is published, not delivered, and a strip saying "Sent" over a
      // board would be describing the wrong act.
      expect(find.text('On the board'), findsOneWidget);
      expect(find.text('Scheduled'), findsOneWidget);
      expect(find.text('Drafts'), findsOneWidget);
      // Post arrives as post and is read under Messages. There is no second
      // inbox here.
      expect(find.text('Inbox'), findsNothing);
      // The cross-link to Messages is app-only.
      expect(find.text('Messages'),
          appOnlyExtras ? findsOneWidget : findsNothing);
    });

    testWidgets('the notices-or-messages lens is gone — the screen IS the split',
        (tester) async {
      await tester.pumpWidget(host(const StaffMessagesScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Everything'), findsNothing);

      // The tag strip is built from the tags actually present, so with nothing
      // tagged there is no strip. A row reading "All tags" and nothing else is
      // a control that does nothing.
      expect(find.text('All tags'), findsNothing);
    });

    testWidgets('a hub tile opens that folder as its own page', (tester) async {
      await tester.pumpWidget(host(const StaffMessagesScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      await tester.tap(find.text('Inbox'));
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pump(const Duration(milliseconds: 400));

      // Its own page, with that folder's own options and empty sentence.
      // The lens chips are app-only (`web_parity.dart`).
      expect(find.text('Unread only'),
          appOnlyExtras ? findsOneWidget : findsNothing);
      expect(find.text('Nothing has been sent to you yet'), findsOneWidget);
    });

    testWidgets('a drafts page says nothing will send a draft', (tester) async {
      await tester.pumpWidget(
          host(const StaffMessagesScreen(folder: MailFolder.drafts)));
      await tester.pump(const Duration(milliseconds: 600));

      // The empty state is the folder's own sentence, not a generic one: a
      // person in Drafts is told that nothing will send a draft on its own.
      expect(find.text('No drafts'), findsOneWidget);
    });

    testWidgets('a deep link opens on its own folder', (tester) async {
      await tester.pumpWidget(
          host(const StaffMessagesScreen(folder: MailFolder.scheduled)));
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Nothing is waiting on a date'), findsOneWidget);
    });

    testWidgets('the old route still opens the half holding the Inbox',
        (tester) async {
      await tester.pumpWidget(host(const StaffCommsScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('Inbox'), findsOneWidget);
    });
  });

  group('the composer asks which of the two it is', () {
    testWidgets('a door that already answered is not asked again',
        (tester) async {
      await tester
          .pumpWidget(host(const StaffComposeScreen(kind: 'notice')));
      await tester.pump(const Duration(milliseconds: 600));

      // Opened from the Notices tile: the question is settled, so it is not
      // put on screen — and there is no control offering to contradict it.
      expect(find.text('What are you writing?'), findsNothing);
      expect(find.text('How it travels'), findsNothing);
      expect(find.text('New notice'), findsOneWidget);

      await tester
          .pumpWidget(host(const StaffComposeScreen(kind: 'message')));
      await tester.pump(const Duration(milliseconds: 600));
      expect(find.text('What are you writing?'), findsNothing);
      expect(find.text('How it travels'), findsOneWidget);
      expect(find.text('New message'), findsOneWidget);
    });

    testWidgets('the first question is notice or message', (tester) async {
      await tester.pumpWidget(host(const StaffComposeScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      expect(find.text('What are you writing?'), findsOneWidget);
      expect(find.text('Notice'), findsOneWidget);
      expect(find.text('Message'), findsOneWidget);

      // Nothing to choose about carriers yet: a notice has no answer to give
      // about them, so the card is not drawn at all.
      expect(find.text('How it travels'), findsNothing);

      // And unanswered, the button names the one question that is open rather
      // than saying "finish the form".
      await toBottom(tester);
      expect(find.text('Notice or message?'), findsOneWidget);
    });

    testWidgets('choosing Message opens the carriers; Notice does not',
        (tester) async {
      await tester.pumpWidget(host(const StaffComposeScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      await tester.tap(find.text('Message'));
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.text('How it travels'), findsOneWidget);
      // The board is not a way of sending a message — it is the other answer
      // to the first question — so it is offered as an extra copy instead.
      expect(find.text('Put it on the notice board as well'), findsOneWidget);

      await tester.tap(find.text('Notice'));
      await tester.pump(const Duration(milliseconds: 400));
      // A card with one option reads as a broken control, so it is not drawn.
      expect(find.text('How it travels'), findsNothing);
      await toBottom(tester);
      expect(find.textContaining('goes on the board the moment'), findsWidgets);
    });

    testWidgets('a schedule is offered for either of them', (tester) async {
      await tester.pumpWidget(host(const StaffComposeScreen(kind: 'notice')));
      await tester.pump(const Duration(milliseconds: 600));
      await toBottom(tester);

      expect(find.text('When does it go out?'), findsOneWidget);
      expect(find.text('As soon as I send it'), findsOneWidget);
      expect(find.text('Pick a time'), findsOneWidget);
    });
  });

  group('the vocabulary both sides share', () {
    test('a group of one gets its own audience word', () {
      // The whole point of 0589: a staff-only notice must not claim the whole
      // school, because the notice board is read off that column and
      // `notice_visible_to_me` has a correct staff arm that 'all' defeats.
      expect(audienceOf(const [CommsSegment(kind: 'staff')]), 'staff');
      expect(audienceOf(const [CommsSegment(kind: 'parents')]), 'parents');
      expect(audienceOf(const [CommsSegment(kind: 'students')]), 'students');
    });

    test('two groups cannot be said in one word, so they are not', () {
      expect(
        audienceOf(const [
          CommsSegment(kind: 'staff'),
          CommsSegment(kind: 'parents'),
        ]),
        'all',
      );
      // And the two kinds the old five-word vocabulary has no word for stay
      // 'all' rather than being given one the board cannot read.
      expect(audienceOf(const [CommsSegment(kind: 'applicants')]), 'all');
      expect(audienceOf(const []), 'all');
    });

    test('a dotted purpose key is turned into a sentence', () {
      // An inbox row for an automatic alert has no campaign title to show, and
      // `alert.fee.due_reminder` is not something to put in front of anybody.
      expect(describePurpose('fee.reminder'), 'Fee due reminder');
      expect(
        describePurpose('alert.attendance.student_absent'),
        'Attendance — student absent',
      );
      // An unknown key is TIDIED, not replaced with "Other": a purpose the
      // dispatcher gains later is legible before anybody extends the list.
      expect(describePurpose('alert.library.book_overdue'),
          'Library — book overdue');
      expect(describePurpose(''), 'From the school');
    });

    test('an inbox row says who sent it, never nobody', () {
      InboxItem item({String? sender}) => InboxItem(
            id: 'x',
            source: 'log',
            channel: 'sms',
            status: 'sent',
            purpose: 'fee.reminder',
            createdAt: DateTime(2026, 11, 20),
            sender: sender,
          );

      // A campaign carries the colleague who wrote it.
      expect(item(sender: 'Priya Nair').from, 'Priya Nair');
      // An automatic alert has no author, and a blank reads as a message from
      // nobody. The school is the honest answer and it is a sentence.
      expect(item().from, 'The school');
      expect(item(sender: '   ').from, 'The school');
    });

    test('the channel is named the way the reader was reached', () {
      String label(String channel) => InboxItem(
            id: 'x',
            source: 'log',
            channel: channel,
            status: 'sent',
            purpose: 'x',
            createdAt: DateTime(2026, 11, 20),
          ).channelLabel;

      expect(label('sms'), 'SMS');
      expect(label('email'), 'Email');
      expect(label('whatsapp'), 'WhatsApp');
      expect(label('notice'), 'Notice');
      // A bell row and a gateway push are both a notification to the person
      // holding the phone, whatever the column says.
      expect(label('push'), 'Notification');
    });

    test('only what carries a receipt can be unread', () {
      final at = DateTime(2026, 11, 20, 9, 30);
      InboxItem item(String source, {DateTime? readAt}) => InboxItem(
            id: 'x',
            source: source,
            channel: 'sms',
            status: 'sent',
            purpose: 'fee.reminder',
            createdAt: at,
            readAt: readAt,
          );

      // A gateway has no read receipt — nobody knows whether an SMS was looked
      // at — so a delivery is never reported as unread post. Saying otherwise
      // would be inventing a fact about somebody's phone.
      expect(item('log').unread, isFalse);
      expect(item('log', readAt: at).unread, isFalse);

      // A bell row's receipt is a column; a board notice's is a row in
      // `communication_reads` (0592). Both are real, so both can be unread.
      expect(item('bell').unread, isTrue);
      expect(item('bell', readAt: at).unread, isFalse);
      expect(item('notice').unread, isTrue);
      expect(item('notice', readAt: at).unread, isFalse);
    });
  });

  group('what went with it', () {
    Campaign withFiles(List<CommsAttachment> files) => Campaign(
          id: 'c',
          title: 'Half day on Friday',
          body: 'The school closes at 12.30.',
          status: 'sent',
          approvalStatus: 'none',
          mode: 'normal',
          channels: const ['email'],
          priority: 'normal',
          createdAt: DateTime(2026, 11, 20),
          files: files,
        );

    test('the count comes off the list, so they cannot disagree', () {
      // It used to be a separate int parsed as `.length` of a column the read
      // then discarded — a campaign could say "2 files" and have no way to
      // show either.
      expect(withFiles(const []).attachments, 0);
      expect(
        withFiles(const [
          CommsAttachment('p/a.pdf', 'Agenda.pdf', 456, 'application/pdf'),
          CommsAttachment('p/b.png', 'Map.png', 2048, 'image/png'),
        ]).attachments,
        2,
      );
    });

    test('a stored attachment round-trips through its json', () {
      const file = CommsAttachment('s/1.pdf', 'Agenda.pdf', 456, 'application/pdf');
      final back = CommsAttachment.fromJson(file.toJson())!;
      expect(back.path, file.path);
      expect(back.name, file.name);
      expect(back.size, file.size);
      expect(back.type, file.type);
    });

    test('a row with no path is not an attachment', () {
      // The column is jsonb and nothing in the database constrains its shape.
      // A row without a path cannot be signed for, so it is dropped rather
      // than drawn as a file that refuses to open.
      expect(CommsAttachment.fromJson(const {'name': 'Orphan.pdf'}), isNull);
      expect(CommsAttachment.fromJson('not a map'), isNull);
      expect(CommsAttachment.fromJson(null), isNull);
    });

    test('a name survives a row that lost it', () {
      final back = CommsAttachment.fromJson(const {'path': 's/1.pdf'})!;
      expect(back.name, 'Attachment');
      expect(back.size, 0);
    });
  });

  group('SMS and WhatsApp are withdrawn', () {
    // 2026-12-18: the school sends by the app and by email, and the server
    // refuses the other two. Nothing the composer writes may name either.
    test('smart goes to the app first, then email, and nowhere else', () {
      expect(smartCascade, ['push', 'email']);
      expect(effectiveChannels('smart', const ['sms', 'whatsapp']),
          ['push', 'email']);
    });

    test('a ticked list cannot carry a withdrawn channel', () {
      expect(
        effectiveChannels(
            'normal', const ['push', 'sms', 'email', 'whatsapp']),
        ['push', 'email'],
      );
      expect(effectiveChannels('normal', const ['sms']), isEmpty);
    });

    test('only the app and email are offered', () {
      expect(commsChannels, ['notice', 'push', 'email']);
      // The labels stay, so history can still say what it was sent by.
      expect(channelLabels['sms'], 'SMS');
      expect(channelLabels['whatsapp'], 'WhatsApp');
    });

    test('reach is counted over the app and email alone', () {
      const r = AudienceReach(
        total: 10,
        combos: {'push': 4, 'email': 3, 'push,email': 2, '': 1},
      );
      expect(r.reachableBy(const ['push']), 6);
      expect(r.reachableBy(const ['email']), 5);
      expect(r.reachableBy(const ['push', 'email']), 9);
      // A withdrawn channel reaches nobody, and adds nobody to the others.
      expect(r.reachableBy(const ['sms', 'whatsapp']), 0);
      expect(r.reachableBy(const ['push', 'email', 'sms']), 9);
    });
  });

  group('the approvals queue', () {
    testWidgets('names all three piles, and opens on what is waiting',
        (tester) async {
      await tester.pumpWidget(host(const CommsApprovalsScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      // `findsWidgets`: the staff dock carries its own Approvals tab (for
      // leave), so the word is on screen twice and that is correct.
      expect(find.text('Approvals'), findsWidgets);
      // Decided messages stay on screen: an approver asked "what did you do
      // with the fee reminder?" has nowhere else to answer from.
      expect(find.text('Waiting'), findsOneWidget);
      expect(find.text('Signed off'), findsOneWidget);
      expect(find.text('Sent back'), findsOneWidget);

      // And it opens on the pile that is work rather than record.
      expect(find.text('Nothing is waiting'), findsOneWidget);
    });

    testWidgets('a decided pile says why it is empty, in its own words',
        (tester) async {
      await tester.pumpWidget(host(const CommsApprovalsScreen()));
      await tester.pump(const Duration(milliseconds: 600));

      await tester.tap(find.text('Signed off'));
      await tester.pump(const Duration(milliseconds: 400));
      // The sentence that keeps a school from thinking approval sends things.
      expect(find.textContaining('Approving does not send'), findsOneWidget);
    });
  });

  group('the policy a decision is made under', () {
    test('a school that has never opened the screen approves nothing', () {
      const p = ApprovalPolicy.defaults;
      expect(p.isEnabled, isFalse);
      // It names no channel: the old default was SMS and WhatsApp, both
      // withdrawn on 2026-12-18.
      expect(p.channels, isEmpty);
      expect(
        p.needsApproval(channels: const ['email'], authorIsAdmin: false),
        isFalse,
      );
    });

    test('only the channels the school named wait', () {
      const p = ApprovalPolicy(isEnabled: true, channels: ['email']);
      expect(
        p.needsApproval(channels: const ['email'], authorIsAdmin: false),
        isTrue,
      );
      // A channel the school did not name goes without waiting.
      expect(
        p.needsApproval(channels: const ['push'], authorIsAdmin: false),
        isFalse,
      );
      // And a mixed campaign waits if any one of its channels is named,
      // never on the strength of the one that is not.
      expect(
        p.needsApproval(channels: const ['push', 'email'], authorIsAdmin: false),
        isTrue,
      );
    });

    test('an administrator is exempt only where the school says so', () {
      const on =
          ApprovalPolicy(isEnabled: true, channels: ['email'], exemptAdmins: true);
      const off =
          ApprovalPolicy(isEnabled: true, channels: ['email'], exemptAdmins: false);
      expect(on.needsApproval(channels: const ['email'], authorIsAdmin: true),
          isFalse);
      expect(off.needsApproval(channels: const ['email'], authorIsAdmin: true),
          isTrue);
    });

    test('a reason for sending back is required by default', () {
      // The column default is TRUE, so an absent value must read as true —
      // reading it as false would quietly drop the requirement for any school
      // whose settings row predates the column.
      expect(ApprovalPolicy.defaults.requireRejectRemark, isTrue);
      expect(ApprovalPolicy.defaults.allowSelfApproval, isFalse);
    });
  });

  group('who got it', () {
    CampaignRecipient one({
      String source = 'log',
      String channel = 'sms',
      String status = 'sent',
      String kind = 'guardian',
      DateTime? readAt,
    }) =>
        CampaignRecipient(
          source: source,
          name: 'Anil Chawla',
          kind: kind,
          channel: channel,
          status: status,
          at: DateTime(2026, 11, 20, 9, 30),
          readAt: readAt,
        );

    test('a gateway says accepted, not received', () {
      // `sent` from a provider means it took the message, which is the most
      // anything knows. It still counts as reached — the screen says out loud
      // that reaching is not reading.
      expect(one(status: 'sent').reached, isTrue);
      expect(one(status: 'delivered').reached, isTrue);
      expect(one(status: 'failed').reached, isFalse);
      expect(one(status: 'skipped').reached, isFalse);
    });

    test('an in-app copy and a board read are always counted as reached', () {
      // Neither went through a gateway, so neither can have failed at one.
      expect(one(source: 'bell', status: 'unread').reached, isTrue);
      expect(one(source: 'notice', status: 'read').reached, isTrue);
    });

    test('only what carries a receipt is ever shown as read', () {
      expect(one().wasRead, isFalse);
      expect(
        one(source: 'bell', readAt: DateTime(2026, 11, 20, 10)).wasRead,
        isTrue,
      );
      expect(
        one(source: 'notice', readAt: DateTime(2026, 11, 20, 10)).wasRead,
        isTrue,
      );
    });

    test('the hat is the one the sender addressed', () {
      // A circular to STAFF listed as having gone to a child is the specific
      // thing `recipient_kind` exists to stop (0517) — one address on this
      // database belongs to a staff member and two students at once.
      expect(one(kind: 'staff').kindLabel, 'Staff');
      expect(one(kind: 'guardian').kindLabel, 'Parent');
      expect(one(kind: 'student').kindLabel, 'Student');
      // Unknown says nothing rather than guessing.
      expect(one(kind: 'other').kindLabel, isNull);
    });

    test('the channel is named the way it reached them', () {
      expect(one(channel: 'sms').channelLabel, 'SMS');
      expect(one(channel: 'email').channelLabel, 'Email');
      expect(one(channel: 'whatsapp').channelLabel, 'WhatsApp');
      expect(one(channel: 'app').channelLabel, 'In the app');
      expect(one(channel: 'board').channelLabel, 'Notice board');
    });
  });

  group('a campaign knows which pile it is in', () {
    Campaign made({
      String status = 'draft',
      String approval = 'none',
      DateTime? due,
      bool claimed = false,
      List<String> channels = const ['email'],
    }) =>
        Campaign(
          id: 'c',
          title: 'T',
          body: 'B',
          status: status,
          approvalStatus: approval,
          mode: 'normal',
          channels: channels,
          priority: 'normal',
          scheduledFor: due,
          createdAt: DateTime(2026, 11, 1),
          claimed: claimed,
        );

    test('the four folders, from the four columns that decide between them',
        () {
      expect(made(status: 'sent').folder, 'sent');
      expect(made(status: 'failed').folder, 'sent');
      expect(made().folder, 'drafts');
      // Waiting on an approver is not a pile of its own: nothing will send it,
      // which is what Drafts means.
      expect(made(approval: 'pending').folder, 'drafts');
      expect(made(approval: 'rejected').folder, 'drafts');
      // A date in the future is the thing a school must notice before it
      // passes; one already due is in the sweep's hands.
      expect(
        made(due: DateTime.now().add(const Duration(days: 2))).folder,
        'scheduled',
      );
      expect(
        made(due: DateTime.now().subtract(const Duration(minutes: 5))).folder,
        'sent',
      );
      expect(made(claimed: true).folder, 'sent');
    });

    test('a notice is the board and nothing else', () {
      expect(made(channels: const ['notice']).isNotice, isTrue);
      // A campaign that also stands on the board is still a message: it went
      // to each person and cannot be recalled, which is the distinction that
      // matters.
      expect(made(channels: const ['notice', 'email']).isNotice, isFalse);
      expect(made(channels: const []).isNotice, isFalse);
    });
  });
}
