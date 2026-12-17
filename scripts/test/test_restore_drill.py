#!/usr/bin/env python3
"""
Unit tests for restore_drill.py and backup_independent.py
"""
import json
import os
import shlex
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

# Add scripts directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
import backup_common
import backup_independent
import backup_m365
import restore_drill


class TestRestoreDrill(unittest.TestCase):
    def test_safety_check_rejects_live_db_as_drill_target(self):
        with (
            patch.dict(os.environ, {"DB_NAME": "smile_db", "DRILL_DB": "smile_db"}),
            patch("restore_drill.load_env", return_value={}),
            self.assertRaises(SystemExit) as cm,
        ):
            restore_drill.main()
        self.assertEqual(cm.exception.code, 1)

    def test_missing_backup_directory_fails_cleanly(self):
        with tempfile.TemporaryDirectory() as empty_dir:
            with (
                patch.dict(os.environ, {
                    "BACKUP_DIR": empty_dir,
                    "DB_NAME": "smile_db",
                    "DRILL_DB": "smile_restore_drill",
                }),
                patch("restore_drill.load_env", return_value={}),
                self.assertRaises(SystemExit) as cm,
            ):
                restore_drill.main()
            self.assertEqual(cm.exception.code, 1)

    def test_backup_independent_fails_if_cert_missing(self):
        # Isolate the destination directory: the CI runner cannot write to the
        # default /var/backups path, and the test must never touch it.
        with tempfile.TemporaryDirectory() as dest_dir:
            with (
                patch.dict(os.environ, {
                    "INDEPENDENT_BACKUP_CERT": "/non/existent/path/cert.pem",
                    "INDEPENDENT_BACKUP_DIR": dest_dir,
                }),
                patch("backup_independent.load_env", return_value={}),
                self.assertRaises(SystemExit) as cm,
            ):
                backup_independent.main()
            self.assertEqual(cm.exception.code, 1)


