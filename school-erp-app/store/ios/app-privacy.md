# App Privacy — answer sheet ("nutrition label")

For **App Store Connect → App Privacy**. This is the same audit as
`../listing/data-safety.md` (read off the code for 1.0.2–1.0.4), mapped onto
Apple's categories. Recheck it if a build adds an SDK or an upload.

Privacy Policy URL: `https://www.schoolradar.in/privacy`

## Do you or your third-party partners collect data from this app?

**Yes.**

## For every type below, unless the row says otherwise

- **Linked to the user's identity:** Yes. Everything is filed under a
  signed-in school account.
- **Used for tracking:** **No.** No ads, no data brokers and no cross-app IDs.
  This means no App Tracking Transparency prompt is needed.
- **Purpose:** **App Functionality** only, except where the row adds another.

| Apple category → type | Collected | Purposes | Where it comes from |
| --- | --- | --- | --- |
| Contact Info → **Name** | Yes | App Functionality | profile, children |
| Contact Info → **Email Address** | Yes | App Functionality | sign-in identifier |
| Contact Info → **Phone Number** | Yes | App Functionality | OTP sign-in |
| Health & Fitness → **Health** | Yes | App Functionality | medical certificate (documents screen, leave proof) |
| Financial Info → **Payment Info** | Yes | App Functionality | Razorpay's own checkout sheet. Apple counts a partner's collection, and SchoolRadar never receives the card/UPI detail |
| Location → **Precise Location** | Yes | App Functionality (covers fraud prevention, see the note below) | one fix at the moment of a face punch, only where the school turned the campus check on |
| Sensitive Info → **Sensitive Info** | Yes | App Functionality | **face template / face photo** for staff face attendance (`lib/face/`, `verify_face`, `submit_face_enrolment`). Biometric data is Sensitive Info to Apple. The app asks for consent first (`face_consent_sheet.dart`) |
| User Content → **Emails or Text Messages** | Yes | App Functionality | in-app chat (not the phone's SMS or mail) |
| User Content → **Photos or Videos** | Yes | App Functionality | chat, leave proof, documents, remark pictures, face punch |
| User Content → **Audio Data** | Yes | App Functionality | chat voice notes |
| User Content → **Customer Support** | Yes | App Functionality | help desk tickets, SchoolRadar support chat |
| User Content → **Other User Content** | Yes | App Functionality | form answers, leave reasons, marks, remarks, files and documents (Aadhaar, birth/transfer certificate) |
| Identifiers → **User ID** | Yes | App Functionality | Supabase auth user / school profile |
| Identifiers → **Device ID** | Yes | App Functionality | FCM installation ID / push token. On iOS this applies only once an iOS Firebase app is configured (see README); declaring it now is safe |
| Usage Data → **Product Interaction** | Yes | App Functionality | chat send/forward log, read and delivered receipts |
| Diagnostics → **Crash Data** | Yes | App Functionality | `error_report.dart` → `record_app_error` |
| Diagnostics → **Other Diagnostic Data** | Yes | App Functionality | app version, OS and version on an error report |

**Not collected:** Physical Address, Other Contact Info, Fitness, Credit Info,
Other Financial Info, Coarse Location (the punch takes a precise fix; declare
Precise only), Contacts, Gameplay Content, Browsing History, Search History,
Advertising Data, Other Usage Data, Performance Data, Purchases (fee receipts
are school bills, not App Store purchases; if Apple's reviewer disagrees, add
Purchases → App Functionality), Other Data Types.

## Precise-location purpose wording

Apple's purposes are fixed: Third-Party Advertising, Developer's Advertising or
Marketing, Analytics, Product Personalization, App Functionality and Other
Purposes. "Fraud prevention" sits under **App Functionality** in Apple's own
definition ("…prevent fraud, implement security measures…"). So **App
Functionality alone** is correct, and Other Purposes is not needed. Use that.
