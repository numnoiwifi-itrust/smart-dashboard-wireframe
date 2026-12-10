// Example ONLY for Team 1 (Team 2 does not modify the Dash X Hybrid app). Not compiled in this repo.
// How the Hybrid Android shell can receive Smart Toll bundles (contract 3.2) from the WebView and
// forward shared statement files into it.
//
//   WebView JS:  window.DashXSmartToll.onBundle(toll.bridge('toll.bundle'))
//   Native:      parse JSON, update a native Home widget / Android Auto surface, etc.
public final class HybridBridgeExample {
    private final android.webkit.WebView web;

    public HybridBridgeExample(android.webkit.WebView web) {
        this.web = web;
        web.addJavascriptInterface(this, "DashXSmartToll");
    }

    @android.webkit.JavascriptInterface
    public void onBundle(String json) {
        try {
            org.json.JSONObject m = new org.json.JSONObject(json);
            if (!"dashx.smarttoll".equals(m.getString("schema")) || !m.getString("version").startsWith("3.")) return;
            org.json.JSONObject home = m.getJSONObject("payload").getJSONObject("home");
            // e.g. update a native widget with home.top.severity / monthSpendTHB (no card numbers are in the bundle)
        } catch (org.json.JSONException ignored) { }
    }

    /** ACTION_SEND / ACTION_SEND_MULTIPLE -> statement import inside the WebView (see ANDROID-HOST.md 5.1). */
    public void forwardShare(String payloadJson) {
        web.evaluateJavascript("window.smartToll && window.smartToll.share.fromAndroid(" + org.json.JSONObject.quote(payloadJson) + ")", null);
    }
}
