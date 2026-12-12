# Razorpay ships its own checkout Activity and reflects over these.
-keep class com.razorpay.** { *; }
-dontwarn com.razorpay.**
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Google Pay / UPI helper the Razorpay SDK reaches for when it is present.
-dontwarn com.google.android.apps.nbu.paisa.inapp.client.api.**

# flutter_local_notifications serialises its schedules with Gson.
-keep class com.dexterous.** { *; }
-dontwarn com.dexterous.**

# Flutter's own embedding, already covered upstream but harmless to pin.
-keep class io.flutter.** { *; }
-dontwarn io.flutter.embedding.**

# Face attendance (lib/face/). tflite_flutter 0.12 pulls LiteRT 1.4
# (org.tensorflow.lite.*) and its GPU delegate, which this app never starts.
# The interpreter is reached from Dart over FFI, not through Java, so R8 sees
# nothing using these classes; the GPU artifact also references
# GpuDelegateFactory$Options classes that live in an API jar not on the
# classpath, which stops a minified release build with "Missing class".
-keep class org.tensorflow.lite.** { *; }
-dontwarn org.tensorflow.lite.**
# ML Kit's face detector is found by the plugin through its registrar, and
# ships its own consumer rules; this only silences warnings for the optional
# pieces of the shared ML Kit runtime that face detection does not include.
-dontwarn com.google.mlkit.**
