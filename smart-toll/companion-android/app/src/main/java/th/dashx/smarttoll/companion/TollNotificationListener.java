package th.dashx.smarttoll.companion;

import android.app.Notification;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Notification Listener (owner enables it in Settings > Notification access).
 * Gate 1 (here, native): only allowlisted official toll apps; everything else returns immediately
 * without reading its content. OTP / password messages are dropped. Accepted events are kept in an
 * encrypted queue (max 200) until the Companion app opens and parses them; raw text is deleted
 * right after parsing. Gate 2 is PhoneAgent (JS).
 */
public class TollNotificationListener extends NotificationListenerService {
    static final String PREFS = "settings";
    static final String KEY_PACKAGES = "allowlist";
    static final String QUEUE = "notif_queue";
    static final Set<String> DEFAULT_ALLOW = new HashSet<>(Arrays.asList(
            "th.co.exat.android.exatportal", "th.co.smarttraffic.mpass", "th.go.doh.mflow"));
    private static final Pattern SENSITIVE = Pattern.compile(
            "\\bOTP\\b|รหัส\\s*OTP|รหัสผ่าน|password|passcode|\\bPIN\\b|รหัสยืนยัน|verification code", Pattern.CASE_INSENSITIVE);
    private static final int MAX_QUEUE = 200;

    static Set<String> allowlist(SharedPreferences p) {
        return new HashSet<>(p.getStringSet(KEY_PACKAGES, DEFAULT_ALLOW));
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (!allowlist(p).contains(sbn.getPackageName())) {
            Stats.bump(this, "dropped_not_allowlisted");
            return; // content of other apps is never read
        }
        Bundle ex = sbn.getNotification().extras;
        CharSequence title = ex.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence big = ex.getCharSequence(Notification.EXTRA_BIG_TEXT);
        CharSequence text = big != null ? big : ex.getCharSequence(Notification.EXTRA_TEXT);
        String t = (title == null ? "" : title.toString());
        String b = (text == null ? "" : text.toString());
        if (SENSITIVE.matcher(t + " " + b).find()) {
            Stats.bump(this, "dropped_sensitive");
            return;
        }
        try {
            JSONObject o = new JSONObject();
            o.put("packageName", sbn.getPackageName());
            o.put("appName", appLabel(sbn.getPackageName()));
            o.put("title", t);
            o.put("text", b);
            o.put("postedAt", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", java.util.Locale.US).format(new java.util.Date(sbn.getPostTime())));
            enqueue(this, o);
            Stats.bump(this, "queued");
            MainActivity.notifyNewNotification();
        } catch (Exception ignored) {
            Stats.bump(this, "errors");
        }
    }

    private String appLabel(String pkg) {
        try {
            return getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0)).toString();
        } catch (Exception e) {
            return pkg;
        }
    }

    static synchronized void enqueue(android.content.Context ctx, JSONObject o) throws Exception {
        SecretStore s = new SecretStore(ctx, QUEUE);
        String cur = s.get("items");
        JSONArray a = cur == null ? new JSONArray() : new JSONArray(cur);
        a.put(o);
        while (a.length() > MAX_QUEUE) a.remove(0);
        s.put("items", a.toString());
    }

    static synchronized String drain(android.content.Context ctx) {
        SecretStore s = new SecretStore(ctx, QUEUE);
        String cur = s.get("items");
        s.put("items", null);
        return cur == null ? "[]" : cur;
    }
}
