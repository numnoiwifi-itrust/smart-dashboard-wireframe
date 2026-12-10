package th.dashx.smarttoll.companion;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/**
 * Box side receiver (only while the Box screen of the Companion app is open and the owner turned it on).
 * Listens on all interfaces but accepts only private (LAN) peers, one endpoint
 * (POST /companion), max 300 KB. The body is an AES-GCM envelope; PairingHub (JS) decides.
 * No port forwarding, no firewall change, no internet exposure.
 */
final class BoxServer {
    interface Handler { String handle(String envelope); }

    private final Handler handler;
    private ServerSocket server;
    private Thread thread;
    private volatile boolean running;

    BoxServer(Handler h) { handler = h; }

    synchronized String start(int port) throws Exception {
        String ip = Lan.localIPv4();
        if (ip == null) throw new IllegalStateException("no local network (connect the Box to Wi-Fi / hotspot)");
        if (running) return ip + ":" + server.getLocalPort();
        // r4: listen on every interface so a reboot / interface change (eth0 -> wlan0, new DHCP lease) does not
        // leave the server on a stale address. Non-private peers are still dropped in loop() (Lan.isPrivate).
        server = new ServerSocket(port, 8);
        running = true;
        thread = new Thread(this::loop, "dashx-box-server");
        thread.setDaemon(true);
        thread.start();
        return ip + ":" + server.getLocalPort();
    }

    synchronized void stop() {
        running = false;
        try { if (server != null) server.close(); } catch (Exception ignored) { }
    }

    boolean isRunning() { return running; }

    private void loop() {
        while (running) {
            try (Socket s = server.accept()) {
                s.setSoTimeout(15000);
                if (!Lan.isPrivate(s.getInetAddress())) continue;
                serve(s);
            } catch (Exception ignored) { }
        }
    }

    private void serve(Socket s) throws Exception {
        InputStream in = new BufferedInputStream(s.getInputStream());
        String requestLine = readLine(in);
        int len = -1;
        for (String h; !(h = readLine(in)).isEmpty(); ) {
            if (h.toLowerCase(java.util.Locale.ROOT).startsWith("content-length:")) len = Integer.parseInt(h.substring(15).trim());
        }
        OutputStream out = s.getOutputStream();
        if (!requestLine.startsWith("POST /companion ") || len < 0 || len > 300 * 1024) {
            respond(out, 400, "{\"ok\":false,\"error\":\"bad-request\",\"transient\":false}");
            return;
        }
        byte[] body = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(body, off, len - off);
            if (n < 0) break;
            off += n;
        }
        String ack = handler.handle(new String(body, 0, off, StandardCharsets.UTF_8));
        respond(out, 200, ack == null ? "{\"ok\":false,\"error\":\"box-busy\",\"transient\":true}" : ack);
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int c; (c = in.read()) != -1 && c != '\n'; ) {
            if (c != '\r') b.write(c);
            if (b.size() > 8192) throw new IllegalStateException("header too long");
        }
        return b.toString("UTF-8");
    }

    private static void respond(OutputStream out, int code, String json) throws Exception {
        byte[] b = json.getBytes(StandardCharsets.UTF_8);
        out.write(("HTTP/1.1 " + code + " OK\r\nContent-Type: application/json\r\nContent-Length: " + b.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(b);
        out.flush();
    }
}
