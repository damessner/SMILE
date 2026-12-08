# kotlinx.serialization needs its generated serializers kept.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.SerializationKt
-keep,includedescriptorclasses class at.ac.mstelfs.smile.**$$serializer { *; }
-keepclassmembers class at.ac.mstelfs.smile.** {
    *** Companion;
}
-keepclasseswithmembers class at.ac.mstelfs.smile.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp / TLS
-keep class okhttp3.** { *; }
-keep interface okhttp3.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
