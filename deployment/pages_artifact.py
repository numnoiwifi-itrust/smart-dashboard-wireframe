"""Build and validate the static Dash X Pages artifact without changing app files."""

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import tempfile
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit


ALLOWLIST_FILE = Path(__file__).with_name("pages-allowlist.json")
CORE = {
    "adaptive-contrast.css",
    "adaptive-contrast.js",
    "index.html",
    "manifest.webmanifest",
    "pwa-icon-192.png",
    "pwa-icon-512.png",
    "smart-toll-adapter.js",
    "sw.js",
    "vehicle-cloud/vehicle-data.js",
    "version.json",
}
ASSET_PATH = re.compile(r"assets/(?:[a-z0-9_-]+/)*[a-z0-9_-]+\.(?:jpg|png|svg|webp)")
GOOGLE_API_KEY = re.compile(rb"AIza[0-9A-Za-z_-]{35}")
# Exact Firebase client identifier already present in accepted Rev.454 Web config.
# No value is logged, and new credentials require separate review.
FIREBASE_WEB_KEY_SHA256 = "500513b16e26ad5a28b75455cfc3a2b3f2202590a90a0ac8b6b262962ced501f"
FIREBASE_CONFIG = re.compile(
    rb"\bconst config=\{apiKey:'(AIza[0-9A-Za-z_-]{35})',"
    rb"authDomain:'[a-z0-9-]+\.firebaseapp\.com',projectId:'[a-z0-9-]+'"
)
SECRET_PATTERNS = {
    "private key": rb"-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----",
    "service account": rb"""["']type["']\s*:\s*["']service_account["']""",
    "GitHub token": rb"\b(?:gh[pousr]_[a-zA-Z0-9]{36,}|github_pat_[a-zA-Z0-9_]{60,})\b",
    "GitLab token": rb"\bglpat-[a-zA-Z0-9_-]{20,}\b",
    "Google OAuth token": rb"(?:\bya29\.[a-zA-Z0-9_-]{20,}|\bGOCSPX-[a-zA-Z0-9_-]{20,})",
    "OpenAI or Stripe secret": rb"\b(?:sk-(?:(?:proj|svcacct|admin)-[\w-]{24,}|[a-zA-Z0-9]{32,})|(?:sk|rk)_(?:live|test)_[a-zA-Z0-9]{16,})\b",
    "AWS access key": rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b",
    "Slack or npm token": rb"\b(?:xox[baprs]-[a-zA-Z0-9-]{12,}|npm_[a-zA-Z0-9]{36})\b",
    "JWT literal": rb"\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{16,}\b",
    "Bearer token literal": rb"""(?i)\bBearer[ \t]+[a-z0-9_+./=-]{16,}(?=["'\s<])""",
    "URL with embedded credential": rb"(?i)\b[a-z][a-z0-9+.-]*://[^/:\s'\"@]+:[^/:\s'\"@]+@",
}
SECRET_PATTERNS = {label: re.compile(pattern) for label, pattern in SECRET_PATTERNS.items()}
# These existing vehicle photos use a PNG filename with WebP bytes.
LEGACY_WEBP_PHOTOS = {
    f"assets/ht-{color}.png"
    for color in ("black", "blue", "burgundy", "gray", "pearl-white", "white")
}
SECRET_ASSIGNMENT = re.compile(
    rb"""(?ix)(?<![\w-])["']?
    (?:password|passwd|(?:[a-z0-9_-]*?)(?:api[_-]?key|client[_-]?secret|private[_-]?key|
    access[_-]?token|refresh[_-]?token|session[_-]?(?:id|token|key|secret)|
    gateway[_-]?token|bridge[_-]?token|service[_-]?token)|token|secret)
    ["']?\s*[:=]\s*(?P<quote>["'])(?P<value>[^"'\\\r\n]{4,256})(?P=quote)"""
)
IMAGE_HEADERS = {
    ".jpg": lambda data: data.startswith(b"\xff\xd8\xff"),
    ".png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
    ".webp": lambda data: data.startswith(b"RIFF") and data[8:12] == b"WEBP",
    ".svg": lambda data: re.search(rb"<svg(?:\s|>)", data[:1024]) is not None,
}


class ArtifactError(Exception):
    """An invalid release candidate."""


def safe_file(path, *, directory=False):
    info = path.lstat()
    is_expected = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    reparse = getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    if not is_expected or reparse or (not directory and info.st_nlink != 1):
        raise ArtifactError(f"Unsafe filesystem entry: {path.name}")


