-keep class com.k2fsa.sherpa.onnx.** { *; }
# The share service loads the privacy-zone filter by its name (string location_fix_filter).
-keep class org.moqui.mobile.MapZoneFilter { <init>(); *; }
