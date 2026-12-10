package th.dashx.smarttoll.companion;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.UiModeManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Hosts the Companion web UI (same zero-dependency engine as smart-toll/src) in a WebView served from
 * app assets over https://appassets.androidplatform.net (secure context for WebCrypto, no network).
 */
public class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final int MAX_FILES = 20;
    private static final int MAX_BYTES = 20 * 1024 * 1024;
    private static WeakReference<MainActivity> current = new WeakReference<>(null);

    private WebView web;
    private boolean pageReady;
    private String pendingShare;
    private String pendingLink;
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final Map<String, String[]> envelopeResults = new ConcurrentHashMap<>();
    private final AtomicInteger seq = new AtomicInteger();
    private BoxServer boxServer;
    private ConnectivityManager.NetworkCallback netCb;

    static void notifyNewNotification() {
        MainActivity a = current.get();
        if (a != null) a.js("window.dashx && window.dashx.onNotification && window.dashx.onNotification()");
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        current = new WeakReference<>(this);
        Stats.bump(this, "launches");
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (!u.startsWith(ORIGIN)) return new WebResourceResponse("text/plain", "utf-8", 403, "blocked", null, null); // no external loads
                String path = "web/" + r.getUrl().getPath().substring(1);
                if (path.equals("web/")) path = "web/index.html";
                try {
                    return new WebResourceResponse(mime(path), "utf-8", getAssets().open(path));
                } catch (Exception e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "not found", null, null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return true; // never navigate away
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                pageReady = true;
                deliverIntentData();
            }
        });
        web.addJavascriptInterface(new Host(), "DashXHost");
        // Android 15+ (targetSdk 35) forces edge-to-edge: pad a container by the system-bar insets so the
        // header is not drawn under the status bar (found on emulator, r2).
        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(0xFF081629);
        root.addView(web, new android.widget.FrameLayout.LayoutParams(-1, -1));
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int il, it, ir, ib;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(
                        android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
                il = i.left; it = i.top; ir = i.right; ib = i.bottom;
            } else {
                il = insets.getSystemWindowInsetLeft(); it = insets.getSystemWindowInsetTop();
                ir = insets.getSystemWindowInsetRight(); ib = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(il, it, ir, ib);
            return insets;
        });
        setContentView(root);
        handleIntent(getIntent());
        web.loadUrl(ORIGIN + "index.html");
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        netCb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { js("window.dashx && window.dashx.onNetwork && window.dashx.onNetwork()"); }
        };
        cm.registerDefaultNetworkCallback(netCb);
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        handleIntent(i);
        deliverIntentData();
    }

    @Override
    protected void onResume() {
        super.onResume();
        js("window.dashx && window.dashx.onResume && window.dashx.onResume()");
    }

    @Override
    protected void onDestroy() {
        if (boxServer != null) boxServer.stop();
        try { getSystemService(ConnectivityManager.class).unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        io.shutdownNow();
        super.onDestroy();
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    void js(String code) {
        runOnUiThread(() -> { if (web != null && pageReady) web.evaluateJavascript(code, null); });
    }

    private void deliverIntentData() {
        if (!pageReady) return;
        if (pendingLink != null) js("window.dashx && window.dashx.onPairLink(" + JSONObject.quote(pendingLink) + ")");
        pendingLink = null;
        if (pendingShare != null) js("window.dashx && window.dashx.onShare()");
    }

    private void handleIntent(Intent i) {
        if (i == null) return;
        String a = i.getAction();
        if (Intent.ACTION_VIEW.equals(a) && i.getData() != null && "dashxcompanion".equals(i.getData().getScheme())) {
            pendingLink = i.getDataString();
        } else if (Intent.ACTION_SEND.equals(a) || Intent.ACTION_SEND_MULTIPLE.equals(a)) {
            final Intent in = i;
            io.execute(() -> {
                pendingShare = readShare(in);
                Stats.bump(this, "shares_received");
                runOnUiThread(this::deliverIntentData);
            });
        }
    }

    @SuppressWarnings("deprecation")
    private String readShare(Intent i) {
        JSONObject out = new JSONObject();
        JSONArray files = new JSONArray();
        JSONArray rejected = new JSONArray();
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())) {
            ArrayList<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        } else {
            Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        }
        try {
            for (Uri u : uris) {
                if (files.length() >= MAX_FILES) break;
                String name = displayName(u);
                try (InputStream in = getContentResolver().openInputStream(u)) {
                    ByteArrayOutputStream b = new ByteArrayOutputStream();
                    byte[] buf = new byte[65536];
                    for (int n; (n = in.read(buf)) > 0; ) {
                        b.write(buf, 0, n);
                        if (b.size() > MAX_BYTES) throw new IllegalStateException("file larger than 20 MB");
                    }
                    JSONObject f = new JSONObject();
                    f.put("name", name);
                    f.put("mime", getContentResolver().getType(u));
                    f.put("base64", Base64.encodeToString(b.toByteArray(), Base64.NO_WRAP));
                    files.put(f);
                } catch (Exception e) {
                    rejected.put(new JSONObject().put("name", name).put("reason", String.valueOf(e.getMessage())));
                }
            }
            out.put("files", files);
            out.put("rejected", rejected);
            CharSequence text = i.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (text != null && uris.isEmpty()) out.put("text", text.toString());
        } catch (Exception ignored) { }
        return out.toString();
    }

    private String displayName(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) { }
        String p = u.getLastPathSegment();
        return p == null ? "shared-file" : p;
    }

    private boolean notificationAccessGranted() {
        String flat = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        ComponentName me = new ComponentName(this, TollNotificationListener.class);
        return flat != null && flat.contains(me.flattenToString());
    }

    /** Bridge for the web UI. Every method is called on a background thread by WebView. */
    final class Host {
        private final SecretStore secrets = new SecretStore(MainActivity.this, "secrets");

        @JavascriptInterface public String secretGet(String k) { return secrets.get(k); }
        @JavascriptInterface public void secretSet(String k, String v) { secrets.put(k, v); }

        @JavascriptInterface public String getRole() { return getSharedPreferences("settings", MODE_PRIVATE).getString("role", ""); }
        @JavascriptInterface public void setRole(String r) { getSharedPreferences("settings", MODE_PRIVATE).edit().putString("role", r).apply(); }

        @JavascriptInterface public boolean notificationAccessGranted() { return MainActivity.this.notificationAccessGranted(); }
        @JavascriptInterface public void openNotificationAccessSettings() {
            startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        @JavascriptInterface public void setPackageFilter(String json) {
            try {
                JSONArray a = new JSONArray(json);
                Set<String> s = new HashSet<>();
                for (int i = 0; i < a.length(); i++) s.add(a.getString(i));
                getSharedPreferences(TollNotificationListener.PREFS, MODE_PRIVATE).edit().putStringSet(TollNotificationListener.KEY_PACKAGES, s).apply();
            } catch (Exception ignored) { }
        }
        @JavascriptInterface public String drainNotifications() { return TollNotificationListener.drain(MainActivity.this); }

        @JavascriptInterface public String takeShare() { String s = pendingShare; pendingShare = null; return s; }

        @JavascriptInterface public void postToBox(String address, String envelope, String cbId) {
            io.execute(() -> {
                String res;
                try { res = BoxClient.post(address, envelope); }
                catch (Exception e) { res = "{\"__error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}"; }
                js("window.dashx._resolve(" + JSONObject.quote(cbId) + "," + JSONObject.quote(res) + ")");
            });
        }

        @JavascriptInterface public String startBoxServer(int port) {
            try {
                if (boxServer == null) boxServer = new BoxServer(MainActivity.this::handleEnvelope);
                return new JSONObject().put("address", boxServer.start(port)).toString();
            } catch (Exception e) {
                return "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            }
        }
        @JavascriptInterface public void stopBoxServer() { if (boxServer != null) boxServer.stop(); }
        @JavascriptInterface public void envelopeResult(String id, String json) {
            String[] slot = envelopeResults.get(id);
            if (slot != null) synchronized (slot) { slot[0] = json; slot.notifyAll(); }
        }

        @JavascriptInterface public String qrSvg(String text) {
            try { return Qr.svg(text); } catch (Exception e) { return ""; }
        }

        @JavascriptInterface public String deviceInfo() {
            try {
                JSONObject o = new JSONObject();
                o.put("manufacturer", Build.MANUFACTURER);
                o.put("model", Build.MODEL);
                o.put("sdkInt", Build.VERSION.SDK_INT);
                o.put("release", Build.VERSION.RELEASE);
                UiModeManager ui = getSystemService(UiModeManager.class);
                o.put("isTv", ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION);
                o.put("hasTouch", getPackageManager().hasSystemFeature("android.hardware.touchscreen"));
                o.put("bootCount", Settings.Global.getInt(getContentResolver(), Settings.Global.BOOT_COUNT, -1));
                PackageInfo wv = WebView.getCurrentWebViewPackage();
                o.put("webview", wv == null ? null : wv.packageName + " " + wv.versionName);
                o.put("appVersion", getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
                o.put("notificationAccess", MainActivity.this.notificationAccessGranted());
                o.put("localAddress", Lan.localIPv4() != null);
                JSONObject apps = new JSONObject();
                for (String p : TollNotificationListener.DEFAULT_ALLOW) {
                    try { apps.put(p, getPackageManager().getPackageInfo(p, 0).versionName); }
                    catch (Exception e) { apps.put(p, JSONObject.NULL); }
                }
                o.put("officialApps", apps);
                o.put("nativeStats", new JSONObject(Stats.json(MainActivity.this)));
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }
    }

    /** Called on the BoxServer thread: hand the envelope to PairingHub (JS) and wait for the ack. */
    private String handleEnvelope(String envelope) {
        String id = "e" + seq.incrementAndGet();
        String[] slot = new String[1];
        envelopeResults.put(id, slot);
        try {
            js("window.dashx && window.dashx.onEnvelope(" + JSONObject.quote(id) + "," + JSONObject.quote(envelope) + ")");
            synchronized (slot) {
                long end = System.currentTimeMillis() + 20000;
                while (slot[0] == null && System.currentTimeMillis() < end) slot.wait(Math.max(1, end - System.currentTimeMillis()));
            }
            return slot[0];
        } catch (InterruptedException e) {
            return null;
        } finally {
            envelopeResults.remove(id);
        }
    }
}
