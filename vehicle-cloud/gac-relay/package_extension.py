"""Package the development extension outside the repository and its credential history."""

import argparse
import json
from pathlib import Path
import shutil

from contract import load_relay_key


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--relay-key-file", required=True, type=Path)
    args = parser.parse_args()
    source = Path(__file__).resolve().parent
    repo = source.parents[1]
    output = args.output.resolve()
    key_path = args.relay_key_file.resolve(strict=True)
    if output.is_relative_to(repo) or key_path.is_relative_to(repo):
        parser.error("Keep relay keys and the unpacked extension outside the repository")
    key = load_relay_key(key_path)
    output.mkdir(parents=True, exist_ok=False)
    for name in ("manifest.json", "read-telemetry.js", "relay-worker.js"):
        shutil.copyfile(source / "extension" / name, output / name)
    shutil.copyfile(source.parent / "vehicle-data.js", output / "vehicle-data.js")
    (output / "local-relay-key.js").write_text("const DASHX_LOCAL_RELAY_KEY = " + json.dumps(key) + ";\n", encoding="ascii")


if __name__ == "__main__":
    main()
