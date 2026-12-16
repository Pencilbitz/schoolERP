# Google Play submission pack — SchoolDemo

Everything needed to put this app on Google Play: the artefact, the graphics,
and an answer for every field and declaration the Play Console asks for.

Prepared 18 November 2026 against `mobile/` at `feat/family-card-axes`.

```
store/
  README.md                    this file — the order to do it in, and what is still open
  listing/
    store-listing.md           app name, short + full description, category, contacts
    release-notes.txt          "What's new", 460 / 500 characters
    app-access.md              what the reviewer is told, since everything is behind a login
    data-safety.md             the Data safety form, row by row, read off the code
    content-rating.md          the IARC questionnaire, answer by answer
    declarations.md            ads, target audience, financial features, Play billing, AD_ID
  graphics/
    icon-512.png               512×512 app icon
    feature-graphic-1024x500.png
  screenshots/
    phone/01…08.png            8 × 1080×1920, captioned, ready to upload in order
    raw/                       the unframed device captures they were built from
  tools/                       the scripts that generated the graphics, and the fonts
```

The build artefact is **not** in this folder — it is rebuilt from source:

```sh
cd mobile && flutter build appbundle --release
# → build/app/outputs/bundle/release/app-release.aab
```

---

## Do it in this order

Play blocks the production rollout until every item in **App content** is
answered, so answer them before uploading anything.

| # | Play Console | Use |
| --- | --- | --- |
| 1 | Create app — name, default language **en-IN**, App, Free | `listing/store-listing.md` |
| 2 | Policy → App content → **Privacy policy** | `https://www.schooldemo.com/privacy` |
| 3 | → **App access** | `listing/app-access.md` (restricted; demo-mode instructions) |
| 4 | → **Ads** | No |
| 5 | → **Content rating** | `listing/content-rating.md` |
| 6 | → **Target audience** | 18+ only — `listing/declarations.md` |
| 7 | → **Data safety** | `listing/data-safety.md` |
| 8 | → Government apps / Financial features / Health / News | `listing/declarations.md` |
| 9 | Grow → **Main store listing** | `listing/store-listing.md` + `graphics/` + `screenshots/phone/` |
| 10 | Release → **Internal testing** → upload the `.aab` | see *Signing* below |
| 11 | Release → Production (after the testing gate, below) | `listing/release-notes.txt` |
| 12 | Monetise → Pricing — Free; Countries — India | `listing/store-listing.md` |

---

## The artefact, verified

Checks run against the release bundle on 18 November 2026. Each is repeatable;
the command is in `BUILD-VERIFICATION.md`.

| | |
| --- | --- |
| Application ID | `com.visionbitz.schoolerp` since 2026-12-16. The bundle checked here was `com.eduorbiq.schoolradar_mobile`, which Play treats as a different app |
| Version | `1.0.0` (versionCode **1**) |
| min / target / compile SDK | 24 / **36** / 36 |
| ABIs in the bundle | arm64-v8a, armeabi-v7a, x86_64 |
| Bundle size | 59.8 MB — Play splits it per device, so the download is a fraction of that |
| Signed by | `CN=EduOrbiq Tech, OU=SchoolDemo, O=EduOrbiq, L=Coimbatore, ST=Tamil Nadu, C=IN` |
| Upload key SHA-256 | `CD:66:81:95:…:86:A2` — matches `android/CREDENTIALS.md`, i.e. **not** the Android debug key |
| 16 KB page size | **Compatible** — every native library's LOAD segments align to 16 KB or more |
| Advertising ID | absent from the merged manifest |
| Device-filtering features | none required except GL ES 2.0; NFC is `required="false"` |

`targetSdk 36` clears Play's current floor (API 35 for new apps since
31 August 2025), and the 16 KB result clears the page-size requirement that
became mandatory for new apps on 1 November 2026 — both would have been
rejections at upload, so they were checked rather than assumed.

### Permissions, and where each came from

Three are declared by this app; the rest arrive through plugins. Worth knowing
before a reviewer or a user asks why a school app wants NFC.

