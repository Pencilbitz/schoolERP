import java.util.Properties
import java.io.FileInputStream

// The upload key. `key.properties` is gitignored and the keystore lives
// outside the repository — a signing key in version control is a signing key
// anyone with read access can publish under.
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
}

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.visionbitz.schoolerp"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // flutter_local_notifications uses java.time — needs desugaring.
        isCoreLibraryDesugaringEnabled = true
    }

    defaultConfig {
        // School ERP's own id since 2026-12-16. It was
        // com.eduorbiq.schoolradar_mobile, which Play keeps as a separate app:
        // a phone with that one installed gets no update from this one.
        applicationId = "com.visionbitz.schoolerp"
        // firebase_messaging and flutter_local_notifications both float the
        // floor above Flutter's default 21.
        minSdk = maxOf(23, flutter.minSdkVersion)
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        multiDexEnabled = true
    }

    packaging {
        jniLibs {
            // TensorFlow Lite's GPU delegate, 2.5 MB a processor, never asked
            // for. The face model (lib/face/) is 5 MB and runs on two CPU
            // threads well inside the pause the scan screen already makes; a
            // delegate that compiles shaders on first use would be slower on
            // exactly the cheap handsets this has to work on. The CRM app
            // dropped it for the same reason.
            excludes += "**/libtensorflowlite_gpu_jni.so"

            // Compressed inside the APK. Stored raw, the libraries made a 67 MB
            // file: past the 50 MB a file the release storage accepts
            // (scripts/release-android.mjs), and a long download on a phone's
            // data plan. Android unpacks them once, at install.
            useLegacyPackaging = true

            // The x86 excludes are not here: `packaging` is module-wide, so a
            // rule in this block would strip them from a debug build too, and
            // a debug build has to run on the x86_64 emulator. They are applied
            // to releases only, in `androidComponents` below.
        }
    }

    signingConfigs {
        create("release") {
            if (keystorePropertiesFile.exists()) {
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
            }
        }
    }

    buildTypes {
        release {
            // Falls back to the debug key when key.properties is absent — a
            // fresh clone and CI can still build, they just cannot publish.
            signingConfig = if (keystorePropertiesFile.exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }
}

// No x86 in a release.
//
// x86 and x86_64 are emulators and a few Chromebooks, not the phones parents
// and staff carry. A release used to ship Flutter's engine, the app's own
// compiled code, TensorFlow Lite and ML Kit for both, which the sideloadable
// APK carried whole. Both ARM builds stay: unlike the CRM (company handsets,
// arm64 only), this app is on the Play Store for parents, and plenty of cheap
// phones in India are still 32-bit.
//
// Per variant, as the CRM learned: `ndk.abiFilters` does not reach a plugin's
// prebuilt `.so` (they arrive from AARs and walk past it), and the same rule in
// `packaging` strips the debug build too, which then installs on the x86_64
// emulator and dies looking for its libraries. A release built from here cannot
// run on the x86_64 emulator — use a debug build there.
androidComponents {
    onVariants(selector().withBuildType("release")) { variant ->
        variant.packaging.jniLibs.excludes.add("lib/x86_64/**")
        variant.packaging.jniLibs.excludes.add("lib/x86/**")
    }
}

// ML Kit's face model comes from Play Services instead of inside the app.
//
// google_mlkit_face_detection depends on `com.google.mlkit:face-detection`, the
// BUNDLED artifact: the detection model and its native code ship in the APK,
// for every processor — the CRM measured it taking its APK from 23 MB to 51 MB.
// And it ships to every parent, though only staff ever open the face scan.
//
// `com.google.android.gms:play-services-mlkit-face-detection` exposes the same
// `com.google.mlkit.vision.face` API, so the plugin compiles against it
// unchanged. Play Services fetches the model once and shares it with every app
// on the phone; the manifest's `com.google.mlkit.vision.DEPENDENCIES` asks for
// it at install time from the Play Store, so it is normally there before the
// first scan. Until it is, the scan drops frames and keeps looking. This adds no
// new requirement: push (firebase_messaging) already needs Play Services.
configurations.all {
    exclude(group = "com.google.mlkit", module = "face-detection")
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
    // The unbundled face detector — see `configurations.all` above.
    implementation("com.google.android.gms:play-services-mlkit-face-detection:17.1.0")
    // FileProvider, for handing a downloaded update to the installer
    // (MainActivity.kt). The plugins bring the same library in already.
    implementation("androidx.core:core-ktx:1.18.0")
}
