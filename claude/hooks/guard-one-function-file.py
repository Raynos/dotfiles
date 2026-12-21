#!/usr/bin/env python3
"""PreToolUse (Write) guard: refuse to create a new source file whose whole runtime content is one small exported
function. Jake, 2026-12-21: "i never want to ever again ... waste my time ... reviewing a PR written by claude or
anyone else that contains a file with a single function thats 20 lines". A small helper goes in the module that owns
its types or its callers; private helpers and types beside the one export do not make the file a module.
Judged only when the path does not exist yet, the file is JS/TS (not JSX/TSX) and at most LIMIT lines. Tests, .d.ts,
configs, stories, migrations, framework-routed files, scratch paths and paths git ignores pass. Exit 2 + stderr =
block. Fails open: a file is refused only when every top-level statement is understood.
Hatch: `python3 ~/.claude/hooks/guard-one-function-file.py --allow <path> "<existing file considered, and why it
cannot hold the code>"` records one allowance; a Write of that path within ALLOW_MINUTES then passes. Every block and
allowance is appended to ~/.claude/one-function-file.log.
Undo: remove the hook entry."""
import json, os, re, subprocess, sys, time

LIMIT = 60
ALLOW_MINUTES = 30
LOG = os.path.expanduser(os.environ.get("ONE_FUNCTION_FILE_LOG", "~/.claude/one-function-file.log"))
SOURCE = re.compile(r"\.[cm]?[jt]s$")
EXEMPT = re.compile(
    r"\.d\.[cm]?ts$|\.(?:test|spec|vitest|stories|config)\.|(?:^|/)\.[\w-]+rc\.[cm]?js$"
    r"|(?:^|/)(?:tests?|__tests__|fixtures|__fixtures__|test-fixtures|testdata|e2e|migrations[\w-]*|pages)/"
    r"|(?:^|/)(?:page|layout|route|loading|error|not-found|template|default|middleware|instrumentation|global-error)"
    r"\.[cm]?[jt]s$|^/(?:private/)?tmp/|^/var/folders/|/\.claude/|/scratchpad/|/node_modules/")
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
# The value itself is a function; `schema.refine(v => ...)` or `parser.map(function () {})` are not.
FUNCTION_START = re.compile(r"^(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+?)?=>|[\w$]+\s*=>|<[^>]*>\s*\()", re.S)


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
    return bool(FUNCTION_START.match(value))


def skeleton(src):
    """The source with comments and string contents blanked, so brackets and keywords that remain are code."""
    out, i, n, mode = [], 0, len(src), None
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
            if c in "'\"`":
                mode = c
                out.append(c)
                i += 1
                continue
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
        else:
            if c == "\\":
                i += 2
                continue
            if c == mode:
                mode = None
                out.append(c)
            elif c == "\n":
                out.append(c)
        i += 1
    return "".join(out)


def statements(src):
    """Top-level statements: each starts on an unindented line while no bracket is open."""
    found, depth, current = [], 0, None
    for line in skeleton(src).split("\n"):
        starts = depth == 0 and line[:1] not in ("", " ", "\t", "}", ")", "]", ">", ".", "?", ":", "|", "&", "+", "=", ",")
        if starts:
            if current is not None:
                found.append(current)
            current = line
        elif current is not None:
            current += "\n" + line
        depth = max(0, depth + sum(line.count(o) for o in "([{") - sum(line.count(c) for c in ")]}"))
    if current is not None:
        found.append(current)
    return [s.strip() for s in found]


def verdict(path, content):
    """The exported function's name when the file is one small exported function, else None."""
    lines = content.count("\n") + (0 if content.endswith("\n") or not content else 1)
    if lines > LIMIT or not SOURCE.search(path) or EXEMPT.search(path):
        return None
    functions, exported, exported_names = set(), [], set()
    for s in statements(content):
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
            exported.append(("function" if is_function(initializer(s)) else "value", m.group(1)))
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


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--allow":
        if len(sys.argv) < 4 or len(sys.argv[3].strip()) < 20:
            sys.stderr.write("usage: --allow <path> \"<existing file you considered, and why it cannot hold the code>\"\n")
            return 1
        log("allowed", os.path.abspath(sys.argv[2]), sys.argv[3].strip())
        print(f"allowed for {ALLOW_MINUTES} minutes: {os.path.abspath(sys.argv[2])}")
        return 0
    try:
        data = json.load(sys.stdin)
        tool_input = data.get("tool_input") or {}
        path, content = tool_input.get("file_path"), tool_input.get("content")
        if not isinstance(path, str) or not isinstance(content, str):
            return 0
        if not os.path.isabs(path):
            path = os.path.join(data.get("cwd") or os.getcwd(), path)
        path = os.path.abspath(path)
        if os.path.lexists(path):
            return 0
        name = verdict(path, content)
    except Exception:
        return 0
    if name is None or allowed(path) or ignored(path):
        return 0
    log("blocked", path, name)
    sys.stderr.write(
        f"BLOCKED: {os.path.basename(path)} would be a new file holding one small function ({name}).\n"
        "Standard: a small helper goes in the module that owns its types or its callers. Find that module (the one\n"
        "that exports what this function imports, or the file that calls it) and add the function there.\n"
        "Do not dodge this with a second export, padding, or a shell write.\n"
        "If no existing file can hold it, record why, then write the file again:\n"
        f"  python3 ~/.claude/hooks/guard-one-function-file.py --allow '{path}' "
        "\"<existing file you considered, and why it cannot hold the code>\"\n")
    return 2


if __name__ == "__main__":
    sys.exit(main())
