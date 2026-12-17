# SchoolDemo Mobile (Flutter)

The parent + staff mobile app, in the product's own design system: Outfit,
the website's navy and blue palette from `src/app/globals.css` (in
`lib/theme.dart`), the rendered 3D glyphs from `public/nav-3d/`, and the
glass dock. Light and dark themes follow the OS. On screen the product is
called **School ERP**, as on the website's sign-in page, with the website's
logo (`lib/brand.dart`).

## Run

```sh
cd mobile
flutter run                      # device or simulator
```

Supabase (edu-erp, Mumbai) is wired in `lib/app_state.dart` with the same
publishable key the web app ships. Override per environment:

```sh
flutter run --dart-define=SUPABASE_URL=… --dart-define=SUPABASE_ANON_KEY=…
```

**Sign in** uses Supabase email/password (the DEMO parent logins work:
password `Parent@12345`), or tap **Explore with demo data** — the showroom,
which renders from hand-written fixtures with no session at all.

Not *every* screen, which is what this said before. The screens that would have
to invent money or a roster now refuse to: the parent Fees counter and the staff
directory both answer "Sign in to see your school's…" instead, because an
invented bill or an invented colleague is read as real by anybody who did not
write it. That correction is the subject of `test/no_fixture_leak_test.dart`.

## Screens

Every launcher tile opens a real screen — **47 named routes** in `main.dart`,
each one wrapped in `_guard`, which re-checks the page key at the door (hiding
a tile tidies the menu; it does not keep anybody out of a route reachable from
the back stack or a notification tap). It said "32" while the app had 47.

Parent (21 routes — the 16 screens below, plus the splash, the workspace
chooser, the alert preferences, the accounts switcher and `/communication`,
which is the notice half of Notices under its older address):

Sign in, Home (child switcher + launcher + glass dock), Fees
(the school's own bills, receipts and online payments; paying hands over to
the school's web checkout — see **Fees & payments**), Results (published marks,
grade, rank and the class teacher's remark — every released exam, newest
first; a co-scholastic subject shows the teacher's letter rather than a mark
out of a number. Downloading the report card itself hands over to the portal:
the PDF is rendered server-side and the app does not write bytes),
Attendance (a real month, pageable — the register assumes a Sunday-only week
off, because `working_days` is not a table a family may read, so a school with
alternate Saturdays off will show those Saturdays as unmarked),
Chat (the web messenger, live — see **Chat** below), Transport (the child's own
ride), Notices, Library (loans and fines), Leave (apply → lands in the staff
approvals queue, which now answers it), Messages (the delivery log, off
`my_message_history`), Forms (answer → written to `parent_form_answers`),
Calendar (the school's `holidays`), Documents (send a paper in — it reaches
`student-docs` and moves the checklist), Help Desk (raise a ticket),
Profile (sign out).

Every one of those reads the same table or definer the web portal reads. The
hand-written fixtures are **showroom-only** now, and that claim is wider than
it used to be. It said "the `ChildData` fixtures", which was true of
`AppState.d` — the live record under a session, an EMPTY one until it lands,
never the fixture — and was not the whole story: the Home ribbon held its own
`const` list of five cards in the widget, so it never passed through
`AppState.d` and drew a ₹12,500 instalment, a PTM slot and a Diwali break to
every signed-in family regardless. A store-level guarantee could not cover a
screen that did not ask the store.

`test/no_fixture_leak_test.dart` pins both halves down, and it now mounts
`HomeScreen` under a real session and reads the page BODY — the ribbon
survived as long as it did because the only widget test over that screen
scoped every matcher to the app bar, so nothing in the suite had ever looked
underneath it.

