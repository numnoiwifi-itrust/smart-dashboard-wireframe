package th.dashx.smarttoll.companion;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;

/** Local-network helpers: the Companion never talks to public addresses. */
final class Lan {
    private Lan() {}

    static boolean isPrivate(InetAddress a) {
        return a.isSiteLocalAddress() || a.isLinkLocalAddress() || a.isLoopbackAddress();
    }

    static boolean isPrivateHostPort(String hostPort) {
        try {
            int i = hostPort.lastIndexOf(':');
            String host = hostPort.substring(0, i);
            if (!host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false; // literal IPv4 only, no DNS
            return isPrivate(InetAddress.getByName(host));
        } catch (Exception e) {
            return false;
        }
    }

    /** First private IPv4 address of an up, non-loopback interface (Wi-Fi, Ethernet, hotspot). */
    static String localIPv4() {
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) return a.getHostAddress();
                }
            }
        } catch (Exception ignored) { }
        return null;
    }
}
