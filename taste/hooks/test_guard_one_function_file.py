#!/usr/bin/env python3
"""Tests for guard-one-function-file.py: run `python3 taste/hooks/test_guard_one_function_file.py`.

Each case feeds a Claude Code PreToolUse Write payload on stdin and checks the exit code (0 = allow, 2 = block).
Paths sit under a directory that does not exist, so every file is new; the log goes to a temp file. Then the same
classifier is driven the other three ways: a Codex apply_patch payload, a Cursor preToolUse payload, and `--staged`
inside a real repository.
"""
import json, os, subprocess, sys, tempfile

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "guard-one-function-file.py")
ROOT = "/nonexistent-one-function-guard/repo/src"

HELPER = """import { parseKey } from './keys'
import type { Row } from './types'

export type SkipReason = 'public' | 'mismatch'

/**
 * Maps a row to its key.
 */
export function keyOfRow(row: Row): string | SkipReason {
  const key = parseKey(row.hash)
  if (!key) {
    return 'public'
  }
  return key.owner === row.owner ? key.value : 'mismatch'
}
"""
WITH_PRIVATE_PARTS = """const LIMIT = 10

function clamp(n: number): number {
  return Math.min(n, LIMIT)
}

export function pageSize(requested: number): number {
  return clamp(requested)
}
"""
ARROW = "export const formatDate = (date: Date): string => {\n  return date.toISOString().slice(0, 10)\n}\n"
DEFAULT = "export default async function load(id: string) {\n  return fetch('/x/' + id)\n}\n"
DEFAULT_NAME = "function niceBytes(n) {\n  return n + ' B'\n}\n\nexport default niceBytes\n"
CJS = "'use strict'\n\nconst path = require('path')\n\nmodule.exports = resolve\n\nfunction resolve(p) {\n  return path.resolve(p)\n}\n"
TWO = "export function a() {\n  return 1\n}\n\nexport function b() {\n  return 2\n}\n"
CLASS = "export class Queue {\n  items: string[] = []\n  push(item: string) {\n    this.items.push(item)\n  }\n}\n"
SCRIPT = "import { run } from './run'\n\nexport function main() {\n  return run()\n}\n\nmain()\n"
REEXPORT = "export { a } from './a'\n\nexport function b() {\n  return 2\n}\n"
CONSTANT = "export const RETRIES = 3\n"
TYPES_ONLY = "export type Id = string\n\nexport interface Row {\n  id: Id\n}\n"
COMMENTED = "// export function old() {}\n/*\nexport function older() {}\n*/\nexport function a() {\n  return `export function b() {}`\n}\n"
LONG = "export function big() {\n" + "  step()\n" * 70 + "}\n"
TYPED_ARROW = "export const pick: (rows: Row[]) => Row = rows => {\n  return rows[0]\n}\n"
# A value built by calls is not a function, whatever callbacks it holds.
SCHEMA = "import { z } from 'zod'\n\nexport const schema = z.object({ id: z.string() }).refine(v => v.id.length > 0)\n"
PARSER = "var lexemes = require('./lexemes.js')\n\nvar tuple = lexemes.open\n    .map(function toTuple(values) {\n        return values\n    })\n\nmodule.exports = tuple\n"
# A formatter closes a multi-line generic at column 0; that line continues the type, it does not start a statement.
GENERIC_TYPE = "import type { Entity } from './types'\n\nexport type Row = Pick<\n  Entity,\n  'id' | 'hash'\n> & { active: boolean }\n\nexport function hashOf(row: Row): string {\n  return row.active ? row.hash : ''\n}\n"
OBJECT_EXPORT = "const util = require('node:util')\n\nconst SECOND = 1000\n\nasync function withLock(path, fn) {\n  await util.promisify(lock)(path, SECOND)\n  return fn()\n}\n\nmodule.exports = { withLock }\n"
# The brackets, quotes and slashes inside a regular expression are not code: they must not hide a later export.
REGEX_HELPER = "export function host(url: string): string {\n  return url.replace(/^https?:\\/\\//, '').split(/[/?#]/)[0]\n}\n"
TWO_AFTER_REGEX = REGEX_HELPER + "\nexport function b() {\n  return 2\n}\n"
REGEX_BRACE = "export function run() {}\nconst pattern = /{/\nexport const count = 1\n"
# Here the `/` after `)` cannot be told from a division, so the brackets do not balance and nothing is concluded.
REGEX_UNSURE = "export function run(s) {\n  if (s) /[{]/.test(s)\n  return 1\n}\nexport const count = 1\n"
# A type assertion and a call that runs at once are values; a generic arrow function is a function.
ASSERTION = "export const options = <Options>({ retries: 3, backoff: () => 100 })\n"
CALLED = "export const client = (() => {\n  return connect()\n})()\n"
GENERIC_ARROW = "export const first = <T>(rows: T[]): T => {\n  return rows[0]\n}\n"
# One declaration, two exports; one line, two statements; a function expression called at once is its result.
PAIR = "export const first = () => 1,\n  second = () => 2\n"
ONE_LINE = "export function a() {}; export function b() {}\n"
INVOKED = "export const client = function () {\n  return { connected: true }\n}()\n"
FUNCTION_EXPRESSION = "module.exports = function resolve(p) {\n  return String(p)\n}\n"

