#!/usr/bin/env python3
"""Tests for the git layer: run `python3 taste/git/test_git_hooks.py`.

Real git, a throwaway HOME and a throwaway global config whose core.hooksPath points at ./hooks. Checks that my
check runs first, that the repository's own hook still runs after it with its arguments, stdin and exit code, and
that a husky repository is covered through ~/.config/husky/init.sh. The repositories sit beside this file, because
the guard treats the system temp directory as scratch.
"""
import os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TASTE = os.path.dirname(HERE)
GUARD = os.path.join(TASTE, "hooks", "guard-one-function-file.py")
HELPER = "export function keyOfRow(row: { id: string }): string {\n  return row.id\n}\n"
MODULE = "export function a() {\n  return 1\n}\n\nexport function b() {\n  return 2\n}\n"
# Husky's own runner, word for word: the `husky` file of the husky 9.1.6 package (MIT, typicode), which husky
# installs as <hooks dir>/_/h. It sources the user's init file, then runs the repository's hook.
HUSKY_RUNNER = """#!/usr/bin/env sh
[ "$HUSKY" = "2" ] && set -x
n=$(basename "$0")
s=$(dirname "$(dirname "$0")")/$n

[ ! -f "$s" ] && exit 0

if [ -f "$HOME/.huskyrc" ]; then
\techo "husky - '~/.huskyrc' is DEPRECATED, please move your code to ~/.config/husky/init.sh"
fi
i="${XDG_CONFIG_HOME:-$HOME/.config}/husky/init.sh"
[ -f "$i" ] && . "$i"

[ "${HUSKY-}" = "0" ] && exit 0

export PATH="node_modules/.bin:$PATH"
sh -e "$s" "$@"
c=$?

[ $c != 0 ] && echo "husky - $n script failed (code $c)"
[ $c = 127 ] && echo "husky - command not found in PATH=$PATH"
exit $c
"""


