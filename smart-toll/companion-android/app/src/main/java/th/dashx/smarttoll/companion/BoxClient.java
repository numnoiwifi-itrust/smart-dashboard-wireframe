package th.dashx.smarttoll.companion;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Phone side: POST the encrypted envelope to the paired Box on the local network. */
final class BoxClient {
    private BoxClient() {}

    static String post(String hostPort, String envelope) throws Exception {
        if (!Lan.isPrivateHostPort(hostPort)) throw new SecurityException("box address is not on the local network");
        HttpURLConnection c = (HttpURLConnection) new URL("http://" + hostPort + "/companion").openConnection();
        c.setConnectTimeout(5000);
        c.setReadTimeout(20000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        byte[] b = envelope.getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(b.length);
        try (OutputStream o = c.getOutputStream()) { o.write(b); }
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream r = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) > 0; ) r.write(buf, 0, n);
            return r.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }
}
