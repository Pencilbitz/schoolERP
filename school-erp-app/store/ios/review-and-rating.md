# App Review information, age rating, export compliance

## App Review Information (version page, bottom)

| Field | Value |
| --- | --- |
| Sign-in required | **Yes** |
| User name | `adm0001f@demo.parent.local` |
| Password | `Parent@12345` |
| Contact | your name, phone and email. Apple calls this number if a reviewer is stuck |
| Attachment | optional: a 30-second screen recording of the demo path helps a first review |

**Before submitting:** sign in with that account on a clean install. It's a
fixture account, so a database reseed can change it (see
`../listing/app-access.md`). Apple rejects an app whose demo login fails, and
with no notes it doesn't try anything else.

### Notes (paste as is)

```
SchoolRadar is used by parents and staff of schools that subscribe to SchoolRadar. Accounts are created by the school, not in the app, so there is no in-app sign-up.

Sign in with the account above: a demonstration school with fictitious pupils. It opens the Parent workspace; staff screens are not in this account.

Fee payments: parents pay their school's real-world fees (tuition, transport) through the school's own Razorpay account. These are payments for physical, real-world services, not digital content, so In-App Purchase does not apply (Guideline 3.1.3(e) / 3.1.5). In the demo school the gateway runs in TEST mode and no money moves.

Face attendance (staff only, only where the school enables it): the camera photo and face template are used to verify a staff member's attendance punch, after an in-app consent screen. Location is read once, at the punch, only where the school enables the campus check.

Camera, photo library and microphone are asked for only when the user chooses to attach a photo, take a face punch or record a chat voice note.
```

## Things Apple checks that Play didn't

| Guideline | Status in 1.0.4 |
| --- | --- |
| 5.1.1(v) account deletion | Accounts are created by the school, not in the app, so the in-app deletion rule doesn't apply. Be ready to say this if asked: *"Accounts are provisioned by the school (an enterprise/organisation relationship); deletion is handled by the school, or at eduorbiqtech@gmail.com."* |
| 4.8 Sign in with Apple | Not required: the app has no Google/Facebook sign-in, only the school's own OTP/password |
| 3.1.1 In-App Purchase | Not required: school fees are real-world services (see notes) |
| 2.1 completeness | The demo login must work on an iPad too, while iPad stays supported. A staff demo login would let the reviewer see the staff half; without one, Apple may ask for it |
| 5.1.2 data use | The face consent screen must appear before enrolment. It does (`face_consent_sheet.dart`) |

## Age rating questionnaire

Answer **None / No** to everything except:

| Question | Answer | Why |
| --- | --- | --- |
| Messaging and Chat | **Yes** | parent↔teacher and staff chat |
| User-Generated Content | **Yes** | chat, notices, forms |
| Unrestricted Web Access | No | links open attachments/receipts, not a browser |
| Parental controls / age assurance | No | |
| Made for Kids | **No**. Users are parents and staff, not children |

Expected result: **13+**. Chat between adults within a school is the
driver. That's fine: the users are adults.

## Export compliance

`ITSAppUsesNonExemptEncryption = NO` is in `Info.plist`, so App Store Connect
won't ask for each build. (The app uses only HTTPS/TLS through the system,
which is exempt.)

## Content rights

"Does not contain, show, or access third-party content."
