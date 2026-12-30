#!/usr/bin/env python3
"""Prepare the approved Studio runtime and real account bindings."""
import argparse
import base64
import gzip
import hashlib
import json
import re
import shutil
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "my-jersey-studio/"
DEST = ROOT / "production-studio" / ".runtime"
TOOLKIT = ROOT / "production-studio" / "toolkit"


def prepare_runtime(setup, prefix, names, prompt):
    """Update the tracing code while retaining the approved runtime dependencies."""
    replacements = {f"toolkit/{name}": TOOLKIT / name for name in ("production.py", "parts.py", "geometry.py", "partition.py")}
    with TemporaryDirectory(dir=DEST.parent) as directory:
        staging = Path(directory)
        original, compiled = staging / "original.tar.gz", staging / "compiled.tar.gz"
        with original.open("wb") as archive:
            for entry in names[1:]:
                with setup.open(prefix + entry["name"]) as part:
                    shutil.copyfileobj(part, archive)
        with tarfile.open(original, "r|gz") as archive, tarfile.open(str(compiled), "w|gz") as updated:
            for member in archive:
                if member.name not in replacements:
                    stream = archive.extractfile(member) if member.isfile() else None
                    updated.addfile(member, stream)
            for name, source in replacements.items():
                updated.add(source, arcname=name)

        parts = []
        with compiled.open("rb") as archive:
            while chunk := archive.read(14_000_000):
                if len(parts) >= 39:
                    raise ValueError("The updated Studio runtime is too large")
                name = f"runtime.part{len(parts):02d}"
                (staging / name).write_bytes(chunk)
                parts.append({"name": name, "bytes": len(chunk), "sha256": hashlib.sha256(chunk).hexdigest()})
        launcher = (TOOLKIT / "launch.py").read_text()
        launcher = launcher.replace("RUNTIME_PARTS = []", "RUNTIME_PARTS = " + repr([
            (part["name"], part["sha256"]) for part in parts
        ])).encode()
        (staging / "launch.py").write_bytes(launcher)
        records = [{"name": "launch.py", "bytes": len(launcher), "sha256": hashlib.sha256(launcher).hexdigest()}, *parts]
        (staging / "manifest.json").write_text(json.dumps(records, indent=2) + "\n")
        secret = staging / "approved-prompt.gz.b64"
        secret.write_bytes(prompt)
        secret.chmod(0o600)

        DEST.mkdir(parents=True, exist_ok=True)
        for entry in records:
            name = entry["name"]
            (staging / name).replace(DEST / name)
        (staging / secret.name).replace(DEST / secret.name)
        (staging / "manifest.json").replace(DEST / "manifest.json")
        current = {part["name"] for part in parts}
        for previous in DEST.glob("runtime.part*"):
            if previous.name not in current:
                previous.unlink()

parser = argparse.ArgumentParser()
parser.add_argument("setup_zip", type=Path)
parser.add_argument("--database-id", required=True)
parser.add_argument("--bucket", required=True)
parser.add_argument("--access-team-domain", required=True)
parser.add_argument("--access-aud", required=True)
args = parser.parse_args()

if not re.fullmatch(r"[0-9a-fA-F-]{36}", args.database_id):
    parser.error("Use the existing Cloudflare D1 database ID.")
if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,62}", args.bucket):
    parser.error("Use an existing private R2 bucket name.")
if not re.fullmatch(r"[a-z0-9-]+\.cloudflareaccess\.com", args.access_team_domain):
    parser.error("Use the Cloudflare Access team hostname without https://.")
if not re.fullmatch(r"[a-fA-F0-9]{64}", args.access_aud):
    parser.error("Use the Cloudflare Access application audience.")

with ZipFile(args.setup_zip) as z:
    runtime = PREFIX + "public/_pipeline/"
    manifest_bytes = z.read(runtime + "manifest.json")
    names = json.loads(manifest_bytes)
    if not 2 <= len(names) <= 40:
        raise ValueError("Invalid Studio runtime manifest")
    for index, entry in enumerate(names):
        name = "launch.py" if index == 0 else f"runtime.part{index - 1:02d}"
        member = z.getinfo(runtime + name)
        if entry["name"] != name or not 0 < member.file_size == entry["bytes"] <= 15_000_000:
            raise ValueError(f"Invalid Studio runtime member {name}")
        if hashlib.sha256(z.read(member)).hexdigest() != entry["sha256"]:
            raise ValueError(f"Runtime integrity check failed for {name}")
    original = z.read(PREFIX + "worker/artwork-prompt.txt")
    worker_src = (ROOT / "production-studio/worker/openai.ts").read_text()
    if hashlib.sha256(original).hexdigest() not in worker_src:
        raise ValueError("The Setup ZIP does not contain the approved artwork prompt")
    prompt = base64.b64encode(gzip.compress(original, mtime=0))
    if len(prompt) > 5120:
        raise ValueError("The compressed Studio prompt exceeds the Worker's secret size limit")

    prepare_runtime(z, runtime, names, prompt)

config = json.loads((ROOT / "wrangler.jsonc").read_text())
config["d1_databases"] = [*config.get("d1_databases", []), {
    "binding": "DB", "database_name": "my-jersey-jobs", "database_id": args.database_id,
    "migrations_dir": "production-studio/migrations",
}]
config["r2_buckets"] = [{"binding": "BUCKET", "bucket_name": args.bucket}]
config["workflows"] = [{"binding": "PRODUCTION", "name": "my-jersey-production", "class_name": "JerseyProduction"}]
config["vars"] = {"CF_ACCESS_TEAM_DOMAIN": args.access_team_domain, "CF_ACCESS_AUD": args.access_aud}
(ROOT / "wrangler.studio.jsonc").write_text(json.dumps(config, indent=2) + "\n")
print("Prepared the Studio runtime, secret input and account configuration locally.")
