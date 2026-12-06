package com.dashx.splitlab

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.util.Locale

// Feasibility lab: separate Android tasks, not privileged cross-app embedding.
class MainActivity : Activity(), LocationListener {
    companion object {
        private const val ORIGIN = "https://numnoiwifi-itrust.github.io"
        private const val PATH = "/smart-dashboard-wireframe/"
        private const val MAPS = "com.google.android.apps.maps"
        private const val WEB_GPS = 41
        private const val NATIVE_GPS = 42
    }
    private lateinit var web: WebView
    private lateinit var status: TextView
    private lateinit var gpsButton: Button
    private lateinit var lm: LocationManager
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null
    private var visible = false
    private var testEnabled = false
    private var listening = false
    private var fixes = 0
    private var lastFix: Location? = null
    private var gpsMessage = "GPS test off"
    private val tick = object : Runnable {
        override fun run() {
            if (visible) { updateStatus(); status.postDelayed(this, 1000) }
        }
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        lm = getSystemService(LOCATION_SERVICE) as LocationManager
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(22, 25, 29))
        }
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val maps = Button(this).apply {
            text = "Maps คู่จอ"
            setOnClickListener { confirmParked { launchMaps(null) } }
        }
        gpsButton = Button(this).apply {
            text = "ทดสอบ GPS"
            setOnClickListener { toggleGps() }
        }
        bar.addView(maps, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(gpsButton, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        layout.addView(bar)
        status = TextView(this).apply { setTextColor(Color.WHITE); textSize = 12f; setPadding(12, 6, 12, 6) }
        layout.addView(status)
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.setGeolocationEnabled(true)
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.setSupportMultipleWindows(false)
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.mediaPlaybackRequiresUserGesture = true
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame) return false
                    val uri = request.url
                    if (isDashUrl(uri)) return false
                    val mapUri = safeMapsUri(uri)
                    if (mapUri != null) {
                        if (request.hasGesture()) launchMaps(mapUri)
                        else toast("แตะปุ่ม Maps คู่จอ เพื่อเปิดแอป")
                        return true
                    }
                    if (uri.scheme == "https" && request.hasGesture()) {
                        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                        catch (_: ActivityNotFoundException) { toast("ไม่พบแอปเปิดลิงก์") }
                    }
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                    if (origin.trimEnd('/') != ORIGIN || !isDashUrl(Uri.parse(web.url ?: ""))) {
                        callback.invoke(origin, false, false); return
                    }
                    if (hasLocation()) callback.invoke(origin, true, false)
                    else {
                        pendingGeo?.let { it.second.invoke(it.first, false, false) }
                        pendingGeo = origin to callback
                        askLocation(WEB_GPS)
                    }
                }
                override fun onGeolocationPermissionsHidePrompt() { pendingGeo = null }
            }
        }
        layout.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(layout)
        if (state == null || web.restoreState(state) == null) web.loadUrl(ORIGIN + PATH)
        updateStatus()
    }

    private fun isDashUrl(uri: Uri): Boolean =
        uri.scheme == "https" && uri.host == "numnoiwifi-itrust.github.io" &&
        (uri.port == -1 || uri.port == 443) && uri.userInfo == null &&
        (uri.path == PATH.trimEnd('/') || uri.path?.startsWith(PATH) == true)

    // Only reconstruct Maps ACTION_VIEW, never forward untrusted intent flags/extras.
    private fun safeMapsUri(uri: Uri): Uri? {
        val data = if (uri.scheme == "intent") {
            try {
                val parsed = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                if (parsed.getPackage() != MAPS) return null
                parsed.data ?: return null
            } catch (_: Exception) { return null }
        } else uri
        return when (data.scheme) {
            "geo", "google.navigation" -> data
            "https" -> if (data.host in setOf("www.google.com", "maps.google.com") &&
                data.userInfo == null && (data.port == -1 || data.port == 443) &&
                (data.host == "maps.google.com" || data.path == "/maps" ||
                 data.path?.startsWith("/maps/") == true)) data else null
            else -> null
        }
    }

    private fun confirmParked(action: () -> Unit) {
        val fix = lastFix
        if (fix != null && fix.hasSpeed() && fix.speed >= 0.8f &&
            SystemClock.elapsedRealtimeNanos() - fix.elapsedRealtimeNanos < 15_000_000_000L) {
            toast("กรุณาจอดรถก่อนตั้งค่าคู่จอ"); return
        }
        AlertDialog.Builder(this).setTitle("Dash X Split Lab")
            .setMessage("ยืนยันว่าจอดรถแล้ว ก่อนทดสอบการจัดหน้าต่าง")
            .setNegativeButton("ยกเลิก", null)
            .setPositiveButton("เปิด Google Maps") { _, _ -> action() }.show()
    }

    private fun launchMaps(destination: Uri?) {
        val intent = if (destination != null) Intent(Intent.ACTION_VIEW, destination).setPackage(MAPS)
        else packageManager.getLaunchIntentForPackage(MAPS)
        if (intent == null) { toast("ไม่พบ Google Maps ที่ติดตั้ง"); return }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT)
        if (Build.VERSION.SDK_INT < 32 && !isInMultiWindowMode)
            toast("Android รุ่นนี้อาจต้องเปิด Split Screen จาก Recent Apps ก่อน")
        try { startActivity(intent); status.postDelayed({ updateStatus() }, 800) }
        catch (_: ActivityNotFoundException) { toast("เปิด Google Maps ไม่ได้") }
        catch (_: SecurityException) { toast("Android Box ไม่อนุญาตให้เปิดแอปนี้") }
    }
    private fun hasLocation(): Boolean =
        checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    private fun askLocation(code: Int) = requestPermissions(arrayOf(
        Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), code)

    private fun toggleGps() {
        testEnabled = !testEnabled
        if (!testEnabled) { stopGps(); gpsMessage = "GPS test off" }
        else if (!hasLocation()) askLocation(NATIVE_GPS) else startGps()
        updateStatus()
    }
    private fun startGps() {
        if (!visible || !testEnabled || listening || !hasLocation()) return
        try {
            val provider = when {
                checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED &&
                    lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
                else -> null
            }
            if (provider == null) { gpsMessage = "Location provider unavailable"; return }
            lm.requestLocationUpdates(provider, 1000L, 0f, this)
            listening = true
            gpsMessage = "Waiting for fix: " + provider
        } catch (_: SecurityException) { gpsMessage = "Location permission denied" }
          catch (_: IllegalArgumentException) { gpsMessage = "Location provider unavailable" }
    }
    private fun stopGps() {
        if (listening) lm.removeUpdates(this)
        listening = false
        lastFix = null
    }
    override fun onLocationChanged(location: Location) {
        if (!visible || !testEnabled) return
        fixes++
        lastFix = location
        val speed = if (location.hasSpeed()) String.format(Locale.US, "%.1f km/h", location.speed * 3.6) else "—"
        gpsMessage = "Fix #" + fixes + " · " + location.provider + " · ±" + location.accuracy.toInt() + " m · " + speed
        updateStatus()
    }
    override fun onProviderDisabled(provider: String) {
        stopGps(); gpsMessage = "Provider disabled: " + provider; updateStatus()
    }
    override fun onProviderEnabled(provider: String) { if (testEnabled) startGps() }
    @Deprecated("Legacy location callback")
    override fun onStatusChanged(provider: String?, state: Int, extras: Bundle?) = Unit

    private fun updateStatus() {
        if (!::status.isInitialized) return
        val window = if (isInMultiWindowMode) "MULTI-WINDOW: YES" else "MULTI-WINDOW: NO"
        val age = lastFix?.let { ((SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos) / 1_000_000_000L).coerceAtLeast(0) }
        status.text = "Android " + Build.VERSION.RELEASE + " · " + window + "\n" + gpsMessage + (age?.let { " · age " + it + "s" } ?: "")
        gpsButton.text = if (testEnabled) "หยุด GPS test" else "ทดสอบ GPS"
    }
    override fun onMultiWindowModeChanged(inMultiWindow: Boolean, newConfig: Configuration) {
        super.onMultiWindowModeChanged(inMultiWindow, newConfig); updateStatus()
    }
    override fun onStart() {
        super.onStart(); visible = true; web.onResume(); startGps(); status.post(tick)
    }
    // Do not stop merely because Maps gains focus: a paused Activity may still be visible.
    override fun onStop() {
        visible = false; status.removeCallbacks(tick); stopGps()
        if (testEnabled) gpsMessage = "GPS test suspended while hidden"
        web.onPause(); super.onStop()
    }
    override fun onSaveInstanceState(outState: Bundle) { web.saveState(outState); super.onSaveInstanceState(outState) }
    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        when (code) {
            WEB_GPS -> {
                pendingGeo?.let { it.second.invoke(it.first, hasLocation() && isDashUrl(Uri.parse(web.url ?: "")), false) }
                pendingGeo = null
            }
            NATIVE_GPS -> {
                if (hasLocation()) startGps() else { testEnabled = false; gpsMessage = "Location permission denied" }
                updateStatus()
            }
        }
    }
    @Deprecated("Legacy back navigation for isolated lab")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }
    override fun onDestroy() {
        status.removeCallbacks(tick); pendingGeo?.let { it.second.invoke(it.first, false, false) }
        pendingGeo = null; stopGps(); web.destroy(); super.onDestroy()
    }
    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()
}
