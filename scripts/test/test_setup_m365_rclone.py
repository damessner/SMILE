import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SCRIPTS_DIR = os.path.join(REPO_ROOT, "scripts")
SCRIPT_PATH = os.path.join(SCRIPTS_DIR, "setup_m365_rclone.py")
M365_SH_PATH = os.path.join(SCRIPTS_DIR, "setup-m365-rclone.sh")
GDRIVE_SH_PATH = os.path.join(SCRIPTS_DIR, "setup-gdrive-backup.sh")

sys.path.insert(0, SCRIPTS_DIR)
import setup_m365_rclone


class TestSetupM365RcloneSecurity(unittest.TestCase):
    def test_no_os_system_in_script(self):
        with open(SCRIPT_PATH, encoding="utf-8") as f:
            source = f.read()
        self.assertNotIn("os.system", source)

    def test_is_valid_auth_url(self):
        valid_urls = [
            "http://127.0.0.1:53682/auth?state=abc123",
            "https://localhost:53682/auth?state=abc123",
            "http://[::1]:53682/auth",
            "http://localhost/auth",
        ]
        for url in valid_urls:
            with self.subTest(url=url):
                self.assertTrue(setup_m365_rclone.is_valid_auth_url(url))

        invalid_urls = [
            "https://evil.example.com/auth",
            "http://127.0.0.1.evil.com/auth",
            "http://127.0.0.1@evil.com/auth",
            "file:///etc/passwd",
            "javascript:alert(1)",
            'http://127.0.0.1:53682/auth"&calc.exe',
            "http://127.0.0.1:notaport/auth",
            "not-a-url",
        ]
        for url in invalid_urls:
            with self.subTest(url=url):
                self.assertFalse(setup_m365_rclone.is_valid_auth_url(url))

    def test_should_redact_line(self):
        redact, in_block = setup_m365_rclone.should_redact_line(
            "Normal informational line", False
        )
        self.assertFalse(redact)
        self.assertFalse(in_block)

        redact, in_block = setup_m365_rclone.should_redact_line(
            '{"access_token":"secret_a","refresh_token":"secret_r"}', False
        )
        self.assertTrue(redact)
        self.assertFalse(in_block)

        redact, in_block = setup_m365_rclone.should_redact_line(
            "Paste the following into your remote machine --->", False
        )
        self.assertFalse(redact)
        self.assertTrue(in_block)

        redact, in_block = setup_m365_rclone.should_redact_line(
            "continuation-secret-line", in_block
        )
        self.assertTrue(redact)
        self.assertTrue(in_block)

        redact, in_block = setup_m365_rclone.should_redact_line(
            "<---End paste", in_block
        )
        self.assertFalse(redact)
        self.assertFalse(in_block)

    def test_write_secure_config_enforces_0600(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            target = os.path.join(tmpdir, "nested", "rclone.conf")
            old_umask = os.umask(0o022)
            try:
                written = setup_m365_rclone.write_secure_config(target, "[m365]\n")
                mode = stat.S_IMODE(os.stat(written).st_mode)
                self.assertEqual(mode, 0o600)

                # Pre-existing looser file must also be tightened to 0o600
                os.chmod(written, 0o644)
                setup_m365_rclone.write_secure_config(target, "[m365]\nupdated=1\n")
                mode_after = stat.S_IMODE(os.stat(written).st_mode)
                self.assertEqual(mode_after, 0o600)
            finally:
                os.umask(old_umask)

    def test_end_to_end_with_stub_rclone(self):
        with tempfile.TemporaryDirectory() as run_dir:
            bin_dir = os.path.join(run_dir, "bin")
            xdg_dir = os.path.join(run_dir, "xdg")
            os.makedirs(bin_dir, exist_ok=True)
            os.makedirs(xdg_dir, exist_ok=True)

            stub_rclone = os.path.join(bin_dir, "rclone")
            with open(stub_rclone, "w", encoding="utf-8") as f:
                f.write(
                    "#!/usr/bin/env bash\n"
                    'if [ "$1" = "authorize" ]; then\n'
                    '  echo "If your browser doesn\'t open automatically go to: http://127.0.0.1:53682/auth?state=test123"\n'
                    '  echo "Paste the following into your remote machine --->"\n'
                    '  echo \'{"access_token":"canary_access_token_value","token_type":"Bearer","refresh_token":"canary_refresh_token_value","expiry":"2099-01-01T00:00:00Z"}\'\n'
                    '  echo "<---End paste"\n'
                    "  exit 0\n"
                    'elif [ "$1" = "lsd" ]; then\n'
                    '  echo "          -1 2026-01-01 00:00:00        -1 Backups"\n'
                    "  exit 0\n"
                    "fi\n"
                    "exit 1\n"
                )
            os.chmod(stub_rclone, 0o755)

            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            env["BROWSER"] = "true"
            env["HTTPS_PROXY"] = "http://127.0.0.1:1"
            env["XDG_CONFIG_HOME"] = xdg_dir

            repo_conf = os.path.join(SCRIPTS_DIR, "generated_rclone.conf")
            self.assertFalse(os.path.exists(repo_conf))

            old_umask = os.umask(0o022)
            try:
                res = subprocess.run(
                    [sys.executable, SCRIPT_PATH],
                    env=env,
                    capture_output=True,
                    text=True,
                    check=False,
                )
            finally:
                os.umask(old_umask)

            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertFalse(os.path.exists(repo_conf))

            expected_conf = os.path.join(xdg_dir, "smile", "generated_rclone.conf")
            self.assertTrue(os.path.exists(expected_conf))
            self.assertEqual(os.stat(expected_conf).st_mode & 0o077, 0)

            self.assertNotIn("canary_access_token_value", res.stdout)
            self.assertNotIn("canary_refresh_token_value", res.stdout)
            self.assertNotIn("canary_access_token_value", res.stderr)
            self.assertNotIn("canary_refresh_token_value", res.stderr)
            self.assertIn("[REDACTED OAuth token output]", res.stdout)
            self.assertIn(expected_conf, res.stdout)

            with open(expected_conf, encoding="utf-8") as f:
                saved_content = f.read()
            self.assertIn("canary_refresh_token_value", saved_content)

            # Verify --print-secrets prints the raw config when explicitly requested
            custom_out = os.path.join(run_dir, "custom.conf")
            res_secrets = subprocess.run(
                [sys.executable, SCRIPT_PATH, "--output", custom_out, "--print-secrets"],
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(res_secrets.returncode, 0, msg=res_secrets.stderr)
            self.assertEqual(os.stat(custom_out).st_mode & 0o077, 0)
            self.assertIn("canary_refresh_token_value", res_secrets.stdout)

    def test_gitignore_ignores_generated_rclone_conf(self):
        res = subprocess.run(
            ["git", "-C", REPO_ROOT, "check-ignore", "-q", "scripts/generated_rclone.conf"],
            check=False,
        )
        self.assertEqual(res.returncode, 0)


class TestSetupScriptsConfigPermissions(unittest.TestCase):
    def _write_executable(self, path, content):
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        os.chmod(path, 0o755)

    def _setup_stub_bin(self, run_dir):
        bin_dir = os.path.join(run_dir, "bin")
        os.makedirs(bin_dir, exist_ok=True)

        real_chmod = shutil.which("chmod")
        self.assertIsNotNone(real_chmod, "chmod binary not found in PATH")

        chmod_log = os.path.join(run_dir, "chmod.log")
        self._write_executable(
            os.path.join(bin_dir, "chmod"),
            "#!/usr/bin/env bash\n"
            "set -euo pipefail\n"
            'target="${@: -1}"\n'
            'if [ -e "$target" ]; then\n'
            '  mode="$(stat -c \'%a\' "$target")"\n'
            '  printf \'%s %s\\n\' "$mode" "$target" >>"$VERIFY_CHMOD_LOG"\n'
            "fi\n"
            f'exec "{real_chmod}" "$@"\n',
        )

        self._write_executable(
            os.path.join(bin_dir, "rclone"),
            "#!/usr/bin/env bash\n"
            'case "${1:-}" in\n'
            "  version)\n"
            '    echo "rclone v1.53.3"\n'
            "    exit 0\n"
            "    ;;\n"
            "  listremotes)\n"
            '    echo "gdrive:"\n'
            "    exit 0\n"
            "    ;;\n"
            "  lsd)\n"
            "    exit 0\n"
            "    ;;\n"
            "  obscure)\n"
            "    cat >/dev/null\n"
            '    echo "obscured-secret-value"\n'
            "    exit 0\n"
            "    ;;\n"
            "  copy)\n"
            "    exit 1\n"
            "    ;;\n"
            "esac\n"
            "exit 1\n",
        )

        self._write_executable(
            os.path.join(bin_dir, "pg_dump"),
            "#!/usr/bin/env bash\nexit 0\n",
        )

        return bin_dir, chmod_log

    def _run_under_umask_0022(self, cmd, env, stdin_text=None):
        old_umask = os.umask(0o022)
        try:
            return subprocess.run(
                cmd,
                env=env,
                input=stdin_text,
                capture_output=True,
                text=True,
                check=False,
            )
        finally:
            os.umask(old_umask)

    def test_setup_m365_sh_creates_config_atomically_0600(self):
        with tempfile.TemporaryDirectory() as run_dir:
            bin_dir, chmod_log = self._setup_stub_bin(run_dir)
            config_dir = os.path.join(run_dir, "nested", "rclone")
            config_path = os.path.join(config_dir, "rclone.conf")

            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            env["RCLONE_CONFIG"] = config_path
            env["VERIFY_CHMOD_LOG"] = chmod_log

            res = self._run_under_umask_0022(
                ["bash", M365_SH_PATH],
                env=env,
                stdin_text='{"access_token":"canary_m365_token"}\n',
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)

            with open(chmod_log, encoding="utf-8") as f:
                logged_modes = [line.split()[0] for line in f if line.strip()]
            self.assertGreaterEqual(len(logged_modes), 1)
            self.assertEqual(logged_modes[0], "600")

            self.assertEqual(stat.S_IMODE(os.stat(config_dir).st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(os.stat(config_path).st_mode), 0o600)

            with open(config_path, encoding="utf-8") as f:
                content = f.read()
            self.assertIn("[m365]", content)
            self.assertIn("canary_m365_token", content)

    def test_setup_m365_sh_preserves_existing_remotes_and_tightens_mode(self):
        with tempfile.TemporaryDirectory() as run_dir:
            bin_dir, chmod_log = self._setup_stub_bin(run_dir)
            config_path = os.path.join(run_dir, "rclone.conf")
            with open(config_path, "w", encoding="utf-8") as f:
                f.write("[gdrive]\ntype = drive\n")
            os.chmod(config_path, 0o644)

            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            env["RCLONE_CONFIG"] = config_path
            env["VERIFY_CHMOD_LOG"] = chmod_log

            res = self._run_under_umask_0022(
                ["bash", M365_SH_PATH],
                env=env,
                stdin_text='{"access_token":"canary_m365_token"}\n',
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertEqual(stat.S_IMODE(os.stat(config_path).st_mode), 0o600)

            with open(config_path, encoding="utf-8") as f:
                content = f.read()
            self.assertIn("[gdrive]\ntype = drive\n", content)
            self.assertIn("[m365]", content)

    def test_setup_m365_sh_rejects_symlink_config(self):
        with tempfile.TemporaryDirectory() as run_dir:
            bin_dir, chmod_log = self._setup_stub_bin(run_dir)
            target_path = os.path.join(run_dir, "target.conf")
            with open(target_path, "w", encoding="utf-8") as f:
                f.write("original\n")
            os.chmod(target_path, 0o644)

            symlink_path = os.path.join(run_dir, "rclone.conf")
            os.symlink(target_path, symlink_path)

            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            env["RCLONE_CONFIG"] = symlink_path
            env["VERIFY_CHMOD_LOG"] = chmod_log

            res = self._run_under_umask_0022(
                ["bash", M365_SH_PATH],
                env=env,
                stdin_text='{"access_token":"canary_m365_token"}\n',
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("symlink", res.stderr.lower())
            with open(target_path, encoding="utf-8") as f:
                self.assertEqual(f.read(), "original\n")
            self.assertEqual(stat.S_IMODE(os.stat(target_path).st_mode), 0o644)

            dangling_target = os.path.join(run_dir, "missing.conf")
            dangling_link = os.path.join(run_dir, "dangling.conf")
            os.symlink(dangling_target, dangling_link)
            env["RCLONE_CONFIG"] = dangling_link
            res_dangling = self._run_under_umask_0022(
                ["bash", M365_SH_PATH],
                env=env,
                stdin_text='{"access_token":"canary_m365_token"}\n',
            )
            self.assertNotEqual(res_dangling.returncode, 0)
            self.assertIn("symlink", res_dangling.stderr.lower())
            self.assertFalse(os.path.exists(dangling_target))

    def test_setup_gdrive_sh_creates_config_atomically_0600(self):
        with tempfile.TemporaryDirectory() as run_dir:
            bin_dir, chmod_log = self._setup_stub_bin(run_dir)
            config_dir = os.path.join(run_dir, "nested", "rclone")
            config_path = os.path.join(config_dir, "rclone.conf")

            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            env["RCLONE_CONFIG"] = config_path
            env["VERIFY_CHMOD_LOG"] = chmod_log

            self._run_under_umask_0022(
                ["bash", GDRIVE_SH_PATH, "gdrive"],
                env=env,
            )

            with open(chmod_log, encoding="utf-8") as f:
                logged_modes = [line.split()[0] for line in f if line.strip()]
            self.assertGreaterEqual(len(logged_modes), 2)
            self.assertEqual(logged_modes[0], "600")
            self.assertEqual(logged_modes[1], "600")

            self.assertEqual(stat.S_IMODE(os.stat(config_dir).st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(os.stat(config_path).st_mode), 0o600)

            with open(config_path, encoding="utf-8") as f:
                content = f.read()
            self.assertIn("[gdrive-crypt]", content)
            self.assertIn("password = obscured-secret-value", content)

    def test_setup_gdrive_sh_preserves_existing_remotes_and_tightens_mode(self):
        with tempfile.TemporaryDirectory() as run_dir:
            bin_dir, chmod_log = self._setup_stub_bin(run_dir)
            config_path = os.path.join(run_dir, "rclone.conf")
            with open(config_path, "w", encoding="utf-8") as f:
                f.write("[gdrive]\ntype = drive\ntoken = keep-me\n")
            os.chmod(config_path, 0o644)

            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            env["RCLONE_CONFIG"] = config_path
            env["VERIFY_CHMOD_LOG"] = chmod_log

            self._run_under_umask_0022(
                ["bash", GDRIVE_SH_PATH, "gdrive"],
                env=env,
            )

            self.assertEqual(stat.S_IMODE(os.stat(config_path).st_mode), 0o600)
            with open(config_path, encoding="utf-8") as f:
                content = f.read()
            self.assertIn("[gdrive]\ntype = drive\ntoken = keep-me\n", content)
            self.assertIn("[gdrive-crypt]", content)

    def test_setup_gdrive_sh_rejects_symlink_config(self):
        with tempfile.TemporaryDirectory() as run_dir:
            bin_dir, chmod_log = self._setup_stub_bin(run_dir)
            target_path = os.path.join(run_dir, "target.conf")
            with open(target_path, "w", encoding="utf-8") as f:
                f.write("original\n")
            os.chmod(target_path, 0o644)

            symlink_path = os.path.join(run_dir, "rclone.conf")
            os.symlink(target_path, symlink_path)

            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
            env["RCLONE_CONFIG"] = symlink_path
            env["VERIFY_CHMOD_LOG"] = chmod_log

            res = self._run_under_umask_0022(
                ["bash", GDRIVE_SH_PATH, "gdrive"],
                env=env,
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("symlink", res.stderr.lower())
            with open(target_path, encoding="utf-8") as f:
                self.assertEqual(f.read(), "original\n")
            self.assertEqual(stat.S_IMODE(os.stat(target_path).st_mode), 0o644)

            dangling_target = os.path.join(run_dir, "missing.conf")
            dangling_link = os.path.join(run_dir, "dangling.conf")
            os.symlink(dangling_target, dangling_link)
            env["RCLONE_CONFIG"] = dangling_link
            res_dangling = self._run_under_umask_0022(
                ["bash", GDRIVE_SH_PATH, "gdrive"],
                env=env,
            )
            self.assertNotEqual(res_dangling.returncode, 0)
            self.assertIn("symlink", res_dangling.stderr.lower())
            self.assertFalse(os.path.exists(dangling_target))


if __name__ == "__main__":
    unittest.main()
