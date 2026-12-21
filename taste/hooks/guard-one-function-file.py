#!/usr/bin/env python3
"""Refuse a new source file whose whole runtime content is one small exported function (../AGENTS.md, Files).
A small helper goes in the module that owns its types or its callers; private helpers and types beside the one
export do not make the file a module.

Runs in four places with one classifier:
  Claude Code  PreToolUse Write         a file that does not exist yet
  Codex        PreToolUse apply_patch   every `*** Add File:` section
  Cursor       preToolUse Write         a file that does not exist yet
  git          `--staged`, from ../git/front-run.sh on pre-commit: every file the commit adds
               `--pushed <remote>`, on pre-push: every file my own commits in the push add, which catches a
               commit made with --no-verify and leaves other people's commits alone
Claude Code and Codex are refused with exit 2 + stderr, Cursor with a JSON permission on stdout.

Judged only when the file is JS/TS (not JSX/TSX) and at most LIMIT lines. Tests, .d.ts, configs, stories,
migrations, framework-routed files, scratch paths and paths git ignores pass. Fails open: a file is refused only
when every top-level statement is understood, and any error in here lets the write or the commit through.

Hatch: `python3 ~/.config/taste/hooks/guard-one-function-file.py --allow <path> "<existing file considered, and why
it cannot hold the code>"` records one allowance. A write of that path within ALLOW_MINUTES passes, and so does any
later commit of it. Every refusal and allowance is appended to LOG."""
import json, os, re, subprocess, sys, time

LIMIT = 60
ALLOW_MINUTES = 30
LOG = os.path.expanduser(os.environ.get("ONE_FUNCTION_FILE_LOG", "~/.local/state/taste/one-function-file.log"))
SOURCE = re.compile(r"\.[cm]?[jt]s$")
EXEMPT = re.compile(
    r"\.d\.[cm]?ts$|\.(?:test|spec|vitest|stories|config)\.|(?:^|/)\.[\w-]+rc\.[cm]?js$"
    r"|(?:^|/)(?:tests?|__tests__|fixtures|__fixtures__|test-fixtures|testdata|e2e|migrations[\w-]*|pages)/"
    r"|(?:^|/)(?:page|layout|route|loading|error|not-found|template|default|middleware|instrumentation|global-error)"
    r"\.[cm]?[jt]s$|^/(?:private/)?tmp/|^/(?:private/)?var/folders/|/\.claude/|/scratchpad/|/node_modules/")
IGNORED = re.compile(r"^(?:import\b|export\s+type\b|export\s+(?:declare\s+)?interface\b|export\s+declare\b|type\s"
                     r"|interface\s|declare\s|['\"`]{2};?$)")
REQUIRE = re.compile(r"^(?:const|let|var)\s+[\w${},\s:]+=\s*require\s*\(")
EXPORTED_FUNCTION = re.compile(r"^export\s+(?:default\s+)?(?:async\s+)?function\b\s*\*?\s*([\w$]*)")
EXPORTED_BINDING = re.compile(r"^export\s+(?:const|let|var)\s+([\w$]+)")
EXPORTED_OTHER = re.compile(r"^export\s+(?:default\s+)?(?:abstract\s+)?(?:class|enum|namespace)\b")
EXPORT_DEFAULT = re.compile(r"^export\s+default\s+(.*)$", re.S)
EXPORT_LIST = re.compile(r"^export\s*\{([^}]*)\}\s*;?\s*$", re.S)
REEXPORT = re.compile(r"^export\s*(?:\*|\{[^}]*\})\s*(?:as\s+[\w$]+\s+)?from\b", re.S)
PRIVATE_FUNCTION = re.compile(r"^(?:async\s+)?function\b\s*\*?\s*([\w$]+)")
PRIVATE_BINDING = re.compile(r"^(?:const|let|var)\s+([\w$]+)")
PRIVATE_OTHER = re.compile(r"^(?:abstract\s+)?(?:class|enum|namespace)\s+([\w$]+)")
CJS_EXPORT = re.compile(r"^(?:module\.exports|exports)(?:\.([\w$]+))?\s*=\s*(.*)$", re.S)
FUNCTION_START = re.compile(r"^(?:async\s+)?(?:(function)\b|[\w$]+\s*=>|(?:<[^>]*>\s*)?(\())", re.S)
ARROW = re.compile(r"\s*(?::[^=]+?)?=>", re.S)
NEXT_BINDING = re.compile(r"\s*[\w$]+\s*(?::[^=,]+)?=(?![=>])")
# What a `/` follows when it opens a regular expression and does not divide.
REGEX_AFTER = re.compile(r"(?:^|[(,=:\[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await))$")


