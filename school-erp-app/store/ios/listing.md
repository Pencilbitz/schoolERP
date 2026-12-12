# App Store listing — copy-paste fields

For **App Store Connect → Apps → SchoolRadar → App Store tab** (version 1.0.4).
Character counts are measured; Apple's limit is in brackets. The facts are the
same as the Play listing (`../listing/store-listing.md`); only the field shapes
differ.

Primary language: **English (U.K.)**. App Store Connect has no en-IN; U.K.
spelling matches the app's own copy.

---

## New App dialog (My Apps → + → New App)

| Field | Value |
| --- | --- |
| Platforms | iOS |
| Name [30] | `SchoolRadar` |
| Primary language | English (U.K.) |
| Bundle ID | `com.eduorbiq.schoolradarMobile` (appears once registered in Certificates, IDs & Profiles) |
| SKU | `schoolradar-ios` (internal only; never shown) |
| User access | Full access |

## App information

| Field | Value |
| --- | --- |
| Subtitle [30] | `School ERP for parents & staff` (30) |
| Category | Primary **Education**, secondary **Productivity** |
| Content rights | Does not contain, show or access third-party content |
| Age rating | see `age-rating.md` |

## Pricing and availability

| Field | Value |
| --- | --- |
| Price | **Free** |
| Availability | **India** only (₹ fees, Indian gateways, India-hosted data), the same as Play |
| Distribution | Public (not unlisted) |

## Version information

### Promotional text [170]

```
Fees, attendance, results, bus and messages from your child's school — or, for staff, attendance, marks, approvals and the fee counter — in one app.
```
(148)

### Keywords [100]

Comma-separated, no spaces. Words already in the name or subtitle
(school, ERP, parent, staff) are indexed anyway and are left out. Every keyword
names something the app does; Apple rejects keywords for features the app
doesn't have.

```
fees,attendance,results,marks,bus,teacher,student,leave,circular,notice,chat,admission,report card
```
(98)

### Description [4000]

The Play full description with two changes. The "Questions:" line points at
the website. The last line no longer offers "Explore with demo data": the
sign-in screen in 1.0.4 has no such button, and Apple rejects a description
that promises something the app doesn't do.

```
SchoolRadar is a complete school ERP in one app — for parents and for every member of staff. Fees, attendance, results, transport, admissions, leave, tasks, notices and chat all run on the same records as your school's SchoolRadar web portal, so what the office enters is what you see.

Your school issues the login. There is nothing to set up.

HOW IT WORKS
1. The school runs SchoolRadar and creates your account.
2. First sign-in: enter your mobile number, the one-time code from your school, then set your own password.
3. If your number is linked to more than one school, pick the school. A parent who also teaches picks a workspace — Parent or Staff — and both stay signed in.
4. The home screen shows only the modules your school has switched on and your role allows.

FOR PARENTS
• Home — switch between children; tiles show what is new and unread.
• Child profile — your child's record, laid out the way the school arranged it.
• Fees — every bill with due date, fine and concession; pay online through the school's own gateway; receipts as PDF.
• Attendance — the whole term, day by day: present, absent, late, leave and holidays.
• Results — marks, grade, rank and the teacher's remark for every published exam.
• Transport — your child's bus, stop and timing, with the driver and attendant contacts.
• Chat — threads with the class teacher and the school office; replies arrive as notifications.
• Notices & messages — circulars with likes and views, and every message the school sent you, in folders.
• Leave — apply for your child's leave and follow it to a decision.
• Forms & documents — answer school forms, attach files, send papers to the school.
• Calendar, library and help desk — holidays, books on loan and fines, and help desk tickets that read like a chat.

FOR STAFF
• Face attendance — punch in with a photo, with an optional campus check.
• Mark student attendance — tap only the absent students, then submit.
• Exams — enter marks for the papers you teach.
• Tasks — assign work to colleagues, track progress, daily update reminders.
• Planner — your day's calendar, exams, reminders and notes in one tab.
• Leave — apply, cancel before it starts; approvers see balance and documents.
• Approvals — leave and fee decisions, each kept with its audit trail.
• Fee counter & dashboard — collect at the desk, issue receipts, see collections.
• Students & staff — search and filter; open the full record, add or edit it the web's way.
• Admissions — the admission desk, enquiry to admission, with papers and prints.
• Transport — bus attendance by run; swap a bus, driver or attendant for a day, a range or for good.
• Front desk, communication, library and payroll — as far as your permissions allow.
• Chat and support — message parents and colleagues, and reach SchoolRadar support from inside the app.

NOTIFICATIONS
Alerts, chat replies, approvals and reminders arrive as push notifications. You choose which alerts you get.

ABOUT PAYMENTS
Fee payments go through the payment gateway your school has configured. Card and bank details are never held by SchoolRadar, and online payment appears only where the school has switched it on.

PRIVACY
The school owns its records. SchoolRadar holds them on the school's instruction, does not sell them, and does not use them for advertising. Data is stored in India.

Made by EduOrbiq. Questions: https://www.schoolradar.in

Requires a school that uses SchoolRadar.
```

### What's New in This Version [4000]

The first App Store version needs none; Apple hides the field on a first
release. From 1.0.5 on, use `../listing/release-notes.txt`.

### URLs

| Field | Value |
| --- | --- |
| Support URL (required) | `https://www.schoolradar.in` — must load and show a way to reach you; check it has the contact email or a form |
| Marketing URL | `https://www.schoolradar.in` |
| Privacy Policy URL (App Privacy tab) | `https://www.schoolradar.in/privacy` |

### Copyright

```
2026 EduOrbiq
```
For an **individual** account the seller name on the store is your own legal
name; the copyright line can still say EduOrbiq.

## Screenshots — NOT reusable from Play

The Play screenshots are 1080×1920 (9:16). Apple accepts none of the sizes
those make. Required:

| Display | Size (portrait) | Required? |
| --- | --- | --- |
| iPhone 6.9″ | 1320×2868 (or 1290×2796) | **Yes**, 1–10 |
| iPad 13″ | 2064×2752 (or 2048×2732) | **Yes, while the app supports iPad** (it does today: `TARGETED_DEVICE_FAMILY = 1,2`) |

Same eight scenes as Play, in the same order, taken in the iOS Simulator signed in to the demo school: parent home, fees, results, thread, attendance,
transport, staff attendance, staff approvals.
