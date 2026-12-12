# Verifying the bundle before it is uploaded

Four of these are things Play rejects on, and all four are cheaper to check
here than to discover in the Console. Run them from the repository root after
`flutter build appbundle --release`.

```sh
AAB=mobile/build/app/outputs/bundle/release/app-release.aab
```

## 1. It is signed by the upload key, not the debug key

`android/app/build.gradle.kts` falls back to the **debug** signing config when
`key.properties` is missing, so a build that looks fine can carry a certificate
Play refuses. Check the certificate, not the build log:

```sh
unzip -o -q "$AAB" "META-INF/*" -d /tmp/aabx
keytool -printcert -file /tmp/aabx/META-INF/SCHOOLRA.RSA | grep -E "Owner|SHA256"
```

Expected — the same fingerprint as `android/CREDENTIALS.md`:

```
Owner: CN=EduOrbiq Tech, OU=SchoolRadar, O=EduOrbiq, L=Coimbatore, ST=Tamil Nadu, C=IN
   SHA256: CD:66:81:95:81:4F:93:6A:E1:33:44:80:5B:61:09:8F:47:94:7A:C1:DC:00:17:2D:9E:95:E9:C9:A8:30:86:A2
```

Anything else — in particular `CN=Android Debug` — means the bundle cannot be
published and `mobile/android/key.properties` is missing or wrong.

## 2. 16 KB page size

Mandatory for new apps since 1 November 2026: every native library must have
its `PT_LOAD` segments aligned to at least 16384. No `readelf` on macOS, so
read the program headers directly:

```sh
unzip -o -q "$AAB" "base/lib/arm64-v8a/*.so" -d /tmp/aabx
python3 - <<'PY'
import glob, struct
for so in sorted(glob.glob('/tmp/aabx/base/lib/arm64-v8a/*.so')):
    d = open(so, 'rb').read()
    phoff = struct.unpack_from('<Q', d, 0x20)[0]
    ent, num = struct.unpack_from('<H', d, 0x36)[0], struct.unpack_from('<H', d, 0x38)[0]
    aligns = [struct.unpack_from('<Q', d, phoff + i * ent + 0x30)[0]
              for i in range(num) if struct.unpack_from('<I', d, phoff + i * ent)[0] == 1]
    print('PASS' if all(a >= 16384 for a in aligns) else 'FAIL', so.split('/')[-1], [hex(a) for a in aligns])
PY
```

Last run: PASS for `libapp.so`, `libflutter.so` (64 KB), `libdartjni.so`,
`libdatastore_shared_counter.so` (16 KB).

## 3. Target SDK, permissions and feature filters

Read them off the APK of the same build rather than the source manifest — what
ships is the *merged* manifest, and plugins add to it:

```sh
~/android-sdk/build-tools/36.0.0/aapt2 dump badging \
  mobile/build/app/outputs/flutter-apk/app-release.apk \
  | grep -E "^package|targetSdkVersion|uses-permission|uses-feature"
```

Watch for:

- `targetSdkVersion:'36'` — at or above Play's floor.
- any `uses-feature … required='true'` other than GL ES 2.0 — each one
  **removes** devices from the store listing.
- a permission you cannot explain. To find who added one:

```sh
grep -A2 "uses-permission#android.permission.NFC" \
  mobile/build/app/outputs/logs/manifest-merger-release-report.txt
```

## 4. versionCode is new

```sh
~/android-sdk/build-tools/36.0.0/aapt2 dump badging …/app-release.apk | head -1
```

Play refuses an upload whose `versionCode` already exists in the track, and
`pubspec.yaml`'s `+N` suffix is where it comes from.

---

## What could not be checked here, and where it gets checked

- **A notification arriving with the app killed.** Needs a real device with
  Play services; the host emulator's system services were too unstable to
  observe the shade (the same limitation `mobile/README.md` records).
- **Tablet layout.** Resizing the emulator to 1600×2560 produced repeated
  system ANRs on this host.
- **Startup responsiveness.** One ANR dialog did appear during capture; the
  trace in `/data/anr/` named the system **Taskbar** process as the one that
  stopped answering input, and the app's own main thread was idle in its
  looper — an emulator artefact, not a main-thread block. Play's **pre-launch
  report**, which runs the uploaded bundle on real hardware across several
  API levels, is where this is confirmed rather than argued; read it after
  the internal-testing upload and before any production rollout.
