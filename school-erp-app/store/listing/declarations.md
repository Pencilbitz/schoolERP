# The rest of App content — declaration by declaration

**Play Console → Policy → App content.** Everything here is a yes/no gate that
blocks the production rollout until it is answered.

## Privacy policy

```
https://www.schoolradar.in/privacy
```

Live and returning 200 as of 18 November 2026, alongside
`https://www.schoolradar.in/terms`. It names the controller/processor split,
the sub-processors (Supabase, AWS SES, Vercel, Razorpay, an SMS gateway), that
data stays in India, and the deletion route. That is everything Play checks a
policy for, plus the data-safety answers it has to agree with.

## App access

See `app-access.md` — the app is entirely behind a sign-in, so this must be
answered or the review stops at the login screen.

## Ads

| Question | Answer |
| --- | --- |
| Does your app contain ads? | **No** |

No ad SDK is in the build. Check the dependency list before changing this: the
answer is also what the "Contains ads" badge on the listing is drawn from.

## Content rating

See `content-rating.md`.

## Target audience and content

| Question | Answer |
| --- | --- |
| Target age groups | **18 and over, only** |
| Is your app designed for children? | **No** |
| Could it unintentionally appeal to children? | **No** |

This is the declaration most likely to be answered wrongly, because the app is
*about* children. It is not *for* them: the accounts are a parent's and a
member of staff's, the screens are fees, approvals and registers, and there is
no pupil login in this app. Selecting any band under 18 pulls the app into the
**Families policy** — a separate content-rating standard, an ads-SDK whitelist,
and a Teacher Approved review — none of which this app is built for.

## Data safety

See `data-safety.md`.

## Government apps

| Question | Answer |
| --- | --- |
| Is your app a government app? | **No** |

It is sold to private schools by a private company. A government school using
it does not make the *app* a government app.

## Financial features

| Question | Answer |
| --- | --- |
| Does your app provide financial features? | **No / none of the above** |

Play's list means lending, banking, crypto exchanges and wallets, insurance,
investments, debt management and real-money gaming. Collecting a school fee
through a licensed Indian payment gateway is none of them — SchoolRadar is not
the merchant, the school is, and the money settles to the school's own account.

> Re-read Play's live list at submission time. It has grown twice in two years,
> and a new row that fits would need the matching documentation.

## Play billing — the question that is not asked, and will be

Google requires **Play's billing system for digital goods and content**. School
fees are not that: tuition, transport, a lab breakage charge and an admission
fee are real-world services delivered off the app, which Play's Payments policy
explicitly allows to be taken by other means. The in-app gateway sheet is
therefore compliant.

Keep this distinction in the product too. The moment anything *inside* the app
is sold — a premium parent tier, an unlockable report, extra storage — it falls
under Play billing and a 15–30% fee, and the current flow would be a policy
violation rather than an exemption.

## Health, News, COVID-19

**No** to all three. No health claims, no news content, no COVID-19 contact
tracing or status features.

## Advertising ID

The app declares no `AD_ID` permission and uses no advertising ID. If Play's
form asks, answer **"No, my app does not use advertising ID"** — and note that
`com.google.android.gms.permission.AD_ID` is absent from the merged manifest of
this build, so the answer is checkable rather than remembered.
