# Data safety — answer sheet

**Re-answered 7 December 2026 for 1.0.2 (3).** Three answers changed from
1.0.1: face-punch photos join **Photos**, the campus check adds **Location**,
and the app's own error reporter adds **App info and performance**. Each is
marked *1.0.2* below.

**Re-answered 24 November 2026 for 1.0.1 (2).** The 18 November answers said no
photos, files or audio are collected; that stopped being true in this build.

**Play Console → Policy → App content → Data safety.** Every answer below was
read off the app rather than guessed: the Dart sources in `mobile/lib`, the
plugins in `pubspec.yaml`, the merged manifest of the release build, and the
published policy at <https://www.schoolradar.in/privacy>.

The form asks about data **your app and its SDKs transmit off the device**. A
record a school keeps in its own database, which this app only displays, is not
collected *by the app* — but anything the app sends up, or any SDK inside it
sends, is.

## Section 1 — Data collection and security

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** — everything goes to Supabase and the payment gateway over HTTPS/TLS |
| Do you provide a way for users to request that their data be deleted? | **Yes** → `https://www.schoolradar.in/privacy` (clause 9, "Your rights") |

Supporting note if Play asks for the deletion route in words: *the school is the
controller of the record and deletes on request; where a parent cannot reach the
school, eduorbiqtech@gmail.com acts on it.*

## Section 2 — Data types

For every row below: **Collected = Yes, Shared = No, Processed ephemerally =
No, Required (not optional) = Yes**, unless the row says otherwise.

### Personal info

| Data type | Collected | Purpose | Why it is in the app |
| --- | --- | --- | --- |
| Name | Yes | App functionality, Account management | The signed-in profile and the children it opens |
| Email address | Yes | App functionality, Account management | Sign-in identifier |
| Phone number | Yes | App functionality, Account management | The sign-in field accepts a mobile number as the identifier a school issued |
| User IDs | Yes | App functionality, Account management | The Supabase auth user and the school profile it maps to |
| Other info | Yes (optional) | App functionality | The documents screen asks a parent for the child's Aadhaar card, birth certificate and transfer certificate — a government ID and a date of birth |

> Address, race and ethnicity, political or religious beliefs, sexual
> orientation: **not collected** as fields. A certificate may contain some of
> them; it is declared as a file and under Other info.

### Financial info

| Data type | Collected | Shared | Purpose |
| --- | --- | --- | --- |
| User payment info | Yes | **Yes — with the payment gateway** | App functionality |
| Purchase history | Yes | No | App functionality |

The gateway (Razorpay on schools that have enabled it) takes the card, UPI or
netbanking detail in its own sheet; SchoolRadar never receives or stores it.
Play still counts an SDK's collection as the app's, which is why the row says
Yes and is marked shared. "Purchase history" is the fee payment and its receipt.

> Credit score, other financial info: **not collected**.

### Messages

| Data type | Collected | Purpose |
| --- | --- | --- |
| Other in-app messages | Yes | App functionality |

Parent↔teacher, parent↔office and parent↔bus-attender threads. No SMS or email
is read by the app.

### Photos and videos / Audio / Files and docs / Health — NEW in 1.0.1

All four: **Collected = Yes, Shared = No, Ephemeral = No, Required = No (the
user chooses)**, purpose **App functionality**.

| Data type | Where the app uploads it |
| --- | --- |
| Photos | Chat (camera or library), leave proof, student documents, exam remark pictures; *1.0.2:* the staff face punch (`face/face_repository.dart`), only at schools that turn it on |
| Voice or sound recordings | Chat voice notes (`RECORD_AUDIO`, asked for on first use) |
| Files and docs | Chat, campaign attachments, leave proof, student documents |
| Health info | Medical fitness certificate on the documents screen; a medical certificate as leave proof |

