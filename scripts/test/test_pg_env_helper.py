#!/usr/bin/env python3
"""Regression tests for pg_env_helper and operational scripts.

Verifies that scripts/deploy.py, scripts/lxc-predeploy.py,
scripts/lxc-migration-check.py, and scripts/run-preflight.py never pass
PostgreSQL passwords in argv or /proc/<pid>/cmdline, and instead authenticate
via PGPASSWORD with a password-free URI.
"""
import importlib.util
import os
import stat
import subprocess
import sys
import tempfile
import unittest

SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, SCRIPTS_DIR)

from pg_env_helper import pg_env_prelude

CANARY_SECRET = "CANARY_DB_SECRET_9f8a7b"
CANARY_DB_URL = "postgres://" + f"smile_user:{CANARY_SECRET}@127.0.0.1:5432/smile_db"
EXPECTED_PG_URI = "postgres://smile_user@127.0.0.1:5432/smile_db"


def _load_script_module(name: str, filename: str):
    path = os.path.join(SCRIPTS_DIR, filename)
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _make_executable(path: str, content: str):
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(content)
    os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)


class TestPgEnvHelper(unittest.TestCase):
    def _run_prelude(self, env_content: str | None, extra_bash: str = "", outer_env=None):
        with tempfile.TemporaryDirectory() as tmpdir:
            env_path = os.path.join(tmpdir, ".env")
            if env_content is not None:
                with open(env_path, "w", encoding="utf-8") as fh:
                    fh.write(env_content)
            script = "set -euo pipefail\n" + pg_env_prelude(env_path) + extra_bash
            env = dict(os.environ)
            if outer_env:
                env.update(outer_env)
            return subprocess.run(
                ["bash", "-c", script],
                capture_output=True,
                text=True,
                env=env,
                check=False,
            )

    def test_splits_standard_database_url(self):
        res = self._run_prelude(
            f'DATABASE_URL="{CANARY_DB_URL}"\n',
            'printf "URI=%s\\nPW=%s\\n" "$PG_URI" "$PGPASSWORD"\n',
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(
            res.stdout,
            f"URI={EXPECTED_PG_URI}\nPW={CANARY_SECRET}\n",
        )

    def test_decodes_percent_encoded_password_and_preserves_query(self):
        raw_url = (
            "postgresql://smile_user:p%40ss%3Aw%2Ford%251%20%C3%A4"
            "@127.0.0.1:5432/smile_db?sslmode=require"
        )
        res = self._run_prelude(
            f"export DATABASE_URL='{raw_url}'\n",
            'printf "URI=%s\\nPW=%s\\n" "$PG_URI" "$PGPASSWORD"\n',
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(
            res.stdout,
            "URI=postgresql://smile_user@127.0.0.1:5432/smile_db?sslmode=require\n"
            "PW=p@ss:w/ord%1 ä\n",
        )

    def test_handles_shell_metacharacters_in_password(self):
        # Encoded: ' " $ ` ; | & ( ) \ space
        raw_url = (
            "postgres://smile_user:%27%22%24%60%3B%7C%26%28%29%5C%20ok"
            "@127.0.0.1:5432/smile_db"
        )
        res = self._run_prelude(
            f'DATABASE_URL="{raw_url}"\n',
            'printf "PW=%s\\n" "$PGPASSWORD"\n',
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(res.stdout, "PW='\"$`;|&()\\ ok\n")

    def test_unsets_pgpassword_when_url_has_no_password(self):
        res = self._run_prelude(
            'DATABASE_URL="postgres://smile_user@127.0.0.1:5432/smile_db"\n',
            'printf "URI=%s\\nPW=%s\\n" "$PG_URI" "${PGPASSWORD:-__UNSET__}"\n',
            outer_env={"PGPASSWORD": "stale_secret"},
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(
            res.stdout,
            "URI=postgres://smile_user@127.0.0.1:5432/smile_db\nPW=__UNSET__\n",
        )

    def test_failures_do_not_echo_database_url_or_password(self):
        bad_cases = [
            f'DATABASE_URL="http://smile_user:{CANARY_SECRET}@127.0.0.1:5432/smile_db"\n',
            'DATABASE_URL="' + "postgres://" + f'smile_user:{CANARY_SECRET}%ZZ@127.0.0.1:5432/smile_db"\n',
            'DATABASE_URL="' + "postgres://" + f'smile_user:{CANARY_SECRET}@127.0.0.1:notaport/smile_db"\n',
            "OTHER_VAR=1\n",
            None,
        ]
        for content in bad_cases:
            res = self._run_prelude(content)
            self.assertNotEqual(res.returncode, 0)
            combined = res.stdout + res.stderr
            self.assertNotIn(CANARY_SECRET, combined)
            self.assertNotIn("smile_user", combined)
            self.assertNotIn("127.0.0.1", combined)
            self.assertNotIn("http://", combined)


class TestOperationalScriptsArgvSecurity(unittest.TestCase):
    def _create_stub_env(self, tmpdir: str):
        bin_dir = os.path.join(tmpdir, "bin")
        opt_smile = os.path.join(tmpdir, "opt-smile")
        opt_shared = os.path.join(tmpdir, "opt-smile-shared")
        backups_dir = os.path.join(tmpdir, "var-backups-smile")
        os.makedirs(bin_dir)
        os.makedirs(opt_smile)
        os.makedirs(opt_shared)
        os.makedirs(backups_dir)

        env_line = f'DATABASE_URL="{CANARY_DB_URL}"\n'
        for d in (opt_smile, opt_shared):
            with open(os.path.join(d, ".env"), "w", encoding="utf-8") as fh:
                fh.write(env_line)

        argv_log = os.path.join(tmpdir, "argv.log")
        pw_log = os.path.join(tmpdir, "pw.log")

        for tool in ("pg_dump", "psql"):
            stub = f"""#!/usr/bin/env bash
printf '%s: ARGV=' "{tool}" >> "$ARGV_LOG"
printf '[%s] ' "$@" >> "$ARGV_LOG"
printf 'CMDLINE=' >> "$ARGV_LOG"
tr '\\0' ' ' < "/proc/$$/cmdline" >> "$ARGV_LOG"
printf '\\n' >> "$ARGV_LOG"
printf '%s: PGPASSWORD=%s\\n' "{tool}" "${{PGPASSWORD:-}}" >> "$PW_LOG"
if [ "{tool}" = "pg_dump" ]; then
  out=""
  while [ $# -gt 0 ]; do
    if [ "$1" = "-f" ]; then out="$2"; shift 2; continue; fi
    shift
  done
  if [ -n "$out" ]; then printf 'FAKE_DUMP\\n' > "$out"; fi
else
  printf '1\\n'
fi
"""
            _make_executable(os.path.join(bin_dir, tool), stub)

        _make_executable(
            os.path.join(bin_dir, "pg_restore"),
            "#!/usr/bin/env bash\nexit 0\n",
        )

        return {
            "bin_dir": bin_dir,
            "opt_smile": opt_smile,
            "opt_shared": opt_shared,
            "backups_dir": backups_dir,
            "argv_log": argv_log,
            "pw_log": pw_log,
        }

    def _run_rendered_script(self, script: str, paths: dict):
        # Redirect container absolute paths into the test sandbox
        rewritten = (
            script.replace("/opt/smile-shared/.env", os.path.join(paths["opt_shared"], ".env"))
            .replace("/opt/smile/.env", os.path.join(paths["opt_smile"], ".env"))
            .replace("/var/backups/smile", paths["backups_dir"])
            .replace("-C /opt/smile", f'-C "{paths["opt_smile"]}"')
        )
        env = dict(os.environ)
        env["PATH"] = paths["bin_dir"] + os.pathsep + env.get("PATH", "")
        env["ARGV_LOG"] = paths["argv_log"]
        env["PW_LOG"] = paths["pw_log"]
        return subprocess.run(
            ["bash", "-c", rewritten],
            capture_output=True,
            text=True,
            env=env,
            check=False,
        )

    def _assert_clean_invocation(self, paths: dict, expected_tool: str, min_calls: int = 1):
        with open(paths["argv_log"], encoding="utf-8") as fh:
            argv_text = fh.read()
        with open(paths["pw_log"], encoding="utf-8") as fh:
            pw_text = fh.read()

        calls = [line for line in argv_text.splitlines() if line.startswith(f"{expected_tool}:")]
        self.assertGreaterEqual(len(calls), min_calls, f"Expected {expected_tool} call(s): {argv_text}")
        self.assertNotIn(CANARY_SECRET, argv_text)
        self.assertIn(EXPECTED_PG_URI, argv_text)

        pw_lines = [line for line in pw_text.splitlines() if line.startswith(f"{expected_tool}:")]
        self.assertGreaterEqual(len(pw_lines), min_calls)
        for line in pw_lines:
            self.assertEqual(line, f"{expected_tool}: PGPASSWORD={CANARY_SECRET}")

    def test_deploy_backup_sh_and_count_sh(self):
        deploy = _load_script_module("deploy_mod", "deploy.py")

        with tempfile.TemporaryDirectory() as tmpdir:
            paths = self._create_stub_env(tmpdir)
            rendered = deploy.render(deploy.BACKUP_SH, STAMP="20260101-000000")
            res = self._run_rendered_script(rendered, paths)
            self.assertEqual(res.returncode, 0, res.stderr)
            self._assert_clean_invocation(paths, "pg_dump", min_calls=1)

        with tempfile.TemporaryDirectory() as tmpdir:
            paths = self._create_stub_env(tmpdir)
            res = self._run_rendered_script(deploy.COUNT_SH, paths)
            self.assertEqual(res.returncode, 0, res.stderr)
            self._assert_clean_invocation(paths, "psql", min_calls=1)

    def test_lxc_predeploy_scripts(self):
        predeploy = _load_script_module("lxc_predeploy_mod", "lxc-predeploy.py")

        cases = [
            (predeploy.build_migration_state_script(), "psql", 2),
            (predeploy.build_duplicate_check_script(), "psql", 1),
            (predeploy.build_pg_dump_script("20260101-000000"), "pg_dump", 1),
        ]
        for script, tool, count in cases:
            with tempfile.TemporaryDirectory() as tmpdir:
                paths = self._create_stub_env(tmpdir)
                res = self._run_rendered_script(script, paths)
                self.assertEqual(res.returncode, 0, res.stderr)
                self._assert_clean_invocation(paths, tool, min_calls=count)

    def test_lxc_migration_check_scripts(self):
        mig_check = _load_script_module("lxc_migration_check_mod", "lxc-migration-check.py")

        sql_checks = [(label, inner) for label, inner in mig_check.CHECKS if "psql " in inner]
        self.assertEqual(len(sql_checks), 4)
        for label, inner in sql_checks:
            with tempfile.TemporaryDirectory() as tmpdir:
                paths = self._create_stub_env(tmpdir)
                script = mig_check.build_script(inner)
                res = self._run_rendered_script(script, paths)
                self.assertEqual(res.returncode, 0, f"{label}: {res.stderr}")
                self._assert_clean_invocation(paths, "psql", min_calls=1)

    def test_run_preflight_script(self):
        preflight = _load_script_module("run_preflight_mod", "run-preflight.py")

        with tempfile.TemporaryDirectory() as tmpdir:
            paths = self._create_stub_env(tmpdir)
            script = preflight.build_preflight_script("SELECT 1;")
            res = self._run_rendered_script(script, paths)
            self.assertEqual(res.returncode, 0, res.stderr)
            self._assert_clean_invocation(paths, "psql", min_calls=1)

    def test_no_script_passes_database_url_directly_to_pg_tools(self):
        targets = (
            "deploy.py",
            "lxc-predeploy.py",
            "lxc-migration-check.py",
            "run-preflight.py",
        )
        for name in targets:
            with open(os.path.join(SCRIPTS_DIR, name), encoding="utf-8") as fh:
                content = fh.read()
            self.assertNotIn('psql "$DATABASE_URL"', content, name)
            self.assertNotIn('pg_dump "$DATABASE_URL"', content, name)


if __name__ == "__main__":
    unittest.main()
