#!/usr/bin/env python3
"""Tests for guard-pr-create.py: run `python3 taste/hooks/test_guard_pr_create.py`.

Each case builds a real git repository in a temp dir, feeds a PreToolUse Bash payload on stdin and checks the exit
code (0 = allow, 2 = block). Logs go to temp files; the code standard is a temp file, present only where a case
wants the review check on. The last cases send Cursor's payload and read its JSON answer.
"""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
HOOK = os.path.join(HERE, "guard-pr-create.py")
ALLOW = os.path.join(HERE, "guard-one-function-file.py")
TINY = "import { parse } from './lib'\n\nexport function keyOf(row: string): string {\n  return parse(row)\n}\n"
LIB = "export function parse(s: string): string {\n  return s.trim()\n}\n\nexport function join(a: string[]): string {\n  return a.join(',')\n}\n"
MODULE = LIB + "\nexport function split(s: string): string[] {\n  return s.split(',')\n}\n"


def git(repo, *args):
    subprocess.run(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c",
                    "commit.gpgsign=false", *args], check=True, capture_output=True)


def write(repo, rel, content):
    path = os.path.join(repo, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(content)
    git(repo, "add", rel)


def repository(tmp, name, files):
    """A repository with a base commit on main and one commit of `files` on a feature branch."""
    repo = os.path.join(tmp, name)
    os.makedirs(repo)
    git(repo, "init", "-q", "-b", "main")
    write(repo, "src/lib.ts", LIB)
    git(repo, "commit", "-q", "-m", "base")
    git(repo, "checkout", "-q", "-b", "feature")
    for rel, content in files.items():
        write(repo, rel, content)
    git(repo, "commit", "-q", "-m", "change")
    return repo


def run(command, cwd, env):
    payload = {"tool_name": "Bash", "tool_input": {"command": command}, "cwd": cwd}
    return subprocess.run([sys.executable, HOOK], input=json.dumps(payload), capture_output=True, text=True,
                          env=env).returncode


def main():
    bad = 0

    def check(name, got, want):
        nonlocal bad
        bad += got != want
        print("ok  " if got == want else "FAIL", got, name)

    with tempfile.TemporaryDirectory() as tmp:
        tmp = os.path.realpath(tmp)
        standard = os.path.join(tmp, "standard.md")
        off = dict(os.environ, PR_GATE_LOG=os.path.join(tmp, "gate.log"), CODE_STANDARD=os.path.join(tmp, "absent.md"),
                   ONE_FUNCTION_FILE_LOG=os.path.join(tmp, "allow.log"))
        on = dict(off, CODE_STANDARD=standard)
        with open(standard, "w") as f:
            f.write("# standard\n")
        create = "gh pr create --base main --title 'WIP: x' --body 'y'"

        tiny = repository(tmp, "tiny", {"src/key-of.ts": TINY})
        check("one-function file blocks", run(create, tiny, off), 2)
        check("cd into the repository", run(f"cd {tiny} && {create}", tmp, off), 2)
        check("cd on the line before", run(f"cd {tiny}\n{create}", tmp, off), 2)
        accent = repository(tmp, "accent", {"src/café-key.ts": TINY})
        check("a file name outside ASCII is still judged", run(create, accent, off), 2)
        check("other commands pass", run("gh pr view 12 && git status", tiny, off), 0)
        check("no --base, no remote: local main is the fork", run("gh pr create --fill", tiny, off), 2)
        # Quoted text is one word: a body that names an option does not set it, and a mention is not the call.
        check("a body that mentions --head does not choose the branch",
              run("gh pr create --base main --title x --body 'Documents --head selection behavior'", tiny, off), 2)
        check("nor does a heredoc body", run(
            "gh pr create --base main --title x --body \"$(cat <<'EOF'\nIt said \"use --head other\" and don't\nEOF\n)\"",
            tiny, off), 2)
        check("a title that starts like an option is a title",
              run("gh pr create --base main --title '--head=other is ignored' --body y", tiny, off), 2)
        check("inside bash -c it is still the call", run("bash -lc 'gh pr create --base main --fill'", tiny, off), 2)
        check("a commit message that mentions it opens nothing",
              run("git commit -m 'explain gh pr create --base main'", tiny, off), 0)
        subprocess.run([sys.executable, ALLOW, "--allow", os.path.join(tiny, "src/key-of.ts"),
                        "lib.ts is generated from the schema; nothing else can hold it"], capture_output=True, env=off)
        check("an --allow record lets the file through", run(create, tiny, off), 0)
        check("but an added source file still needs a review", run(create, tiny, on), 2)

        edit = repository(tmp, "edit", {"src/lib.ts": MODULE})
        check("a small edit to an existing file passes", run(create, edit, on), 0)

        module = repository(tmp, "module", {"src/codec.ts": MODULE, "src/codec.test.ts": TINY})
        check("a real module passes the structure check", run(create, module, off), 0)
        check("and is blocked until reviewed", run(create, module, on), 2)
        thin = subprocess.run([sys.executable, HOOK, "--reviewed", "ok"], cwd=module, capture_output=True, env=on)
        check("a thin review note is refused", thin.returncode, 1)
        check("still blocked", run(create, module, on), 2)
        full = subprocess.run([sys.executable, HOOK, "--reviewed", "found nothing to fold; codec.ts has three callers"],
                              cwd=module, capture_output=True, env=on)
        check("review recorded", full.returncode, 0)
        check("passes after the review", run(create, module, on), 0)
        write(module, "src/codec.ts", MODULE + "\nexport const SEPARATOR = ','\n")
        git(module, "commit", "-q", "-m", "fixup")
        check("a later commit keeps the review", run(create, module, on), 0)

        tests = repository(tmp, "tests", {"src/lib.test.ts": TINY})
        check("a branch that adds only tests needs no review", run(create, tests, on), 0)

        # Stacked: without --base, gh uses the branch's gh-merge-base setting, so the parent's files are not judged.
        stack = repository(tmp, "stack", {"src/key-of.ts": TINY})
        git(stack, "checkout", "-q", "-b", "child")
        write(stack, "src/lib.ts", MODULE)
        git(stack, "commit", "-q", "-m", "child")
        check("stacked, no setting: the parent's file blocks", run("gh pr create --fill", stack, off), 2)
        git(stack, "config", "branch.child.gh-merge-base", "feature")
        check("stacked, gh-merge-base names the parent", run("gh pr create --fill", stack, off), 0)

        check("outside a repository passes", run(create, tmp, on), 0)
        p = subprocess.run([sys.executable, HOOK], input="not json", capture_output=True, text=True, env=on)
        check("bad payload passes", p.returncode, 0)

        # Cursor's beforeShellExecution: the command is at the top level and the answer is JSON on stdout.
        def cursor(command, cwd, env):
            payload = {"hook_event_name": "beforeShellExecution", "command": command, "cwd": cwd}
            p = subprocess.run([sys.executable, HOOK], input=json.dumps(payload), capture_output=True, text=True,
                               env=env)
            return p.returncode, json.loads(p.stdout)["permission"]

        blocked = repository(tmp, "cursor", {"src/key-of.ts": TINY})
        check("cursor: one-function file is denied", cursor(create, blocked, off), (0, "deny"))
        check("cursor: other commands are allowed", cursor("git status", blocked, off), (0, "allow"))
        check("cursor: a small edit is allowed", cursor(create, edit, on), (0, "allow"))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
