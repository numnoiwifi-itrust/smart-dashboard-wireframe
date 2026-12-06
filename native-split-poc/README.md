# Dash X Split Lab — Rev.383

Independent Kotlin Android feasibility project. Existing Dash X PWA runs in a WebView; actual installed Maps runs in an adjacent Android task via FLAG_ACTIVITY_NEW_TASK | FLAG_ACTIVITY_LAUNCH_ADJACENT. No map embedding, root or privileged task organizer. Android 12L/API32+ can request split from fullscreen; OEM and Maps support is required. Earlier Android may need Recents first. Existing PWA stays Rev.382.

## Build
Open native-split-poc as a separate Android Studio project. Use JDK 17, Android SDK Platform 35 and Gradle 8.9 (AGP 8.7.3). Sync and Build > Build APK(s). Or use installed Gradle 8.9 and run gradle :app:assembleDebug. No wrapper binaries bundled. Debug APK: app/build/outputs/apk/debug/app-debug.apk. Install only on a parked Android Box. Separate package com.dashx.splitlab. Source only; APK and device verification pending.

## Test
1. Open Split Lab, select Live Mode, grant location. WebView storage is separate from the installed Chrome PWA; use separate test data. No Google OAuth inside WebView; file picker, OBD and production features are outside this lab.
2. Press ทดสอบ GPS, grant permission and check fix count, provider, accuracy, speed and age. Native diagnostics do not save location coordinates or trip records.
3. Press Maps คู่จอ, confirm parked; verify Maps is actual installed app. MULTI-WINDOW: YES reflects OS state. If fullscreen, use Recents > Split screen if available.
4. Adjust Android divider manually; test 30:70 or 40:60 if firmware allows. No forced ratio, three-panel layout, or arbitrary cross-app embedding.
5. Verify fixes continue with both apps visible and Maps focused. Independently verify Dash X Live GPS/ODO (calibrate first). A native fix is not proof of PWA trip logging. Compare with real ODO after a controlled trip with a passenger operating the display. Check when fully hidden and after returning. No background location permission or service.
6. Verify station/destination Maps handoff from Dash X, permission denial, missing Maps and unsupported split. WebView only intercepts user-gesture Maps links; toolbar can launch Maps if link is blocked. The installed PWA is unaffected.

## References
https://developer.android.com/develop/ui/views/layout/support-multi-window-mode
https://developer.android.com/develop/ui/views/layout/activity-embedding
https://developer.android.com/reference/android/webkit/WebChromeClient
