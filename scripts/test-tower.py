"""Offline smoke test. Pass the packaged sidecar path or run with backend/.venv Python."""

import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
HTTP = build_opener(ProxyHandler({}))


@contextmanager
def sidecar(directory):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    key = secrets.token_hex(32)
    address = f"http://127.0.0.1:{port}"
    command = (
        [str(Path(sys.argv[1]).resolve(strict=True))]
        if len(sys.argv) > 1
        else [sys.executable, str(ROOT / "backend" / "sidecar.py")]
    )
    child = subprocess.Popen(
        command,
        cwd=directory,
        env=dict(
            os.environ,
            TEMP=directory,
            TMP=directory,
            AURA_DATA_DIR=directory,
            AURA_AUTH_TOKEN=key,
            AURA_HOST="127.0.0.1",
            AURA_PORT=str(port),
        ),
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )

    def request(route, body=None, auth=True):
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = "Bearer " + key
        data = json.dumps(body).encode() if body is not None else None
        return HTTP.open(
            Request(address + "/api/v1/" + route, data, headers), timeout=10
        )

    try:
        deadline = time.monotonic() + 60
        while child.poll() is None and time.monotonic() < deadline:
            try:
                with HTTP.open(address + "/healthz", timeout=1) as resp:
                    assert json.load(resp)["status"] == "ok"
                break
            except (URLError, TimeoutError):
                time.sleep(0.2)
        else:
            raise RuntimeError(f"Sidecar did not start (exit code {child.poll()})")
        yield request
    finally:
        # PyInstaller onefile runs the actual API in a child of its bootloader.
        if child.poll() is None:
            if os.name == "nt":
                subprocess.run(
                    ["taskkill.exe", "/PID", str(child.pid), "/T", "/F"],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
            else:
                child.terminate()
            child.wait(timeout=10)
            if os.name == "nt":
                # The bootloader can exit before the OS releases SQLite shared memory.
                time.sleep(0.75)


def frame(stream):
    for line in stream:
        if line.startswith(b"data:"):
            return json.loads(line[5:])
    raise RuntimeError("Unexpected end of SSE stream")


def main():
    with tempfile.TemporaryDirectory(prefix="aura-tower-") as directory:
        with sidecar(directory) as api:
            try:
                with api("tower/stream", auth=False):
                    raise AssertionError("Missing bearer should be rejected")
            except HTTPError as exc:
                assert exc.code == 401
            catalog = json.load(api("skills"))["catalog"]
            skill = next(p for p in catalog if p["name"] == "python-review")
            review = json.load(api("skills/review", skill))
            assert not review["issues"]
            assert json.load(
                api(
                    "skills/install",
                    {"bundle": skill, "digest": review["digest"], "confirm": True},
                )
            )["ok"]
            backup = json.load(api("skills/export"))
            assert json.load(api("skills/import", {"zip": backup["base64"]}))[
                "bundles"
            ] == [skill]
            start = json.load(api("tower/snapshot"))["cursor"]
            with api(f"tower/stream?after={start}") as stream:
                assert frame(stream)["type"] == "ready"
                assert json.load(
                    api("tools/execute", {"tool": "list_dir", "args": {"path": "."}})
                )["ok"]
                batch = frame(stream)
                assert batch["type"] == "events" and batch["cursor"] > start
            saved = json.load(api("tower/snapshot"))["cursor"]
            print("PASS authenticated stream and live local tool events")
        with sidecar(directory) as api:
            assert json.load(api("skills"))["installed"][0]["bundle"] == skill
            print("PASS skill review, install, export, re-import and persistence")
            now = json.load(api("tower/snapshot"))["cursor"]
            assert now > saved
            with api(f"tower/stream?after={start}") as stream:
                assert frame(stream)["type"] == "ready"
                events = frame(stream)["events"]
                ids = [e["event_id"] for e in events]
                assert min(ids) > start and max(ids) == now and ids == sorted(set(ids))
                kinds = [e["event_type"] for e in events]
                assert (
                    kinds.index("tool.started")
                    < kinds.index("tool.done")
                    < kinds.index("system.start")
                )
            print("PASS persistent history, monotonic IDs and recovery after restart")


if __name__ == "__main__":
    main()
