import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import time
import uuid


def spawn_window(environment, result, arguments):
    try:
        child = subprocess.Popen(
            arguments,
            env=json.loads(Path(environment).read_text()),
            stdin=subprocess.DEVNULL,
            start_new_session=True,
        )
        outcome = {"pid": child.pid}
    except Exception as error:
        outcome = {"error": str(error)}
    path = Path(result)
    pending = path.with_suffix(".pending")
    pending.write_text(json.dumps(outcome))
    pending.replace(path)


def launch_window(log, arguments, environment, timeout=10):
    label = f"com.axkirillov.passe.window.{uuid.uuid4().hex}"
    domain = f"gui/{os.getuid()}"
    target = f"{domain}/{label}"
    with tempfile.TemporaryDirectory(prefix="passe-launch-") as directory:
        root = Path(directory)
        envfile = root / "environment.json"
        envfile.write_text(json.dumps(environment))
        envfile.chmod(0o600)
        result = root / "result.json"
        plist = root / "window.plist"
        plist.write_bytes(plistlib.dumps({
            "Label": label,
            "ProcessType": "Interactive",
            "ProgramArguments": [sys.executable, str(Path(__file__).resolve()), "--spawn", str(envfile), str(result), *arguments],
            "RunAtLoad": True,
            "StandardOutPath": log,
            "StandardErrorPath": log,
        }))
        plist.chmod(0o600)
        subprocess.run(["/bin/launchctl", "bootstrap", domain, str(plist)], check=True, capture_output=True, text=True)
        try:
            deadline = time.monotonic() + timeout
            while not result.exists():
                if time.monotonic() >= deadline:
                    raise TimeoutError("launchd did not report a window process")
                time.sleep(0.05)
            outcome = json.loads(result.read_text())
            if "error" in outcome:
                raise RuntimeError(outcome["error"])
            return int(outcome["pid"])
        finally:
            subprocess.run(["/bin/launchctl", "bootout", target], check=True, capture_output=True, text=True)


if __name__ == "__main__":
    if len(sys.argv) >= 5 and sys.argv[1] == "--spawn":
        spawn_window(sys.argv[2], sys.argv[3], sys.argv[4:])
    elif len(sys.argv) >= 3:
        try:
            print(launch_window(sys.argv[1], sys.argv[2:], dict(os.environ)))
        except Exception as error:
            print(f"passe: window launch failed: {error}", file=sys.stderr)
            if getattr(error, "stderr", None):
                print(error.stderr.rstrip(), file=sys.stderr)
            sys.exit(1)
    else:
        print("usage: launch-window.py <log> <program> [arguments...]", file=sys.stderr)
        sys.exit(2)
