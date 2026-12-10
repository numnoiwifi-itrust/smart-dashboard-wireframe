package th.dashx.smarttoll.companion;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

/** Counters only (no content) for the device test report. */
final class Stats {
    private Stats() {}

    static synchronized void bump(Context ctx, String key) {
        SharedPreferences p = ctx.getSharedPreferences("stats", Context.MODE_PRIVATE);
        p.edit().putLong(key, p.getLong(key, 0) + 1).apply();
    }

    static String json(Context ctx) {
        JSONObject o = new JSONObject();
        try {
            for (java.util.Map.Entry<String, ?> e : ctx.getSharedPreferences("stats", Context.MODE_PRIVATE).getAll().entrySet()) o.put(e.getKey(), e.getValue());
        } catch (Exception ignored) { }
        return o.toString();
    }
}