def initializer(statement):
    """The text after the first plain `=` (not ==, =>, <=, >=, !=) outside brackets."""
    depth = 0
    for i, c in enumerate(statement):
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
        elif c == "=" and depth == 0:
            if statement[i + 1:i + 2] in ("=", ">") or statement[i - 1:i] in ("=", "!", "<", ">"):
                continue
            return statement[i + 1:].strip()
    return ""


def is_function(value):
    """True when the value itself is a function. `schema.refine(v => ...)`, `<Options>({ ... })`,
    `(() => { ... })()` and `function () { ... }()` are values: an arrow function's parameter list is followed by
    `=>`, and a function expression ends with its body, not with a call."""
    m = FUNCTION_START.match(value)
    if not m:
        return False
    if m.group(1):
        return not re.search(r"\)\s*;?\s*$", value)
    if m.group(2) is None:
        return True
    depth = 0
    for i in range(m.start(2), len(value)):
        depth += (value[i] in "([{") - (value[i] in ")]}")
        if depth == 0:
            return bool(ARROW.match(value, i + 1))
    return False


def skeleton(src):
    """The source with comments, string contents and regular expressions blanked, so brackets and keywords that
    remain are code."""
    out, i, n, mode, in_class = [], 0, len(src), None, False
    while i < n:
        c, d = src[i], src[i + 1] if i + 1 < n else ""
        if mode is None:
            if c == "/" and d == "/":
                mode = "line"
                i += 2
                continue
            if c == "/" and d == "*":
                mode = "block"
                i += 2
                continue
            if c == "/" and REGEX_AFTER.search("".join(out).rstrip()[-10:]):
                mode, in_class = "regex", False
            elif c in "'\"`":
                mode = c
            out.append(c)
        elif mode == "line":
            if c == "\n":
                mode = None
                out.append(c)
        elif mode == "block":
            if c == "*" and d == "/":
                mode = None
                i += 2
                continue
            if c == "\n":
                out.append(c)
        elif c == "\\":
            i += 2
            continue
        elif mode == "regex":
            # A `/` inside a character class does not end it; a line end does, because then it was a division.
            if c == "\n" or (c == "/" and not in_class):
                mode = None
                out.append(c)
            elif c in "[]":
                in_class = c == "["
        elif c == mode:
            mode = None
            out.append(c)
        elif c == "\n":
            out.append(c)
            # Only a template literal spans lines.
            if mode != "`":
                mode = None
        i += 1
    return "".join(out)


def statements(src):
    """Top-level statements: each starts on an unindented line while no bracket is open. None when the brackets do
    not balance: the source was not understood, so nothing is concluded from it."""
    found, depth, current = [], 0, None
    for line in skeleton(src).split("\n"):
        starts = depth == 0 and line[:1] not in ("", " ", "\t", "}", ")", "]", ">", ".", "?", ":", "|", "&", "+", "=", ",")
        if starts:
            if current is not None:
                found.append(current)
            current = line
        elif current is not None:
            current += "\n" + line
        depth += sum(line.count(o) for o in "([{") - sum(line.count(c) for c in ")]}")
        if depth < 0:
            return None
    if depth:
        return None
    if current is not None:
        found.append(current)
    return [s.strip() for s in found]


