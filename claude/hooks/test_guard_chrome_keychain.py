import json, os, subprocess, pathlib, sys
H = str(pathlib.Path(__file__).with_name("guard-chrome-keychain.py"))
BIN = '"/U/Library/Caches/ms-playwright/chromium-1254/Google Chrome for Testing"'
CASES = [
    (BIN + " --headless=new --user-data-dir=/tmp/p", 2),
    (BIN + " --headless=new --user-data-dir=/tmp/p --use-mock-keychain --password-store=basic --mute-audio", 0),
    (BIN + " --headless=new --user-data-dir=/tmp/p --use-mock-keychain --password-store=basic", 2),
    (BIN + " --headless=new --mute-audio", 2),
    (BIN + " --headless=new --use-mock-keychain", 2),
    ('node -e "chromium.launch({ignoreDefaultArgs:true})"', 2),
    ('node -e "spawn(chromium.executablePath(),[\'--headless\'])"', 2),
    ('grep -rn ignoreDefaultArgs scripts', 0),
    ('ps aux | grep "Google Chrome for Testing" | grep headless', 0),
    ('git commit -m "ms-playwright --headless"', 0),
    ('cd /x; git log -1; grep -rn ignoreDefaultArgs scripts', 0),
    ('node scripts/foo.mjs', 0),
    ('agent-browser open http://localhost:3000', 0),
    ('agent-browser --args "--use-angle=metal" open http://localhost:3000', 2),
    ('AGENT_BROWSER_ARGS=--use-angle=metal agent-browser open http://localhost:3000', 2),
    ('agent-browser --args "--mute-audio,--use-angle=metal" open http://localhost:3000', 0),
    ('grep -n -- --args ~/.agent-browser/config.json; agent-browser open about:blank', 0),
    ('export AGENT_BROWSER_ARGS=--use-angle=metal', 2),
    ('python3 -c "print(1)" # an agent-browser --args override must keep the mute', 0),
]
SAFE_FLAGS = ' --headless=new --use-mock-keychain --password-store=basic --mute-audio'
CASES += [
    (BIN + SAFE_FLAGS + ' https://staging.wildshard.io/', 2),
    (BIN + SAFE_FLAGS + " 'https://staging.wildshard.io/?agent=proof'", 0),
    (BIN + SAFE_FLAGS + ' https://play.wildshard.io/?agent=', 2),
    (BIN + SAFE_FLAGS + ' https://staging.wildshard.io.example.com/', 0),
    (BIN + SAFE_FLAGS + ' --user-agent="Chrome WildshardAgent/1 (proof)" https://play.wildshard.io/', 0),
    ('agent-browser --user-agent Chrome open https://staging.wildshard.io/', 2),
    ('agent-browser --user-agent Chrome open https://staging.wildshard.io/?agent=proof', 0),
    ('agent-browser open https://staging.wildshard.io/', 0),
]
# The iOS Simulator: refused only while the Mac's output is not muted (Jake, 2026-12-08). NO_SOUND_GUARD_MUTED
# stands in for the osascript reading; the Chromium cases above never read it.
SIM = ['xcrun simctl boot wildshard-iphone', 'xcrun simctl openurl booted https://example.com',
       'simctl launch booted com.apple.mobilesafari', 'open -a Simulator', 'open -g -a Simulator',
       'open "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app"', 'idb launch com.apple.mobilesafari']
CASES = [(cmd, want, None) for cmd, want in CASES]
CASES += [(cmd, 2, "0") for cmd in SIM] + [(cmd, 0, "1") for cmd in SIM]
CASES += [
    ('ALLOW_AGENT_SOUND=1 xcrun simctl openurl booted https://example.com', 0, "0"),
    ('xcrun simctl io booted screenshot /tmp/x.png', 0, "0"),
    ('xcrun simctl shutdown all', 0, "0"),
    ('ls /Applications/Xcode.app/Contents/Developer/Applications/Simulator.app', 0, "0"),
    ('git commit -m "the lane boots with xcrun simctl boot" -- a', 0, "0"),
    ('python3 x.py # mentions Simulator.app in prose', 0, "0"),
]
bad = 0
for cmd, want, muted in CASES:
    env = dict(os.environ)
    env.pop("NO_SOUND_GUARD_MUTED", None)
    if muted is not None:
        env["NO_SOUND_GUARD_MUTED"] = muted
    p = subprocess.run([sys.executable, H], input=json.dumps({"tool_input": {"command": cmd}}), text=True,
                       capture_output=True, env=env)
    ok = p.returncode == want
    bad += not ok
    print("ok  " if ok else "FAIL", p.returncode, cmd[:70])
sys.exit(1 if bad else 0)