Staff (26 routes). Home, Mark attendance (the roll, one tap a child, and the
register write — **five** codes rather than three: present / late / absent, and
the two the school has already decided, an approved leave and a holiday. A tap
on either of those does not silently become "present" — an approved leave takes
three taps to discard and one to put back, the way the browser's register bends
the same cycle — and the tallies, the save toast and the percentage count leave
and holiday as what they are. Read-only when the login lacks the grant **or**
the year is closed, and the card says which of the two it is), Mark entry
(the web's own shape: a numbered filter bar — ① class ② section ③ term
④ assessment ⑤ subjects — every list narrowed to what `exam_my_scope()` says
you teach, and each question saying why it cannot be answered yet. The
subjects picked become TABS, up to 8, each holding its own draft, its own
Save and its own unsaved count. A Remarks half writes one voice: prose with
the school's phrase bank, or a PICTURE taken with the camera and filed one
child at a time into `student-docs`. All straight into the same tables the
web writes),
Approvals (a child's leave and a colleague's, in one live queue — a parent's
real application appears here, in three sections: waiting on you, waiting on
somebody else you administer, and "not yet yours" for a row an earlier level of
the chain still holds, which is shown without Approve/Reject rather than
mis-filed under Answered. A decision here is RECORDED against the application
and the applicant reads it the next time they look — it is not *delivered*:
the browser's `decideLeaveRequest` fires the `staff.leave_approved` /
`staff.leave_rejected` pair and the student equivalents, and the two decide
RPCs this app calls fire nothing, so no SMS, e-mail, push or bell leaves the
building on a decision taken from a phone. The screen says so in those words;
it used to say the applicant "has been told". 0585, 0591),
Fees (module home: today's collection, and the demand side as challan
counts — there is no defaulter list and no term filter on the phone),
Tickets (answer/close the parent's
Help Desk tickets — the reply lands back on their screen. Moving one needs
`helpdesk:edit` and reopening a finished one needs `helpdesk:approve`, the
second grant the web demands because `reopened_count` is a figure schools
report on; a move the desk would refuse is not offered), Front desk
(gate passes: check visitors in and out — with the contact number
`front_office_visitors.contact` has always required and the sheet never
collected), Students directory (live search, active children in the selected
year, and a read failure reported as a failure rather than as "no such
child"),
Staff directory, Communication (two doors, as on the family side: the post the
school sends and the board it keeps. A mailbox with the school's own campaigns
and their real states, the staff inbox off `my_staff_inbox` (0589/0590/0592),
the composer — segments, carriers, DLT template, attachments, schedule — and
the approvals queue 0303 asks for, where an author can pull their own
submission back out), Library (overdue + fines),
Transport (fleet), Payroll (payslips), Admission (the season's own board,
off the same `admission_dashboard()` the web dashboard reads — funnel,
follow-ups, decisions, seats, demand by class and source, and the newest
candidates), Settings.

And the five the list used to leave out, which is half of why the route count
was wrong: Attendance and Leave are **hubs** on the phone (the register and
"my attendance" behind one tile; the approvals queue and "my leave" behind the
other, because applying for your own leave is not administering the module —
0583/0584), **My attendance** (`my_attendance_days`, 0587 — the month, the
late marks and the biometric source), **My leave** (apply, cancel, and the
chain that will sign it — `my_leave_chain`, 0594), and **Forms** (the staff
side of the parent forms: publish one, and read what came back).

Cross-side flows (the leave shape — one side raises, the other decides, and
the first side READS the decision when it next looks): leave → Approvals,
Help Desk → Tickets, and chat threads are shared between both shells.

"+ a banner" is what this used to promise for all three, and leave does not
earn it. The glass banner and the system tray are raised from a `notifications`
row or a chat insert (see **Live sync**). A desk reply writes one: the family's
login is `tickets.raised_by`, which the agent can name, so `desk_data.dart`
rings their bell through `notify_users()` (0012's definer fan-out — the only
way to ring somebody else's bell without the service role). A leave decision
writes nothing of the kind: the two decide RPCs do not notify, there is no
trigger on the tables, and the applicant finds the answer by looking. The one
direction still missing a bell is a family writing TO the desk, which needs a
definer of its own — `ticket_queue_members` is readable only behind
`helpdesk:view`, so a parent computes an empty audience.

## Responsive

Content is a phone-first column capped at 600px and centered on wider
screens (`SRScaffold`); the glass dock caps with it. Launcher grids re-count
their columns from the width they get (4 on phones, up to 6 on tablets /
landscape) via `ResponsiveGrid`. Everything else is flex-based — no fixed
page widths.

## Chat

`/chat` is the web app's messenger, with the same controls on it, reading and
writing the same tables (`lib/chat_data.dart` is the data layer,
`lib/chat_screens.dart` the screens). A signed-out phone still gets the three
hand-written fixture threads — `ShowroomChatHub` in `parent_screens.dart` —
because "Explore with demo data" has no school to read a conversation list
from.

Every read behind the list is paged and every `in.(…)` chunked, the way the
web's `selectAll`/`selectAllIn` are: PostgREST stops at 1,000 rows without
saying so, which does not make a chat list slow but WRONG — threads simply
absent with no way to reach them, a group's member count that stops climbing,
an unread badge confidently too small, and `message_mentions` (no
conversation filter, no time bound) quietly ceasing to count new mentions.
No family reaches a thousand of anything; a teacher with a direct message per
family does.

**The list**: All / Unread / Groups / Archived; search over names AND over
every message the login can see (`chat_search_messages`, which opens the
thread ON the hit); a kebab carrying Mentions, Starred, Archived and the
send-later queue; **+** for a new conversation, a new group or a new broadcast.
Per-thread: notification preference (all / mentions only / muted), archive,
block, remove-from-my-list.

**What muting a thread does and does not silence.** It is a per-caller
`conversation_state.notification_preference`, and the unread tally honours it
exactly as the web's sidebar does — a muted thread counts nothing, a
mentions-only thread counts only the messages that name you. It does **not**
yet stop the glass banner or the system tray: `AppState.startRealtime()`
raises those off a `messages` insert and consults only the device-wide
`alertPrefs['Chat']` switch, never `conversation_state`. So a parent who mutes
a busy class group sees the badge stop and still gets buzzed, and the only
thing that really quietens it is the device-wide switch, which silences every
chat including the class teacher's. (The shared `send-chat-notification` edge
function reads `conversation_participants` and never `conversation_state`
either, so FCM ignores mute for BOTH surfaces — that half is a shared defect,
not a divergence.)

A dm this login has **blocked** replaces the composer with the browser's own
named banner and an Unblock button, rather than letting the whole message be
typed and refused. That banner is deliberately not behind the `block`
capability: a family cannot block anybody, but a family carrying a
`chat_blocks` row is in a state somebody has to be able to get out of — the
same line `chat-thread.tsx` draws.

**A thread**: paged history (30 at a time, older on scroll), day dividers,
sender runs, reply quotes, @mentions drawn as names, attachments (pictures
inline, anything else opened through the system viewer), voice notes, link
previews (**read only** — a card the browser created is drawn here and is
tappable, but a link sent FROM the phone gets no preview anywhere: the web
builds one in `after()` by fetching the page server-side, SSRF-hardened, and
this app has no equivalent to call),
edited/deleted/forwarded states, a monitor's note, reaction chips,
pinned bar, sent/delivered/**read** ticks, and a jump-to-latest that counts
what arrived under you ("3 new messages") rather than only pointing down.
**Long-press a bubble** for reply, react, star, copy, forward, pin, edit,
delete for everyone, report, and "who has read this" — the web's hover strip,
as the gesture this platform uses.

An incoming message is drawn from the Realtime payload and hydrated (its
attachments, reply quote and reactions) a moment later, not after. Awaiting
the re-read first is what made a phone's thread lag a browser's by a whole
round trip on a slow connection — the "it doesn't update until I reload"
complaint the web had already fixed in this same order.

**The composer**: attachments (photo library, camera, or a document — up to
50 MB, the bucket's own ceiling), voice notes (AAC/`audio/mp4`), emoji,
saved replies (with the `/` shortcut), send-later, and `@` autocomplete in a
group. Bodies are capped at 4,000 characters, the same ceiling
`sendMessageSchema` keeps — `messages.body` has no constraint of its own, so a
longer message keyed on a phone used to commit and then be un-editable in the
browser.

An optimistic bubble goes up before the network is touched and turns
into "Not sent — Try again / Discard" if the send is refused; a retry carries
the same `client_token`, so the message cannot double-post.

**The outbox** (`ChatOutbox`, the twin of `src/features/chat/outbox.ts`): a
send is written to `shared_preferences` BEFORE it is attempted and removed
when it lands, so the sentence outlives the screen being popped, the app being
killed and the battery running out — the thread is a pushed route, and a
failed bubble used to die with its State the moment somebody tapped back to
see whether anything else had come in. Everything still waiting for a thread
is replayed when that thread is opened, under its original `client_token`
(0383's unique index hands back the row that already exists, so a send that
landed while its answer was lost is not posted twice), and the composer
carries a standing amber strip while anything is queued. The strip says "next
time you open this thread" rather than the web's "the moment the network is
back", because there is no connectivity listener here — the replay is on open,
which is one of the two moments the web replays on. Attachments are
deliberately NOT queued — the bytes have nowhere to live, and dropping the
picture while keeping the caption would be worse than not queueing — so a send
carrying a file fails in front of the person with the file still in the
composer.

**Groups**: the roster with add / remove / make-admin, and 0295's three
switches ("only admins can send / add / edit"). A class or department group is
managed by the school's own sync, so those controls are absent rather than
present and refused.

**What a family is NOT offered**, mirroring the web portal exactly: send-later,
voice notes, saved replies, blocking, group creation, and removing a thread
from their own list. Their recipient picker is `chat_parent_directory` — the
four people a family escalates through, each labelled with what they are to
that child — not the school roll. See `ChatCaps`.

Two things on the web are deliberately absent: the moderation console and the
chat settings screens. Both are separate routes there (`/chat/monitor`,
`/settings/chat-*`) that the kebab only links to — an administrator's desk,
not part of the messenger.

## Live sync

Four channels, all joined **after** auth — joining before the JWT makes RLS
drop every row, and the failure is silent: SUBSCRIBED, and nothing ever
arrives. Named exactly as the web names them, so a phone and a browser share
them and a "typing…" raised in one is seen in the other.

That last clause was false for as long as it stood, and the names were never
the reason: `onBroadcast` hands the callback the whole ENVELOPE — `{type,
event, payload}` — and the Dart read `payload['profileId']` off it, which is
null for every frame a browser sends, so the `who == null` bail fired every
time. The phone showed "typing…" only for another phone. It reads the nested
payload now, with the flat shape kept as a fallback because this app's own
`sendBroadcastMessage` mutates the map it is given and sends it flat.

| channel | what it carries |
| --- | --- |
| `chat-list:<profile>` | any message or new membership that touches this login — the list refreshes (debounced; a busy group fires once per message) |
| `messages:<conversation>` | the open thread's inserts and updates, plus its `message_reactions` |
| `typing:<conversation>` | Broadcast, not a table — nothing about "is typing" belongs in one |
| `presence:<school>` | who is online, one channel for the whole app (`ChatPresence` is a singleton: a topic may only be joined once per socket, and the hub and the thread on top of it both want it) |

A socket that drops and heals resumes from the present, never from where it
stopped, so every re-join asks `messagesSince()` for whatever landed while it
was away. `AppState.startRealtime()` keeps one more subscription for the
notification a person gets while they are elsewhere in the app — it raises the
glass banner and the system tray, and skips the thread that is already on
screen.

## Push notifications

Three layers, all wired:

1. **In-app banner** (`AppState.notify`) — the glass push at the top of the
   screen, foreground only.
2. **System tray** — every banner also posts through
   `flutter_local_notifications` (channel `schoolradar_events`), so a
   backgrounded app still notifies.
3. **Killed-app push (FCM)** — this app is registered as an Android app in
   the same `schoolradar-erp` Firebase project the web app pushes through
   (registered 2026-10-23 via the Management API using the repo's
   `FIREBASE_SERVICE_ACCOUNT`). `android/app/google-services.json` holds its
   config; `lib/push.dart` initializes with the Android appId and handles
   `onBackgroundMessage`. The web side's `src/lib/messaging/fcm.ts` outbox is
   the production sender — a mobile login just needs its token written to
   `device_tokens`.

Send a manual test push (service account does the signing):

```sh
ENV_PATH=../school-erp/.env.local node scripts/fcm-admin.mjs send <device-token> "Title" "Body"
```

**Verified so far (2026-10-23, android-35 emulator):** the release APK
registers with FCM and logs a real token (`adb logcat | grep "FCM token"`),
and `messages:send` through the service account returns 200 — three times.
**Not yet observed:** the notification landing with the app killed — the
emulator's system services crash repeatedly on this host (even at 3 GB RAM),
so the shade could never be inspected; also note `adb shell am force-stop`
is the WRONG test (Android deliberately withholds FCM from force-stopped
apps — a user's swipe-away is `am kill`). Definitive check on a real phone:
install `SchoolDemo-release.apk`, grab the token from logcat, swipe the app
away, run the send command above, and the notification should appear in the
shade via Google Play services.

iOS killed-app push additionally needs an APNs key uploaded to the Firebase
project — Android is complete without it.

## Fees & payments

The Fees page is the parent's full counter: selectable fee lines, each
showing its due date, late **fine** (red, added to the payable) and assigned
**concession** (green, struck-through original beside the net), with the
school's pay policy stated in a card (full-only vs part-payment). Payment
goes through **the school's configured gateway** — `my_payment_gateway()`
(0581) hands the app the provider + publishable key from
`payment_gateways`.

**Paying is a hand-off, on purpose.** The screen used to list eight fee lines
written by hand in Dart — invented amounts, an invented late fine, an invented
sibling concession — total them, and open the school's configured gateway for
that total. `rzp.open` was called with no `order_id`, so no server-side order
existed for the webhook to correlate, and the receipt was written into the
fixture. Money could leave a parent and the school's books would never hear
about it.

The real amount is decided by `loadStudentFeeCard` — 3,485 lines of TypeScript
run server-side with an **elevated** client, because `fee_types`,
`fee_structures`, `fee_schedule_installments` and `fee_receipt_allocations` all
come back EMPTY for a guardian (verified against DEMO). There is no
`my_child_fee_card()` definer, and porting that engine into SQL to get a
prettier screen would risk quoting a family the wrong amount owed. So the phone
shows what the school has **issued** — `fee_challans` with their own line
arrays, `fee_receipts`, and `my_child_payment_orders` — and the Pay button opens
`/parent/fees/pay` at the school's own host, which runs the elevated build and
raises a real order. Override the host with
`--dart-define=PORTAL_URL=https://…`.

Every receipt row still renders an **A5 PDF on-device** (school header, line
items, paid-via, VisionBitz footer) into the system share sheet.

## Splash & login

`/` is an animated splash on the website's navy sign-in ground: the logo
scaling in on a white tile (the launcher icon) with a soft light behind it,
then "School ERP" and the brand line. `/login` is the website's sign-in page
at phone width (`school-erp/src/app/(signin)/login`): the logo, a rule and
"School ERP" across the top, the form on a light card with the website's
wording, and the two waves along the bottom. The page is navy and the card
light in both themes, as on the web. Animations respect
`MediaQuery.disableAnimations`.

## Structure

```
lib/
  main.dart            routes + Supabase.initialize
  theme.dart           SRColors ThemeExtension (light/dark token sets)
  app_state.dart       one ChangeNotifier store: auth, grants, realtime, banners,
                       the live child record, and the showroom's fixtures
  widgets.dart         NavChip, SRCard, Pill, BrandButton, glass dock, SRScaffold,
                       recordGate (the "still reading" banner)
  portal_data.dart     the parent portal, live: results, attendance, transport,
                       notices, messages, library, calendar, documents, profile,
                       forms, fees
  register_data.dart   the class register — roll, marks and the attendance write
  staff_modules.dart   the staff library, fleet and gate log
  leave_data.dart      leave both ways, and `LeaveDesk` — the approvals queue
  chat_data.dart       chat, read and written live (tables + definer RPCs)
  chat_screens.dart    the conversation list, the thread, and every sheet on them
  exam_data.dart       exams, marks and remarks
  comms_data.dart      campaigns, audiences and the composer
  desk_data.dart       tickets and the staff side of forms
  comms_compose.dart   the composer, and what it refuses to send
  comms_mailbox.dart   the campaign list, the inbox and the approvals queue
  exam_entry.dart      the mark-entry tabs and the remark half
  parent_forms_data.dart  forms both ways
  parent_screens.dart  the parent screens (and the showroom's fixture chat)
  parent_screens2.dart more of them — the split is file size, nothing else
  staff_screens.dart   the staff screens: the register and the approvals queue
  staff_screens2.dart  the directories, the staff home and settings
  staff_screens3.dart  the gate, the fees board, the hubs and my-attendance
  desk_screens.dart    tickets and forms, both sides
  doors.dart           school × kind: every way in this login holds
  sessions.dart        the accounts signed in on this phone, and the switch
  error_report.dart    what the app says when it breaks (`record_app_error`, 0604)
  push.dart            FCM + the system tray
  receipt_pdf.dart     the on-device A5 receipt
lib/theme.dart         also LitChip + navGlyphIcon: the website's module chips (lit gradient, white line icon)
assets/brand/logo.png the website's logo (public/brand/school-demo-logo.png, byte for byte)
```

This map used to name nine files and stop at `staff_screens.dart`, which read
as though the staff side were one file and the parent side one more. It is the
one list in here a reader uses to find something, so it names everything.

## What a definer is for here

Always for the same reason: **reading what the school holds about YOU is not
administering the module**, and the module's page key is what guards the
tables. The three migrations below were the first; the list is longer now, and
saying "five screens" was a count of one afternoon rather than of the app —
`my_staff_inbox` (0589/0590/0592), `my_leave_chain` (0594),
`my_payment_gateway` and `my_child_payment_orders` (0581), the queue the office
may decide (0591), `record_app_error` (0604) and `record_my_childs_document`
again for the year a paper lands in (0607) are all the same shape.

| migration | function | why the table would not answer |
| --- | --- | --- |
| 0585 | `leave_queue_students` / `leave_queue_staff` | `students` and `staff` select behind a page grant a class teacher does not hold, so every leave card read "A student" |
| 0586 | `record_my_childs_document` | `student_documents_update` admits only staff — a guardian's UPDATE matched zero rows and PostgREST calls that success |
| 0587 | `my_attendance_days` / `my_payslips` | `staff_attendance_days` and `payroll_items` select behind the modules' own keys |

Each is caller-scoped: no staff or student argument, so none can be pointed at
anybody else. The same shape 0583 and 0584 use.
