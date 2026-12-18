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
        return {
            "contents": [
                {
                    "uri": URI,
                    "mimeType": "application/json",
                    "text": json.dumps(render(state), ensure_ascii=False),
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
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
