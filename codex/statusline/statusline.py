"""Codex footer status line, styled after Claude's ccstatusline bar.

    <thread name>
    <model> <effort> | Ctx Used: 16.0% | Cost: $12.76 | ⎇ master

A newline-delimited MCP server over stdio (Codex's custom statusline
protocol; see ~/.codex/skills/.system/create-statusline). Codex calls
resources/read about once a second with a snapshot of the shown thread.

Cost: Codex only reports a dollar cost to Enterprise workspaces, so it is
estimated from the thread's rollout by `ccusage codex session --id`, at
API list prices. That runs in a background thread; reads never wait on
it and show the last known value.
"""

import json
import os
import select
import shutil
import subprocess
import sys
import threading
import time

URI = "ui://dotfiles-statusline/footer"
TOOL = {
    "name": "statusline",
    "title": "Claude-style bar (ccusage cost)",
    "description": "Model, effort, context, estimated cost and branch.",
    "inputSchema": {"type": "object", "properties": {}},
    "annotations": {"readOnlyHint": True},
    "_meta": {
        "openai/ui": {
            "entrypoints": [{"type": "statusline", "resourceUri": URI}]
        },
        # Footer only: keep the tool out of the model's tool list.
        "ui": {"visibility": ["app"]},
    },
}

# ccstatusline colors (ccstatusline/settings.json).
MODEL, CONTEXT, COST, BRANCH, SEP = "cyan", "#808080", "green", "magenta", "#808080"

CCUSAGE_PIN = "ccusage@20.1.3"
COST_MIN_INTERVAL = 5  # seconds between ccusage runs for one thread
COST_MAX_AGE = 60  # rerun at least this often while the thread is shown
BRANCH_TTL = 5

_lock = threading.Lock()
_costs = {}  # thread id -> {"usd", "tokens", "started", "running"}
_branches = {}  # cwd -> (fetched_at, branch)


def _ccusage_command():
    found = shutil.which("ccusage")
    if not found:
        pnpm = os.path.expanduser("~/Library/pnpm/ccusage")
        found = pnpm if os.access(pnpm, os.X_OK) else None
    if found:
        return [found]
    return ["npx", "-y", CCUSAGE_PIN]


