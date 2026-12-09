#!/usr/bin/env python3
"""PreToolUse hook (matcher "Read"): read big images at half size.

Screenshots are the bulk of image tokens in our sessions (2026-12-09
analysis: 4,273 image Reads in 5 days, mostly 1440x900 game captures at
~1,716 tokens each; half size is ~442). An image costs ceil(w/28)*ceil(h/28)
tokens, so halving both sides cuts it about 4x, and that saving repeats on
every later turn that re-reads the context.

When Read targets a PNG/JPEG/WebP whose long edge is over MIN_EDGE px, make a
half-size copy in the cache dir and point Read at it via `updatedInput`.
Phone-sized captures (402x874 and the like) are left alone: halving them
makes UI text unreadable.

Full size is still one step away: a path containing ".full." is never
shrunk (cp shot.png shot.full.png), and CLAUDE_FULL_RES_IMAGES=1 in the
session's environment turns the hook off.

Any failure (no sips, odd file, bad payload) falls through to a normal Read.
macOS only (sips); elsewhere it does nothing.
"""

import hashlib
import json
import os
import shutil
import subprocess
import sys

MIN_EDGE = 1000
EXTS = (".png", ".jpg", ".jpeg", ".webp")
CACHE = "/private/tmp/claude-read-shrink"


def dims(path):
    out = subprocess.run(
        ["sips", "-g", "pixelWidth", "-g", "pixelHeight", path],
        capture_output=True, text=True, timeout=5,
    ).stdout
    vals = {}
    for line in out.splitlines():
        k, _, v = line.strip().partition(":")
        if k in ("pixelWidth", "pixelHeight"):
            vals[k] = int(v)
    return vals["pixelWidth"], vals["pixelHeight"]


def shrink(path):
    """Return the half-size copy's path, or None to read the original."""
    low = path.lower()
    if not low.endswith(EXTS) or ".full." in low or os.environ.get("CLAUDE_FULL_RES_IMAGES"):
        return None
    if not shutil.which("sips") or not os.path.isfile(path):
        return None
    w, h = dims(path)
    if max(w, h) <= MIN_EDGE:
        return None
    st = os.stat(path)
    key = hashlib.sha1(f"{os.path.realpath(path)}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:16]
    ext = ".png" if low.endswith((".png", ".webp")) else ".jpg"
    base = os.path.splitext(os.path.basename(path))[0][:40]
    out = os.path.join(CACHE, f"{base}.half-{key}{ext}")
    if not os.path.exists(out):
        os.makedirs(CACHE, exist_ok=True)
        tmp = out + ".tmp" + ext
        fmt = "png" if ext == ".png" else "jpeg"
        subprocess.run(
            ["sips", "-s", "format", fmt, "-Z", str(max(w, h) // 2), path, "--out", tmp],
            capture_output=True, check=True, timeout=15,
        )
        os.replace(tmp, out)
    return out


def main():
    try:
        payload = json.load(sys.stdin)
        inp = payload.get("tool_input") or {}
        path = inp.get("file_path") or ""
        small = shrink(path)
    except Exception:
        return 0
    if not small:
        return 0
    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "allow",
            "permissionDecisionReason": f"image read at half size ({path} -> {small})",
            "updatedInput": {**inp, "file_path": small},
        }
    }))
    return 0


if __name__ == "__main__":
    sys.exit(main())
