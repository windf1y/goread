# The WebView bridge is called by name from JavaScript. Release currently does
# not minify, but keep the rule ready if shrinking is enabled later.
-keepclassmembers class com.goread.app.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
