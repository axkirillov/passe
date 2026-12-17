import importlib.util
import json
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("launch_window", ROOT / "bin/launch-window.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class LaunchPolicyTests(unittest.TestCase):
    def test_interactive_launch_and_cleanup(self):
        calls = []
        roots = []
        arguments = ["/path with spaces/passe", "literal '$HOME'; value"]
        environment = {"PATH": "/fixture/bin", "VALUE": "line one\nline two"}

        def run(command, **options):
            calls.append(command)
            self.assertTrue(options["check"])
            if command[1] == "bootstrap":
                plist = Path(command[3])
                roots.append(plist.parent)
                config = plistlib.loads(plist.read_bytes())
                self.assertEqual(config["ProcessType"], "Interactive")
                self.assertTrue(config["RunAtLoad"])
                self.assertNotIn("KeepAlive", config)
                self.assertEqual(config["StandardOutPath"], "/fixture/log with spaces")
                self.assertEqual(config["StandardErrorPath"], config["StandardOutPath"])
                args = config["ProgramArguments"]
                self.assertEqual(args[2], "--spawn")
                self.assertEqual(args[5:], arguments)
                self.assertEqual(json.loads(Path(args[3]).read_text()), environment)
                self.assertEqual(Path(args[3]).stat().st_mode & 0o777, 0o600)
                self.assertEqual(plist.parent.stat().st_mode & 0o777, 0o700)
                self.assertNotIn(environment["VALUE"], plist.read_text())
                Path(args[4]).write_text('{"pid":12345}')
                self.assertEqual(command[2], f"gui/{launcher.os.getuid()}")
            return types.SimpleNamespace(returncode=0)

        with patch.object(launcher.subprocess, "run", side_effect=run):
            self.assertEqual(launcher.launch_window("/fixture/log with spaces", arguments, environment), 12345)
        self.assertEqual([c[1] for c in calls], ["bootstrap", "bootout"])
        self.assertTrue(calls[1][2].startswith(f"gui/{launcher.os.getuid()}/com.axkirillov.passe.window."))
        self.assertTrue(all(not root.exists() for root in roots))

    def test_plist_is_private_under_a_permissive_umask(self):
        modes = []

        def run(command, **options):
            if command[1] == "bootstrap":
                plist = Path(command[3])
                modes.append(plist.stat().st_mode & 0o777)
                Path(plistlib.loads(plist.read_bytes())["ProgramArguments"][4]).write_text('{"pid":1}')
            return types.SimpleNamespace(returncode=0)

        previous = os.umask(0)
        try:
            with patch.object(launcher.subprocess, "run", side_effect=run):
                launcher.launch_window("/fixture/log", ["/fixture/app"], {})
        finally:
            os.umask(previous)
        self.assertEqual(modes, [0o600])

    def test_spawn_uses_separate_session_and_exact_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = root / "env.json"
            environment.write_text('{"FIXTURE":"value"}')
            result = root / "result.json"
            with patch.object(launcher.subprocess, "Popen", return_value=types.SimpleNamespace(pid=12345)) as popen:
                launcher.spawn_window(environment, result, ["/fixture/app", "literal ; argument"])
            popen.assert_called_once_with(["/fixture/app", "literal ; argument"], env={"FIXTURE": "value"}, stdin=subprocess.DEVNULL, start_new_session=True)
            self.assertEqual(json.loads(result.read_text()), {"pid": 12345})
            self.assertFalse(result.with_suffix(".pending").exists())

    def test_spawn_error_is_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            environment = root / "env.json"
            environment.write_text('{}')
            result = root / "result.json"
            with patch.object(launcher.subprocess, "Popen", side_effect=OSError("fixture exec failed")):
                launcher.spawn_window(environment, result, ["/missing"])
            self.assertEqual(json.loads(result.read_text()), {"error": "fixture exec failed"})

    def test_launch_failure_and_timeout_remove_job_and_files(self):
        for outcome in [{"error": "fixture exec failed"}, None]:
            with self.subTest(outcome=outcome):
                calls = []
                roots = []

                def run(command, **options):
                    calls.append(command)
                    if command[1] == "bootstrap":
                        plist = Path(command[3])
                        roots.append(plist.parent)
                        config = plistlib.loads(plist.read_bytes())
                        if outcome is not None:
                            Path(config["ProgramArguments"][4]).write_text(json.dumps(outcome))
                    return types.SimpleNamespace(returncode=0)

                with patch.object(launcher.subprocess, "run", side_effect=run):
                    with self.assertRaises((RuntimeError, TimeoutError)):
                        launcher.launch_window("/fixture/log", ["/fixture/app"], {}, timeout=0)
                self.assertEqual([c[1] for c in calls], ["bootstrap", "bootout"])
                self.assertTrue(all(not root.exists() for root in roots))

    def test_bootstrap_failure_removes_private_files(self):
        roots = []

        def run(command, **options):
            roots.append(Path(command[3]).parent)
            raise subprocess.CalledProcessError(5, command)

        with patch.object(launcher.subprocess, "run", side_effect=run):
            with self.assertRaises(subprocess.CalledProcessError):
                launcher.launch_window("/fixture/log", ["/fixture/app"], {})
        self.assertTrue(all(not root.exists() for root in roots))


unittest.main()