def verdict(path, content):
    """The exported function's name when the file is one small exported function, else None."""
    lines = content.count("\n") + (0 if content.endswith("\n") or not content else 1)
    if lines > LIMIT or not SOURCE.search(path) or EXEMPT.search(path):
        return None
    found = statements(content)
    if found is None:
        return None
    functions, exported, exported_names = set(), [], set()
    for s in found:
        # `export function a() {}; export function b() {}` is two statements and only the first would be read.
        depth = 0
        for i, c in enumerate(s):
            depth += (c in "([{") - (c in ")]}")
            if c == ";" and depth == 0 and s[i + 1:].strip(" \t\n;"):
                return None
        if IGNORED.match(s) or REQUIRE.match(s):
            continue
        if REEXPORT.match(s):
            return None
        m = EXPORTED_FUNCTION.match(s)
        if m:
            exported.append(("function", m.group(1) or "default"))
            continue
        m = EXPORTED_BINDING.match(s)
        if m:
            value, depth = initializer(s), 0
            # `export const a = () => 1, b = () => 2` exports two and only the first is read here.
            for i, c in enumerate(value):
                depth += (c in "([{") - (c in ")]}")
                if c == "," and depth == 0 and NEXT_BINDING.match(value, i + 1):
                    return None
            exported.append(("function" if is_function(value) else "value", m.group(1)))
            continue
        if EXPORTED_OTHER.match(s):
            exported.append(("value", "?"))
            continue
        m = EXPORT_LIST.match(s)
        if m:
            exported_names.update(part.split(" as ")[0].strip() for part in m.group(1).split(",") if part.strip())
            continue
        m = EXPORT_DEFAULT.match(s)
        if m:
            rest = m.group(1).strip().rstrip(";")
            if re.fullmatch(r"[\w$]+", rest):
                exported_names.add(rest)
            else:
                exported.append(("function" if is_function(rest) else "value", "default"))
            continue
        m = CJS_EXPORT.match(s)
        if m:
            rest = m.group(2).strip().rstrip(";")
            if re.fullmatch(r"[\w$]+", rest):
                exported_names.add(rest)
            elif rest.startswith("{"):
                names = [part.split(":")[-1].strip() for part in rest.strip("{}").split(",") if part.strip()]
                if not all(re.fullmatch(r"[\w$]+", name) for name in names):
                    return None
                exported_names.update(names)
            else:
                exported.append(("function" if is_function(rest) else "value", m.group(1) or "default"))
            continue
        m = PRIVATE_FUNCTION.match(s)
        if m:
            functions.add(m.group(1))
            continue
        m = PRIVATE_BINDING.match(s)
        if m:
            if is_function(initializer(s)):
                functions.add(m.group(1))
            continue
        if PRIVATE_OTHER.match(s):
            continue
        return None
    for name in exported_names:
        exported.append(("function" if name in functions else "value", name))
    if len(exported) == 1 and exported[0][0] == "function":
        return exported[0][1]
    return None


def log(status, path, note):
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a") as f:
            f.write("\t".join([time.strftime("%Y-%m-%dT%H:%M:%S"), status, path, note.replace("\n", " ")]) + "\n")
    except OSError:
        pass


def allowed(path, minutes=ALLOW_MINUTES):
    """True when an allowance for the path was recorded in the last `minutes` (None: at any time)."""
    try:
        with open(LOG) as f:
            rows = [line.rstrip("\n").split("\t") for line in f]
    except OSError:
        return False
    cutoff = 0 if minutes is None else time.time() - minutes * 60
    for row in rows:
        if len(row) >= 3 and row[1] == "allowed" and row[2] == path:
            try:
                if time.mktime(time.strptime(row[0], "%Y-%m-%dT%H:%M:%S")) >= cutoff:
                    return True
            except ValueError:
                continue
    return False


def ignored(path):
    """True when git ignores the path: scratch that never reaches a pull request."""
    directory = os.path.dirname(path)
    while directory != os.path.dirname(directory) and not os.path.isdir(directory):
        directory = os.path.dirname(directory)
    try:
        check = subprocess.run(["git", "-C", directory, "check-ignore", "-q", path], capture_output=True, timeout=2)
    except (OSError, subprocess.SubprocessError):
        return False
    return check.returncode == 0


def git(root, *args):
    # quotepath off: a name outside ASCII comes back as it is, not quoted and escaped.
    done = subprocess.run(["git", "-c", "core.quotepath=false", "-C", root, *args], capture_output=True, text=True,
                          errors="replace", timeout=10)
    return done.stdout


def created_by_tool(data):
    """(path, content) for each file the tool call would create."""
    tool = data.get("tool_name") or data.get("tool") or ""
    tool_input = data.get("tool_input") or data.get("input") or {}
    cwd = data.get("cwd") or os.getcwd()
    files = []
    if tool == "apply_patch":
        current = None
        for line in (tool_input.get("command") or "").split("\n"):
            added = re.match(r"^\*\*\* Add File: (.+)$", line)
            if added:
                current = [added.group(1).strip(), []]
                files.append(current)
            elif line.startswith("*** "):
                current = None
            elif current is not None and line.startswith("+"):
                current[1].append(line[1:])
        files = [(path, "\n".join(lines) + "\n") for path, lines in files]
    elif tool == "Write":
        path = tool_input.get("file_path") or tool_input.get("path") or tool_input.get("filePath")
        content = tool_input.get("content") or tool_input.get("contents")
        if isinstance(path, str) and isinstance(content, str):
            files = [(path, content)]
    created = []
    for path, content in files:
        path = os.path.abspath(path if os.path.isabs(path) else os.path.join(cwd, path))
        if not os.path.lexists(path):
            created.append((path, content))
    return created


