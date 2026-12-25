"""Regression tests for LXC backup directory and PostgreSQL dump permissions.

Verifies that scripts/lxc-predeploy.py and scripts/reset_lxc_defaults.py
enforce umask 077, chmod 700 on /var/backups/smile, and chmod 600 on database
dump files so dumps are private from the first byte and pre-existing permissive
directories are tightened.
"""
import importlib.util
import os
import shlex
import stat
import subprocess
import sys
import tempfile
import unittest

SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)


def _load_script_module(name: str, filename: str):
    path = os.path.join(SCRIPTS_DIR, filename)
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _make_executable(path: str, content: str) -> None:
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(content)
    os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)


def _write_pg_dump_stub(bin_dir: str, creation_mode_log: str) -> None:
    stub = f"""#!/usr/bin/env bash
set -e
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-f" ]; then
    out="$2"
    shift 2
    continue
  fi
  shift
done
if [ -z "$out" ]; then
  echo "missing -f argument" >&2
  exit 1
fi
printf 'FAKE_PG_DUMP\\n' > "$out"
stat -c '%a' "$out" > {shlex.quote(creation_mode_log)}
"""
    _make_executable(os.path.join(bin_dir, "pg_dump"), stub)


class TestLxcPredeployBackupPermissions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.predeploy = _load_script_module("lxc_predeploy_perms_mod", "lxc-predeploy.py")

    def test_build_pg_dump_script_contains_umask_and_chmod(self):
        script = self.predeploy.build_pg_dump_script("20261219-000000")
        self.assertIn("umask 077", script)
        self.assertIn("chmod 700 /var/backups/smile", script)
        self.assertIn('chmod 600 "$f"', script)
        self.assertLess(
            script.index("umask 077"),
            script.index("mkdir -p /var/backups/smile"),
        )
        self.assertLess(
            script.index("mkdir -p /var/backups/smile"),
            script.index("chmod 700 /var/backups/smile"),
        )
        self.assertLess(
            script.index('pg_dump "$PG_URI" -Fc -f "$f"'),
            script.index('chmod 600 "$f"'),
        )

    def test_build_snapshot_script_enforces_private_backup_dir(self):
        script = self.predeploy.build_snapshot_script("20261219-000000")
        self.assertIn("umask 077", script)
        self.assertIn("mkdir -p /var/backups/smile", script)
        self.assertIn("chmod 700 /var/backups/smile", script)

    def test_pg_dump_script_creates_private_dir_and_dump_under_umask_0022(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            bin_dir = os.path.join(tmpdir, "bin")
            os.makedirs(bin_dir)
            creation_mode_log = os.path.join(tmpdir, "creation_mode.txt")
            _write_pg_dump_stub(bin_dir, creation_mode_log)
            _make_executable(
                os.path.join(bin_dir, "pg_restore"),
                "#!/usr/bin/env bash\nexit 0\n",
            )

            fake_env = os.path.join(tmpdir, ".env")
            with open(fake_env, "w", encoding="utf-8") as fh:
                fh.write('DATABASE_URL="postgres://smile_user:placeholder@127.0.0.1:5432/smile_db"\n')

            backup_dir = os.path.join(tmpdir, "var-backups-smile")
            stamp = "20261219-000000"
            raw_script = self.predeploy.build_pg_dump_script(stamp)
            adapted = (
                "umask 0022\n"
                + raw_script.replace("/opt/smile/.env", fake_env).replace(
                    "/var/backups/smile", backup_dir
                )
            )
            env = dict(os.environ)
            env["PATH"] = bin_dir + os.pathsep + env.get("PATH", "")

            res = subprocess.run(
                ["bash", "-c", adapted],
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(res.returncode, 0, res.stderr)

            dump_path = os.path.join(backup_dir, f"smile_db-{stamp}.dump")
            dir_mode = stat.S_IMODE(os.stat(backup_dir).st_mode)
            dump_mode = stat.S_IMODE(os.stat(dump_path).st_mode)
            self.assertEqual(dir_mode & 0o077, 0, f"backup dir too permissive: {oct(dir_mode)}")
            self.assertEqual(dump_mode & 0o077, 0, f"dump file too permissive: {oct(dump_mode)}")
            self.assertEqual(dir_mode, 0o700)
            self.assertEqual(dump_mode, 0o600)

            with open(creation_mode_log, encoding="utf-8") as fh:
                initial_mode = int(fh.read().strip(), 8)
            self.assertEqual(
                initial_mode & 0o077,
                0,
                f"dump file was not private from the first byte: {oct(initial_mode)}",
            )

    def test_pg_dump_and_snapshot_tighten_preexisting_0755_backup_dir(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            bin_dir = os.path.join(tmpdir, "bin")
            os.makedirs(bin_dir)
            creation_mode_log = os.path.join(tmpdir, "creation_mode.txt")
            _write_pg_dump_stub(bin_dir, creation_mode_log)
            _make_executable(
                os.path.join(bin_dir, "pg_restore"),
                "#!/usr/bin/env bash\nexit 0\n",
            )
            _make_executable(
                os.path.join(bin_dir, "tar"),
                "#!/usr/bin/env bash\nexit 0\n",
            )

            fake_env = os.path.join(tmpdir, ".env")
            with open(fake_env, "w", encoding="utf-8") as fh:
                fh.write('DATABASE_URL="postgres://smile_user:placeholder@127.0.0.1:5432/smile_db"\n')

            backup_dir = os.path.join(tmpdir, "var-backups-smile")
            os.makedirs(backup_dir)
            os.chmod(backup_dir, 0o755)
            self.assertEqual(stat.S_IMODE(os.stat(backup_dir).st_mode), 0o755)

            env = dict(os.environ)
            env["PATH"] = bin_dir + os.pathsep + env.get("PATH", "")

            dump_script = (
                "umask 0022\n"
                + self.predeploy.build_pg_dump_script("20261219-000001")
                .replace("/opt/smile/.env", fake_env)
                .replace("/var/backups/smile", backup_dir)
            )
            res = subprocess.run(
                ["bash", "-c", dump_script],
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertEqual(stat.S_IMODE(os.stat(backup_dir).st_mode), 0o700)

            # Re-widen and verify standalone snapshot script also tightens it
            os.chmod(backup_dir, 0o755)
            snap_script = (
                "umask 0022\n"
                + self.predeploy.build_snapshot_script("20261219-000001").replace(
                    "/var/backups/smile", backup_dir
                )
            )
            res = subprocess.run(
                ["bash", "-c", snap_script],
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertEqual(stat.S_IMODE(os.stat(backup_dir).st_mode), 0o700)


class TestResetLxcDefaultsBackupPermissions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reset_mod = _load_script_module("reset_lxc_defaults_perms_mod", "reset_lxc_defaults.py")

    def test_backup_dir_command_enforces_umask_chown_then_chmod_700(self):
        cmd = self.reset_mod.build_backup_dir_command("115")
        tokens = shlex.split(cmd)
        self.assertEqual(tokens[:6], ["pct", "exec", "115", "--", "bash", "-c"])
        inner = tokens[6]
        self.assertIn("umask 077", inner)
        self.assertIn(
            "mkdir -p /var/backups/smile && chown postgres:postgres /var/backups/smile && chmod 700 /var/backups/smile",
            inner,
        )

    def test_pg_dump_command_enforces_umask_077_and_chmod_600_with_quoting(self):
        backup_file = "/var/backups/smile/smile_db_pre_reset_20261219_000000.dump"
        cmd = self.reset_mod.build_pg_dump_command("115", backup_file)
        tokens = shlex.split(cmd)
        self.assertEqual(
            tokens[:9],
            ["pct", "exec", "115", "--", "sudo", "-u", "postgres", "bash", "-c"],
        )
        inner = tokens[9]
        self.assertIn("umask 077", inner)
        self.assertIn(f"pg_dump -Fc smile_db -f {shlex.quote(backup_file)}", inner)
        self.assertIn(f"chmod 600 {shlex.quote(backup_file)}", inner)
        self.assertLess(inner.index("umask 077"), inner.index("pg_dump"))
        self.assertLess(inner.index("pg_dump"), inner.index("chmod 600"))

        # Verify paths with spaces are safely shell-quoted
        spaced_file = "/var/backups/smile/my backup.dump"
        spaced_tokens = shlex.split(self.reset_mod.build_pg_dump_command("115", spaced_file))
        self.assertIn(shlex.quote(spaced_file), spaced_tokens[9])

    def test_step2_commands_produce_private_dir_and_dump_under_umask_0022(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            bin_dir = os.path.join(tmpdir, "bin")
            os.makedirs(bin_dir)
            creation_mode_log = os.path.join(tmpdir, "creation_mode.txt")
            chown_log = os.path.join(tmpdir, "chown.log")
            _write_pg_dump_stub(bin_dir, creation_mode_log)

            # Stub chown (non-root sandbox cannot chown to postgres)
            _make_executable(
                os.path.join(bin_dir, "chown"),
                f"#!/usr/bin/env bash\nprintf '%s\\n' \"$*\" >> {shlex.quote(chown_log)}\n",
            )
            # Stub sudo to execute the command after `-u <user>`
            _make_executable(
                os.path.join(bin_dir, "sudo"),
                '#!/usr/bin/env bash\nif [ "$1" = "-u" ]; then shift 2; fi\nexec "$@"\n',
            )
            # Stub pct to execute the command after `exec <cid> --`
            _make_executable(
                os.path.join(bin_dir, "pct"),
                '#!/usr/bin/env bash\nwhile [ $# -gt 0 ] && [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n',
            )

            backup_dir = os.path.join(tmpdir, "var-backups-smile")
            # Pre-create with overly permissive 0755 to ensure chmod 700 tightens it
            os.makedirs(backup_dir)
            os.chmod(backup_dir, 0o755)

            backup_file = os.path.join(backup_dir, "smile_db_pre_reset_20261219_000000.dump")
            dir_cmd = self.reset_mod.build_backup_dir_command("115").replace(
                "/var/backups/smile", backup_dir
            )
            dump_cmd = self.reset_mod.build_pg_dump_command("115", backup_file)

            env = dict(os.environ)
            env["PATH"] = bin_dir + os.pathsep + env.get("PATH", "")

            for label, command in (("dir_cmd", dir_cmd), ("dump_cmd", dump_cmd)):
                res = subprocess.run(
                    ["bash", "-c", f"umask 0022\n{command}"],
                    env=env,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(res.returncode, 0, f"{label} failed: {res.stderr}")

            dir_mode = stat.S_IMODE(os.stat(backup_dir).st_mode)
            dump_mode = stat.S_IMODE(os.stat(backup_file).st_mode)
            self.assertEqual(dir_mode & 0o077, 0, f"backup dir too permissive: {oct(dir_mode)}")
            self.assertEqual(dump_mode & 0o077, 0, f"dump file too permissive: {oct(dump_mode)}")
            self.assertEqual(dir_mode, 0o700)
            self.assertEqual(dump_mode, 0o600)

            with open(creation_mode_log, encoding="utf-8") as fh:
                initial_mode = int(fh.read().strip(), 8)
            self.assertEqual(
                initial_mode & 0o077,
                0,
                f"dump file was not private from the first byte: {oct(initial_mode)}",
            )

            with open(chown_log, encoding="utf-8") as fh:
                self.assertIn(f"postgres:postgres {backup_dir}", fh.read())


if __name__ == "__main__":
    unittest.main()
