# Signing SchoolRadar for the Play Store

## The key

One RSA 2048 upload key, alias `schoolradar`, valid to 2054.

**Losing it ends the listing.** No later version of the app can be published
under the same Play entry without it — there is no recovery path, and the only
remedy is a new listing that starts at zero installs. Keep a copy somewhere
that is not a working machine.

| | SHA-256 |
| --- | --- |
| upload key | `CD:66:81:95:81:4F:93:6A:E1:33:44:80:5B:61:09:8F:47:94:7A:C1:DC:00:17:2D:9E:95:E9:C9:A8:30:86:A2` |

## Where it lives

It is **not in this repository**, and must never be. Two copies exist:

1. **Locally** at `~/keys/schoolradar-upload.jks`, pointed at by
   `android/key.properties` — a gitignored file. Copy `key.properties.example`
   and fill it in on a new machine.
2. **In GitHub**, as four encrypted repository secrets that only Actions can
   read:

   | secret | what it holds |
   | --- | --- |
   | `ANDROID_KEYSTORE_BASE64` | the `.jks`, base64-encoded |
   | `ANDROID_KEYSTORE_PASSWORD` | store password |
   | `ANDROID_KEY_PASSWORD` | key password |
   | `ANDROID_KEY_ALIAS` | `schoolradar` |

A secret can be replaced but never read back, so the local copy is the one
that has to survive.

## Building

Locally, with `key.properties` present:

```sh
cd mobile
flutter build appbundle --release   # upload this to Play Console
flutter build apk --release         # sideloading only
```

In CI, run the **mobile release** workflow, or push a `mobile-v*` tag. It
restores the key from the secrets, builds, and **fails the job** if the result
carries the Android debug certificate.

## When `key.properties` is missing

`build.gradle.kts` falls back to the debug key on purpose, so a fresh clone and
CI still compile. The resulting build installs for testing and the Play Store
refuses it. That fallback is why the CI step above checks the certificate
rather than trusting the build to have done the right thing.

## Rotating

Play App Signing separates the *upload* key from the *app signing* key. If this
upload key is ever compromised, Google can reset it from the Play Console — the
app signing key is unaffected and installs continue to upgrade. That is the
reason to enrol in Play App Signing at the first upload rather than managing
the app signing key here.
