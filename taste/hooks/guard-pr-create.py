#!/usr/bin/env python3
"""Guard on `gh pr create`: the pull request is not opened while the branch adds a file holding one small function,
or adds source without a recorded review against ../AGENTS.md. It is the last check before a human is asked to read
the diff, and it sees files however they were made (a write, a shell command, a move, another tool).

Runs as a shell hook in three agents: Claude Code and Codex (PreToolUse Bash; refused with exit 2 + stderr) and
Cursor (beforeShellExecution; refused with a JSON permission on stdout). A `gh pr create` typed in a terminal, or
run from inside a script file, is not checked.

The structure check judges each file the branch adds with guard-one-function-file.py; its --allow record lets a
file through. The review check applies when STANDARD exists and the branch adds a source file or REVIEW_LINES source
lines; `--reviewed "<what it found, what changed>"` or `--skip-review "<why>"`, run in the repository, records it
for the commits on the branch. Every refusal and record is appended to LOG. Fails open on anything it does not
understand."""
import importlib.util, json, os, re, shlex, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.expanduser(os.environ.get("PR_GATE_LOG", "~/.local/state/taste/pr-gate.log"))
STANDARD = os.path.expanduser(os.environ.get("CODE_STANDARD", "~/.config/taste/AGENTS.md"))
REVIEW_LINES = 300
PR_CREATE = re.compile(r"(?:^|[\s;&|('\"])gh\s+pr\s+create\b")
CD = re.compile(r"(?:^|[;&|\n]\s*)cd\s+(\"[^\"]+\"|'[^']+'|[^\s;&|]+)\s*(?:&&|;|\n)")
HEREDOC = re.compile(r"(<<-?\s*(['\"]?)(\w+)\2[^\n]*)\n.*?\n[ \t]*\3[ \t]*(?=\n|$)", re.S)
OPERATOR = re.compile(r"[();<>|&]+")
# Options of `gh pr create` that take a value: the word after one is never an option itself.
TAKES_VALUE = {"-a", "--assignee", "--attach", "-B", "--base", "-b", "--body", "-F", "--body-file", "-H", "--head",
               "-l", "--label", "-m", "--milestone", "-p", "--project", "--recover", "-r", "--reviewer", "-R", "--repo",
               "-T", "--template", "-t", "--title"}
REVIEWED_SOURCE = re.compile(r"\.(?:[cm]?[jt]sx?|py|go|rs)$")


def git(repo, *args):
    # quotepath off: a name outside ASCII comes back as it is, not quoted and escaped.
    done = subprocess.run(["git", "-c", "core.quotepath=false", "-C", repo, *args], capture_output=True, text=True,
                          errors="replace", timeout=5)
    return done.stdout.strip() if done.returncode == 0 else None


