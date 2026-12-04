"""Verify an Android APK, its separate packs, and the original shipped bytes."""

import argparse
from hashlib import file_digest
import json
from pathlib import Path
from zipfile import ZipFile

parser = argparse.ArgumentParser()
parser.add_argument("apk", type=Path)
parser.add_argument("--hosted-release", type=Path)
args = parser.parse_args()

android = Path(__file__).resolve().parents[1]
public = android.parent / "public"
manifest_file = android / "generated/native-assets.json"
manifest = json.loads(manifest_file.read_text())


def sha256(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


if args.hosted_release:
    release = json.loads(args.hosted_release.read_text())
    hosted = {asset["name"]: asset for asset in release["assets"]}
    for pack in manifest["packs"]:
        asset = hosted.get(pack["hash"] + ".zip")
        if not asset or asset["size"] != pack["bytes"] or asset["digest"] != "sha256:" + pack["hash"]:
            raise ValueError("Required first-launch download is absent from the pinned release: " + pack["hash"])

source_files = {}
for name, entry in manifest["files"].items():
    path = public / name
    if path.stat().st_size != entry["bytes"] or sha256(path) != entry["hash"]:
        raise ValueError("Original asset bytes do not match the download manifest: " + name)
    source_files[entry["hash"]] = entry["bytes"]

packed = set()
for pack in manifest["packs"]:
    path = android / "asset-packs" / (pack["hash"] + ".zip")
    if path.stat().st_size != pack["bytes"] or sha256(path) != pack["hash"]:
        raise ValueError("Asset pack checksum mismatch: " + path.name)
    with ZipFile(path) as archive:
        if sorted(archive.namelist()) != sorted(pack["files"]):
            raise ValueError("Asset pack inventory mismatch: " + path.name)
        for info in archive.infolist():
            with archive.open(info) as stream:
                if info.file_size != source_files[info.filename] or file_digest(stream, "sha256").hexdigest() != info.filename:
                    raise ValueError("Pack member does not match the source asset: " + info.filename)
            if info.filename in packed:
                raise ValueError("Duplicate pack member: " + info.filename)
            packed.add(info.filename)
if packed != source_files.keys():
    raise ValueError("Download packs do not cover all source assets")

with ZipFile(args.apk) as apk:
    prefix = "assets/app/"
    names = set(apk.namelist())
    if apk.read(prefix + "native-assets.json") != manifest_file.read_bytes():
        raise ValueError("APK download manifest differs from the generated packs")
    if prefix + "assets/reference/game-load.png" not in names:
        raise ValueError("APK is missing the original startup artwork")
    if prefix + "index.html" in names or any(prefix + name in names for name in manifest["files"]):
        raise ValueError("APK contains files reserved for the separate download")
    for abi in ("arm64-v8a", "armeabi-v7a", "x86", "x86_64"):
        for library in ("libNativeScript.so", "libcanvasnative.so", "libmasonnative.so", "libnative-audio.so"):
            if f"lib/{abi}/{library}" not in names:
                raise ValueError(f"Missing {abi} native library {library}")

print(f"Verified {args.apk.name}, {len(manifest['files'])} original files, and {len(manifest['packs'])} separate asset packs.")
