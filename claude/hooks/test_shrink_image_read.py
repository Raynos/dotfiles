#!/usr/bin/env python3
"""Tests for shrink-image-read.py: run `python3 claude/hooks/test_shrink_image_read.py`.

Builds real images with sips, feeds PreToolUse payloads on stdin, and checks
which ones get redirected to a half-size copy. macOS only.
"""

import json
import os
import subprocess
import sys
import tempfile

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shrink-image-read.py")


def make(dirpath, name, w, h):
    """A w x h image: sips pads a 1x1 seed PNG out to the size we want."""
    seed = os.path.join(dirpath, "seed.png")
    if not os.path.exists(seed):
        with open(seed, "wb") as f:
            f.write(bytes.fromhex(
                "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de"
                "0000000c4944415408d763f8cfc0000003010100c9fe92ef0000000049454e44ae426082"))
    out = os.path.join(dirpath, name)
    fmt = "jpeg" if name.endswith((".jpg", ".jpeg")) else "png"
    subprocess.run(["sips", "-s", "format", fmt, "-p", str(h), str(w), seed, "--out", out],
                   capture_output=True, check=True)
    return out


def run(path, env=None):
    payload = {"tool_name": "Read", "tool_input": {"file_path": path}}
    p = subprocess.run([sys.executable, HOOK], input=json.dumps(payload), capture_output=True,
                       text=True, env={**os.environ, **(env or {})})
    assert p.returncode == 0, p.stderr
    if not p.stdout.strip():
        return None
    return json.loads(p.stdout)["hookSpecificOutput"]["updatedInput"]["file_path"]


def dims(path):
    out = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", path],
                         capture_output=True, text=True).stdout
    v = dict(l.strip().split(": ") for l in out.splitlines()[1:3])
    return int(v["pixelWidth"]), int(v["pixelHeight"])


def main():
    fails = 0

    def check(name, cond):
        nonlocal fails
        print(("ok    " if cond else "FAIL  ") + name)
        fails += not cond

    with tempfile.TemporaryDirectory() as d:
        big = make(d, "shot.png", 1440, 900)
        small = run(big)
        check("1440x900 png -> half-size copy", small is not None and dims(small) == (720, 450))
        check("same file again hits the cache", run(big) == small)
        jpg = make(d, "photo.jpg", 2400, 1600)
        sj = run(jpg)
        check("2400x1600 jpg -> 1200x800 jpg", sj is not None and sj.endswith(".jpg") and dims(sj) == (1200, 800))
        check("phone 402x874 left alone", run(make(d, "phone.png", 402, 874)) is None)
        check("1000px long edge left alone", run(make(d, "edge.png", 1000, 600)) is None)
        check(".full. opt-out", run(make(d, "shot.full.png", 1440, 900)) is None)
        check("CLAUDE_FULL_RES_IMAGES=1 opt-out", run(big, {"CLAUDE_FULL_RES_IMAGES": "1"}) is None)
        check("non-image untouched", run(os.path.abspath(__file__)) is None)
        check("missing file untouched", run(os.path.join(d, "nope.png")) is None)
    print("all passed" if not fails else f"{fails} failed")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