class TestPgConnectionAndRedaction(unittest.TestCase):
    def test_scripts_share_canonical_backup_common_helpers(self):
        self.assertIs(backup_m365.pg_connection, backup_common.pg_connection)
        self.assertIs(restore_drill.pg_connection, backup_common.pg_connection)
        self.assertIs(backup_m365.redact_secrets, backup_common.redact_secrets)
        self.assertIs(restore_drill.redact_secrets, backup_common.redact_secrets)
        self.assertIs(backup_m365.load_env, backup_common.load_env)
        self.assertIs(restore_drill.load_env, backup_common.load_env)
        self.assertIs(backup_independent.load_env, backup_common.load_env)
        self.assertIs(backup_m365.setting, backup_common.resolve_setting)
        self.assertIs(restore_drill.resolve_setting, backup_common.resolve_setting)
        self.assertIs(backup_independent.resolve_setting, backup_common.resolve_setting)

    def test_pg_connection_strips_password_and_unquotes_percent_encoding(self):
        raw_url = "postgresql://" + "smile:p%40ss%3A%2F%25word@127.0.0.1:5432/smile_db?sslmode=require"
        conn = backup_common.pg_connection(raw_url)
        self.assertEqual(conn["url"], "postgresql://smile@127.0.0.1:5432/smile_db?sslmode=require")
        self.assertEqual(conn["env"], {"PGPASSWORD": "p@ss:/%word"})
        self.assertNotIn("p@ss", conn["url"])
        self.assertNotIn("p%40ss", conn["url"])
        self.assertIn("p@ss:/%word", conn["secrets"])
        self.assertIn("p%40ss%3A%2F%25word", conn["secrets"])

    def test_pg_connection_dbname_override_and_ipv6(self):
        url = "postgresql://smile:secret@[::1]:5432/smile_db?sslmode=prefer"
        conn = backup_common.pg_connection(url, dbname="smile_restore_drill")
        self.assertEqual(conn["url"], "postgresql://smile@[::1]:5432/smile_restore_drill?sslmode=prefer")
        self.assertEqual(conn["env"], {"PGPASSWORD": "secret"})

    def test_pg_connection_passwordless_url(self):
        url = "postgresql://smile@127.0.0.1:5432/smile_db"
        conn = backup_common.pg_connection(url)
        self.assertEqual(conn["url"], url)
        self.assertEqual(conn["env"], {})
        self.assertEqual(conn["secrets"], [])

    def test_pg_connection_rejects_invalid_scheme_without_leaking_password(self):
        bad_url = "http://smile:SUPER_SECRET_PW@127.0.0.1/smile_db"
        with self.assertRaises(ValueError) as cm:
            backup_common.pg_connection(bad_url)
        self.assertNotIn("SUPER_SECRET_PW", str(cm.exception))

    def test_redact_secrets_masks_urls_and_explicit_secrets(self):
        text = "failed connecting to " + "postgresql://" + "smile:DB_SECRET@127.0.0.1:5432/smile_db with CANARY_TOKEN"
        redacted = backup_common.redact_secrets(text, secrets=["CANARY_TOKEN", "DB_SECRET", ""])
        self.assertNotIn("DB_SECRET", redacted)
        self.assertNotIn("CANARY_TOKEN", redacted)
        self.assertIn("postgresql://<redacted>", redacted)
        self.assertIn("with <redacted>", redacted)
        self.assertEqual(backup_common.redact_secrets(""), "")

    def test_load_env_first_found_wins_and_resolve_setting_prefers_environ(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            first_env = os.path.join(tmpdir, "first.env")
            second_env = os.path.join(tmpdir, "second.env")
            with open(first_env, "w", encoding="utf-8") as f:
                f.write("# comment\nFOO=\"from_first\"\nBAR='quoted'\nEMPTY=\n")
            with open(second_env, "w", encoding="utf-8") as f:
                f.write("FOO=from_second\nONLY_SECOND=yes\n")

            loaded = backup_common.load_env(candidates=(os.path.join(tmpdir, "missing.env"), first_env, second_env))
            self.assertEqual(loaded, {"FOO": "from_first", "BAR": "quoted"})
            with patch.dict(os.environ, {"FOO": "from_env"}, clear=False):
                self.assertEqual(backup_common.resolve_setting(loaded, "FOO", "fallback"), "from_env")
            with patch.dict(os.environ, {}, clear=False):
                os.environ.pop("BAR", None)
                os.environ.pop("UNSET_KEY", None)
                self.assertEqual(backup_common.resolve_setting(loaded, "BAR", "fallback"), "quoted")
                self.assertEqual(backup_common.resolve_setting(loaded, "UNSET_KEY", "fallback"), "fallback")

    def test_format_log_message_preserves_optional_prefix(self):
        plain = backup_common.format_log_message("hello")
        prefixed = backup_common.format_log_message("hello", prefix="restore-drill")
        self.assertRegex(plain, r"^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] hello$")
        self.assertRegex(prefixed, r"^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] \[restore-drill\] hello$")

    def test_run_cmd_redacts_secrets_and_omits_argv_on_failure(self):
        fake_res = subprocess.CompletedProcess(
            args=["openssl", "enc", "-in", "secret.enc"],
            returncode=1,
            stdout="",
            stderr="error using CANARY_PASS and " + "postgresql://" + "smile:CANARY_DB@127.0.0.1:5432/smile_db",
        )
        with (
            patch("restore_drill.subprocess.run", return_value=fake_res),
            self.assertRaises(RuntimeError) as cm,
        ):
            restore_drill.run_cmd(
                ["openssl", "enc", "-in", "secret.enc", "-pass", "env:SMILE_BACKUP_PASSPHRASE"],
                env={"SMILE_BACKUP_PASSPHRASE": "CANARY_PASS"},
                secrets=["CANARY_PASS", "CANARY_DB"],
            )
        msg = str(cm.exception)
        self.assertIn("Command failed (1): openssl", msg)
        self.assertNotIn("secret.enc", msg)
        self.assertNotIn("CANARY_PASS", msg)
        self.assertNotIn("CANARY_DB", msg)
        self.assertIn("postgresql://<redacted>", msg)
        self.assertIn("<redacted>", msg)

    def test_run_cmd_refuses_secret_in_argv(self):
        with (
            patch("restore_drill.subprocess.run") as mock_run,
            self.assertRaises(RuntimeError) as cm,
        ):
            restore_drill.run_cmd(
                ["openssl", "-pass", "pass:CANARY_SECRET"],
                secrets=["CANARY_SECRET"],
            )
        mock_run.assert_not_called()
        self.assertNotIn("CANARY_SECRET", str(cm.exception))


class TestRestoreDrillHardening(unittest.TestCase):
    def test_invalid_db_identifiers_rejected_before_any_subprocess(self):
        bad_names = [
            "smile_db; DROP TABLE pupils;--",
            "$(whoami)",
            "123_invalid",
            "smile-db",
            "smile db",
        ]
        for bad in bad_names:
            with (
                patch.dict(os.environ, {"DB_NAME": bad, "DRILL_DB": "smile_restore_drill"}, clear=False),
                patch("restore_drill.load_env", return_value={}),
                patch("restore_drill.subprocess.run") as mock_run,
            ):
                with self.assertRaises(SystemExit) as cm:
                    restore_drill.main()
                self.assertEqual(cm.exception.code, 1)
                mock_run.assert_not_called()

            with (
                patch.dict(os.environ, {"DB_NAME": "smile_db", "DRILL_DB": bad}, clear=False),
                patch("restore_drill.load_env", return_value={}),
                patch("restore_drill.subprocess.run") as mock_run,
            ):
                with self.assertRaises(SystemExit) as cm:
                    restore_drill.main()
                self.assertEqual(cm.exception.code, 1)
                mock_run.assert_not_called()

    def test_shell_metacharacter_backup_filename_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            malicious = os.path.join(tmpdir, "smile_db_$(echo_CANARY_CMDI).dump")
            with open(malicious, "wb") as f:
                f.write(b"fake")
            with (
                patch.dict(os.environ, {
                    "BACKUP_DIR": tmpdir,
                    "DATABASE_URL": "",
                    "DB_NAME": "smile_db",
                    "DRILL_DB": "smile_restore_drill",
                }, clear=False),
                patch("restore_drill.load_env", return_value={}),
                patch("restore_drill.subprocess.run") as mock_run,
            ):
                with self.assertRaises(SystemExit) as cm:
                    restore_drill.main()
                self.assertEqual(cm.exception.code, 1)
                mock_run.assert_not_called()

    def test_encrypted_drill_with_database_url_never_leaks_secrets_in_argv(self):
        passphrase = "CANARY_PASSPHRASE_MARKER"
        db_pass = "CANARY_DB_P@SS"
        db_url = "postgresql://" + "smile:CANARY_DB_P%40SS@127.0.0.1:5432/smile_db"
        recorded_calls = []

        def fake_run(cmd, capture_output=True, text=True, env=None, check=False):
            recorded_calls.append((list(cmd), dict(env) if env is not None else None))
            if cmd[0] == "pg_restore" and "--list" in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="TABLE DATA public pupils\n", stderr="")
            if cmd[0] == "psql" and "-t" in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="150\n", stderr="")
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as tmpdir:
            enc_file = os.path.join(tmpdir, "smile_db_2026-10-10_1900.dump.enc")
            with open(enc_file, "wb") as f:
                f.write(b"ciphertext")

            with (
                patch.dict(os.environ, {
                    "BACKUP_DIR": tmpdir,
                    "BACKUP_ENCRYPTION_PASSPHRASE": passphrase,
                    "DATABASE_URL": db_url,
                    "DB_NAME": "smile_db",
                    "DRILL_DB": "smile_restore_drill",
                }, clear=False),
                patch("restore_drill.load_env", return_value={}),
                patch("restore_drill.subprocess.run", side_effect=fake_run),
            ):
                restore_drill.main()

            receipt_path = os.path.join(tmpdir, "restore_drill_status.json")
            self.assertTrue(os.path.exists(receipt_path))
            with open(receipt_path, encoding="utf-8") as f:
                receipt = json.load(f)
            self.assertEqual(receipt["status"], "PASSED")
            self.assertEqual(receipt["pupil_count"], 150)

        self.assertTrue(recorded_calls)
        openssl_calls = [c for c in recorded_calls if c[0][0] == "openssl"]
        self.assertEqual(len(openssl_calls), 1)
        openssl_argv, openssl_env = openssl_calls[0]
        self.assertIn("env:SMILE_BACKUP_PASSPHRASE", openssl_argv)
        self.assertEqual(openssl_env["SMILE_BACKUP_PASSPHRASE"], passphrase)

        pg_calls = [c for c in recorded_calls if c[0][0] in ("psql", "pg_restore") and "--list" not in c[0]]
        self.assertTrue(pg_calls)
        for argv, env in pg_calls:
            self.assertIsNotNone(env)
            self.assertEqual(env["PGPASSWORD"], db_pass)

        for argv, _ in recorded_calls:
            joined = " ".join(argv)
            self.assertNotIn(passphrase, joined)
            self.assertNotIn(db_pass, joined)
            self.assertNotIn("CANARY_DB_P%40SS", joined)

    def test_peer_auth_quotes_su_arguments_with_spaces(self):
        recorded_su_cmds = []

        def fake_run(cmd, capture_output=True, text=True, env=None, check=False):
            if cmd[0] == "su":
                recorded_su_cmds.append(cmd)
            if cmd[0] == "pg_restore" and "--list" in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="TABLE DATA public pupils\n", stderr="")
            if cmd[0] == "su" and "SELECT count(*)" in cmd[-1]:
                return subprocess.CompletedProcess(cmd, 0, stdout="120\n", stderr="")
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        with tempfile.TemporaryDirectory(prefix="smile dir $test ") as tmpdir:
            dump_file = os.path.join(tmpdir, "smile_db_2026-10-10_1900.dump")
            with open(dump_file, "wb") as f:
                f.write(b"dump")

            with (
                patch.dict(os.environ, {
                    "BACKUP_DIR": tmpdir,
                    "DATABASE_URL": "",
                    "DB_NAME": "smile_db",
                    "DRILL_DB": "smile_restore_drill",
                }, clear=False),
                patch("restore_drill.load_env", return_value={}),
                patch("restore_drill.subprocess.run", side_effect=fake_run),
            ):
                restore_drill.main()

        pg_restore_su = [c for c in recorded_su_cmds if c[-1].startswith("pg_restore ")]
        self.assertEqual(len(pg_restore_su), 1)
        shell_cmd = pg_restore_su[0][-1]
        self.assertIn(shlex.quote(dump_file), shell_cmd)