def _fetch_cost(thread_id):
    usd = None
    try:
        out = subprocess.run(
            _ccusage_command()
            + ["codex", "session", "--id", thread_id, "--json"],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if out.returncode == 0:
            data = json.loads(out.stdout)
            usd = data.get("totalCost")
            if usd is None:
                usd = data.get("costUSD")
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    with _lock:
        entry = _costs[thread_id]
        entry["running"] = False
        if isinstance(usd, (int, float)):
            entry["usd"] = float(usd)


def _cost(thread):
    """Last known USD estimate for the thread; refresh in the background."""
    reported = (thread.get("usage") or {}).get("cost") or {}
    if isinstance(reported.get("total_cost_usd"), (int, float)):
        return float(reported["total_cost_usd"])
    thread_id = thread.get("id")
    if not thread_id:
        return None
    total = (thread.get("usage") or {}).get("total") or {}
    tokens = total.get("total_input_tokens", 0) + total.get("output_tokens", 0)
    if not tokens:
        return 0.0  # no turns yet, so no rollout for ccusage to read
    now = time.monotonic()
    with _lock:
        entry = _costs.setdefault(
            thread_id,
            {"usd": None, "tokens": None, "started": 0.0, "running": False},
        )
        age = now - entry["started"]
        stale = entry["tokens"] != tokens or age > COST_MAX_AGE
        if not entry["running"] and stale and age > COST_MIN_INTERVAL:
            entry.update(running=True, started=now, tokens=tokens)
            threading.Thread(
                target=_fetch_cost, args=(thread_id,), daemon=True
            ).start()
        return entry["usd"]


def _branch(cwd):
    if not cwd:
        return None
    now = time.monotonic()
    cached = _branches.get(cwd)
    if cached and now - cached[0] < BRANCH_TTL:
        return cached[1]
    branch = None
    try:
        for args in (["branch", "--show-current"], ["rev-parse", "--short", "HEAD"]):
            out = subprocess.run(
                ["git", "-C", cwd, *args], capture_output=True, text=True, timeout=1
            )
            if out.returncode == 0 and out.stdout.strip():
                branch = out.stdout.strip()
                break
    except (OSError, subprocess.SubprocessError):
        pass
    _branches[cwd] = (now, branch)
    return branch


def _text(color, *children):
    return {"type": "text", "props": {"color": color}, "children": list(children)}


def render(state):
    thread = state.get("thread") or {}
    model = thread.get("model") or {}
    fields = []

    name = model.get("display_name") or "Codex"
    if model.get("reasoning_level"):
        name = f"{name} {model['reasoning_level']}"
    fields.append(_text(MODEL, name))

    context = (thread.get("usage") or {}).get("context") or {}
    if isinstance(context.get("used_percentage"), (int, float)):
        fields.append(_text(CONTEXT, f"Ctx Used: {context['used_percentage']:.1f}%"))

    usd = _cost(thread)
    fields.append(_text(COST, "Cost: " + (f"${usd:,.2f}" if usd is not None else "…")))

    branch = _branch((thread.get("workspace") or {}).get("cwd"))
    if branch:
        fields.append(_text(BRANCH, f"⎇ {branch}"))

    row = []
    for i, field in enumerate(fields):
        if i:
            row.append(_text(SEP, "|"))
        row.append(field)
    bar = {"type": "row", "props": {"gap": 1, "rowGap": 0, "wrap": "wrap"}, "children": row}

    if thread.get("name"):
        title = {"type": "text", "props": {"color": "white", "maxLines": 1}, "children": [thread["name"]]}
        return {"type": "col", "props": {"gap": 0}, "children": [title, bar]}
    return bar


def _log(event):
    # The Codex log can rotate before a broken footer is noticed. Never
    # include requests, thread titles, paths or exception messages.
    try:
        directory = os.path.join(os.environ.get("CODEX_HOME") or os.path.expanduser("~/.codex"), "log")
        os.makedirs(directory, exist_ok=True)
        with open(os.path.join(directory, "dotfiles-statusline.log"), "a") as log:
            print(time.strftime("%Y-%m-%d %H:%M:%S"), os.getpid(), event, file=log)
    except OSError:
        pass


def _render_loop():
    for line in sys.stdin.buffer:
        try:
            result = json.dumps(render(json.loads(line)))
        except Exception as exc:
            _log(f"render failed: {type(exc).__name__}")
            result = "null"
        print(result, flush=True)


def _mtime():
    try:
        return os.stat(os.path.realpath(__file__)).st_mtime_ns
    except OSError:
        return None


class Renderer:
    """Keep Codex's MCP connection open if the renderer exits.

    Codex's daemon keeps this process alive across sessions and edits, so
    the renderer restarts whenever statusline.py changes on disk.
    """

    worker = None
    worker_mtime = None
    retry_at = 0.0

    def close(self):
        if self.worker is not None:
            worker, self.worker = self.worker, None
            try:
                with worker:
                    if worker.poll() is None:
                        worker.kill()
            except BrokenPipeError:
                pass  # closing stdin after a failed write

    def read(self, state):
        mtime = _mtime()
        if mtime != self.worker_mtime:
            if self.worker is not None:
                _log("statusline.py changed, restarting renderer")
            self.close()
            self.worker_mtime = mtime
            self.retry_at = 0.0
        if time.monotonic() >= self.retry_at:
            for _ in range(2):
                try:
                    if self.worker is None:
                        self.worker = subprocess.Popen(
                            [sys.executable, "-u", os.path.abspath(__file__), "--render"],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                        )
                        _log(f"renderer started pid={self.worker.pid}")
                    self.worker.stdin.write(json.dumps(state).encode() + b"\n")
                    self.worker.stdin.flush()
                    if not select.select([self.worker.stdout], [], [], 3)[0]:
                        raise TimeoutError
                    line = self.worker.stdout.readline()
                    if not line.endswith(b"\n"):
                        raise EOFError
                    result = json.loads(line)
                    if result is not None:
                        return result
                    break
                except (OSError, EOFError, ValueError) as exc:
                    code = self.worker.poll() if self.worker else None
                    _log(f"renderer unavailable: {type(exc).__name__} exit={code}")
                    self.close()
            self.retry_at = time.monotonic() + 5

        # Keep showing a useful footer while the renderer recovers.
        thread = state.get("thread") if isinstance(state, dict) else None
        model = thread.get("model") if isinstance(thread, dict) else None
        name = model.get("display_name") if isinstance(model, dict) else None
        return _text(MODEL, name if isinstance(name, str) and name else "Codex")


_renderer = Renderer()


def respond(method, params):
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": "dotfiles-statusline", "version": "1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        if params.get("name") != TOOL["name"]:
            raise ValueError("Unknown tool name")
        return {"content": [{"type": "text", "text": f"The statusline resource is {URI}."}]}
    if method == "resources/list":
        return {"resources": [{"name": "footer", "uri": URI, "mimeType": "application/json"}]}
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read":
        if params.get("uri") != URI:
            raise ValueError("Unknown resource URI")
        state = (params.get("_meta") or {}).get("com.openai/codex-statusline-state") or {}
        try:
            tree = _renderer.read(state)
        except Exception as exc:
            # An error here makes Codex stop reading until /statusline is
            # reselected, so always answer with something.
            _log(f"read failed: {type(exc).__name__}")
            tree = _text(MODEL, "Codex")
        return {
            "contents": [
                {
                    "uri": URI,
                    "mimeType": "application/json",
                    "text": json.dumps(tree, ensure_ascii=False),
                }
            ]
        }
    raise KeyError(method)


def main():
    for line in sys.stdin.buffer:
        reply = {"jsonrpc": "2.0", "id": None}
        try:
            request = json.loads(line)
            if not isinstance(request, dict) or not isinstance(request.get("method"), str):
                reply["error"] = {"code": -32600, "message": "Invalid request"}
            elif "id" not in request:
                continue
            else:
                reply["id"] = request["id"]
                reply["result"] = respond(request["method"], request.get("params") or {})
        except json.JSONDecodeError:
            reply["error"] = {"code": -32700, "message": "Parse error"}
        except KeyError:
            reply["error"] = {"code": -32601, "message": "Method not found"}
        except (TypeError, ValueError, AttributeError):
            reply["error"] = {"code": -32602, "message": "Invalid parameters"}
        except Exception as exc:
            # Never exit: Codex only restarts the provider in a new session.
            _log(f"request failed: {type(exc).__name__}")
            reply["error"] = {"code": -32603, "message": "Internal error"}
        try:
            print(json.dumps(reply), flush=True)
        except BrokenPipeError:
            return


if __name__ == "__main__":
    if sys.argv[1:] == ["--render"]:
        _render_loop()
    else:
        _log("provider started")
        try:
            main()
            _log("Codex closed stdin")
        finally:
            _renderer.close()
