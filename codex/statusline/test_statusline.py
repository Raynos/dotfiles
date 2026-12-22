import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class FooterTest(unittest.TestCase):
    def test_recovery(self):
        script = Path(__file__).with_name("statusline.py")
        with tempfile.TemporaryDirectory() as home, subprocess.Popen(
            [sys.executable, "-u", str(script)],
            env=dict(os.environ, CODEX_HOME=home),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        ) as server:
            def call(method, params):
                request = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
                server.stdin.write(json.dumps(request) + "\n")
                server.stdin.flush()
                return json.loads(server.stdout.readline())["result"]

            def read(thread):
                result = call("resources/read", {
                    "uri": "ui://dotfiles-statusline/footer",
                    "_meta": {"com.openai/codex-statusline-state": {"thread": thread}},
                })
                return json.loads(result["contents"][0]["text"])

            try:
                call("initialize", {})
                thread = {"name": "private title", "model": {"display_name": "Test"}}
                original = read(thread)
                self.assertEqual(original["type"], "col")
                log = Path(home, "log", "dotfiles-statusline.log")
                pid = int(log.read_text().split("pid=")[-1])
                os.kill(pid, 9)
                self.assertEqual(read(thread), original)
                self.assertEqual(log.read_text().count("renderer started"), 2)
                fallback = read(dict(thread, usage={"context": "invalid"}))
                self.assertEqual(fallback["children"], ["Test"])
                self.assertNotIn("private title", log.read_text())
            finally:
                server.stdin.close()
                server.wait(timeout=3)
            self.assertEqual(server.returncode, 0)

    def test_reload_on_edit(self):
        with tempfile.TemporaryDirectory() as home:
            script = Path(home, "statusline.py")
            script.write_bytes(Path(__file__).with_name("statusline.py").read_bytes())
            with subprocess.Popen(
                [sys.executable, "-u", str(script)],
                env=dict(os.environ, CODEX_HOME=home),
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
            ) as server:
                def read():
                    request = {"jsonrpc": "2.0", "id": 1, "method": "resources/read", "params": {
                        "uri": "ui://dotfiles-statusline/footer",
                        "_meta": {"com.openai/codex-statusline-state": {"thread": {}}},
                    }}
                    server.stdin.write(json.dumps(request) + "\n")
                    server.stdin.flush()
                    return json.loads(server.stdout.readline())["result"]

                try:
                    read()
                    os.utime(script, ns=(0, 0))
                    read()
                    log = Path(home, "log", "dotfiles-statusline.log").read_text()
                    self.assertEqual(log.count("renderer started"), 2)
                    self.assertIn("statusline.py changed", log)
                finally:
                    server.stdin.close()
                    server.wait(timeout=3)


if __name__ == "__main__":
    unittest.main()