| Permission | Added by |
| --- | --- |
| `INTERNET`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED` | the app's own manifest |
| `WAKE_LOCK`, `ACCESS_NETWORK_STATE`, `VIBRATE`, `c2dm.permission.RECEIVE`, `DYNAMIC_RECEIVER_NOT_EXPORTED` | `firebase_messaging` + `flutter_local_notifications` |
| **`NFC`** (+ `uses-feature nfc`, not required) | `com.razorpay:standard-core` — tap-to-pay support in the gateway SDK |
| **`READ_BASIC_PHONE_STATE`** | `com.razorpay:core` |

None of these is on Play's restricted list, so **no permissions declaration
form is needed**. There is no storage, camera, microphone, location, SMS or
call-log permission in the build.

## Signing

The upload key is already in place and CI already proves it was used — see
`android/SIGNING.md`. Two things to get right at the first upload:

1. **Enrol in Play App Signing** when prompted. Google then holds the app
   signing key and can reset a compromised *upload* key without breaking
   upgrades for installed users. Without it, losing `~/keys/schoolradar-upload.jks`
   ends the listing.
2. Nothing in this app is pinned to a certificate fingerprint today — no Google
   Sign-In, no Play Integrity, no SafetyNet — so a Play-managed signing key
   breaks nothing. **If any of those are added later**, register Play's app
   signing SHA-1 in the Firebase project, not just the upload key's.

> `android/CREDENTIALS.md` holds the keystore password in plain text and is
> currently untracked. Committing it writes the signing password into git
> history permanently. Leave it untracked, or encrypt it.

---

## What this pass changed in the app

One defect was visible the moment the app cold-started on a device, and it was
a store-presentation one, so it was fixed rather than filed:

**The launcher icon was a legacy bitmap.** `res/mipmap-*/ic_launcher.png` with
no `mipmap-anydpi-v26` variant. Android 12+ reuses the launcher icon on the
splash screen, and a legacy bitmap is letterboxed inside a white circle there —
which is exactly what the emulator was drawing. Now:

| File | What it is |
| --- | --- |
| `res/mipmap-anydpi-v26/ic_launcher.xml` | the adaptive icon: background, foreground, monochrome |
| `res/drawable/ic_launcher_background.xml` | plain white, as the website's own icon (`public/icon-512.png`) |
| `res/mipmap-*/ic_launcher_foreground.png` | the website's logo at 108 dp, inside the 66 dp safe circle |
| `res/mipmap-*/ic_launcher_monochrome.png` | the silhouette Android 13+ themed icons tint |
| `res/drawable{,-v21}/launch_background.xml` | **repointed** at `@mipmap/ic_launcher_foreground` |

That last one is not cosmetic. `launch_background.xml` drew
`@mipmap/ic_launcher` through a `<bitmap>` tag, and on API 26+ that name now
resolves to the adaptive-icon XML, which `<bitmap>` cannot inflate. Left alone,
the fix for the splash would have broken the window background it draws into.

Regenerate every launcher icon, Android and iOS, with
`node scripts/generate-launcher-icons.mjs` from `school-erp-app/`
(`python3 tools/adaptive_icon.py` redraws the two adaptive layers alone). Verified on an
API 35 device: the icon now fills the launcher's circle instead of sitting as a
square inside it.

---

## Open items

Nothing here blocks an upload; the first three decide how smooth the first
review is.

### 1. Tablet screenshots are not in the pack

Play takes phone screenshots alone, but an app with no tablet screenshots is
marked down on tablet and Chromebook surfaces — and this app does lay out for
them (the launcher grid re-counts to six columns, content caps at 600 px and
centres). Capturing them needs a device the host emulator could not emulate:
resizing it to 1600×2560 produced repeated system ANRs, and the run was
abandoned rather than shipped as a wedged screenshot. On a real tablet, or a
healthier host:

```sh
adb shell wm size 1600x2560 && adb shell wm density 280   # 10-inch
adb shell wm size 1200x1920 && adb shell wm density 240   # 7-inch
# capture, then: adb shell wm size reset && adb shell wm density reset
```

Then frame them with `tools/frames.py` (point `W, H` at 1600×2560).

### 2. The 12-tester gate, if this is a personal developer account

A personal Play account created after 13 November 2023 must run **closed
testing with at least 12 testers opted in for 14 continuous days** before
production access unlocks. Organisation accounts are exempt. Check which kind
EduOrbiq's account is *now* — it decides whether launch day is this week or in
a fortnight.

### 3. "Email or mobile number" does not accept a mobile number

The sign-in field is labelled `Email or mobile number`, and
`splash_login.dart` passes what is typed straight to
`signInWithPassword(email: …)`. A parent who types their phone number gets an
auth error, not a session. Either resolve the number to its login first, or
relabel the field before a store listing invites thousands of parents to try
it. Not a submission blocker — a day-one support-load one.

### 4. Attachment pickers keep a file name, not a file

Three screens (help desk, leave, documents) open a file picker and record the
name; nothing is uploaded, and `data-safety.md` is answered accordingly. When
upload is wired, that form has to be re-answered the same day.

### 5. Data deletion route

The privacy policy's clause 9 is what the Data safety form points at, and it is
a human route: ask the school, or write to the support address. If Play ever
asks for a dedicated page, `https://www.schooldemo.com/privacy` is the URL to
give until a `/data-deletion` page exists.

### 6. Version numbers after this one

`pubspec.yaml` is at `1.0.0+1`. Play refuses a second upload at the same
versionCode, so the next build needs `1.0.0+2` — including a re-upload of a
fixed first release.

---

## Reproducing the graphics

```sh
cd mobile/store
python3 tools/graphics.py      # icon-512.png + feature-graphic-1024x500.png
python3 tools/frames.py        # the eight captioned phone screenshots
```

Both draw the website's navy sign-in ground and read
`school-erp-app/assets/brand/logo.png` (frames.py also reads
`screenshots/raw/`), and need Pillow. The captions are the `SHOTS` list at the top of `tools/frames.py`.

New captures come off a device or emulator with:

```sh
adb exec-out screencap -p > screenshots/raw/NN-name.png
# a clean status bar first:
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0930
adb shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false
adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4 -e fully true
adb shell am broadcast -a com.android.systemui.demo -e command network -e mobile hide
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false
# …and afterwards:
adb shell am broadcast -a com.android.systemui.demo -e command exit
```

Raw captures are 1080×2400 (9:20), which is **outside** the aspect ratio Play
accepts for a screenshot. That is the reason every one is composed into a
1080×1920 canvas rather than uploaded as taken.
