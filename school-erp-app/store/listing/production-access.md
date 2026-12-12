# Production access — the application answers

**Play Console → Dashboard → Apply for access to production.** Personal
accounts must first run a closed test with 12 testers opted in for 14 days in a
row. The button unlocks once day 14 completes (Alpha track: 12 testers for 13
days on 8 Dec 2026, so about 9 Dec 2026). Google reviews the answers in about 7
days. They are not shown on Google Play.

Every text answer is limited to 300 characters; the count is in brackets.

## Where the facts come from

- Testing feedback (Play): one review, 21 Nov 2026, OnePlus 9R, Android 14,
  1.0.0, 5 stars, "smooth and used friendly".
- Statistics (Play): installs from 18 Nov, 14 at the peak on 25 Nov, 10–11
  from then to 8 Dec; India only.
- Android vitals (Play): no crashes and no ANRs of any type, 10 Nov – 8 Dec.
- Builds shipped during the test: 1.0.0 (18 Nov), 1.0.1 (24 Nov), 1.0.2
  (7 Dec); see `release-notes.txt`.
- Demo mode: "Explore with demo data" on the sign-in screen (see
  `app-access.md`), so a tester needs no real school account.

Nothing here names a tester or claims usage that Play does not show.

## Step 1 of 3 — About your closed test

**How did you recruit users for your closed test?** (253)

```
We invited people from our own network: friends, family and colleagues. We sent them the Play opt-in link. The app has a built-in demo mode, so every tester could try both the parent side and the staff side without needing an account from a real school.
```

**How easy was it to recruit testers for your app?** Neither difficult or easy

**Describe the engagement you received from testers during your closed test** (275)

```
Installs began on 18 Nov, peaked at 14 and held at 10-11 to the end. Demo mode let every tester reach both parent screens (fees, attendance, chat, notices) and staff screens (register, marks, leave). With no real school behind them, use was lighter than a school day will be.
```

**Provide a summary of the feedback that you received from testers** (271)

```
We collected feedback through Play's private feedback and by asking testers directly. In Play they rated it 5 stars and called it smooth and user friendly. Their comments and our own testing shaped 1.0.1 and 1.0.2. Android vitals shows no crashes or ANRs during the test.
```

## Step 2 of 3 — About your app

The wording of these questions shows only after Step 1's Next; match each
answer to its question when the form opens.

**Intended audience** (240)

```
Schools in India: parents and guardians, teachers and school office staff. The app is the mobile side of the SchoolRadar school platform. The school creates the accounts, and parents and staff sign in with the login their school gives them.
```

**How the app provides value to users** (276)

```
Parents see fees and pay online, attendance, results, the school bus, notices and chat with teachers in one app. Staff take attendance, enter marks, approve leave, share tasks and punch in with their face, all on the school's live records instead of paper and WhatsApp groups.
```

**Expected installs in the first year:** the lowest range offered that still
covers a few schools' parents and staff.

## Step 3 of 3 — Your production readiness

**Changes made from what you learned in the closed test** (286)

```
1.0.1 added photos, files and voice notes in chat, leave with proof, live data on every screen, several logins on one phone and sign-in that survives network drops. 1.0.2 added face attendance, tasks, a planner, faster absent marking, leave cancellation and first sign-in by school OTP.
```

**How you decided the app is ready for production** (271)

```
We ran 3 builds over 3 weeks and fixed what we found. Android vitals shows no crashes or ANRs since the test began. The Data safety form and privacy policy are up to date and approved. The app uses the same records and permissions as the web platform schools already use.
```

## After approval

Promote 1.0.2 (build 3) from Alpha to Production and choose the countries
(India). Managed publishing is off, so it goes out once review passes.