The upload calls, so this can be re-checked: `chat_data.dart`,
`leave_data.dart`, `portal_data.dart`, `comms_data.dart`, `exam_data.dart` — each
one `uploadBinary` to Supabase Storage over HTTPS. Videos, music files and other
audio: **not collected** as far as the pickers go — except that campaign
attachments (`comms_compose.dart`) open an unfiltered picker, so a staff member
could pick one. Covered by Files and docs.

The photo picker is the system one, so there is still no `READ_MEDIA_*` or
storage permission. The help-desk reply picker still keeps only a file name.

### App activity — NEW

| Data type | Collected | Required | Purpose |
| --- | --- | --- | --- |
| App interactions | Yes | Yes | App functionality; Fraud prevention, security and compliance |
| Other user-generated content | Yes | No | App functionality |

App interactions: `log_chat_activity` records sends and forwards, and messages
carry read and delivered receipts. User-generated content: form answers,
help-desk tickets, leave reasons, marks and remarks.

> In-app search history, installed apps, other actions: **not collected**.

### Device or other IDs

| Data type | Collected | Purpose |
| --- | --- | --- |
| Device or other IDs | Yes | App functionality |

The Firebase Cloud Messaging registration token and installation ID, so a
notification can reach this device. Not used for advertising or analytics.

### Location — *1.0.2*

| Data type | Collected | Shared | Required | Purpose |
| --- | --- | --- | --- | --- |
| Approximate location | Yes | No | No | App functionality; Fraud prevention, security and compliance |
| Precise location | Yes | No | No | App functionality; Fraud prevention, security and compliance |

`face/face_location.dart` takes one foreground fix while a staff member punches,
and only at a school that has set a campus point. The server measures the
distance, which stops a punch made from somewhere else. There is no background
location (`ACCESS_BACKGROUND_LOCATION` is not declared), so Play needs no
location declaration form, only these rows.

### App info and performance — *1.0.2*

| Data type | Collected | Shared | Required | Purpose |
| --- | --- | --- | --- | --- |
| Crash logs | Yes | No | Yes | App functionality |
| Diagnostics | Yes | No | Yes | App functionality |

`error_report.dart` sends an uncaught error to `record_app_error`: the masked
stack, the app version, and the phone's OS and version. `sentry_flutter` is in
the build but stays off: `SENTRY_DSN` is empty unless it is passed at build time.
Passing it makes GlitchTip a second recipient of these rows, and that has to be
re-checked.

### Web browsing, Contacts, Calendar

**Not collected.** There is no analytics SDK. The Planner's reminders and notes
belong to the staff member's account, not the phone's calendar, which the app
never reads.

## Section 3 — the sentence to expect on the listing

With the answers above, the store page summarises as: *"This app may share
these data types with third parties: financial info. This app may collect these
data types: personal info, financial info, health and fitness, messages, photos
and videos, audio, files and docs, app activity, and device or other IDs. Data
is encrypted in transit. You can request that data be deleted."*

**The privacy policy was brought in line with these answers on 8 December
2026** (`school-erp/src/app/(marketing)/privacy/page.tsx`). Clause numbers did not
move, so the deletion route is still clause 9. Where each answer is covered:

- Clause 2: messages and files that parents and staff upload (including identity
  and medical documents), face attendance, punch location, and error reports.
- Clause 3: parents and staff add some details themselves.
- Clauses 5 and 6: Google Firebase Cloud Messaging delivers notifications, the
  one thing that can leave India (title and text only).
- Clauses 7–10: where face photos are kept, how long, withdrawing consent, and
  that face attendance and location are staff-only.

Change one and you change the other. When the two disagree, a reviewer opens the
policy.

## Maintenance — when this has to be re-answered

Add an SDK, add a form field, and this form is out of date. In particular:

- Adding **analytics or Crashlytics** adds App activity and Diagnostics rows.
- Adding **Google Sign-In** does not change data types, but does need the Play
  app-signing SHA-1 registered in Firebase.
- Uploading from the **help-desk reply** adds one more source to Files and docs.
- Letting chat send **video** adds Videos.
- Switching a school onto a **different gateway SDK** changes who the financial
  row is shared with.
