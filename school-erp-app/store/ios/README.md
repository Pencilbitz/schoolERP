# App Store submission pack — SchoolRadar (iOS)

Prepared 10 December 2026 for **1.0.4 (5)**, the same build number as the Play
release. Companion to the Play pack in `../README.md`.

```
store/ios/
  README.md              this file: the order, and what is still open
  listing.md             name, subtitle, keywords, description, URLs, screenshots spec
  app-privacy.md         the App Privacy ("nutrition label") answers
  review-and-rating.md   reviewer login and notes, age rating, export compliance
```

## Build state (verified 10 Dec 2026)

`flutter build ios --release --no-codesign` → **succeeds**, 1.0.4 (5),
Runner.app 105 MB. Changes made for iOS in this pass:

- `Info.plist`: `ITSAppUsesNonExemptEncryption = NO`; `UIBackgroundModes` →
  `remote-notification`; `CFBundleName` → `SchoolRadar` (was the 18-char
  package name).
- `Runner.entitlements` (new) with `aps-environment`, wired into all three
  Runner build configurations.
- `lib/push.dart`: iOS no longer hands the **Android** Firebase app id to the
  iOS SDK. iOS uses `--dart-define=FIREBASE_IOS_APP_ID=…` and skips FCM until
  one exists.

## Order of work, once the Apple Developer membership is active

| # | Where | What |
| --- | --- | --- |
| 1 | developer.apple.com → Membership | copy the **Team ID** |
| 2 | Xcode → Runner target → Signing & Capabilities | Team = yours, Automatic signing. Xcode registers the bundle ID `com.eduorbiq.schoolradarMobile` and adds Push Notifications from the entitlements file |
| 3 | App Store Connect → My Apps → + New App | `listing.md` → New App dialog |
| 4 | App Information, Pricing | `listing.md` |
| 5 | App Privacy | `app-privacy.md` |
| 6 | Age Rating | `review-and-rating.md` |
| 7 | Build and upload | `flutter build ipa --release` → `build/ios/ipa/*.ipa`, then upload with **Transporter** (Mac App Store) or `xcrun altool`. Add `--dart-define=FIREBASE_IOS_APP_ID=…` once the open item below is done |
| 8 | TestFlight | install on a real iPhone; sign in; check camera, voice note, fee payment sheet, PDF receipt |
| 9 | Version page | description, keywords, screenshots, review notes, attach the build, **Submit for Review** |

First review usually takes 1–3 days.

## Open items

1. **Apple Developer membership.** Blocked on Apple's enrollment support;
   nothing below can start until it is active.
2. **Push notifications on iOS.** In the Firebase console for
   `schoolradar-erp`: Add app → iOS → bundle ID
   `com.eduorbiq.schoolradarMobile`, copy its app id (`1:734593868785:ios:…`).
   Then in Apple Developer → Keys, create an **APNs key** (.p8) and upload it
   under Firebase → Project settings → Cloud Messaging → Apple app. Without
   this the iOS app works, but it shows notifications only while open.
   Push can follow in 1.0.5 and doesn't block the first release.
3. **iPad: keep it or drop it.** The app is built for iPhone **and iPad**, so
   Apple needs 13″ iPad screenshots and will review on an iPad. Dropping iPad
   (`TARGETED_DEVICE_FAMILY = 1`) makes the first review simpler; iPhone apps
   still run on iPads in compatibility mode.
4. **Screenshots.** The Play ones are the wrong size (see `listing.md`). Take
   them in the iOS Simulator (iPhone 17 Pro Max = 6.9″), signed in to the
   demo school.
5. **Reviewer login.** Confirm `adm0001f@demo.parent.local` still signs in.
   A staff demo login would let Apple see the staff half too.
6. **Support URL.** `https://www.schoolradar.in` must show a way to contact
   you (email or form) or Apple rejects under 1.5.
7. **Play's `app-access.md` names "Explore with demo data".** The sign-in
   screen in 1.0.4 no longer has that button; the Play notes need the same fix.