class TestBackupM365Hardening(unittest.TestCase):
    def test_pg_dump_receives_password_via_env_not_argv(self):
        db_pass = "CANARY_DB_PASS_MARKER"
        db_url = "postgresql://" + f"smile:{db_pass}@127.0.0.1:5432/smile_db"
        recorded_pg_dump = []

        def fake_run(cmd, capture_output=True, text=True, env=None, check=False):
            if cmd[0] == "pg_dump":
                recorded_pg_dump.append((list(cmd), dict(env) if env is not None else None))
                return subprocess.CompletedProcess(
                    cmd, 1, stdout="", stderr=f"fatal: auth failed for {db_url}"
                )
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        logged = []
        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                patch.dict(os.environ, {
                    "BACKUP_DIR": tmpdir,
                    "DATABASE_URL": db_url,
                    "BACKUP_ENCRYPTION_PASSPHRASE": "CANARY_PASSPHRASE_MARKER",
                    "M365_USER": "test@example.com",
                    "M365_PASSWORD": "dummy",
                }, clear=False),
                patch("backup_m365.load_env", return_value={}),
                patch("backup_m365.preflight", return_value=[]),
                patch("backup_m365.subprocess.run", side_effect=fake_run),
                patch("backup_m365.log", side_effect=logged.append),
                self.assertRaises(SystemExit) as cm,
            ):
                backup_m365.main()
            self.assertEqual(cm.exception.code, 1)

        self.assertEqual(len(recorded_pg_dump), 1)
        argv, env = recorded_pg_dump[0]
        self.assertNotIn(db_pass, " ".join(argv))
        self.assertIn("postgresql://smile@127.0.0.1:5432/smile_db", argv)
        self.assertEqual(env["PGPASSWORD"], db_pass)
        for line in logged:
            self.assertNotIn(db_pass, line)

if __name__ == "__main__":
    unittest.main()