def read_allowed_paths():
    paths = json.loads(ALLOWLIST_FILE.read_text(encoding="utf-8"))
    if not isinstance(paths, list) or any(not isinstance(name, str) for name in paths):
        raise ArtifactError("The allowlist must be an array of exact file paths.")
    if len(paths) != len(set(name.casefold() for name in paths)):
        raise ArtifactError("The allowlist contains duplicate or case-conflicting paths.")
    for name in paths:
        if name not in CORE and not ASSET_PATH.fullmatch(name):
            raise ArtifactError("The allowlist contains a forbidden path class.")
    if CORE - set(paths):
        raise ArtifactError("A required PWA shell file is missing from the allowlist.")
    return set(paths)


def checked_source(source, name):
    parts = PurePosixPath(name).parts
    current = source
    for part in parts[:-1]:
        current = current / part
        safe_file(current, directory=True)
    current = current / parts[-1]
    safe_file(current)
    return current


class ShellLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attributes):
        if tag not in {"script", "link", "img", "source"}:
            return
        values = dict(attributes)
        target = values.get("src") or values.get("href")
        if target:
            url = urlsplit(target)
            if not (url.scheme or url.netloc or not url.path):
                self.paths.add(url.path.removeprefix("./"))


def js_list(source, name):
    match = re.search(r"\bconst " + name + r"\s*=\s*\[([^\]]+)\]", source)
    if not match:
        raise ArtifactError(f"Unable to verify the runtime list {name}.")
    return re.findall(r"""['"]([a-z0-9.-]+)['"]""", match[1])


def runtime_dependencies(root):
    shell = (root / "index.html").read_text(encoding="utf-8")
    worker = (root / "sw.js").read_text(encoding="utf-8")
    manifest = json.loads((root / "manifest.webmanifest").read_text(encoding="utf-8"))
    page = ShellLinks()
    page.feed(shell)
    paths = page.paths
    paths.update(urlsplit(icon["src"]).path.removeprefix("./") for icon in manifest["icons"])
    styles = (root / "adaptive-contrast.css").read_text(encoding="utf-8")
    for ref in re.findall(r"""\burl\(\s*["']?([a-zA-Z0-9_./-]+)(?:\?[^'"\s)]*)?["']?\s*\)""", shell + "\n" + styles):
        paths.add(ref.removeprefix("./"))
    paths.update(re.findall(r"""new URL\(['"]\./([a-z0-9./_-]+)(?:\?[^'"]*)?['"],self\.location\)""", worker))
    paths.update("assets/toll/" + name for name in js_list(worker, "TOLL_LOGOS"))
    paths.update("assets/themes/" + name for name in js_list(worker, "SHOWROOM_ART"))
    paths.update(js_list(worker, "CONTRAST_ASSETS"))
    paths.update(re.findall(r"assets/[a-z0-9_./-]+\.(?:png|webp|jpg|svg)\b", shell))
    # These URLs are built from the app's supported data rather than literal strings.
    photos = re.search(r"\bdx385HtPhotoNames=Object\.freeze\(\{([^}]+)\}\)", shell)
    if not photos:
        raise ArtifactError("Unable to verify dynamic HYPTEC photo references.")
    paths.update("assets/" + name for name in re.findall(r"['\"](ht-[a-z-]+\.png)['\"]", photos[1]))
    if "sport-performance-" not in shell or "assets/sdb/" not in shell:
        raise ArtifactError("A dynamic theme or briefing asset source changed.")
    paths.update(f"assets/themes/sport-performance-{mode}.svg" for mode in ("light", "dark"))
    briefing_themes = {
        theme
        for theme in re.findall(r"\[['\"]([a-z]+)['\"],", js_list_fragment(shell, "dz308SkinOptions"))
    }
    if not briefing_themes:
        raise ArtifactError("Unable to verify the briefing themes.")
    paths.update(
        f"assets/sdb/{period}-{theme}.webp"
        for period in ("morning", "day", "evening")
        for theme in briefing_themes
    )
    shell_module = re.search(r"""\bsrc=["'](\./vehicle-cloud/vehicle-data\.js\?rev=\d+)["']""", shell)
    worker_module = re.search(r"""\bVEHICLE_DATA\s*=\s*new URL\(['"](\./vehicle-cloud/vehicle-data\.js\?rev=\d+)['"]""", worker)
    if not shell_module or not worker_module or shell_module[1] != worker_module[1]:
        raise ArtifactError("The shell and Service Worker use different vehicle module URLs.")
    revision = json.loads((root / "version.json").read_text(encoding="utf-8")).get("revision")
    if type(revision) is not int or revision < 1:
        raise ArtifactError("version.json must contain a positive integer revision.")
    shell_revision = re.search(r"\bDX365_REV=([0-9]+)\b", shell)
    if (
        not shell_revision
        or int(shell_revision[1]) != revision
        or not re.search(rf"\bCACHE=['\"]dashx-shell-{revision}['\"]", worker)
        or not re.search(rf"\bDX365_REV={revision}\b", worker)
    ):
        raise ArtifactError("The shell, cache name, and version.json disagree.")
    if any(manifest.get(field) != "./" for field in ("id", "start_url", "scope")):
        raise ArtifactError("Unexpected PWA manifest identity or scope.")
    return paths | {"sw.js", "version.json"}, revision