CASES = [
    ("storage/key-of-row.ts", HELPER, 2),
    ("lib/page-size.ts", WITH_PRIVATE_PARTS, 2),
    ("views/format-date.ts", ARROW, 2),
    ("load.mjs", DEFAULT, 2),
    ("nice-bytes.js", DEFAULT_NAME, 2),
    ("resolve.js", CJS, 2),
    ("commented.ts", COMMENTED, 2),
    ("pick.ts", TYPED_ARROW, 2),
    ("lib/lock.js", OBJECT_EXPORT, 2),
    ("storage/hash-of.ts", GENERIC_TYPE, 2),
    ("net/host.ts", REGEX_HELPER, 2),
    ("rows/first.ts", GENERIC_ARROW, 2),
    ("net/hosts.ts", TWO_AFTER_REGEX, 0),
    ("pattern.ts", REGEX_BRACE, 0),
    ("unsure.ts", REGEX_UNSURE, 0),
    ("options.ts", ASSERTION, 0),
    ("client.ts", CALLED, 0),
    ("pair.ts", PAIR, 0),
    ("one-line.ts", ONE_LINE, 0),
    ("invoked.js", INVOKED, 0),
    ("resolve-expression.js", FUNCTION_EXPRESSION, 2),
    ("schema.ts", SCHEMA, 0),
    ("parser/tuple.js", PARSER, 0),
    ("two.ts", TWO, 0),
    ("queue.ts", CLASS, 0),
    ("main.ts", SCRIPT, 0),
    ("b.ts", REEXPORT, 0),
    ("retries.ts", CONSTANT, 0),
    ("types.ts", TYPES_ONLY, 0),
    ("big.ts", LONG, 0),
    ("storage/key-of-row.test.ts", HELPER, 0),
    ("tests/key-of-row.ts", HELPER, 0),
    ("components/Row.tsx", HELPER, 0),
    ("app/api/rows/route.ts", HELPER, 0),
    ("key-of-row.d.ts", HELPER, 0),
    ("vitest.config.ts", DEFAULT, 0),
    ("notes.md", HELPER, 0),
]


def run(path, content, log):
    payload = {"tool_name": "Write", "tool_input": {"file_path": path, "content": content}, "cwd": ROOT}
    env = dict(os.environ, ONE_FUNCTION_FILE_LOG=log)
    p = subprocess.run([sys.executable, HOOK], input=json.dumps(payload), capture_output=True, text=True, env=env)
    return p.returncode