def main():
    bad = 0
    with tempfile.TemporaryDirectory(dir=HERE, prefix=".tmp-test-") as tmp:
        tmp = os.path.realpath(tmp)
        home = os.path.join(tmp, "home")
        os.makedirs(os.path.join(home, ".config", "husky"))
        os.symlink(TASTE, os.path.join(home, ".config", "taste"))
        os.symlink(os.path.join(HERE, "front-run.sh"), os.path.join(home, ".config", "husky", "init.sh"))
        config = os.path.join(tmp, "gitconfig")
        with open(config, "w") as f:
            f.write("[user]\n\tname = t\n\temail = t@example.com\n[init]\n\tdefaultBranch = main\n"
                    f"[core]\n\thooksPath = {home}/.config/taste/git/hooks\n")
        env = {k: v for k, v in os.environ.items() if not k.startswith(("GIT_", "XDG_", "HUSKY"))}
        env.update(HOME=home, GIT_CONFIG_GLOBAL=config, GIT_CONFIG_SYSTEM=os.devnull,
                   ONE_FUNCTION_FILE_LOG=os.path.join(tmp, "log"))

        def git(repo, *args, home_dir=home):
            return subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True,
                                  env=dict(env, HOME=home_dir))

        def write(path, content, executable=False):
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w") as f:
                f.write(content)
            if executable:
                os.chmod(path, 0o755)

        def read(path):
            try:
                with open(path) as f:
                    return f.read()
            except OSError:
                return ""

        def commit(repo, rel, content, **kwargs):
            write(os.path.join(repo, rel), content)
            git(repo, "add", rel, **kwargs)
            return git(repo, "commit", "-q", "-m", "add " + rel, **kwargs)

        def check(name, ok, detail=""):
            nonlocal bad
            bad += not ok
            print("ok  " if ok else "FAIL", name, "" if ok else detail)

        # A repository with no hooks of its own.
        plain = os.path.join(tmp, "plain")
        os.makedirs(plain)
        git(plain, "init", "-q")
        done = commit(plain, "src/module.ts", MODULE)
        check("plain: a module commits", done.returncode == 0, done.stderr)
        done = commit(plain, "src/key-of-row.ts", HELPER)
        check("plain: a helper file is refused", done.returncode != 0 and "BLOCKED" in done.stderr, done.stderr)
        git(plain, "reset", "-q")

        # Its own hooks still run, after mine, with their arguments, stdin and exit code.
        marks = os.path.join(tmp, "marks")
        os.makedirs(marks)
        hooks = os.path.join(plain, ".git", "hooks")
        write(os.path.join(hooks, "pre-commit"), f"#!/bin/sh\necho ran >> {marks}/pre-commit\n", True)
        write(os.path.join(hooks, "commit-msg"), f"#!/bin/sh\ncat \"$1\" > {marks}/commit-msg\n", True)
        write(os.path.join(hooks, "pre-push"), f"#!/bin/sh\necho \"$1\" > {marks}/pre-push\ncat >> {marks}/pre-push\n", True)
        done = commit(plain, "src/other.ts", MODULE)
        check("plain: its pre-commit hook runs", done.returncode == 0 and read(f"{marks}/pre-commit") == "ran\n")
        check("plain: its commit-msg hook gets the message file", read(f"{marks}/commit-msg") == "add src/other.ts\n")
        done = commit(plain, "src/key-of-row.ts", HELPER)
        check("plain: mine runs first, so its hook does not run on a refusal",
              done.returncode != 0 and read(f"{marks}/pre-commit") == "ran\n", done.stderr)
        git(plain, "reset", "-q")
        remote = os.path.join(tmp, "remote.git")
        git(tmp, "init", "-q", "--bare", remote)
        git(plain, "remote", "add", "origin", remote)
        done = git(plain, "push", "-q", "origin", "main")
        pushed = read(f"{marks}/pre-push")
        check("plain: its pre-push hook gets the remote and the refs on stdin",
              done.returncode == 0 and pushed.startswith("origin\n") and "refs/heads/main" in pushed, done.stderr + pushed)
        write(os.path.join(hooks, "pre-commit"), "#!/bin/sh\nexit 7\n", True)
        done = commit(plain, "src/third.ts", MODULE)
        check("plain: its hook's failure stops the commit", done.returncode != 0, done.stderr)
        os.remove(os.path.join(hooks, "pre-commit"))

        # A linked worktree uses the hooks of the main repository.
        tree = os.path.join(tmp, "tree")
        git(plain, "worktree", "add", "-q", "-b", "side", tree)
        done = commit(tree, "src/key-of-row.ts", HELPER)
        check("worktree: a helper file is refused", done.returncode != 0 and "BLOCKED" in done.stderr, done.stderr)
        git(tree, "reset", "-q")
        done = commit(tree, "src/fourth.ts", MODULE)
        check("worktree: its commit-msg hook runs", done.returncode == 0 and read(f"{marks}/commit-msg") == "add src/fourth.ts\n")

        # Push: a helper file of mine that got past the commit check is refused, and the repository's hook does not
        # run. Once allowed it goes, and that hook gets the refs. Someone else's commit is not mine to judge.
        def sneak(repo, rel, *config):
            write(os.path.join(repo, rel), HELPER)
            git(repo, "add", rel)
            git(repo, *config, "commit", "-q", "--no-verify", "-m", "add " + rel)

        git(plain, "reset", "-q")
        sneak(plain, "src/sneak.ts")
        write(f"{marks}/pre-push", "")
        done = git(plain, "push", "-q", "origin", "main")
        check("push: my helper file is refused before the repository's hook",
              done.returncode != 0 and "BLOCKED" in done.stderr and read(f"{marks}/pre-push") == "", done.stderr)
        subprocess.run([sys.executable, GUARD, "--allow", os.path.join(plain, "src/sneak.ts"),
                        "module.ts is generated; nothing else imports Row"], capture_output=True, env=env)
        done = git(plain, "push", "-q", "origin", "main")
        check("push: an allowed file goes and the repository's hook gets the refs",
              done.returncode == 0 and "refs/heads/main" in read(f"{marks}/pre-push"), done.stderr)
        sneak(plain, "src/theirs.ts", "-c", "user.email=someone@example.com")
        done = git(plain, "push", "-q", "origin", "main")
        check("push: someone else's helper file passes", done.returncode == 0, done.stderr)
        git(plain, "switch", "-q", "-c", "feature")
        sneak(plain, "src/on-a-branch.ts")
        done = git(plain, "push", "-q", "origin", "feature")
        check("push: a new branch is judged on the commits the remote lacks",
              done.returncode != 0 and "on-a-branch.ts" in done.stderr and "sneak.ts" not in done.stderr, done.stderr)
        # A helper file of mine that the default branch already has comes back in through a merge. It is not new.
        git(plain, "switch", "-q", "main")
        sneak(plain, "src/already-there.ts")
        git(plain, "push", "-q", "--no-verify", "origin", "main")
        git(plain, "switch", "-q", "-c", "topic", "main~1")
        commit(plain, "src/topic.ts", MODULE)
        first = git(plain, "push", "-q", "origin", "topic")
        git(plain, "merge", "-q", "--no-edit", "main")
        done = git(plain, "push", "-q", "origin", "topic")
        check("push: a merge of the default branch is not judged again",
              first.returncode == 0 and done.returncode == 0 and os.path.exists(os.path.join(plain, "src/already-there.ts")),
              first.stderr + done.stderr)

        # One push of two branches that each add the same path: both versions are judged, not only the first.
        git(plain, "switch", "-q", "-c", "two-functions", "main")
        commit(plain, "src/api.ts", MODULE)
        git(plain, "switch", "-q", "-c", "one-function", "main")
        sneak(plain, "src/api.ts")
        done = git(plain, "push", "-q", "origin", "two-functions", "one-function")
        check("push: two branches add one path, the one-function version is refused",
              done.returncode != 0 and "api.ts" in done.stderr, done.stderr)

        # A pushed file is judged as the commit holds it: a name outside ASCII, a branch that is not checked out
        # whose file this checkout happens to ignore, and a file my own merge commit added.
        git(plain, "switch", "-q", "-c", "accent", "main")
        sneak(plain, "src/café.ts")
        done = git(plain, "push", "-q", "origin", "accent")
        check("push: a file name outside ASCII is judged", done.returncode != 0 and "BLOCKED" in done.stderr, done.stderr)
        git(plain, "switch", "-q", "-c", "elsewhere", "main")
        sneak(plain, "src/ignored-here.ts")
        git(plain, "switch", "-q", "main")
        write(os.path.join(plain, ".gitignore"), "src/ignored-here.ts\n")
        done = git(plain, "push", "-q", "origin", "elsewhere")
        check("push: this checkout's ignore rules do not excuse another branch's file",
              done.returncode != 0 and "ignored-here.ts" in done.stderr, done.stderr)
        os.remove(os.path.join(plain, ".gitignore"))
        git(plain, "switch", "-q", "-c", "merged-in", "main")
        commit(plain, "src/side.ts", MODULE)
        git(plain, "switch", "-q", "-c", "merger", "main")
        commit(plain, "src/mine.ts", MODULE)
        git(plain, "merge", "-q", "--no-ff", "--no-commit", "merged-in")
        write(os.path.join(plain, "src/made-in-merge.ts"), HELPER)
        git(plain, "add", "src/made-in-merge.ts")
        git(plain, "commit", "-q", "--no-verify", "--no-edit")
        done = git(plain, "push", "-q", "origin", "merger")
        check("push: a file my merge commit added is judged, the merged branch's files are not",
              done.returncode != 0 and "made-in-merge.ts" in done.stderr and "side.ts" not in done.stderr, done.stderr)

        # Concluding a merge that had a conflict stages every file the other branch added. Those are not this
        # commit's: only a file neither side has is judged.
        git(plain, "switch", "-q", "-c", "left", "main")
        commit(plain, "src/module.ts", MODULE + "export const side = 'left'\n")
        git(plain, "switch", "-q", "-c", "right", "main")
        commit(plain, "src/module.ts", MODULE + "export const side = 'right'\n")
        sneak(plain, "src/from-the-other-branch.ts", "-c", "user.email=someone@example.com")
        git(plain, "switch", "-q", "left")
        git(plain, "merge", "-q", "right")
        write(os.path.join(plain, "src/module.ts"), MODULE + "export const side = 'both'\n")
        write(os.path.join(plain, "src/new-in-merge.ts"), HELPER)
        git(plain, "add", "src/module.ts", "src/new-in-merge.ts")
        done = git(plain, "commit", "-q", "--no-edit")
        check("merge: a helper file made while resolving is refused, the other branch's is not named",
              done.returncode != 0 and "new-in-merge.ts" in done.stderr and "from-the-other-branch.ts" not in done.stderr,
              done.stderr)
        git(plain, "rm", "-q", "-f", "--cached", "src/new-in-merge.ts")
        os.remove(os.path.join(plain, "src/new-in-merge.ts"))
        done = git(plain, "commit", "-q", "--no-edit")
        check("merge: concluding it with the other branch's helper file goes through",
              done.returncode == 0 and os.path.exists(os.path.join(plain, "src/from-the-other-branch.ts")), done.stderr)
        git(plain, "switch", "-q", "-c", "picker", "main")
        done = git(plain, "cherry-pick", git(plain, "rev-parse", "right").stdout.strip())
        check("cherry-pick: replaying a commit that adds a helper file goes through", done.returncode == 0, done.stderr)

        # A husky repository sets its own core.hooksPath, so git never reaches ./dispatch. Husky's runner sources
        # ~/.config/husky/init.sh, which is front-run.sh.
        husky = os.path.join(tmp, "husky")
        os.makedirs(husky)
        git(husky, "init", "-q")
        stub = "#!/usr/bin/env sh\n. \"$(dirname \"$0\")/h\"\n"
        write(os.path.join(husky, ".husky", "_", "h"), HUSKY_RUNNER)
        write(os.path.join(husky, ".husky", "_", "pre-commit"), stub, True)
        write(os.path.join(husky, ".husky", "_", "pre-push"), stub, True)
        write(os.path.join(husky, ".husky", "pre-commit"), f"echo ran >> {marks}/husky\n")
        write(os.path.join(husky, ".husky", "pre-push"), f"cat > {marks}/husky-push\n")
        git(husky, "config", "core.hooksPath", ".husky/_")
        done = commit(husky, "src/module.ts", MODULE)
        check("husky: a module commits and the repository's hook runs",
              done.returncode == 0 and read(f"{marks}/husky") == "ran\n", done.stderr)
        done = commit(husky, "src/key-of-row.ts", HELPER)
        check("husky: a helper file is refused before the repository's hook",
              done.returncode != 0 and "BLOCKED" in done.stderr and read(f"{marks}/husky") == "ran\n", done.stderr)
        git(husky, "reset", "-q")
        husky_remote = os.path.join(tmp, "husky-remote.git")
        git(tmp, "init", "-q", "--bare", husky_remote)
        git(husky, "remote", "add", "origin", husky_remote)
        done = git(husky, "push", "-q", "origin", "main")
        check("husky: a push goes and the repository's hook gets the refs",
              done.returncode == 0 and "refs/heads/main" in read(f"{marks}/husky-push"), done.stderr)
        sneak(husky, "src/sneak.ts")
        write(f"{marks}/husky-push", "")
        done = git(husky, "push", "-q", "origin", "main")
        check("husky: my helper file is refused at push before the repository's hook",
              done.returncode != 0 and "BLOCKED" in done.stderr and read(f"{marks}/husky-push") == "", done.stderr)

        # Fails open: with the taste folder gone, commits go through and the repository's hooks still run.
        bare_home = os.path.join(tmp, "bare-home")
        os.makedirs(bare_home)
        with open(config, "w") as f:
            f.write("[user]\n\tname = t\n\temail = t@example.com\n"
                    f"[core]\n\thooksPath = {HERE}/hooks\n")
        git(plain, "reset", "-q")
        done = commit(plain, "src/key-of-row.ts", HELPER, home_dir=bare_home)
        check("no taste folder: the commit goes through and its hook runs",
              done.returncode == 0 and read(f"{marks}/commit-msg") == "add src/key-of-row.ts\n", done.stderr)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