def created_by_commit():
    """(path, content) for each file the staged commit adds, read from the index."""
    root = git(os.getcwd(), "rev-parse", "--show-toplevel").strip()
    states = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]
    found = git(root, "rev-parse", *[part for state in states for part in ("--git-path", state)]).split("\n")
    merge, *replays = [os.path.join(root, path) for path in found if path]
    # A cherry-pick, revert or rebase replays a commit that already exists; the push check judges it if it is mine.
    if any(os.path.exists(path) for path in replays):
        return []
    names = set(git(root, "diff", "--cached", "--name-only", "--diff-filter=A", "-z").split("\0"))
    # Concluding a merge stages every file the other branch added. Only a file neither side has is new.
    if os.path.exists(merge):
        with open(merge) as f:
            for other in f.read().split():
                names &= set(git(root, "diff", "--cached", "--name-only", "--diff-filter=A", "-z", other).split("\0"))
    paths = [os.path.join(root, name) for name in sorted(names) if name and SOURCE.search(name)]
    return [(path, git(root, "show", ":" + os.path.relpath(path, root))) for path in paths if not EXEMPT.search(path)]


def created_by_push(remote):
    """(path, content) for each file added by my own commits that the remote lacks; git gives the refs on stdin."""
    root = git(os.getcwd(), "rev-parse", "--show-toplevel").strip()
    email = git(root, "config", "user.email").strip()
    # With no branch of the remote known here there is nothing to measure from: the first push of an old
    # repository would judge its whole history.
    if not root or not email or not git(root, "for-each-ref", "--count=1", f"refs/remotes/{remote}/").strip():
        return []
    # A set: two pushed branches that share commits give the same file twice, and two that each added the path
    # with different content give both versions.
    created = set()
    for line in sys.stdin.read().split("\n"):
        refs = line.split()
        if len(refs) != 4 or not refs[1].strip("0"):
            continue
        tip = refs[1]
        # Commits on any branch of the remote are not new, so the default branch merged into this one is skipped.
        # -c: for a merge commit, only a file that none of its parents has counts as added.
        names = git(root, "log", "-c", "--diff-filter=A", "--name-only", "--format=", "--fixed-strings",
                    "--author=" + email, tip, "--not", f"--remotes={remote}").split("\n")
        for name in names:
            path = os.path.join(root, name)
            if name and SOURCE.search(name) and not EXEMPT.search(path):
                created.add((path, git(root, "show", f"{tip}:{name}")))
    return sorted(created)


def refused(files, minutes, written=False):
    found = []
    for path, content in files:
        name = verdict(path, content)
        # Only a file being written can be scratch that git ignores. A commit or a push holds tracked files, and
        # the ignore rules of what is checked out say nothing about another branch.
        if name is not None and not allowed(path, minutes) and not (written and ignored(path)):
            log("blocked", path, name)
            found.append((path, name))
    return found


def message(found, doing):
    listed = "\n".join(f"  {path} ({name})" for path, name in found)
    return (
        f"BLOCKED: this {doing} a file holding one small function:\n" + listed + "\n"
        "Standard: a small helper goes in the module that owns its types or its callers. Find that module (the one\n"
        "that exports what this function imports, or the file that calls it) and add the function there.\n"
        "Do not dodge this with a second export, padding, or a shell write.\n"
        "If no existing file can hold it, record why, then try again:\n"
        f"  python3 ~/.config/taste/hooks/guard-one-function-file.py --allow '{found[0][0]}' "
        "\"<existing file you considered, and why it cannot hold the code>\"\n")


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--allow":
        if len(sys.argv) < 4 or len(sys.argv[3].strip()) < 20:
            sys.stderr.write("usage: --allow <path> \"<existing file you considered, and why it cannot hold the code>\"\n")
            return 1
        log("allowed", os.path.abspath(sys.argv[2]), sys.argv[3].strip())
        print(f"allowed: {os.path.abspath(sys.argv[2])} (a write within {ALLOW_MINUTES} minutes, and its commit)")
        return 0
    mode = sys.argv[1] if len(sys.argv) >= 2 else ""
    cursor, doing = False, "would create"
    try:
        if mode == "--staged":
            found, doing = refused(created_by_commit(), None), "commit adds"
        elif mode == "--pushed":
            found, doing = refused(created_by_push(sys.argv[2] if len(sys.argv) > 2 else "origin"), None), "push adds"
        else:
            data = json.load(sys.stdin)
            cursor = data.get("hook_event_name", "PreToolUse") != "PreToolUse"
            found = refused(created_by_tool(data), ALLOW_MINUTES, written=True)
    except Exception:
        found = []
    if not found:
        if cursor:
            print(json.dumps({"permission": "allow"}))
        return 0
    if cursor:
        print(json.dumps({"permission": "deny", "user_message": message(found, doing),
                          "agent_message": message(found, doing)}))
        return 0
    sys.stderr.write(message(found, doing))
    return 2


if __name__ == "__main__":
    sys.exit(main())