def words(command):
    """The command split the way a shell splits it, heredoc bodies left out. Quoted text is one word, so a title, a
    body or a commit message that mentions `gh pr create --head x` is neither the call nor an option of it."""
    lexer = shlex.shlex(HEREDOC.sub(r"\1", command), posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    return list(lexer)


def option(args, long, short):
    """The value given to an option of `gh pr create`, or None."""
    i = 0
    while i < len(args):
        if args[i] in (f"--{long}", f"-{short}"):
            return args[i + 1] if i + 1 < len(args) else None
        if args[i].startswith(f"--{long}="):
            return args[i].split("=", 1)[1]
        i += 2 if args[i] in TAKES_VALUE else 1
    return None


def branch(command, cwd):
    """(top level, head commit, fork point) of the pull request the command would open, or None when it opens none."""
    found = words(command)
    # `bash -c '...'` and `eval '...'` run their one word as a command.
    for i, word in enumerate(found):
        if i and re.fullmatch(r"-\w*c|eval", found[i - 1]) and PR_CREATE.search(word):
            found = words(word)
            break
    start = next((i + 3 for i in range(len(found)) if found[i:i + 3] == ["gh", "pr", "create"]), None)
    if start is None:
        return None
    args = found[start:]
    args = args[:next((i for i, word in enumerate(args) if OPERATOR.fullmatch(word)), len(args))]
    directory = cwd
    for m in CD.finditer(command[:PR_CREATE.search(command).start() + 1]):
        directory = os.path.join(directory, os.path.expanduser(m.group(1).strip("\"'")))
    top = git(directory, "rev-parse", "--show-toplevel")
    name = (option(args, "head", "H") or "HEAD").split(":")[-1]
    head = top and git(top, "rev-parse", "--verify", name)
    if not head:
        return None
    # Without --base, gh opens the pull request against the branch's gh-merge-base setting when it has one.
    current = git(top, "rev-parse", "--abbrev-ref", name)
    base = option(args, "base", "B") or git(top, "config", f"branch.{current}.gh-merge-base")
    default = git(top, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")
    for candidate in ([f"origin/{base}", base] if base else [default, "origin/master", "origin/main", "master", "main"]):
        fork = candidate and git(top, "merge-base", head, candidate)
        if fork:
            return top, head, fork
    return None


def log(status, top, commit, note):
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, "a") as f:
            f.write("\t".join([time.strftime("%Y-%m-%dT%H:%M:%S"), status, top, commit, note.replace("\n", " ")]) + "\n")
    except OSError:
        pass


def reviewed(commits):
    try:
        with open(LOG) as f:
            rows = [line.rstrip("\n").split("\t") for line in f]
    except OSError:
        return False
    return any(len(row) >= 4 and row[1] in ("reviewed", "skipped") and row[3] in commits for row in rows)


def record(status, note):
    top = git(os.getcwd(), "rev-parse", "--show-toplevel")
    head = top and git(top, "rev-parse", "HEAD")
    if not head or len(note.strip()) < 20:
        sys.stderr.write(f"usage, inside the repository: --{status} \"<at least 20 characters: what and why>\"\n")
        return 1
    log("reviewed" if status == "reviewed" else "skipped", top, head, note.strip())
    print(f"recorded for {head[:12]} and the commits that follow it on this branch")
    return 0


def main():
    if len(sys.argv) >= 2 and sys.argv[1] in ("--reviewed", "--skip-review"):
        return record(sys.argv[1][2:], sys.argv[2] if len(sys.argv) > 2 else "")
    cursor, refusal = False, None
    try:
        data = json.load(sys.stdin)
        cursor = "tool_input" not in data
        refusal = check(data)
    except Exception:
        pass
    if cursor:
        print(json.dumps({"permission": "deny", "user_message": refusal, "agent_message": refusal} if refusal
                         else {"permission": "allow"}))
        return 0
    if refusal:
        sys.stderr.write(refusal)
        return 2
    return 0


def check(data):
    """Why the `gh pr create` in the payload is refused, or None to let it run."""
    command = (data.get("tool_input") or {}).get("command") or data.get("command")
    if not isinstance(command, str) or not PR_CREATE.search(command):
        return None
    found = branch(command, data.get("cwd") or os.getcwd())
    if not found:
        return None
    top, head, fork = found
    spec = importlib.util.spec_from_file_location("one_function_guard", os.path.join(HERE, "guard-one-function-file.py"))
    guard = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(guard)
    added = (git(top, "diff", "--name-only", "--diff-filter=A", fork, head) or "").split("\n")
    tiny = []
    for path in filter(None, added):
        content = git(top, "show", f"{head}:{path}")
        name = content is not None and guard.verdict(path, content + "\n")
        if name and not guard.allowed(os.path.join(top, path), None):
            tiny.append((path, name))
    if tiny:
        log("blocked", top, head, "one-function files: " + ", ".join(path for path, _ in tiny))
        listing = "".join(f"  {path} ({name})\n" for path, name in tiny)
        return (
            f"BLOCKED: this branch adds {len(tiny)} file(s) that each hold one small function:\n{listing}"
            "Standard: a small helper goes in the module that owns its types or its callers. Move each function into\n"
            "that module, delete the file, commit, then open the pull request.\n"
            "If no existing file can hold one, record why and try again:\n"
            f"  python3 ~/.config/taste/hooks/guard-one-function-file.py --allow '{os.path.join(top, tiny[0][0])}' "
            "\"<existing file you considered, and why it cannot hold the code>\"\n")
    source = [p for p in filter(None, added) if REVIEWED_SOURCE.search(p) and not guard.EXEMPT.search(p)]
    lines = 0
    for row in (git(top, "diff", "--numstat", fork, head) or "").split("\n"):
        parts = row.split("\t")
        if len(parts) == 3 and parts[0].isdigit() and REVIEWED_SOURCE.search(parts[2]) and not guard.EXEMPT.search(parts[2]):
            lines += int(parts[0])
    commits = set((git(top, "rev-list", "--max-count=500", f"{fork}..{head}") or "").split("\n"))
    if not os.path.exists(STANDARD) or not (source or lines >= REVIEW_LINES) or reviewed(commits):
        return None
    log("blocked", top, head, f"no review: {len(source)} source files added, {lines} source lines added")
    return (
        f"BLOCKED: this branch adds {len(source)} source file(s) and {lines} source lines, and no review against the\n"
        "code standard is recorded for it. Before a human reads this diff, start a fresh subagent that has seen none\n"
        f"of this session. Give it {STANDARD} and the output of\n"
        f"  git diff {fork[:12]}..{head[:12]}\n"
        "and ask for every place the diff breaks a rule, with file and line. Fix what it finds, commit, then record\n"
        "it from inside the repository and open the pull request:\n"
        "  python3 ~/.config/taste/hooks/guard-pr-create.py --reviewed \"<what the review found and what you changed>\"\n"
        "For a change the standard cannot apply to (generated code, a vendored file):\n"
        "  python3 ~/.config/taste/hooks/guard-pr-create.py --skip-review \"<why>\"\n")


if __name__ == "__main__":
    sys.exit(main())
