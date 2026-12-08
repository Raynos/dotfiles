#!/usr/bin/env python3
"""PreToolUse (Claude Code + Codex) guard: refuse a shell command that launches a Chromium / Chrome for Testing
binary by hand without --use-mock-keychain and --password-store=basic (macOS "Safe Storage" keychain dialog) or
without --mute-audio (Jake, 2026-11-13: "headless chromium with volume off"), or that drops Playwright's defaults
with ignoreDefaultArgs. agent-browser is muted by its config's "args" (dotfiles agent-browser/config.json); a command
that overrides them with --args or AGENT_BROWSER_ARGS must keep --mute-audio. Exit 2 + stderr = block. Fails open on
any parse error. Scripts run by name (node x.mjs) are not read here; repo static checks cover those.
It also refuses booting or driving the iOS Simulator while the Mac's output is not muted (see verdict).
Undo: remove the hook entry."""
import json, os, re, subprocess, sys
from urllib.parse import parse_qs, urlsplit

FLAGS = ("--use-mock-keychain", "--password-store=basic", "--mute-audio")
BROWSER = re.compile(r"ms-playwright|agent-browser/browsers|Google Chrome for Testing|chrome-headless-shell|"
                     r"executablePath\(\)|Chromium\.app|/chromium\b", re.I)
LAUNCH = re.compile(r"--user-data-dir|--remote-debugging-port|--headless|launchPersistentContext|\bspawn\(|"
                    r"\bexecFile(Sync)?\(|\blaunchServer\(")
READONLY = re.compile(r"^\s*(?:sudo\s+)?(?:grep|egrep|rg|ps|ls|cat|sed|awk|head|tail|find|git|pkill|kill|pgrep|wc|echo|"
                      r"printf|open\s+-R|stat|du|rm|mv|cp|tee|test|\[)\b")
SIMULATOR = re.compile(r"\bsimctl\s+(?:boot|launch|openurl)\b|\bidb\s+(?:boot|launch|open)\b|"
                       r"\bopen\s+(?:-\w+\s+)*(?:-a\s+['\"]?(?:\S*/)?Simulator\b|['\"]?\S*Simulator\.app)")
SIMULATOR_WHY = "the Mac's output is not muted and the iOS Simulator plays its audio there"
SIM_LANE = "~/projects/games/wildshard/engine/src/scripts/sim-lane.sh"


def mac_muted():
    """The Mac's output mute, read only for a Simulator command. NO_SOUND_GUARD_MUTED=1|0 stands in for tests."""
    fake = os.environ.get("NO_SOUND_GUARD_MUTED")
    if fake in ("0", "1"):
        return fake == "1"
    try:
        out = subprocess.run(["osascript", "-e", "output muted of (get volume settings)"], capture_output=True,
                             text=True, timeout=3).stdout
    except Exception:
        return False
    return out.strip() == "true"


def hosted_game_urls(command):
    for address in re.findall(r"https?://[^\s\"'<>]+", command, re.I):
        url = urlsplit(address)
        host = (url.hostname or "").lower()
        if host == "wildshard.io" or host.endswith(".wildshard.io"):
            yield url


def missing_actor(command):
    user_agent = re.search(r"(?:--user-agent(?:=|\s+)|AGENT_BROWSER_USER_AGENT=)(?:\"([^\"]*)\"|'([^']*)'|(\S+))", command)
    if user_agent and any(value and "WildshardAgent/1" in value.split() for value in user_agent.groups()):
        return False
    return any(not parse_qs(url.query).get("agent") for url in hosted_game_urls(command))


def verdict(cmd):
    # judge only segments that are not read-only commands (grep, ps, git ...), so `cd x; grep ignoreDefaultArgs` passes
    cmd = "\n".join(s for s in re.split(r"[;\n]|&&|\|\||\|", cmd) if not READONLY.match(s))
    if re.search(r"ignoreDefaultArgs", cmd):
        return "ignoreDefaultArgs drops Playwright's --use-mock-keychain/--password-store=basic"
    for seg in cmd.split("\n"):
        # only a segment that runs agent-browser or sets its args variable, so prose in a message never matches
        runs = re.match(r"\s*(?:export\s+)?(?:\w+=\S*\s+)*(?:npx\s+)?agent-browser\b", seg)
        sets = re.match(r"\s*(?:export\s+)?(?:\w+=\S*\s+)*AGENT_BROWSER_ARGS=", seg)
        if (runs and re.search(r"(?:^|\s)--args\b|\bAGENT_BROWSER_ARGS=", seg) or sets) and "--mute-audio" not in seg:
            return "agent-browser --args / AGENT_BROWSER_ARGS replaces the config's --mute-audio and lacks it"
        if runs and re.search(r"(?:--user-agent\b|\bAGENT_BROWSER_USER_AGENT=)", seg) and missing_actor(seg):
            return "a Wildshard browser user-agent override needs WildshardAgent/1 or an ?agent= navigation"
    # Jake, 2026-11-24: "NEVER FUCKING SOUND SOUND OFF" - the iOS Simulator plays its audio through the Mac's output
    # and has no mute of its own. Jake, 2026-12-08: "you're supposed to be able to use the iOS simulator", so it is
    # refused only while the Mac's output is not muted (engine's sim-lane.sh lease/run mutes it while a Simulator is
    # booted and restores it on release or reap). ALLOW_AGENT_SOUND=1 is the same hatch as the repos' no-sound-guard.
    if SIMULATOR.search(cmd) and not re.search(r"(?:^|\s)ALLOW_AGENT_SOUND=1(?:\s|$)", cmd) and not mac_muted():
        return SIMULATOR_WHY
    if not (BROWSER.search(cmd) and LAUNCH.search(cmd)):
        return None
    missing = [f for f in FLAGS if f not in cmd]
    if missing:
        return "browser launch without " + " and ".join(missing)
    if missing_actor(cmd):
        return "a raw browser launch at Wildshard needs WildshardAgent/1 or an ?agent= navigation"
    return None


try:
    data = json.load(sys.stdin)
    cmd = (data.get("tool_input") or {}).get("command") or ""
    why = verdict(cmd) if isinstance(cmd, str) else None
except Exception:
    sys.exit(0)
if why == SIMULATOR_WHY:
    sys.stderr.write("BLOCKED (sound): " + why + " (Jake, 2026-11-24: \"NEVER FUCKING SOUND SOUND OFF\"). The "
                     "Simulator is allowed while the Mac is muted: lease it with " + SIM_LANE + " lease <device> [min] "
                     "(or run), which mutes the Mac while a Simulator is booted and restores it on release; then "
                     "drive it. Hatch, only on Jake's word: ALLOW_AGENT_SOUND=1.\n")
    sys.exit(2)
if why:
    sys.stderr.write("BLOCKED (keychain dialog / sound): " + why + ". Every Chromium launch passes "
                     "--use-mock-keychain, --password-store=basic and --mute-audio (Jake, 2026-11-13: headless "
                     "Chromium with volume off); keep Playwright launch() defaults, never ignoreDefaultArgs.\n")
    sys.exit(2)