def js_list_fragment(source, name):
    match = re.search(r"\bconst " + name + r"\s*=\s*(.+?);", source)
    if not match:
        raise ArtifactError(f"Unable to find {name}.")
    return match[1]


def check_content(path, data):
    suffix = ".webp" if path in LEGACY_WEBP_PHOTOS else PurePosixPath(path).suffix
    header_check = IMAGE_HEADERS.get(suffix)
    if header_check and not header_check(data):
        raise ArtifactError(f"Asset format does not match its extension: {path}")

    keys = list(GOOGLE_API_KEY.finditer(data))
    allowed_match = FIREBASE_CONFIG.search(data) if path == "index.html" else None
    if keys and not (
        len(keys) == 1
        and allowed_match
        and keys[0].span() == allowed_match.span(1)
        and hashlib.sha256(keys[0][0]).hexdigest() == FIREBASE_WEB_KEY_SHA256
    ):
        raise ArtifactError(f"Unexpected Google API key in {path}.")
    for label, pattern in SECRET_PATTERNS.items():
        if pattern.search(data):
            raise ArtifactError(f"Credential pattern ({label}) in {path}.")
    for match in SECRET_ASSIGNMENT.finditer(data):
        value = match["value"]
        if allowed_match and match.span("value") == allowed_match.span(1):
            continue
        if re.fullmatch(rb"[A-Za-z0-9_!@#$%^&*.+/=-]{4,256}", value):
            raise ArtifactError(f"Credential-shaped literal in {path}.")


def verify(root, expected):
    safe_file(root, directory=True)
    directories = {
        parent.as_posix()
        for name in expected
        for parent in PurePosixPath(name).parents
        if parent != PurePosixPath(".")
    }
    seen = set()
    for folder, subdirs, files in os.walk(root, followlinks=False):
        current = Path(folder)
        for subdir in subdirs:
            location = current / subdir
            if location.relative_to(root).as_posix() not in directories:
                raise ArtifactError("Unexpected directory in Pages artifact.")
            safe_file(location, directory=True)
        for filename in files:
            location = current / filename
            name = location.relative_to(root).as_posix()
            if name not in expected:
                raise ArtifactError("Unexpected file in Pages artifact.")
            safe_file(location)
            check_content(name, location.read_bytes())
            seen.add(name)
    if expected - seen:
        raise ArtifactError("Missing Pages artifact files: " + ", ".join(sorted(expected - seen)))
    references, revision = runtime_dependencies(root)
    if references != expected:
        raise ArtifactError(
            f"Runtime dependency mismatch; missing: {sorted(references - expected)}; "
            f"unused: {sorted(expected - references)}"
        )
    return revision


def build(source, output, expected):
    safe_file(source, directory=True)
    safe_file(output.parent, directory=True)
    source = source.resolve(strict=True)
    output = output.parent.resolve(strict=True) / output.name
    if source == output or source in output.parents or output in source.parents:
        raise ArtifactError("The artifact directory must be separate from the source checkout.")
    if os.path.lexists(output):
        raise ArtifactError("The artifact path already exists; choose a new empty target.")
    with tempfile.TemporaryDirectory(prefix="dashx-pages-", dir=output.parent) as temporary:
        staging = Path(temporary) / "site"
        staging.mkdir()
        for name in sorted(expected):
            original = checked_source(source, name)
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original, target, follow_symlinks=False)
        revision = verify(staging, expected)
        if os.path.lexists(output):
            raise ArtifactError("The artifact path appeared during the build.")
        staging.rename(output)
    return revision


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build_parser = commands.add_parser("build")
    build_parser.add_argument("--source", type=Path, required=True)
    build_parser.add_argument("--output", type=Path, required=True)
    verify_parser = commands.add_parser("verify")
    verify_parser.add_argument("--artifact", type=Path, required=True)
    args = parser.parse_args()
    try:
        expected = read_allowed_paths()
        revision = (
            build(args.source.absolute(), args.output.absolute(), expected)
            if args.command == "build"
            else verify(args.artifact.absolute(), expected)
        )
    except (ArtifactError, OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"Pages artifact rejected: {error}\n")
    print(f"Validated Dash X Rev.{revision}: {len(expected)} explicitly allowed files.")


if __name__ == "__main__":
    main()