def main():
    bad = 0
    with tempfile.TemporaryDirectory() as tmp:
        log = os.path.join(tmp, "log")
        for rel, content, want in CASES:
            got = run(os.path.join(ROOT, rel), content, log)
            ok = got == want
            bad += not ok
            print("ok  " if ok else "FAIL", got, rel)

        # /tmp and scratch paths pass; a path that already exists is an edit, not a new file.
        for path in ("/tmp/x/key-of-row.ts", os.path.join(tmp, "key-of-row.ts")):
            got = run(path, HELPER, log)
            bad += got != 0
            print("ok  " if got == 0 else "FAIL", got, path)

        # The hatch: a recorded reason lets the next Write of that path through; a thin reason is refused.
        path = os.path.join(ROOT, "storage/key-of-row.ts")
        env = dict(os.environ, ONE_FUNCTION_FILE_LOG=log)
        thin = subprocess.run([sys.executable, HOOK, "--allow", path, "needed"], capture_output=True, text=True, env=env)
        still = run(path, HELPER, log)
        full = subprocess.run([sys.executable, HOOK, "--allow", path, "keys.ts is generated; nothing else imports Row"],
                              capture_output=True, text=True, env=env)
        after = run(path, HELPER, log)
        other = run(os.path.join(ROOT, "storage/other.ts"), HELPER, log)
        for name, got, want in (("thin reason refused", thin.returncode, 1), ("still blocked", still, 2),
                                ("reason recorded", full.returncode, 0), ("allowed after reason", after, 0),
                                ("other path still blocked", other, 2)):
            ok = got == want
            bad += not ok
            print("ok  " if ok else "FAIL", got, name)

        # Garbage on stdin fails open.
        p = subprocess.run([sys.executable, HOOK], input="not json", capture_output=True, text=True, env=env)
        bad += p.returncode != 0
        print("ok  " if p.returncode == 0 else "FAIL", p.returncode, "bad payload")

        # Codex: only `*** Add File:` sections are new files; an update to an existing file passes.
        def patch(*sections):
            body = "\n".join(["*** Begin Patch", *sections, "*** End Patch"])
            payload = {"hook_event_name": "PreToolUse", "tool_name": "apply_patch", "cwd": ROOT,
                       "tool_input": {"command": body}}
            return subprocess.run([sys.executable, HOOK], input=json.dumps(payload), capture_output=True, text=True,
                                  env=env).returncode

        def section(kind, rel, content):
            return "\n".join([f"*** {kind} File: {rel}", *("+" + line for line in content.rstrip("\n").split("\n"))])

        for name, got, want in (
                ("codex adds a helper file", patch(section("Add", "lib/codex-helper.ts", HELPER)), 2),
                ("codex adds a module", patch(section("Add", "lib/codex-module.ts", TWO)), 0),
                ("codex updates a file", patch(section("Update", "lib/codex-helper.ts", HELPER)), 0),
                ("codex adds two files, one a helper",
                 patch(section("Add", "lib/a.ts", TWO), section("Add", "lib/b.ts", HELPER)), 2)):
            ok = got == want
            bad += not ok
            print("ok  " if ok else "FAIL", got, name)

        # Cursor: the answer is a JSON permission on stdout, and the exit code stays 0.
        def cursor(rel, content):
            payload = {"hook_event_name": "preToolUse", "tool_name": "Write", "cwd": ROOT,
                       "tool_input": {"path": os.path.join(ROOT, rel), "contents": content}}
            p = subprocess.run([sys.executable, HOOK], input=json.dumps(payload), capture_output=True, text=True,
                               env=env)
            return p.returncode, json.loads(p.stdout)["permission"]

        for name, got, want in (("cursor writes a helper file", cursor("lib/cursor-helper.ts", HELPER), (0, "deny")),
                                ("cursor writes a module", cursor("lib/cursor-module.ts", TWO), (0, "allow"))):
            ok = got == want
            bad += not ok
            print("ok  " if ok else "FAIL", got, name)

    # git: `--staged` judges what the commit adds, from the index. The repository sits beside this file, because
    # the system temp directory is exempt as scratch.
    with tempfile.TemporaryDirectory(dir=os.path.dirname(HOOK), prefix=".tmp-test-") as tmp:
        log = os.path.join(tmp, "log")
        env = dict(os.environ, ONE_FUNCTION_FILE_LOG=log)
        repo = os.path.join(tmp, "repo")
        os.makedirs(os.path.join(repo, "src"))

        def git(*args):
            subprocess.run(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com",
                            "-c", "core.hooksPath=/dev/null", *args], check=True, capture_output=True)

        def write(rel, content):
            with open(os.path.join(repo, rel), "w") as f:
                f.write(content)

        def staged():
            return subprocess.run([sys.executable, HOOK, "--staged"], cwd=repo, capture_output=True, text=True,
                                  env=env).returncode

        git("init", "-q")
        # A path git ignores is scratch that never reaches a pull request: a Write there passes.
        write(".gitignore", "/build/\n")
        results = [("write to a path git ignores", run(os.path.join(repo, "build/deep/probe.ts"), HELPER, log), 0),
                   ("write beside it", run(os.path.join(repo, "src/probe.ts"), HELPER, log), 2)]
        write("src/module.ts", TWO)
        git("add", "src/module.ts")
        results.append(("commit adds a module", staged(), 0))
        git("commit", "-q", "-m", "module")
        write("src/module.ts", HELPER)
        git("add", "src/module.ts")
        results.append(("commit edits an existing file down to one function", staged(), 0))
        write("src/key-of-row.ts", HELPER)
        results.append(("helper file not staged yet", staged(), 0))
        git("add", "src/key-of-row.ts")
        results.append(("commit adds a helper file", staged(), 2))
        subprocess.run([sys.executable, HOOK, "--allow", os.path.join(os.path.realpath(repo), "src/key-of-row.ts"),
                        "module.ts is generated; nothing else imports Row"], capture_output=True, text=True, env=env)
        results.append(("allowed helper file commits", staged(), 0))
        write("src/key-of-row.test.ts", HELPER)
        git("add", "src/key-of-row.test.ts")
        results.append(("commit adds a test file", staged(), 0))
        results.append(("outside a repository", subprocess.run(
            [sys.executable, HOOK, "--staged"], cwd="/", capture_output=True, text=True, env=env).returncode, 0))
        for name, got, want in results:
            ok = got == want
            bad += not ok
            print("ok  " if ok else "FAIL", got, name)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
