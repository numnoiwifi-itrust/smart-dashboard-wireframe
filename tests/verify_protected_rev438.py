import hashlib
import re
import subprocess
from pathlib import Path

BASE = "e6079477976578e9beca21c94b2c992d3e184a2c"
RANGES = [
    ("GAC transport and mapping", "const DX_GAC_BRIDGE_ORIGIN", "let dx422CloudStatus=", "d53f1f50013bcb2c9a7e1c9c03a42d751be823333956bb14ff2fe2626a0bb44a"),
    ("Vehicle Cloud API", "function dxGacTimeLabel(", " notification:['M6 9a6", "2c5bbce0d9ce4e2840946a486441a484857584035524c7344dea393b57e8efad"),
    ("Authentication baseline", "function resetGeneralSettings(", "function dx363Disconnect(", "c8c59257fdffd13e95ac9c5520bc0ed2890644e250bece0b1326d5735a6e45bb"),
    ("Cloud integration and connection handlers", "let dz293ConnectionOpen=", "function dz298GeneralCard(", "143200f12610bb04698571c1895bdf129fc8b979b983a78fc4d83b3f0b0860e7"),
    ("Google/Firebase session and Calendar OAuth", "/* Rev.363 — Google Calendar read-only", "\nfunction dz321Accounts(", "5aea0bc62cd94598141efd4c9961812185a246c42d6e6f292b0cbad0771bbc8d"),
    ("Home TPMS live mapping", "function homeGacTireSummary(", "function monoMap(", "0dda237ea99f0213e2b3d33ed9a9539e34cf57c2aa44c014e6075903c43265ad"),
    ("TPMS settings and live data consumer", "function dx438TirePrefs(", "\ndx387Restore();", "0d9893de8ca566e9c109d3598332d458155bb0dcd431f049db838c886b868205"),
]

def git(*args):
    return subprocess.check_output(["git", *args])

def segment(data, start, end):
    def anchor(value):
        prefix = b"\n" if not value.startswith("\n") else b"\n\n"
        if b"\r\n" in data and prefix == b"\n\n":
            prefix = b"\n\r\n"
        token = prefix + value.lstrip("\n").encode("utf-8")
        assert data.count(token) == 1, f"Missing or ambiguous anchor: {value}"
        return data.index(token) + 1
    return data[anchor(start):anchor(end)]

def verify():
    baseline = git("show", BASE + ":index.html")
    current = Path("index.html").read_bytes()
    if b"\r\n" in current and b"\r\n" not in baseline:
        baseline = baseline.replace(b"\n", b"\r\n")
    for name, start, end, expected in RANGES:
        original = segment(baseline, start, end)
        actual = segment(current, start, end)
        canonical = original.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        assert hashlib.sha256(canonical).hexdigest() == expected, name
        assert original == actual, f"Protected bytes changed: {name}"
        print(f"PASS {name} {hashlib.sha256(actual).hexdigest()}")
    call_sites = re.compile(
        rb"DX_GAC_BRIDGE_ORIGIN|DashXVehicleData|vehicle-data\.js|dxGac[A-Z]"
        rb"|dx406(?:Auth|Init|SDK)|dx364(?:Add|Remove|IdentityToken)|dx363(?:Connect|Disconnect|Token)"
        rb"|getIdToken|signInWithPopup|onAuthStateChanged|accounts.google.com/gsi/client"
    )
    def protected_calls(data):
        return [line for line in data.splitlines(keepends=True) if call_sites.search(line)]

    # Render/initialization lines containing protected calls must remain verbatim.
    current_calls = protected_calls(current)
    if b"DX365_REV=440" in current or b"DX365_REV=441" in current:
        read_only_adapter = segment(current, "function dx440LiveNoticeSample(", "function dx440NoticeSample(")
        additions = protected_calls(read_only_adapter)
        assert [line.strip() for line in additions] == [
            b"function dx440LiveNoticeSample(read=dxGacMetric,status=dxGacState,reading=dxGacReading){",
            b"charging:Number.isFinite(soc)&&DashXVehicleData.chargeStatus({state:'live',reading:reading()})==='charging'"
        ], "Unexpected protected dependency in Rev.440 adapter"
        for line in additions:
            assert current_calls.count(line) == 1
            current_calls.remove(line)
    assert protected_calls(baseline) == current_calls, "Protected call sites changed"
    print("PASS protected call sites and Rev.440 read-only consumer")
    for path in ("vehicle-cloud", "ai-gateway", "native-split-poc", "smart-toll"):
        assert not git("diff", "--name-only", BASE, "--", path), path
        assert not git("ls-files", "--others", "--exclude-standard", "--", path), path
    print("PASS protected directories")

if __name__ == "__main__":
    verify()
